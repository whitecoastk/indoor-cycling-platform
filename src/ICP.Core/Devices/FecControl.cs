using ICP.Protocols.Ant;

namespace ICP.Core.Devices;

/// <summary>
/// Lo común a los rodillos FE-C, lleguen por ANT+ o por Bluetooth: traduce las páginas recibidas a
/// datos y guarda las órdenes pendientes. La última orden (ERG o SIM) se conserva y se reenvía al
/// reconectar, porque el rodillo la olvida; una que falla se reintenta cada segundo.
/// </summary>
public sealed class FecControl(Action<Metric, double> emit)
{
    private readonly SemaphoreSlim _wake = new(0, int.MaxValue);
    private readonly object _lock = new();
    private byte[][]? _control;      // última orden de control (una o varias páginas)
    private byte[]? _rider;          // página 55
    private bool _controlDirty, _riderDirty, _askCaps;

    public TrainerCapabilities? Capabilities { get; private set; }

    /// <summary>Último objetivo ERG pedido (W), o null si el rodillo está en SIM.</summary>
    public double? TargetWatts { get; private set; }

    public Task SetTargetPower(double watts)
    {
        TargetWatts = Math.Round(Math.Clamp(watts, 0, 4000));
        return SetControl(FecPages.TargetPower(TargetWatts.Value));
    }

    public Task SetSimulation(SimParams p)
    {
        TargetWatts = null;
        return SetControl(FecPages.WindResistance(p.CwKgPerM, p.WindKmh, p.Drafting), FecPages.TrackResistance(p.GradePercent, p.Crr));
    }

    public Task SetRider(double riderKg, double bikeKg)
    {
        lock (_lock) { _rider = FecPages.UserConfiguration(riderKg, bikeKg); _riderDirty = true; }
        _wake.Release();
        return Task.CompletedTask;
    }

    private Task SetControl(params byte[][] pages)
    {
        lock (_lock) { _control = pages; _controlDirty = true; }
        _wake.Release();
        return Task.CompletedTask;
    }

    /// <summary>Conexión nueva: hay que volver a mandarlo todo.</summary>
    public void Connected()
    {
        lock (_lock) { _controlDirty = _control is not null; _riderDirty = _rider is not null; _askCaps = Capabilities is null; }
        _wake.Release();
    }

    /// <summary>
    /// Manda lo pendiente en cuanto llega y reintenta cada segundo, hasta que se cancele.
    /// <paramref name="send"/> escribe una página y dice si el rodillo la recibió.
    /// </summary>
    public async Task PumpAsync(Func<byte[], Task<bool>> send, CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try { await FlushAsync(send); }
            catch (Exception) when (!ct.IsCancellationRequested) { /* enlace o llave perdidos: se reintenta */ }
            catch (Exception) { return; }
            try { await _wake.WaitAsync(TimeSpan.FromSeconds(1), ct); } catch (OperationCanceledException) { return; }
        }
    }

    private async Task FlushAsync(Func<byte[], Task<bool>> send)
    {
        byte[][]? control;
        byte[]? rider;
        bool caps;
        lock (_lock) { rider = _riderDirty ? _rider : null; control = _controlDirty ? _control : null; caps = _askCaps; }
        if (caps && await send(FecPages.Request(FecPages.CapabilitiesPage))) lock (_lock) _askCaps = false;
        if (rider is not null && await send(rider))
            lock (_lock) if (ReferenceEquals(rider, _rider)) _riderDirty = false;
        if (control is null) return;
        bool all = true;
        foreach (var page in control) all &= await send(page);
        if (all) lock (_lock) if (ReferenceEquals(control, _control)) _controlDirty = false;
    }

    public void OnPage(ReadOnlySpan<byte> page)
    {
        switch (page[0])
        {
            case FecPages.GeneralFeDataPage:
                if (FecPages.DecodeGeneral(page).SpeedMps is { } v) emit(Metric.Speed, v);
                break;
            case FecPages.SpecificTrainerDataPage:
                var t = FecPages.DecodeTrainer(page);
                if (t.InstantaneousPower is { } w) emit(Metric.Power, w);
                if (t.Cadence is { } c) emit(Metric.Cadence, c);
                break;
            case FecPages.CapabilitiesPage:
                var caps = FecPages.DecodeCapabilities(page);
                Capabilities = new TrainerCapabilities(caps.TargetPower, caps.Simulation, caps.BasicResistance, caps.MaxResistanceNewtons);
                break;
        }
    }
}
