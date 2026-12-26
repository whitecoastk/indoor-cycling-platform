using System.Collections.Concurrent;
using ICP.Core.Devices;
using ICP.Devices.Ant;
using ICP.Devices.Ble;

namespace ICP.Host;

/// <summary>Dispositivo encontrado en la búsqueda. <see cref="Address"/> es la MAC (BLE) o el número de dispositivo (ANT+).</summary>
public sealed record FoundDevice(string Address, string Name, DeviceKind Kind, int? Rssi, bool Saved, Transport Transport);

/// <summary>
/// Dispositivos reales del PC por ANT+ (principal) y Bluetooth (reserva): búsqueda, emparejado
/// (se guarda en devices.json), conexión permanente con reconexión y reparto de roles. Los sensores
/// siguen conectados entre actividades, así la pantalla de dispositivos enseña datos en vivo.
/// </summary>
/// <remarks>
/// ANT+ va primero porque una llave USB mantiene 8 canales a la vez; muchos adaptadores Bluetooth
/// baratos solo mantienen una conexión (verificado el 19 dic 2026 con un CSR genérico).
/// </remarks>
public sealed class DeviceManager : IAsyncDisposable
{
    private readonly DataStore _store;
    private readonly IBleRadio? _radio;
    private readonly IAntRadio? _ant;
    private volatile IReadOnlyList<SavedDevice> _saved; // se sustituye entera: la recorren otros hilos
    private readonly ConcurrentDictionary<ulong, (string? Name, HashSet<Guid> Services, short Rssi)> _found = new();
    private readonly ConcurrentDictionary<string, ISensor> _sensors = new();
    private readonly ConcurrentDictionary<string, ConcurrentDictionary<Metric, (double Value, DateTimeOffset At)>> _live = new();
    private CancellationTokenSource? _scanStop;

    public DeviceManager(DataStore store, IBleRadio? radio, IAntRadio? ant = null)
    {
        _store = store;
        _radio = radio;
        _ant = ant;
        _saved = store.LoadDevices();
        if (_radio is not null) _radio.Advertised += OnAdvertised;
        if (_ant is not null) _ant.Changed += () => Changed?.Invoke();
    }

    public event Action? Changed;

    public RadioStatus Radio { get; private set; } = RadioStatus.Unknown;
    public AntStatus Ant => _ant?.Status ?? AntStatus.NoStick;
    public bool HasAnt => _ant is not null;
    public bool Scanning => (_radio?.Scanning ?? false) || (_ant?.Searching ?? false);
    public bool HasDevices => _saved.Count > 0;

    /// <summary>Dispositivos Bluetooth de cualquier tipo oídos en la búsqueda (para distinguir «nada cerca» de «radio sorda»).</summary>
    public int Heard => _found.Count;
    public IReadOnlyList<SavedDevice> Saved => _saved;
    public IEnumerable<ISensor> Sensors => _sensors.Values;

    public async Task StartAsync()
    {
        _ant?.Start();
        Radio = _radio is null ? RadioStatus.NoAdapter : await _radio.GetStatusAsync();
        foreach (var d in _saved) EnsureSensor(d);
        Changed?.Invoke();
    }

    public async Task<RadioStatus> RefreshRadioAsync()
    {
        _ant?.Start();
        Radio = _radio is null ? RadioStatus.NoAdapter : await _radio.GetStatusAsync();
        foreach (var d in _saved) EnsureSensor(d);
        Changed?.Invoke();
        return Radio;
    }

    /// <summary>La clave de red ANT+ cambió: la llave se reabre con ella.</summary>
    public void AntKeyChanged() => _ant?.KeyChanged();

    public void StartScan(TimeSpan? duration = null)
    {
        var time = duration ?? TimeSpan.FromSeconds(30);
        _ant?.Start();
        bool ant = _ant?.Status == AntStatus.Ready, ble = _radio is not null && Radio == RadioStatus.Ready;
        if (!ant && !ble)
            throw new InvalidOperationException(_ant is not null ? AntRadio.Message(Ant) + " " + RadioMessage(Radio) : RadioMessage(Radio));
        _scanStop?.Cancel();
        _scanStop = new CancellationTokenSource();
        var token = _scanStop.Token;
        if (ant) _ant!.StartSearch(time);
        if (ble) _radio!.StartScan();
        _ = Task.Delay(time, token).ContinueWith(t => { if (!t.IsCanceled) StopScan(); }, TaskScheduler.Default);
        Changed?.Invoke();
    }

    public void StopScan()
    {
        _scanStop?.Cancel();
        _radio?.StopScan();
        _ant?.StopSearch();
        Changed?.Invoke();
    }

    private void OnAdvertised(BleAdvertisement a)
    {
        _found.AddOrUpdate(a.Address,
            _ => (a.Name, new HashSet<Guid>(a.Services), a.Rssi),
            (_, old) =>
            {
                lock (old.Services) old.Services.UnionWith(a.Services);
                return (a.Name ?? old.Name, old.Services, a.Rssi);
            });
        Changed?.Invoke();
    }

    /// <summary>Lo encontrado: primero ANT+, luego Bluetooth; dentro de cada uno, el más cercano primero.</summary>
    public IReadOnlyList<FoundDevice> Found()
    {
        var antFound = _ant?.Found ?? [];
        var trainers = antFound.Where(f => f.Kind == DeviceKind.SmartTrainer).Select(f => f.Number).ToHashSet();
        var ant = antFound.Select(f =>
        {
            string number = f.Number.ToString();
            // Muchos rodillos emiten además su propia potencia como «potenciómetro» con el mismo número.
            bool trainerPower = f.Kind == DeviceKind.PowerMeter && trainers.Contains(f.Number);
            string name = trainerPower ? $"Potencia del rodillo {number}" : $"{DefaultName(f.Kind)} {number}";
            // Las llaves USB2 no miden la señal y mandan 0: no es un dato.
            int? rssi = f.Rssi is < 0 ? f.Rssi : null;
            return (Order: trainerPower ? 1 : 0, Device: new FoundDevice(number, name, f.Kind, rssi,
                _saved.Any(s => s.Transport == Transport.Ant && s.Kind == f.Kind && s.Address == number), Transport.Ant));
        }).OrderBy(x => x.Order).ThenByDescending(x => x.Device.Rssi ?? -128).Select(x => x.Device);

        var ble = new List<FoundDevice>();
        foreach (var (addr, f) in _found)
        {
            DeviceKind? kind;
            lock (f.Services) kind = BleClassifier.Classify(f.Services, f.Name);
            if (kind is null) continue; // solo lo que sirve para entrenar
            string address = BleAddress.Format(addr);
            ble.Add(new FoundDevice(address, f.Name ?? DefaultName(kind.Value), kind.Value, f.Rssi,
                _saved.Any(s => s.Transport == Transport.Ble && s.Address == address), Transport.Ble));
        }
        return ant.Concat(ble.OrderByDescending(d => d.Rssi)).ToList();
    }

    public static string IdOf(SavedDevice d) => d.Transport == Transport.Ant
        ? AntProfiles.DeviceId(d.Kind, ushort.Parse(d.Address))
        : BleAddress.DeviceId(BleAddress.Parse(d.Address));

    /// <summary>Empareja un dispositivo encontrado y empieza a conectarlo. Uno por tipo: sustituye al anterior.</summary>
    public SavedDevice Add(string address, DeviceKind kind, string? name, Transport transport = Transport.Ble)
    {
        string normalized;
        if (transport == Transport.Ant)
        {
            if (!ushort.TryParse(address, out var n) || n == 0) throw new ArgumentException("Número de dispositivo ANT+ no válido.");
            AntProfiles.For(kind); // comprueba que el tipo tiene perfil ANT+
            normalized = n.ToString();
        }
        else if (transport == Transport.Ble) normalized = BleAddress.Format(BleAddress.Parse(address));
        else throw new ArgumentException("Transporte no admitido.");

        if (_saved.FirstOrDefault(s => s.Transport == transport && s.Kind == kind && s.Address == normalized) is { } existing) return existing;
        foreach (var old in _saved.Where(s => s.Kind == kind).ToList()) _ = RemoveAsync(IdOf(old));
        string label = name
            ?? (transport == Transport.Ble && _found.TryGetValue(BleAddress.Parse(normalized), out var f) ? f.Name : null)
            ?? (transport == Transport.Ant ? $"{DefaultName(kind)} {normalized}" : DefaultName(kind));
        // Con canales de búsqueda abiertos la llave tarda en engancharse al dispositivo: se cierran.
        // Lo ya encontrado sigue en la lista para añadir el resto.
        if (transport == Transport.Ant) _ant?.StopSearch();
        var dev = new SavedDevice(normalized, label, kind, transport);
        _saved = [.. _saved, dev];
        _store.SaveDevices(_saved);
        EnsureSensor(dev);
        Changed?.Invoke();
        return dev;
    }

    public async Task RemoveAsync(string id)
    {
        _saved = _saved.Where(s => IdOf(s) != id).ToList();
        _store.SaveDevices(_saved);
        if (_sensors.TryRemove(id, out var sensor)) await sensor.DisconnectAsync();
        _live.TryRemove(id, out _);
        Changed?.Invoke();
    }

    private void EnsureSensor(SavedDevice d)
    {
        string id = IdOf(d);
        if (_sensors.ContainsKey(id)) return;
        ISensor sensor;
        if (d.Transport == Transport.Ant)
        {
            // Se crea aunque la llave aún no esté lista: el canal se abre en cuanto lo esté.
            if (_ant is null) return;
            ushort n = ushort.Parse(d.Address);
            sensor = d.Kind switch
            {
                DeviceKind.SmartTrainer => new AntFecTrainer(_ant, n, d.Name),
                DeviceKind.PowerMeter => new AntPowerMeter(_ant, n, d.Name),
                DeviceKind.HeartRateMonitor => new AntHeartRateMonitor(_ant, n, d.Name),
                _ => throw new ArgumentException($"Tipo de dispositivo no admitido: {d.Kind}"),
            };
        }
        else
        {
            if (_radio is null || Radio != RadioStatus.Ready) return;
            ulong addr = BleAddress.Parse(d.Address);
            Func<IGattLink> link = () => _radio.CreateLink(addr);
            sensor = d.Kind switch
            {
                DeviceKind.SmartTrainer => new BleFecTrainer(addr, d.Name, link),
                DeviceKind.PowerMeter => new BlePowerMeter(addr, d.Name, link),
                DeviceKind.HeartRateMonitor => new BleHeartRateMonitor(addr, d.Name, link),
                _ => throw new ArgumentException($"Tipo de dispositivo no admitido: {d.Kind}"),
            };
        }
        var live = _live.GetOrAdd(id, _ => new());
        sensor.SampleReceived += s => { live[s.Metric] = (s.Value, s.At); Changed?.Invoke(); };
        sensor.StateChanged += _ => Changed?.Invoke();
        _sensors[id] = sensor;
        _ = sensor.ConnectAsync(CancellationToken.None).ContinueWith(_ => { }, TaskScheduler.Default);
    }

    /// <summary>
    /// Reparto automático: el potenciómetro manda potencia y cadencia; el rodillo solo pone la
    /// resistencia (y da potencia únicamente si no hay potenciómetro); la banda, el pulso.
    /// </summary>
    public DeviceRoles PlanRoles()
    {
        var roles = new DeviceRoles();
        ISensor? Of(DeviceKind k) => _sensors.Values.FirstOrDefault(s => s.Kind == k);
        var pm = Of(DeviceKind.PowerMeter);
        var trainer = Of(DeviceKind.SmartTrainer);
        var hr = Of(DeviceKind.HeartRateMonitor);
        var powerSource = pm ?? trainer;
        if (powerSource is not null) { roles.Assign(Role.Power, powerSource.Id); roles.Assign(Role.Cadence, powerSource.Id); }
        if (trainer is not null) roles.Assign(Role.ControllableTrainer, trainer.Id);
        if (hr is not null) roles.Assign(Role.HeartRate, hr.Id);
        return roles;
    }

    public IControllableTrainer? Trainer => _sensors.Values.OfType<IControllableTrainer>().FirstOrDefault();

    /// <summary>Últimos valores de un dispositivo (solo los de menos de 3 s).</summary>
    public Dictionary<string, double> LiveValues(string id)
    {
        var result = new Dictionary<string, double>();
        if (!_live.TryGetValue(id, out var live)) return result;
        var now = DateTimeOffset.Now;
        foreach (var (metric, v) in live)
            if (now - v.At < TimeSpan.FromSeconds(3)) result[char.ToLowerInvariant(metric.ToString()[0]) + metric.ToString()[1..]] = Math.Round(v.Value, 1);
        return result;
    }

    public ISensor? Sensor(string id) => _sensors.GetValueOrDefault(id);

    /// <summary>Por qué un dispositivo no está conectado, en español (o null).</summary>
    public string? ErrorOf(SavedDevice d)
    {
        var sensor = Sensor(IdOf(d));
        if (d.Transport == Transport.Ant)
        {
            if (_ant is null) return "Esta versión no tiene ANT+.";
            if (_ant.Status != AntStatus.Ready) return AntRadio.Message(_ant.Status);
            if (sensor is AntSensor a && a.State != ConnectionState.Connected)
                return a.LastError ?? "Buscando… Despierta el dispositivo (pedalea o humedece la banda).";
            return null;
        }
        if (sensor is null) return Radio != RadioStatus.Ready ? RadioMessage(Radio) : null;
        if (sensor is not BleSensor b) return null;
        return b.LastError is { } err && b.FailedAttempts >= 3
            && _sensors.Values.Any(o => o != sensor && o.Transport == Transport.Ble && o.State == ConnectionState.Connected)
            ? err + " Otro dispositivo sí está conectado: algunos adaptadores Bluetooth baratos solo mantienen una conexión a la vez. Usa ANT+ si puedes."
            : b.LastError;
    }

    public static string DefaultName(DeviceKind k) => k switch
    {
        DeviceKind.SmartTrainer => "Rodillo",
        DeviceKind.PowerMeter => "Potenciómetro",
        DeviceKind.HeartRateMonitor => "Banda de pulso",
        _ => "Sensor",
    };

    public static string RadioMessage(RadioStatus s) => s switch
    {
        RadioStatus.Ready => "Bluetooth listo.",
        RadioStatus.Off => "El Bluetooth está apagado. Actívalo en los ajustes del sistema.",
        RadioStatus.NoAdapter => "Este equipo no tiene adaptador Bluetooth.",
        RadioStatus.Denied => "Falta el permiso de Bluetooth. Presiona «Comprobar de nuevo» y acéptalo; si no aparece la pregunta, dáselo a la app en los ajustes del sistema.",
        RadioStatus.NoLowEnergy => "El adaptador Bluetooth no admite Bluetooth Low Energy (hace falta 4.0 o superior).",
        _ => "No se pudo consultar el estado del Bluetooth.",
    };

    public async ValueTask DisposeAsync()
    {
        _scanStop?.Cancel();
        _radio?.StopScan();
        _ant?.StopSearch();
        await Task.WhenAll(_sensors.Values.Select(s => s.DisconnectAsync()));
        if (_ant is not null) await _ant.DisposeAsync();
    }
}
