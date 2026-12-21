using ICP.Core.Devices;
using ICP.Protocols.Ant;

namespace ICP.Devices.Ant;

/// <summary>
/// Base de los sensores ANT+. A diferencia de BLE no hay «conexión»: la llave abre un canal hacia
/// el número del dispositivo y lo sigue buscando sola si deja de oírlo. El sensor pasa a
/// <see cref="ConnectionState.Connected"/> con el primer dato y vuelve a buscar si la llave avisa
/// de que lo ha perdido o si lleva <see cref="SilenceTimeout"/> sin oír nada.
/// </summary>
public abstract class AntSensor : ISensor, IAntChannelUser
{
    private readonly AntRadio _radio;
    private readonly object _sync = new();
    private readonly Queue<DateTimeOffset> _recent = new();
    private TaskCompletionSource _firstData = NewTcs();
    private CancellationTokenSource? _watch;
    private DateTimeOffset _lastAt;
    private bool _attached, _everConnected;

    protected AntSensor(AntRadio radio, ushort number, string name, DeviceKind kind, IReadOnlySet<Metric> provides)
    {
        _radio = radio;
        Number = number;
        Id = AntProfiles.DeviceId(kind, number);
        Name = name;
        Kind = kind;
        Provides = provides;
    }

    public ushort Number { get; }
    public string Id { get; }
    public string Name { get; }
    public DeviceKind Kind { get; }
    public Transport Transport => Transport.Ant;
    public IReadOnlySet<Metric> Provides { get; }
    public ConnectionState State { get; private set; } = ConnectionState.Disconnected;
    public string? LastError { get; private set; }
    public sbyte? Rssi { get; private set; }
    public Func<DateTimeOffset> Clock { get; init; } = () => DateTimeOffset.Now;
    public TimeSpan SilenceTimeout { get; init; } = TimeSpan.FromSeconds(5);

    protected AntStick? Stick { get; private set; }
    protected byte Channel { get; private set; }

    public SignalQuality Quality
    {
        get
        {
            lock (_sync)
            {
                var now = Clock();
                while (_recent.Count > 0 && now - _recent.Peek() > TimeSpan.FromSeconds(10)) _recent.Dequeue();
                double ratio = State == ConnectionState.Connected ? Math.Min(1, _recent.Count / (AntProfiles.Hz(Kind) * 10)) : 0;
                return new SignalQuality(ratio, Rssi);
            }
        }
    }

    public event Action<Sample>? SampleReceived;
    public event Action<ConnectionState>? StateChanged;

    DeviceKind IAntChannelUser.Kind => Kind;
    ushort IAntChannelUser.DeviceNumber => Number;
    IReadOnlyList<ushort>? IAntChannelUser.Exclude => null;

    public Task ConnectAsync(CancellationToken ct)
    {
        lock (_sync)
        {
            if (!_attached)
            {
                _attached = true;
                _firstData = NewTcs();
                SetState(ConnectionState.Searching);
                _watch = new CancellationTokenSource();
                var token = _watch.Token;
                _ = Task.Run(() => WatchSilenceAsync(token));
                _radio.Attach(this);
            }
            return _firstData.Task.WaitAsync(ct);
        }
    }

    public async Task DisconnectAsync()
    {
        lock (_sync)
        {
            if (!_attached) return;
            _attached = false;
            _watch?.Cancel();
        }
        await _radio.DetachAsync(this);
        SetState(ConnectionState.Disconnected);
    }

    void IAntChannelUser.ChannelUp(AntStick stick, byte ch)
    {
        Stick = stick;
        Channel = ch;
        LastError = null;
        if (State is not ConnectionState.Connected) SetState(_everConnected ? ConnectionState.Reconnecting : ConnectionState.Searching);
        OnChannelUp();
    }

    void IAntChannelUser.ChannelDown()
    {
        Stick = null;
        if (_attached && State == ConnectionState.Connected) { LastError = "Se perdió la llave ANT+."; SetState(ConnectionState.Lost); }
    }

    void IAntChannelUser.ChannelUnavailable(string reason) => LastError = reason;

    void IAntChannelUser.OnEvent(byte ev)
    {
        if (ev == AntMsg.EvRxFailGoToSearch && State == ConnectionState.Connected)
        {
            LastError = "Señal perdida: buscando el dispositivo.";
            SetState(ConnectionState.Reconnecting);
        }
        else if (ev == AntMsg.EvTransferTxFailed || ev == AntMsg.EvTransferTxCompleted) { /* lo atiende quien envió */ }
    }

    void IAntChannelUser.OnPage(byte[] page, AntDeviceId? id, sbyte? rssi)
    {
        lock (_sync)
        {
            _lastAt = Clock();
            _recent.Enqueue(_lastAt);
            if (_recent.Count > 200) _recent.Dequeue();
        }
        if (rssi is not null) Rssi = rssi;
        if (State != ConnectionState.Connected)
        {
            _everConnected = true;
            LastError = null;
            SetState(ConnectionState.Connected);
            OnConnected();
            _firstData.TrySetResult();
        }
        OnPage(page);
    }

    private async Task WatchSilenceAsync(CancellationToken ct)
    {
        try
        {
            while (true)
            {
                await Task.Delay(TimeSpan.FromMilliseconds(Math.Clamp(SilenceTimeout.TotalMilliseconds / 4, 10, 1000)), ct);
                DateTimeOffset last;
                lock (_sync) last = _lastAt;
                if (State == ConnectionState.Connected && Clock() - last > SilenceTimeout)
                {
                    LastError = "Sin datos del dispositivo.";
                    SetState(ConnectionState.Reconnecting);
                }
            }
        }
        catch (OperationCanceledException) { }
    }

    protected abstract void OnPage(ReadOnlySpan<byte> page);
    protected virtual void OnChannelUp() { }
    protected virtual void OnConnected() { }

    protected void Emit(Metric metric, double value) =>
        SampleReceived?.Invoke(new Sample(metric, value, Clock(), Id, DataOrigin.Real));

    private void SetState(ConnectionState s)
    {
        if (State == s) return;
        State = s;
        StateChanged?.Invoke(s);
    }

    private static TaskCompletionSource NewTcs() => new(TaskCreationOptions.RunContinuationsAsynchronously);
}

/// <summary>Potenciómetro ANT+ (perfil Bicycle Power): página 0x10 con potencia, cadencia y balance.</summary>
public sealed class AntPowerMeter(AntRadio radio, ushort number, string name)
    : AntSensor(radio, number, name, DeviceKind.PowerMeter, new HashSet<Metric> { Metric.Power, Metric.Cadence, Metric.PedalBalance })
{
    private byte? _lastEvent;

    protected override void OnPage(ReadOnlySpan<byte> page)
    {
        if (page[0] != AntPowerPages.PowerOnlyPage) return;
        var p = AntPowerPages.DecodePowerOnly(page);
        // Si el contador de eventos no avanza el potenciómetro está repitiendo la última página (piernas paradas).
        bool repeated = _lastEvent == p.EventCount;
        _lastEvent = p.EventCount;
        Emit(Metric.Power, repeated && p.Cadence is null or 0 ? 0 : p.InstantaneousPower);
        if (p.Cadence is { } c) Emit(Metric.Cadence, c);
        // En la app el balance es el % de la pierna derecha; si el sensor no dice de qué pierna es, no se usa.
        if (p.Balance is { RightKnown: true } b && b.Percent <= 100) Emit(Metric.PedalBalance, b.Percent);
    }
}

/// <summary>Banda de pulso ANT+: la frecuencia va en el byte 7 de todas las páginas.</summary>
public sealed class AntHeartRateMonitor(AntRadio radio, ushort number, string name)
    : AntSensor(radio, number, name, DeviceKind.HeartRateMonitor, new HashSet<Metric> { Metric.HeartRate })
{
    protected override void OnPage(ReadOnlySpan<byte> page)
    {
        if (AntHeartRatePages.DecodeHeartRate(page) is { } hr && hr < 250) Emit(Metric.HeartRate, hr);
    }
}

/// <summary>
/// Rodillo FE-C por ANT+. Las órdenes se envían con confirmación; si el rodillo no confirma se
/// reintenta cada segundo, y al volver a oírlo tras perderlo se le reenvía la última orden.
/// </summary>
public sealed class AntFecTrainer : AntSensor, IControllableTrainer
{
    private readonly SemaphoreSlim _wake = new(0, int.MaxValue);
    private readonly object _cmdLock = new();
    private CancellationTokenSource? _pump;
    private byte[][]? _control;
    private byte[]? _rider;
    private bool _controlDirty, _riderDirty, _askCaps;

    public AntFecTrainer(AntRadio radio, ushort number, string name)
        : base(radio, number, name, DeviceKind.SmartTrainer, new HashSet<Metric> { Metric.Power, Metric.Cadence, Metric.Speed })
    {
        StateChanged += s =>
        {
            if (s == ConnectionState.Connected) StartPump();
            else if (s == ConnectionState.Disconnected) _pump?.Cancel();
        };
    }

    public TrainerCapabilities? Capabilities { get; private set; }
    public FecCommandStatus? LastCommandStatus { get; private set; }
    public bool NeedsCalibration { get; private set; }
    public FeState? EquipmentState { get; private set; }
    public double? TargetWatts { get; private set; }

    /// <summary>Páginas que el rodillo confirmó (diagnóstico y pruebas).</summary>
    public event Action<byte[]>? PageWritten;

    protected override void OnConnected()
    {
        lock (_cmdLock) { _controlDirty = _control is not null; _riderDirty = _rider is not null; _askCaps = Capabilities is null; }
        _wake.Release();
    }

    private void StartPump()
    {
        if (_pump is { IsCancellationRequested: false }) return;
        _pump = new CancellationTokenSource();
        var ct = _pump.Token;
        _ = Task.Run(async () =>
        {
            while (!ct.IsCancellationRequested)
            {
                if (State == ConnectionState.Connected) await FlushAsync(ct);
                try { await _wake.WaitAsync(TimeSpan.FromSeconds(1), ct); } catch (OperationCanceledException) { return; }
            }
        });
    }

    private async Task FlushAsync(CancellationToken ct)
    {
        byte[][]? control = null;
        byte[]? rider = null;
        bool caps;
        lock (_cmdLock)
        {
            if (_riderDirty) rider = _rider;
            if (_controlDirty) control = _control;
            caps = _askCaps;
        }
        try
        {
            if (caps && await SendAsync(FecPages.Request(FecPages.CapabilitiesPage), ct)) lock (_cmdLock) _askCaps = false;
            if (rider is not null && await SendAsync(rider, ct))
                lock (_cmdLock) if (ReferenceEquals(rider, _rider)) _riderDirty = false;
            if (control is not null)
            {
                bool all = true;
                foreach (var page in control) all &= await SendAsync(page, ct);
                if (all) lock (_cmdLock) if (ReferenceEquals(control, _control)) _controlDirty = false;
            }
        }
        catch (OperationCanceledException) { }
        catch (Exception) { /* llave perdida: se reintenta al volver */ }
    }

    private async Task<bool> SendAsync(byte[] page, CancellationToken ct)
    {
        if (Stick is not { } stick) return false;
        bool ok = await stick.SendAcknowledgedAsync(Channel, page, ct);
        if (ok) PageWritten?.Invoke(page);
        return ok;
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

    protected override void OnPage(ReadOnlySpan<byte> page)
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
