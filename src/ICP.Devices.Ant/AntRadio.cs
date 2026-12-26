using System.Collections.Concurrent;
using ICP.Core.Devices;
using ICP.Protocols.Ant;

namespace ICP.Devices.Ant;

/// <summary>Los tres últimos son del teléfono: no trae ANT+, le faltan las apps de servicio o su radio no responde.</summary>
public enum AntStatus { Starting, NoDriver, NoStick, InUse, NoKey, Ready, Unsupported, NoService, NoRadio }

/// <summary>Dispositivo oído en la búsqueda ANT+.</summary>
public sealed record AntFound(ushort Number, DeviceKind Kind, sbyte? Rssi, DateTimeOffset At);

/// <summary>Perfil ANT+ de cada tipo de dispositivo.</summary>
public static class AntProfiles
{
    public static (byte Type, ushort Period) For(DeviceKind kind) => kind switch
    {
        DeviceKind.SmartTrainer => (AntFecProfile.DeviceType, AntFecProfile.ChannelPeriod),
        DeviceKind.PowerMeter => (AntPowerPages.DeviceType, AntPowerPages.ChannelPeriod),
        DeviceKind.HeartRateMonitor => (AntHeartRatePages.DeviceType, AntHeartRatePages.ChannelPeriod),
        _ => throw new ArgumentException($"Tipo sin perfil ANT+: {kind}"),
    };

    public static readonly DeviceKind[] Searchable = [DeviceKind.SmartTrainer, DeviceKind.PowerMeter, DeviceKind.HeartRateMonitor];

    /// <summary>Hercios a los que emite cada perfil (32768 / periodo).</summary>
    public static double Hz(DeviceKind kind) => 32768.0 / For(kind).Period;

    public static string DeviceId(DeviceKind kind, ushort number) => $"ant:{For(kind).Type:X2}:{number}";
}

/// <summary>La radio ANT+ del aparato: la llave USB en el PC (<see cref="AntRadio"/>) o la que trae el teléfono.</summary>
public interface IAntRadio : IAsyncDisposable
{
    AntStatus Status { get; }
    bool Searching { get; }
    IReadOnlyCollection<AntFound> Found { get; }
    event Action? Changed;

    /// <summary>Arranca la radio. Se puede repetir: en el teléfono vuelve a mirar si ya se puede usar.</summary>
    void Start();
    void KeyChanged() { }
    void StartSearch(TimeSpan duration);
    void StopSearch();
    void Attach(IAntChannelUser user);
    Task DetachAsync(IAntChannelUser user);
}

/// <summary>
/// La llave ANT+ y sus canales. Mantiene la llave abierta (si se desenchufa, la vuelve a buscar
/// cada 2 s y reabre los canales), reparte los 8 canales entre sensores y búsqueda, y envía a
/// cada sensor lo que llega por su canal. Sin clave de red la llave se abre pero no se puede
/// escuchar a ningún dispositivo ANT+.
/// </summary>
public sealed class AntRadio : IAntRadio
{
    private readonly Func<IAntUsb> _usbFactory;
    private readonly Func<byte[]?> _keyProvider;
    private readonly object _sync = new();
    private readonly Dictionary<byte, IAntChannelUser> _channels = new();
    private readonly HashSet<IAntChannelUser> _wanted = new();
    private readonly ConcurrentDictionary<(DeviceKind, ushort), AntFound> _found = new();
    private readonly SemaphoreSlim _wake = new(0, int.MaxValue);
    private readonly SemaphoreSlim _ops = new(1, 1);
    private CancellationTokenSource? _life;
    private Task? _supervisor;
    private AntStick? _stick;
    private List<SearchChannel>? _search;
    private volatile bool _reopen;

    public AntRadio(Func<IAntUsb> usbFactory, Func<byte[]?> keyProvider)
    {
        _usbFactory = usbFactory;
        _keyProvider = keyProvider;
    }

    public AntStatus Status { get; private set; } = AntStatus.Starting;
    public string? StickVersion { get; private set; }
    public bool Searching => _search is not null;
    public TimeSpan RetryDelay { get; init; } = TimeSpan.FromSeconds(2);

    public event Action? Changed;

    public IReadOnlyCollection<AntFound> Found => _found.Values.ToList();

    public void Start()
    {
        lock (_sync)
        {
            if (_supervisor is not null) return;
            _life = new CancellationTokenSource();
            var token = _life.Token;
            _supervisor = Task.Run(() => SuperviseAsync(token));
        }
    }

    /// <summary>Vuelve a leer la clave (p. ej. tras guardarla desde la interfaz) y reabre la llave.</summary>
    public void KeyChanged()
    {
        _reopen = true;
        _wake.Release();
    }

    public static string Message(AntStatus s) => s switch
    {
        AntStatus.Starting => "Buscando la llave ANT+…",
        AntStatus.NoDriver => "Falta el controlador de la llave ANT+ (libusb-win32). Se instala con Zwift o con Garmin Express.",
        AntStatus.NoStick => "No hay ninguna llave ANT+ enchufada.",
        AntStatus.InUse => "La llave ANT+ está en uso por otra app. Cierra Zwift, Garmin Express o TrainerRoad.",
        AntStatus.NoKey => "Falta la clave de red ANT+. Sin ella la llave no puede escuchar a tus dispositivos.",
        AntStatus.Ready => "ANT+ listo.",
        AntStatus.Unsupported => "No se detecta ANT+ en este aparato: usa Bluetooth. Si sabes que lo trae, instala ANT Radio Service y ANT+ Plugins Service desde Google Play.",
        AntStatus.NoService => "Para usar el ANT+ de este aparato hacen falta dos apps gratuitas de Google Play: ANT Radio Service y ANT+ Plugins Service. Instala la que te falte y presiona «Comprobar de nuevo».",
        AntStatus.NoRadio => "El ANT+ de este aparato no responde. Quita el modo avión y vuelve a buscar; si el aparato no trae ANT+, usa Bluetooth.",
        _ => "",
    };

    private async Task SuperviseAsync(CancellationToken life)
    {
        while (!life.IsCancellationRequested)
        {
            var lost = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            AntStick? stick = null;
            try
            {
                var key = _keyProvider();
                stick = new AntStick(_usbFactory());
                stick.Lost += _ => lost.TrySetResult();
                stick.Data += OnData;
                stick.ChannelEvent += OnChannelEvent;
                await stick.OpenAsync(key, life);
                StickVersion = stick.Version;
                lock (_sync) { _stick = stick; _channels.Clear(); }
                SetStatus(key is null ? AntStatus.NoKey : AntStatus.Ready);
                if (key is not null) await ReopenAllAsync(life);
                while (!lost.Task.IsCompleted && !life.IsCancellationRequested)
                {
                    var woke = _wake.WaitAsync(TimeSpan.FromSeconds(1), life);
                    await Task.WhenAny(woke, lost.Task);
                    if (_reopen) { _reopen = false; break; } // clave nueva: reabrir la llave con ella
                    if (Status == AntStatus.Ready) await ReopenAllAsync(life);
                }
            }
            catch (OperationCanceledException) when (life.IsCancellationRequested) { break; }
            catch (AntUsbException ex)
            {
                SetStatus(ex.Message.Contains("libusb") ? AntStatus.NoDriver
                    : ex.Message.Contains("en uso") ? AntStatus.InUse : AntStatus.NoStick);
            }
            catch (Exception) { SetStatus(AntStatus.NoStick); }
            finally
            {
                lock (_sync) { if (ReferenceEquals(_stick, stick)) _stick = null; _channels.Clear(); }
                foreach (var u in WantedSnapshot()) u.ChannelDown();
                try { stick?.Dispose(); } catch { }
            }
            if (life.IsCancellationRequested) break;
            if (lost.Task.IsCompleted) SetStatus(AntStatus.NoStick);
            if (Status is AntStatus.Ready or AntStatus.NoKey) continue; // reabrir enseguida (clave nueva)
            try { await Task.Delay(RetryDelay, life); } catch (OperationCanceledException) { break; }
        }
    }

    private List<IAntChannelUser> WantedSnapshot() { lock (_sync) return _wanted.ToList(); }

    /// <summary>Abre los canales que se quieren y no están abiertos (todos tras reabrir la llave).</summary>
    private async Task ReopenAllAsync(CancellationToken ct)
    {
        await _ops.WaitAsync(ct);
        try
        {
            foreach (var user in WantedSnapshot())
            {
                AntStick? stick;
                byte ch;
                lock (_sync)
                {
                    stick = _stick;
                    if (stick is null || _channels.ContainsValue(user)) continue;
                    var free = Enumerable.Range(0, stick.MaxChannels).Select(i => (byte)i).Where(i => !_channels.ContainsKey(i)).ToList();
                    if (free.Count == 0) { user.ChannelUnavailable("La llave ANT+ no tiene canales libres."); continue; }
                    ch = free[0];
                    _channels[ch] = user;
                }
                var (type, period) = AntProfiles.For(user.Kind);
                try
                {
                    await stick.OpenChannelAsync(ch, type, user.DeviceNumber, period, ct, user.Exclude);
                    user.ChannelUp((page, c) => stick.SendAcknowledgedAsync(ch, page, c));
                }
                catch (AntCommandException ex)
                {
                    lock (_sync) _channels.Remove(ch);
                    try { await stick.CloseChannelAsync(ch, ct); } catch (AntCommandException) { }
                    user.ChannelUnavailable(ex.Message);
                }
            }
        }
        finally { _ops.Release(); }
    }

    public void Attach(IAntChannelUser user)
    {
        lock (_sync) _wanted.Add(user);
        _wake.Release();
    }

    public async Task DetachAsync(IAntChannelUser user)
    {
        AntStick? stick;
        byte? ch = null;
        lock (_sync)
        {
            _wanted.Remove(user);
            stick = _stick;
            foreach (var (c, u) in _channels) if (ReferenceEquals(u, user)) ch = c;
        }
        if (ch is { } c2 && stick is not null)
        {
            await _ops.WaitAsync();
            try { await stick.CloseChannelAsync(c2, CancellationToken.None); }
            catch (Exception) { }
            finally
            {
                lock (_sync) _channels.Remove(c2);
                _ops.Release();
            }
        }
        user.ChannelDown();
    }

    /// <summary>Reabre un canal que la llave cerró (búsqueda agotada).</summary>
    private void ReleaseClosed(byte ch, IAntChannelUser user)
    {
        lock (_sync) if (_channels.TryGetValue(ch, out var u) && ReferenceEquals(u, user)) _channels.Remove(ch);
        _wake.Release();
    }

    private void OnData(byte ch, byte[] page, AntDeviceId? id, sbyte? rssi)
    {
        IAntChannelUser? user;
        lock (_sync) _channels.TryGetValue(ch, out user);
        user?.OnPage(page, id, rssi);
    }

    private void OnChannelEvent(byte ch, byte ev)
    {
        IAntChannelUser? user;
        lock (_sync) _channels.TryGetValue(ch, out user);
        if (user is null) return;
        user.OnEvent(ev);
        bool wanted;
        lock (_sync) wanted = _wanted.Contains(user);
        // La llave cerró el canal por su cuenta (búsqueda agotada): liberarlo para volver a abrirlo.
        // Si lo cerramos nosotros (DetachAsync), ya se encarga quien lo cerró.
        if (ev == AntMsg.EvChannelClosed && wanted) _ = Task.Run(async () =>
        {
            AntStick? stick;
            lock (_sync) stick = _stick;
            try { if (stick is not null) await stick.UnassignAsync(ch); } catch (Exception) { }
            ReleaseClosed(ch, user);
        });
    }

    // ---- Búsqueda ----

    /// <summary>Busca rodillos, potenciómetros y bandas ANT+ cercanos (un canal por tipo).</summary>
    public void StartSearch(TimeSpan duration)
    {
        if (Status != AntStatus.Ready) throw new InvalidOperationException(Message(Status));
        StopSearch();
        var list = AntProfiles.Searchable.Select(k => new SearchChannel(this, k)).ToList();
        _search = list;
        foreach (var s in list) Attach(s);
        _ = Task.Delay(duration).ContinueWith(_ => { if (ReferenceEquals(_search, list)) StopSearch(); }, TaskScheduler.Default);
        Changed?.Invoke();
    }

    public void StopSearch()
    {
        var list = _search;
        _search = null;
        if (list is null) return;
        foreach (var s in list) _ = DetachAsync(s);
        Changed?.Invoke();
    }

    internal void Report(DeviceKind kind, ushort number, sbyte? rssi)
    {
        _found[(kind, number)] = new AntFound(number, kind, rssi, DateTimeOffset.Now);
        Changed?.Invoke();
    }

    internal void Restart(IAntChannelUser user)
    {
        _ = Task.Run(async () =>
        {
            await DetachAsync(user);
            Attach(user);
        });
    }

    private void SetStatus(AntStatus s)
    {
        if (Status == s) return;
        Status = s;
        if (s != AntStatus.Ready && _search is { } list)
        {
            lock (_sync) foreach (var x in list) _wanted.Remove(x);
            _search = null;
        }
        Changed?.Invoke();
    }

    public async ValueTask DisposeAsync()
    {
        _life?.Cancel();
        _stick?.Dispose();
        if (_supervisor is not null) try { await _supervisor; } catch { }
    }

    /// <summary>Canal comodín de búsqueda: al oír un dispositivo lo anota, lo excluye y sigue buscando otro.</summary>
    private sealed class SearchChannel(AntRadio radio, DeviceKind kind) : IAntChannelUser
    {
        private readonly List<ushort> _seen = new();
        private bool _restarting;
        public DeviceKind Kind => kind;
        public ushort DeviceNumber => 0;
        public IReadOnlyList<ushort>? Exclude => _seen;
        public void ChannelUp(Func<byte[], CancellationToken, Task<bool>> send) => _restarting = false;
        public void ChannelDown() { }
        public void ChannelUnavailable(string reason) { }
        public void OnEvent(byte ev) { }

        public void OnPage(byte[] page, AntDeviceId? id, sbyte? rssi)
        {
            if (id is not { } d || d.Number == 0) return;
            radio.Report(kind, d.Number, rssi);
            if (_restarting || _seen.Contains(d.Number) || _seen.Count >= 4) return;
            _seen.Add(d.Number);
            _restarting = true;
            radio.Restart(this);
        }
    }
}

/// <summary>Quien usa un canal de la radio (un sensor o la búsqueda).</summary>
public interface IAntChannelUser
{
    DeviceKind Kind { get; }
    ushort DeviceNumber { get; }
    IReadOnlyList<ushort>? Exclude { get; }
    /// <summary>Canal abierto. <paramref name="send"/> manda una página al dispositivo y dice si la recibió.</summary>
    void ChannelUp(Func<byte[], CancellationToken, Task<bool>> send);
    void ChannelDown();
    void ChannelUnavailable(string reason);
    void OnPage(byte[] page, AntDeviceId? id, sbyte? rssi);
    void OnEvent(byte ev);
}
