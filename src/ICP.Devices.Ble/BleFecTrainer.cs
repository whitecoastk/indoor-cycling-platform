using ICP.Core.Devices;
using ICP.Protocols.Ant;
using ICP.Protocols.Ble;

namespace ICP.Devices.Ble;

/// <summary>
/// Rodillo con FE-C sobre BLE (esquema Tacx, el que usa el Thinkrider X2 Max).
/// Las notificaciones de FEC2 y las escrituras en FEC3 son mensajes ANT completos.
///
/// Las órdenes no se pierden si cae la conexión: se guarda la última (ERG, SIM o resistencia)
/// y se vuelve a enviar al reconectar, porque el rodillo la olvida. Una escritura que falla
/// se reintenta cada segundo.
/// </summary>
public sealed class BleFecTrainer : BleSensor, IControllableTrainer
{
    private readonly SemaphoreSlim _writeGate = new(1, 1);
    private readonly SemaphoreSlim _wake = new(0, int.MaxValue);
    private readonly object _cmdLock = new();
    private byte[][]? _control;      // última orden de control (una o varias páginas)
    private byte[]? _rider;          // página 55
    private bool _controlDirty, _riderDirty;
    private IGattLink? _link;

    public BleFecTrainer(ulong address, string name, Func<IGattLink> linkFactory)
        : base(address, name, DeviceKind.SmartTrainer, new HashSet<Metric> { Metric.Power, Metric.Cadence, Metric.Speed }, linkFactory) { }

    protected override double ExpectedHz => 4;

    public TrainerCapabilities? Capabilities { get; private set; }
    public FecCommandStatus? LastCommandStatus { get; private set; }
    public bool NeedsCalibration { get; private set; }
    public FeState? EquipmentState { get; private set; }

    /// <summary>Último objetivo ERG enviado (W), o null si el rodillo está en SIM o resistencia.</summary>
    public double? TargetWatts { get; private set; }

    /// <summary>Páginas escritas en el rodillo (para diagnóstico y pruebas).</summary>
    public event Action<byte[]>? PageWritten;

    protected override async Task SetupAsync(IGattLink link, CancellationToken ct)
    {
        if (!link.HasService(GattIds.FecService))
            throw new InvalidOperationException("El rodillo no tiene el servicio FE-C sobre BLE.");
        await link.SubscribeAsync(GattIds.FecService, GattIds.FecNotify, OnNotify, ct);
        _link = link;
        lock (_cmdLock) { _controlDirty = _control is not null; _riderDirty = _rider is not null; }
        await WritePageAsync(link, FecPages.Request(FecPages.CapabilitiesPage), ct);
    }

    protected override async Task RunWhileConnectedAsync(IGattLink link, CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            await FlushAsync(link, ct);
            try { await _wake.WaitAsync(TimeSpan.FromSeconds(1), ct); }
            catch (OperationCanceledException) { return; }
        }
    }

    protected override Task OnLinkClosedAsync()
    {
        _link = null;
        return Task.CompletedTask;
    }

    private async Task FlushAsync(IGattLink link, CancellationToken ct)
    {
        byte[][]? control = null;
        byte[]? rider = null;
        lock (_cmdLock)
        {
            if (_riderDirty) rider = _rider;
            if (_controlDirty) control = _control;
        }
        try
        {
            if (rider is not null)
            {
                await WritePageAsync(link, rider, ct);
                lock (_cmdLock) if (ReferenceEquals(rider, _rider)) _riderDirty = false;
            }
            if (control is not null)
            {
                foreach (var page in control) await WritePageAsync(link, page, ct);
                lock (_cmdLock) if (ReferenceEquals(control, _control)) _controlDirty = false;
            }
        }
        catch (OperationCanceledException) { throw; }
        catch (Exception) { /* se reintenta en el siguiente ciclo; si el enlace cayó, al reconectar */ }
    }

    private async Task WritePageAsync(IGattLink link, byte[] page, CancellationToken ct)
    {
        var frame = AntFrame.Data(AntFrame.AcknowledgedData, AntFrame.BleFecChannel, page).ToBytes();
        await _writeGate.WaitAsync(ct);
        try { await link.WriteAsync(GattIds.FecService, GattIds.FecWrite, frame, ct); }
        finally { _writeGate.Release(); }
        PageWritten?.Invoke(page);
    }

    private Task SetControl(params byte[][] pages)
    {
        lock (_cmdLock) { _control = pages; _controlDirty = true; }
        _wake.Release();
        return Task.CompletedTask;
    }

    public Task SetTargetPowerAsync(double watts, CancellationToken ct)
    {
        TargetWatts = Math.Round(Math.Clamp(watts, 0, 4000));
        return SetControl(FecPages.TargetPower(TargetWatts.Value));
    }

    public Task SetSimulationAsync(SimParams p, CancellationToken ct)
    {
        TargetWatts = null;
        return SetControl(FecPages.WindResistance(p.CwKgPerM, p.WindKmh, p.Drafting), FecPages.TrackResistance(p.GradePercent, p.Crr));
    }

    public Task SetResistanceAsync(double fraction, CancellationToken ct)
    {
        TargetWatts = null;
        return SetControl(FecPages.BasicResistance(fraction));
    }

    public Task SetRiderAsync(double riderKg, double bikeKg, CancellationToken ct)
    {
        lock (_cmdLock) { _rider = FecPages.UserConfiguration(riderKg, bikeKg); _riderDirty = true; }
        _wake.Release();
        return Task.CompletedTask;
    }

    internal void OnNotify(byte[] data)
    {
        ReadOnlySpan<byte> rest = data;
        while (AntFrame.TryParse(rest, out var frame, out int used))
        {
            rest = rest[used..];
            if (!frame.TryGetPage(out _, out var page)) continue;
            MarkReceived();
            OnPage(page);
        }
    }

    private void OnPage(ReadOnlySpan<byte> page)
    {
        switch (page[0])
        {
            case FecPages.GeneralFeDataPage:
                var g = FecPages.DecodeGeneral(page);
                EquipmentState = g.State;
                if (g.SpeedMps is { } v) Emit(Metric.Speed, v);
                break;
            case FecPages.SpecificTrainerDataPage:
                var t = FecPages.DecodeTrainer(page);
                EquipmentState = t.State;
                NeedsCalibration = t.NeedsCalibration;
                if (t.InstantaneousPower is { } w) Emit(Metric.Power, w);
                if (t.Cadence is { } c) Emit(Metric.Cadence, c);
                break;
            case FecPages.CapabilitiesPage:
                var caps = FecPages.DecodeCapabilities(page);
                Capabilities = new TrainerCapabilities(caps.TargetPower, caps.Simulation, caps.BasicResistance, caps.MaxResistanceNewtons);
                break;
            case FecPages.CommandStatusPage:
                LastCommandStatus = FecPages.DecodeCommandStatus(page);
                break;
        }
    }
}
