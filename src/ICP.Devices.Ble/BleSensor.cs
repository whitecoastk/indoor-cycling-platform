using ICP.Core.Devices;

namespace ICP.Devices.Ble;

/// <summary>
/// Base de los sensores BLE: mantiene la conexión viva mientras el sensor esté en uso.
/// Si el enlace cae (aviso de Windows o silencio prolongado) reintenta con espera creciente
/// (1, 2, 4, 8 y luego cada 10 s) hasta que se llame a <see cref="DisconnectAsync"/>.
/// En la prueba H1 la mitad de las conexiones agotaban el tiempo: el reintento es obligatorio.
/// </summary>
public abstract class BleSensor : ISensor
{
    private readonly Func<IGattLink> _linkFactory;
    private readonly object _sync = new();
    private readonly Queue<DateTimeOffset> _recent = new();
    private CancellationTokenSource? _life;
    private Task? _supervisor;
    private TaskCompletionSource _firstConnection = NewTcs();
    private DateTimeOffset _lastValueAt;
    private bool _everConnected;

    protected BleSensor(ulong address, string name, DeviceKind kind, IReadOnlySet<Metric> provides, Func<IGattLink> linkFactory)
    {
        Address = address;
        Id = BleAddress.DeviceId(address);
        Name = name;
        Kind = kind;
        Provides = provides;
        _linkFactory = linkFactory;
    }

    public ulong Address { get; }
    public string Id { get; }
    public string Name { get; }
    public DeviceKind Kind { get; }
    public Transport Transport => Transport.Ble;
    public IReadOnlySet<Metric> Provides { get; }
    public ConnectionState State { get; private set; } = ConnectionState.Disconnected;

    /// <summary>Último motivo de fallo de conexión, en español, para mostrarlo en la interfaz.</summary>
    public string? LastError { get; private set; }

    /// <summary>Intentos fallidos seguidos desde la última conexión correcta.</summary>
    public int FailedAttempts { get; private set; }

    public Func<DateTimeOffset> Clock { get; init; } = () => DateTimeOffset.Now;
    public TimeSpan ConnectTimeout { get; init; } = TimeSpan.FromSeconds(20);

    /// <summary>Sin datos durante este tiempo, el enlace se da por perdido y se reconecta.</summary>
    public TimeSpan SilenceTimeout { get; init; } = TimeSpan.FromSeconds(10);

    public IReadOnlyList<TimeSpan> RetryDelays { get; init; } =
        [TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(4), TimeSpan.FromSeconds(8), TimeSpan.FromSeconds(10)];

    /// <summary>Mensajes por segundo que envía el dispositivo cuando todo va bien.</summary>
    protected virtual double ExpectedHz => 1;

    public SignalQuality Quality
    {
        get
        {
            lock (_sync)
            {
                var now = Clock();
                while (_recent.Count > 0 && now - _recent.Peek() > TimeSpan.FromSeconds(10)) _recent.Dequeue();
                return new SignalQuality(State == ConnectionState.Connected ? Math.Min(1, _recent.Count / (ExpectedHz * 10)) : 0, null);
            }
        }
    }

    public event Action<Sample>? SampleReceived;
    public event Action<ConnectionState>? StateChanged;

    /// <summary>
    /// Empieza a mantener la conexión y espera a la primera conexión correcta (o a que se cancele
    /// <paramref name="ct"/>; en ese caso los reintentos siguen en segundo plano).
    /// </summary>
    public Task ConnectAsync(CancellationToken ct)
    {
        lock (_sync)
        {
            if (_supervisor is null)
            {
                _life = new CancellationTokenSource();
                _firstConnection = NewTcs();
                var life = _life.Token;
                _supervisor = Task.Run(() => SuperviseAsync(life));
            }
            return _firstConnection.Task.WaitAsync(ct);
        }
    }

    public async Task DisconnectAsync()
    {
        Task? sup;
        lock (_sync)
        {
            _life?.Cancel();
            sup = _supervisor;
            _supervisor = null;
        }
        if (sup is not null) await sup;
        SetState(ConnectionState.Disconnected);
    }

    private async Task SuperviseAsync(CancellationToken life)
    {
        int failures = 0;
        while (!life.IsCancellationRequested)
        {
            SetState(_everConnected ? ConnectionState.Reconnecting : ConnectionState.Connecting);
            var link = _linkFactory();
            var lost = NewTcs();
            link.Lost += () => lost.TrySetResult();
            try
            {
                using (var opening = CancellationTokenSource.CreateLinkedTokenSource(life))
                {
                    opening.CancelAfter(ConnectTimeout);
                    try
                    {
                        await link.OpenAsync(opening.Token);
                        await SetupAsync(link, opening.Token);
                    }
                    catch (OperationCanceledException) when (!life.IsCancellationRequested)
                    {
                        throw new TimeoutException("El dispositivo no respondió a tiempo.");
                    }
                }

                lock (_sync) { _lastValueAt = Clock(); }
                failures = 0;
                FailedAttempts = 0;
                LastError = null;
                _everConnected = true;
                SetState(ConnectionState.Connected);
                _firstConnection.TrySetResult();

                using var connected = CancellationTokenSource.CreateLinkedTokenSource(life);
                var running = RunWhileConnectedAsync(link, connected.Token);
                await Task.WhenAny(lost.Task, WatchSilenceAsync(connected.Token), running);
                connected.Cancel();
                try { await running; } catch (OperationCanceledException) { }
                if (life.IsCancellationRequested) break;
                LastError = lost.Task.IsCompleted ? "Conexión perdida." : "Sin datos del dispositivo.";
                SetState(ConnectionState.Lost);
            }
            catch (Exception ex) when (!life.IsCancellationRequested)
            {
                failures++;
                FailedAttempts = failures;
                LastError = ex.Message;
            }
            catch (Exception) { break; } // se pidió desconectar
            finally
            {
                await OnLinkClosedAsync();
                try { await link.DisposeAsync(); } catch { /* el enlace ya estaba roto */ }
            }

            var delay = RetryDelays[Math.Min(Math.Max(failures - 1, 0), RetryDelays.Count - 1)];
            try { await Task.Delay(delay, life); } catch (OperationCanceledException) { break; }
        }
        SetState(ConnectionState.Disconnected);
    }

    private async Task WatchSilenceAsync(CancellationToken ct)
    {
        var poll = TimeSpan.FromTicks(Math.Max(TimeSpan.FromMilliseconds(10).Ticks, Math.Min(TimeSpan.FromSeconds(1).Ticks, SilenceTimeout.Ticks / 4)));
        try
        {
            while (true)
            {
                await Task.Delay(poll, ct);
                DateTimeOffset last;
                lock (_sync) last = _lastValueAt;
                if (Clock() - last > SilenceTimeout) return;
            }
        }
        catch (OperationCanceledException) { }
    }

    /// <summary>Se suscribe a las características que necesita el sensor.</summary>
    protected abstract Task SetupAsync(IGattLink link, CancellationToken ct);

    /// <summary>Trabajo mientras dure la conexión (p. ej. reenviar órdenes al rodillo).</summary>
    protected virtual Task RunWhileConnectedAsync(IGattLink link, CancellationToken ct) => Task.Delay(Timeout.Infinite, ct);

    protected virtual Task OnLinkClosedAsync() => Task.CompletedTask;

    /// <summary>Llamar con cada notificación recibida (vigila el silencio y la calidad).</summary>
    protected void MarkReceived()
    {
        lock (_sync)
        {
            _lastValueAt = Clock();
            _recent.Enqueue(_lastValueAt);
            if (_recent.Count > 200) _recent.Dequeue();
        }
    }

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
