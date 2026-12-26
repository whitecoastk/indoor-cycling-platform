using System.Text.Json;
using System.Text.Json.Nodes;
using ICP.Core.Devices;
using ICP.Core.Workouts;
using ICP.Devices.Ant;
using ICP.Devices.Ble;
using ICP.Host.Sync;

namespace ICP.Host;

/// <summary>
/// Puente entre la interfaz y el núcleo. Independiente del transporte: recibe peticiones JSON
/// <c>{id, type, payload}</c>, responde <c>{id, ok, data | error}</c> y emite eventos
/// <c>{event, data}</c> por <see cref="Send"/>. Lo usan la ventana WPF (WebView2) y el
/// servidor de desarrollo (WebSocket).
/// </summary>
public sealed class AppService : IAsyncDisposable
{
    private readonly DataStore _store;
    private readonly WorkoutLibrary _library;
    private Profile _profile;
    private RideRunner? _ride;
    private RideSummary? _lastSummary;
    private WorldSettings _world;
    private string? _rideRoute;
    private readonly DeviceManager _devices;
    private readonly SyncService _sync;
    private readonly RouteLibrary _routes;
    private readonly CancellationTokenSource _life = new();
    private int _devicesDirty;

    public AppService(DataStore store, IBleRadio? radio = null, IAntRadio? ant = null, SyncService? sync = null)
    {
        _store = store;
        store.RecoverRide();
        _profile = store.LoadProfile();
        _world = store.LoadWorld();
        _library = new WorkoutLibrary(store);
        _library.Reload();
        _devices = new DeviceManager(store, radio, ant);
        _devices.Changed += () => Interlocked.Exchange(ref _devicesDirty, 1);
        _routes = new RouteLibrary(store.Root);
        _sync = sync ?? new SyncService(store);
        _sync.Changed += () => Interlocked.Exchange(ref _syncDirty, 1);
        _sync.ResumePending();
        _ = PushChangesAsync(_life.Token);
    }

    private int _syncDirty;

    /// <summary>Hay una actividad en curso.</summary>
    public bool Riding => _ride is not null;

    /// <summary>Avisa a la interfaz de cambios en los dispositivos y en las subidas, como mucho dos veces por segundo.</summary>
    private async Task PushChangesAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(500));
        try
        {
            while (await timer.WaitForNextTickAsync(ct))
                try
                {
                    if (Interlocked.Exchange(ref _devicesDirty, 0) == 1) Emit(new { @event = "devices.changed", data = DevicesState() });
                    if (Interlocked.Exchange(ref _syncDirty, 0) == 1) Emit(new { @event = "sync.changed", data = SyncState() });
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { _syncDirty = 1; } // historial ocupado: a la próxima
        }
        catch (OperationCanceledException) { }
    }

    private object SyncState() => _sync.Status(_store.LoadHistory().Take(50).Select(h => h.Id));

    /// <summary>La app real: Bluetooth de Windows y la llave ANT+ por libusb-win32, con la clave guardada en el PC.</summary>
    public static AppService ForThisPc(DataStore store, IBleRadio ble) =>
        new(store, ble, new AntRadio(() => new LibUsb0Stick(), store.LoadAntKey));

    /// <summary>Comprueba el Bluetooth y conecta los dispositivos guardados.</summary>
    public Task StartAsync() => _devices.StartAsync();

    /// <summary>Canal de salida (respuestas y eventos). Lo conecta el anfitrión.</summary>
    public event Action<string>? Send;

    /// <summary>Peticiones que solo el anfitrión sabe atender (p. ej. pantalla completa).</summary>
    public Func<string, JsonNode?, object?>? HostCommand { get; set; }

    public async Task HandleAsync(string message)
    {
        JsonNode? id = null;
        try
        {
            var req = JsonNode.Parse(message) ?? throw new FormatException("Mensaje vacío.");
            id = req["id"]?.DeepClone();
            string type = req["type"]?.GetValue<string>() ?? throw new FormatException("Falta «type».");
            object? data = await DispatchAsync(type, req["payload"]);
            Emit(new { id, ok = true, data });
        }
        catch (Exception ex) // cualquiera: sin capturar cerraría la app en mitad de una actividad
        {
            Emit(new { id, ok = false, error = ex.Message });
        }
    }

    private async Task<object?> DispatchAsync(string type, JsonNode? p)
    {
        switch (type)
        {
            case "state.get":
                return State();

            case "profile.save":
            {
                var profile = p.Deserialize<Profile>(DataStore.Json) ?? throw new ArgumentException("Perfil vacío.");
                if (profile.Validate() is { } err) throw new ArgumentException(err);
                if (_ride is not null && profile.FtpW != _profile.FtpW)
                    throw new InvalidOperationException("No se puede cambiar el FTP durante una actividad.");
                _profile = profile;
                _store.SaveProfile(profile);
                return State();
            }

            case "world.save":
            {
                var avatar = p?["avatar"] is { } a ? a.Deserialize<Avatar>(DataStore.Json) : _world.Avatar;
                if (avatar?.Validate() is { } err) throw new ArgumentException(err);
                string? routeId = p?["routeId"]?.GetValue<string>() ?? _world.RouteId;
                if (routeId is not null && !WorldSettings.IsRouteId(routeId)) throw new ArgumentException("Mapa no válido.");
                _world = new WorldSettings(avatar, routeId);
                _store.SaveWorld(_world);
                return State();
            }

            case "workouts.importZwift":
            {
                int n = _library.ImportFromZwift();
                return new { imported = n, state = State() };
            }

            case "workouts.get":
            {
                string id = p?["id"]?.GetValue<string>() ?? throw new ArgumentException("Falta el entrenamiento.");
                var w = _library.Get(id) ?? throw new ArgumentException("Entrenamiento no encontrado.");
                return new { id, source = _library.SourceOf(id), workout = w };
            }
            case "workouts.preview":
            {
                var w = ReadWorkout(p);
                return new { error = WorkoutLibrary.Validate(w), info = WorkoutLibrary.ToDto("preview", w, "user", _profile.FtpW) };
            }
            case "workouts.save":
            {
                string newId = _library.Save(p?["id"]?.GetValue<string>(), ReadWorkout(p));
                return new { id = newId, state = State() };
            }
            case "workouts.delete":
                _library.Delete(p?["id"]?.GetValue<string>() ?? throw new ArgumentException("Falta el entrenamiento."));
                return State();

            case "ride.start":
            {
                if (_ride is not null) throw new InvalidOperationException("Ya hay una actividad en curso.");
                string? workoutId = p?["workoutId"]?.GetValue<string>();
                var workout = workoutId is null ? null
                    : _library.Get(workoutId) ?? throw new ArgumentException("Entrenamiento no encontrado.");
                double scale = p?["timeScale"]?.GetValue<double>() ?? 1;
                bool simulated = p?["simulated"]?.GetValue<bool>() ?? false;
                string? routeId = p?["routeId"]?.GetValue<string>();
                if (routeId is not null && !WorldSettings.IsRouteId(routeId)) throw new ArgumentException("Mapa no válido.");
                _lastSummary = null;
                if (!simulated && _devices.HasDevices && !_devices.Sensors.Any(s => s.State == ConnectionState.Connected))
                    throw new InvalidOperationException("Ninguno de tus dispositivos está conectado todavía. Despiértalos y espera a que aparezcan como «Conectado» en Dispositivos.");
                var sources = simulated || !_devices.HasDevices
                    ? RideSources.Simulated(_profile)
                    : new RideSources(_devices.Sensors.ToList(), _devices.PlanRoles(), _devices.Trainer, null);
                _ride = new RideRunner(_profile, _store, workoutId, workout, sources, scale);
                _ride.Ticked += t => Emit(new { @event = "ride.tick", data = t });
                _ride.Start();
                _rideRoute = routeId;
                if (routeId is not null && routeId != _world.RouteId)
                {
                    _world = _world with { RouteId = routeId };
                    _store.SaveWorld(_world);
                }
                return State();
            }

            case "devices.radio": await _devices.RefreshRadioAsync(); return DevicesState();
            case "devices.scan":
                if (p?["on"]?.GetValue<bool>() ?? true) _devices.StartScan(); else _devices.StopScan();
                return DevicesState();
            case "devices.add":
            {
                string address = p?["address"]?.GetValue<string>() ?? throw new ArgumentException("Falta la dirección.");
                var kind = Enum.Parse<DeviceKind>(p?["kind"]?.GetValue<string>() ?? throw new ArgumentException("Falta el tipo."), ignoreCase: true);
                if (_ride is not null) throw new InvalidOperationException("Termina la actividad antes de cambiar los dispositivos.");
                var transport = Enum.Parse<Transport>(p?["transport"]?.GetValue<string>() ?? "ble", ignoreCase: true);
                _devices.Add(address, kind, p?["name"]?.GetValue<string>(), transport);
                return DevicesState();
            }
            case "devices.antKey":
                _store.SaveAntKey(p?["key"]?.GetValue<string>() ?? throw new ArgumentException("Falta la clave."));
                _devices.AntKeyChanged();
                return DevicesState();
            case "devices.remove":
                if (_ride is not null) throw new InvalidOperationException("Termina la actividad antes de cambiar los dispositivos.");
                await _devices.RemoveAsync(p?["id"]?.GetValue<string>() ?? throw new ArgumentException("Falta el dispositivo."));
                return DevicesState();

            case "ride.series": return await Ride().SeriesAsync();
            case "ride.pause": await Ride().PauseAsync(); return null;
            case "ride.resume": await Ride().ResumeAsync(); return null;
            case "ride.lap": await Ride().LapAsync(); return null;
            case "ride.grade": await Ride().SetGradeAsync(p?["grade"]?.GetValue<double>() ?? 0); return null;
            case "ride.draft": await Ride().SetDraftAsync(p?["factor"]?.GetValue<double>() ?? 1); return null;
            case "bench.save":
            {
                // Resultado de la prueba de rendimiento del mundo 3D (no es una actividad).
                if (p is not JsonObject) throw new ArgumentException("Resultado de la prueba vacío.");
                string dir = Path.Combine(_store.Root, "pruebas");
                Directory.CreateDirectory(dir);
                string path = Path.Combine(dir, $"rendimiento-{DateTime.Now:yyyyMMdd-HHmmss}.json");
                await File.WriteAllTextAsync(path, p.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
                return new { path };
            }
            case "routes.list": return _routes.All().Select(RouteDto);
            case "routes.get":
                return RouteDto(_routes.Get(Str(p, "id") ?? "") ?? throw new ArgumentException("No existe esa ruta (¿se borró?)."));
            case "routes.import":
            {
                string file = Str(p, "fileName") ?? "";
                byte[] bytes;
                try { bytes = Convert.FromBase64String(Str(p, "data") ?? ""); }
                catch (FormatException) { throw new ArgumentException("El archivo no llegó bien; vuelve a elegirlo."); }
                return RouteDto(_routes.Import(bytes, file, Str(p, "name"), Str(p, "theme")));
            }
            case "routes.update": return RouteDto(_routes.Update(Str(p, "id") ?? "", Str(p, "name"), Str(p, "theme")));
            case "routes.osm.get": return _routes.GetOsm(Str(p, "id") ?? "");
            case "routes.osm.fetch":
            {
                string id = Str(p, "id") ?? "";
                var route = _routes.Get(id) ?? throw new ArgumentException("No existe esa ruta (¿se borró?).");
                var scenery = await OsmBuildings.FetchAsync(OsmHttp, route);
                _routes.SaveOsm(id, scenery);
                return scenery;
            }
            case "routes.osm.delete": _routes.DeleteOsm(Str(p, "id") ?? ""); return null;
            case "routes.delete":
            {
                string id = Str(p, "id") ?? "";
                _routes.Delete(id);
                if (_world.RouteId == id) { _world = _world with { RouteId = null }; _store.SaveWorld(_world); }
                return null;
            }
            case "sync.get": return SyncState();
            case "sync.intervals.save":
            {
                string name = await _sync.SaveIntervalsAsync(Str(p, "athleteId") ?? "", Str(p, "apiKey"), p?["auto"]?.GetValue<bool>() ?? true);
                return new { athlete = name, sync = SyncState() };
            }
            case "sync.intervals.remove": _sync.RemoveIntervals(); return SyncState();
            case "sync.strava.save":
                _sync.SaveStravaApp(Str(p, "clientId") ?? "", Str(p, "clientSecret"), p?["auto"]?.GetValue<bool>() ?? true);
                return SyncState();
            case "sync.strava.connect":
            {
                string who = await _sync.ConnectStravaAsync();
                return new { athlete = who, sync = SyncState() };
            }
            case "sync.strava.disconnect": await _sync.DisconnectStravaAsync(); return SyncState();
            case "sync.strava.remove": await _sync.RemoveStravaAsync(); return SyncState();
            case "sync.options":
                _sync.SetOptions(p?["intervalsAuto"]?.GetValue<bool>(), p?["stravaAuto"]?.GetValue<bool>(), p?["uploadSimulated"]?.GetValue<bool>());
                return SyncState();
            case "sync.upload":
                _sync.Upload(Str(p, "activityId") ?? "", Str(p, "target") ?? "");
                return SyncState();
            case "sync.strava.manual": _sync.OpenStravaManual(Activity(p)); return null;
            case "activity.share": _sync.Reveal(Activity(p)); return null;
            case "sim.rider":
                await Ride().SetSimRiderAsync(p?["cadence"]?.GetValue<double>(), p?["freePower"]?.GetValue<double>());
                return null;

            case "ride.finish":
            {
                var r = Ride();
                _lastSummary = await r.FinishAsync();
                await r.DisposeAsync();
                _ride = null;
                _sync.OnActivitySaved(_lastSummary.Entry); // en segundo plano: no retrasa el resumen
                return new { summary = _lastSummary, state = State() };
            }

            case "ride.discard":
            {
                var r = Ride();
                await r.DiscardAsync();
                _ride = null;
                return State();
            }

            default:
                if (HostCommand?.Invoke(type, p) is { } hostResult) return hostResult;
                throw new ArgumentException($"Petición desconocida: {type}");
        }
    }

    private static Workout ReadWorkout(JsonNode? p) =>
        p?["workout"].Deserialize<Workout>(DataStore.Json) ?? throw new ArgumentException("Falta el entrenamiento.");

    private HistoryEntry Activity(JsonNode? p) =>
        _store.LoadHistory().FirstOrDefault(h => h.Id == Str(p, "activityId")) ?? throw new ArgumentException("No existe esa actividad.");

    private RideRunner Ride() => _ride ?? throw new InvalidOperationException("No hay ninguna actividad en curso.");

    private object State() => new
    {
        profile = _profile,
        hasProfile = _store.HasProfile,
        zones = _profile.Zones,
        dataDir = _store.Root,
        workouts = _library.List(_profile.FtpW),
        workoutErrors = _library.Errors,
        zwiftWorkoutsAvailable = Directory.Exists(WorkoutLibrary.ZwiftWorkoutsDir),
        history = _store.LoadHistory().Take(50),
        devices = DeviceList(),
        ble = Ble(),
        ant = Ant(),
        transports = Transports(),
        rideSource = RideSource,
        ride = _ride is null ? null : new { workoutId = _ride.WorkoutId, routeId = _rideRoute, last = _ride.Last },
        world = new { avatar = _world.Look, routeId = _world.RouteId },
        lastSummary = _lastSummary,
        sync = SyncState(),
    };

    private static string? Str(JsonNode? p, string name) => p?[name]?.GetValue<string>();

    /// <summary>Lo que la interfaz necesita de una ruta importada (sin el origen geográfico).</summary>
    private object RouteDto(ImportedRoute r) => new { info = r.Info, points = r.Points, osm = _routes.HasOsm(r.Info.Id) };
    private static readonly HttpClient OsmHttp = new() { Timeout = TimeSpan.FromSeconds(300) };

    private object DevicesState() => new
    {
        devices = DeviceList(),
        ble = Ble(),
        ant = Ant(),
        transports = Transports(),
        rideSource = RideSource,
    };

    /// <summary>Con una actividad en curso, lo que usa; si no, lo que usará la próxima.</summary>
    private string RideSource => (_ride is { } r ? !r.IsSimulated : _devices.HasDevices) ? "real" : "sim";

    private object Ant() => new
    {
        available = _devices.HasAnt,
        status = _devices.Ant.ToString().ToLowerInvariant(),
        message = AntRadio.Message(_devices.Ant),
        hasKey = _store.HasAntKey,
    };

    private object Ble() => new
    {
        radio = _devices.Radio.ToString().ToLowerInvariant(),
        message = DeviceManager.RadioMessage(_devices.Radio),
        scanning = _devices.Scanning,
        heard = _devices.Heard,
        found = _devices.Found(),
    };

    private IEnumerable<object> Transports()
    {
        if (_devices.HasAnt) yield return new
        {
            id = "ant", name = "ANT+",
            status = _devices.Ant == AntStatus.Ready ? "ready" : _devices.Ant == AntStatus.Starting ? "pending" : "unavailable",
            note = _devices.Ant == AntStatus.Ready
                ? "Transporte principal: rodillo por FE-C, potenciómetro y banda a la vez."
                : AntRadio.Message(_devices.Ant),
        };
        yield return new
        {
            id = "ble", name = "Bluetooth (BLE)",
            status = _devices.Radio == RadioStatus.Ready ? "ready" : "unavailable",
            note = _devices.Radio != RadioStatus.Ready ? DeviceManager.RadioMessage(_devices.Radio)
                : _devices.Ant == AntStatus.Ready ? "Reserva: rodillo por FE-C sobre BLE, potenciómetro por Cycling Power y banda por Heart Rate."
                : "Rodillo por FE-C sobre BLE, potenciómetro por Cycling Power y banda por Heart Rate.",
        };
        yield return new { id = "sim", name = "Banco simulado", status = "ready", note = "Rodillo, potenciómetro y banda virtuales. Todo dato sale marcado como SIMULADO." };
    }

    private static readonly Dictionary<DeviceKind, string[]> ProvidesText = new()
    {
        [DeviceKind.SmartTrainer] = ["Potencia", "Cadencia", "Control ERG/SIM"],
        [DeviceKind.PowerMeter] = ["Potencia", "Cadencia", "Balance"],
        [DeviceKind.HeartRateMonitor] = ["Frecuencia cardiaca"],
    };

    private static string[] RolesOf(DeviceRoles? roles, string id) =>
        roles is null ? [] : roles.All.Where(kv => kv.Value == id).Select(kv => kv.Key.ToString()).ToArray();

    private object[] DeviceList()
    {
        if (RideSource == "real")
        {
            var roles = _ride?.Roles ?? _devices.PlanRoles();
            return _devices.Saved.Select(d =>
            {
                string id = DeviceManager.IdOf(d);
                var sensor = _devices.Sensor(id);
                return (object)new
                {
                    id, name = d.Name, kind = d.Kind.ToString(), transport = d.Transport == Transport.Ant ? "ant" : "ble", address = d.Address,
                    provides = ProvidesText.GetValueOrDefault(d.Kind, []),
                    state = sensor?.State.ToString() ?? "Disconnected",
                    roles = RolesOf(roles, id),
                    live = _devices.LiveValues(id),
                    quality = sensor is null ? 0 : Math.Round(sensor.Quality.ReceivedRatio, 2),
                    error = _devices.ErrorOf(d),
                };
            }).ToArray();
        }
        var simRoles = _ride?.Roles;
        var sensors = _ride?.Sensors.ToList();
        object Dev(string id, string name, DeviceKind kind) => new
        {
            id, name, kind = kind.ToString(), transport = "simulated", provides = ProvidesText[kind],
            state = sensors?.FirstOrDefault(s => s.Id == id)?.State.ToString() ?? "Idle",
            roles = RolesOf(simRoles, id),
        };
        return
        [
            Dev("sim:trainer", "Rodillo simulado", DeviceKind.SmartTrainer),
            Dev("sim:power", "Potenciómetro simulado", DeviceKind.PowerMeter),
            Dev("sim:hr", "Banda simulada", DeviceKind.HeartRateMonitor),
        ];
    }

    private void Emit(object o) => Send?.Invoke(JsonSerializer.Serialize(o, DataStore.Json));

    public async ValueTask DisposeAsync()
    {
        _life.Cancel();
        if (_ride is { } ride)
        {
            // Cerrar la app a media actividad la guarda, como si se hubiera terminado.
            try { await ride.FinishAsync(); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidOperationException) { } // nada grabado, o queda la última copia
            await ride.DisposeAsync();
            _ride = null;
        }
        await _sync.DisposeAsync();
        await _devices.DisposeAsync();
    }
}
