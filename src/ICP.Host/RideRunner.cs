using ICP.Core.Devices;
using ICP.Core.Sessions;
using ICP.Core.Simulation;
using ICP.Core.Training;
using ICP.Core.Workouts;
using ICP.Devices.Simulated;
using ICP.Fit;

namespace ICP.Host;

public sealed record StepInfo(int Index, string Kind, string Label, double Duration, double Into, double Remaining, double? TargetW);
public sealed record NextStepInfo(string Kind, string Label, double Duration, double? TargetW);

/// <summary>Lo que la interfaz recibe cada segundo durante una actividad.</summary>
public sealed record RideTick(
    string State, int Elapsed, bool Simulated,
    double? Power, double? Power3s, double? Wkg, double? Target, double? DeltaPercent,
    double? HeartRate, int? HrZone, double? Cadence,
    double SpeedKmh, double DistanceKm, double? AvgPower, double? NormalizedPower, double? IntensityFactor, double? Tss,
    double Kj, double Kcal, double? AvgHeartRate,
    StepInfo? Step, NextStepInfo? Next, int? WorkoutElapsed, int? WorkoutTotal, bool WorkoutDone,
    string ErgMode, double? Commanded, double Correction, double Grade, string? Notice, double Draft = 1);

public sealed record RideSummary(HistoryEntry Entry, IReadOnlyList<string> FitProblems, int Laps);

/// <summary>
/// De dónde salen los datos de una actividad: los dispositivos reales del PC o el banco simulado
/// (<see cref="Rig"/> no nulo). Nunca se mezclan.
/// </summary>
public sealed record RideSources(IReadOnlyList<ISensor> Sensors, DeviceRoles Roles, IControllableTrainer? Trainer, SimulatedRig? Rig)
{
    public static RideSources Simulated(Profile profile)
    {
        var rig = new SimulatedRig(seed: Environment.TickCount) { RiderFreePower = profile.FtpW * 0.65 };
        var roles = new DeviceRoles();
        roles.Assign(Role.Power, rig.PowerMeter.Id);
        roles.Assign(Role.Cadence, rig.PowerMeter.Id);
        roles.Assign(Role.HeartRate, rig.HeartRate.Id);
        roles.Assign(Role.ControllableTrainer, rig.Trainer.Id);
        return new RideSources([rig.Trainer, rig.PowerMeter, rig.HeartRate], roles, rig.Trainer, rig);
    }
}

/// <summary>
/// Ejecuta una actividad en segundo plano a 1 Hz (o más rápido con el banco simulado, para pruebas):
/// fuentes → <see cref="RideController"/> → sesión → FIT al terminar. Con dispositivos reales
/// el reloj es el de verdad y la velocidad de simulación se ignora.
/// </summary>
public sealed class RideRunner : IAsyncDisposable
{
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly CancellationTokenSource _cts = new();
    private readonly Profile _profile;
    private readonly DataStore _store;
    private readonly RideSources _src;
    private readonly SimulatedRig? _rig;
    private readonly RideController _ride;
    private string? _pendingNotice;
    private readonly double _timeScale;
    private DateTimeOffset _now;
    private Task? _loop;
    private bool _workoutDoneAnnounced;

    public RideRunner(Profile profile, DataStore store, string? workoutId, Workout? workout, RideSources sources, double timeScale = 1)
    {
        _profile = profile;
        _store = store;
        _src = sources;
        _rig = sources.Rig;
        WorkoutId = workoutId;
        _timeScale = _rig is null ? 1 : Math.Clamp(timeScale, 1, 60);
        var roles = sources.Roles;
        Roles = roles;

        var session = new ActivitySession(profile.FtpW);
        var physics = new BikePhysics { TotalMassKg = profile.WeightKg + profile.BikeWeightKg };
        _ride = new RideController(roles, session, sources.Trainer, workout,
            workout is null ? RideMode.Sim : RideMode.Erg, physics);
        if (workout is null) session.WorkoutName = "Paseo libre";
        foreach (var s in sources.Sensors)
        {
            if (_rig is not null) s.ConnectAsync(default).Wait(); // los reales ya los mantiene conectados DeviceManager
            _ride.Attach(s);
            Action<ConnectionState> h = st => OnSensorState(s, st);
            _stateHandlers[s] = h;
            s.StateChanged += h;
            session.AddDevice(new DeviceDescriptor(s.Id, s.Name, s.Kind, s.Transport));
        }
    }

    private readonly Dictionary<ISensor, Action<ConnectionState>> _stateHandlers = new();

    private void OnSensorState(ISensor sensor, ConnectionState st)
    {
        string who = sensor.Kind switch
        {
            DeviceKind.SmartTrainer => "Rodillo",
            DeviceKind.PowerMeter => "Potenciómetro",
            DeviceKind.HeartRateMonitor => "Banda de pulso",
            _ => "Sensor",
        };
        _pendingNotice = st switch
        {
            ConnectionState.Lost => $"{who}: señal perdida, reconectando…",
            ConnectionState.Connected => $"{who}: señal recuperada",
            _ => _pendingNotice,
        };
    }

    public string? WorkoutId { get; }
    public DeviceRoles Roles { get; }
    public IEnumerable<ISensor> Sensors => _src.Sensors;
    public bool IsSimulated => _rig is not null;
    public RideTick? Last { get; private set; }
    public SessionState State => _ride.Session.State;

    public event Action<RideTick>? Ticked;

    public void Start()
    {
        _now = DateTimeOffset.Now;
        _ride.Session.Start(_now);
        _src.Trainer?.SetRiderAsync(_profile.WeightKg, _profile.BikeWeightKg, default);
        _loop = Task.Run(LoopAsync);
    }

    private async Task LoopAsync()
    {
        var period = TimeSpan.FromMilliseconds(1000 / _timeScale);
        using var timer = new PeriodicTimer(period);
        try
        {
            while (await timer.WaitForNextTickAsync(_cts.Token))
            {
                try { await StepAsync(); }
                // Un fallo suelto (disco lleno al hacer la copia, la interfaz…) no para la grabación.
                catch (Exception ex) when (ex is not OperationCanceledException) { _pendingNotice = ex.Message; }
            }
        }
        catch (OperationCanceledException) { }
    }

    private async Task StepAsync()
    {
        RideTick tick;
        ActivityData? copy = null;
        await _gate.WaitAsync(_cts.Token);
        try
        {
            if (_ride.Session.State == SessionState.Finished) return;
            if (_rig is not null)
            {
                _now = _now.AddSeconds(1);
                _rig.Advance(_now);
            }
            else _now = DateTimeOffset.Now;
            var st = await _ride.TickAsync(_now, _cts.Token);
            tick = Build(st);
            Last = tick;
            if (tick.Elapsed >= _backedUpAt + BackupSeconds)
            {
                _backedUpAt = tick.Elapsed;
                copy = _ride.Session.Snapshot(_now);
            }
        }
        finally { _gate.Release(); }
        Ticked?.Invoke(tick);
        if (copy is not null)
        {
            _backup = Save(copy).Entry;
            _store.SaveRideBackup(_backup);
        }
    }

    /// <summary>
    /// Cada minuto grabado se guarda una copia completa de la actividad: si la app muere (corte de luz,
    /// el teléfono la cierra…) se recupera al volver a abrir y se pierde, como mucho, ese minuto.
    /// </summary>
    private const int BackupSeconds = 60;
    private int _backedUpAt;
    private HistoryEntry? _backup;

    private RideTick Build(RideStatus st)
    {
        var m = st.Metrics;
        var pos = st.Workout;
        bool done = pos is { Finished: true };
        string? notice = st.Notice ?? Interlocked.Exchange(ref _pendingNotice, null);
        if (done && !_workoutDoneAnnounced)
        {
            _workoutDoneAnnounced = true;
            notice = "Entrenamiento completado: sigue rodando libre o termina cuando quieras";
        }
        double? target = done ? null : pos?.TargetWatts;
        double? p3 = m.Power3s;
        int? zone = null;
        if (m.HeartRate is { } hr)
        {
            zone = 1;
            foreach (int bound in _profile.Zones) if (hr > bound) zone++;
        }
        StepInfo? step = pos is null || done ? null : new StepInfo(pos.StepIndex, pos.Step.Kind.ToString().ToLowerInvariant(),
            pos.Step.Label ?? KindName(pos.Step.Kind), pos.Step.DurationSeconds, pos.SecondsIntoStep, pos.SecondsRemainingInStep, pos.TargetWatts);
        NextStepInfo? next = pos?.NextStep is { } n && !done
            ? new NextStepInfo(n.Kind.ToString().ToLowerInvariant(), n.Label ?? KindName(n.Kind), n.DurationSeconds, pos.NextTargetWatts)
            : null;
        return new RideTick(
            st.State.ToString().ToLowerInvariant(), m.RecordedSeconds, st.ContainsSimulatedData,
            m.Power, p3, p3 is { } p ? p / _profile.WeightKg : null, target,
            p3 is { } pp && target is > 0 ? (pp - target.Value) / target.Value * 100 : null,
            m.HeartRate, zone, m.Cadence,
            m.SpeedMps * 3.6, m.DistanceM / 1000, m.AvgPower, m.NormalizedPower, m.IntensityFactor, m.Tss,
            m.WorkKj, m.Kcal, m.AvgHeartRate,
            step, next, _ride.Workout is { } w ? Math.Min(m.RecordedSeconds, w.TotalSeconds) : null, _ride.Workout?.TotalSeconds, done,
            st.Erg.Mode.ToString().ToLowerInvariant(), st.CommandedWatts, _ride.Erg.Correction, st.GradePercent, notice, _ride.DraftFactor);
    }

    public static string KindName(StepKind k) => k switch
    {
        StepKind.Warmup => "Calentamiento",
        StepKind.Interval => "Intervalo",
        StepKind.Recovery => "Recuperación",
        StepKind.Cooldown => "Vuelta a la calma",
        StepKind.Steady => "Bloque",
        _ => "Libre",
    };

    private async Task WithGate(Action a)
    {
        await _gate.WaitAsync();
        try { a(); } finally { _gate.Release(); }
    }

    /// <summary>Serie grabada (segundo, potencia, objetivo) para redibujar la gráfica al volver a la pantalla.</summary>
    public async Task<object[]> SeriesAsync()
    {
        await _gate.WaitAsync();
        try { return _ride.Session.Records.Select((r, i) => (object)new { t = i + 1, p = r.Power, target = r.TargetPower }).ToArray(); }
        finally { _gate.Release(); }
    }

    public Task PauseAsync() => WithGate(() => { if (State == SessionState.Recording) _ride.Session.Pause(_now); });
    public Task ResumeAsync() => WithGate(() => { if (State == SessionState.Paused) _ride.Session.Resume(_now); });
    public Task LapAsync() => WithGate(() => { if (State == SessionState.Recording) _ride.Session.Lap(_now); });
    public Task SetGradeAsync(double grade) => WithGate(() => _ride.RouteGradePercent = Math.Clamp(grade, -10, 20));
    public Task SetDraftAsync(double factor) => WithGate(() => _ride.DraftFactor = factor);

    /// <summary>Solo en simulación: cambia lo que hace el ciclista virtual (para probar avisos y autopausa).</summary>
    public Task SetSimRiderAsync(double? cadence, double? freePower) => WithGate(() =>
    {
        if (_rig is null) throw new InvalidOperationException("Solo con el banco simulado.");
        if (cadence is { } c) _rig.RiderCadence = Math.Clamp(c, 0, 140);
        if (freePower is { } f) _rig.RiderFreePower = Math.Clamp(f, 0, 1500);
    });

    private ActivityData? _finished; // si guardar falla (disco lleno, archivo ocupado), se puede volver a intentar

    public async Task<RideSummary> FinishAsync()
    {
        await _gate.WaitAsync();
        try
        {
            if (_ride.Session.Records.Count == 0) throw new InvalidOperationException("Todavía no hay nada grabado. Si no quieres seguir, descarta la actividad.");
            _finished ??= _ride.Session.Finish(_now.AddSeconds(1));
        }
        finally { _gate.Release(); }
        await StopAsync(); // también espera a que acabe la copia en curso: escribe el mismo archivo
        var summary = Save(_finished);
        _store.AddHistory(summary.Entry);
        _store.DeleteRideBackup();
        return summary;
    }

    private RideSummary Save(ActivityData data)
    {
        string id = data.StartTime.ToLocalTime().ToString("yyyyMMdd-HHmmss");
        string fit = Path.Combine(_store.ActivitiesDir, $"{id}{(data.ContainsSimulatedData ? "-SIMULADO" : "")}.fit");
        FitActivityWriter.WriteFile(data, fit);
        var check = FitValidator.Check(fit);
        var s = data.Summary;
        var entry = new HistoryEntry(id, data.WorkoutName ?? "Actividad", data.StartTime, (int)data.TimerSeconds, s.DistanceM,
            s.AvgPower, s.NormalizedPower, s.Tss, s.AvgHeartRate, s.Kcal, fit, data.ContainsSimulatedData, check.IsValid);
        return new RideSummary(entry, check.Problems, data.Laps.Count);
    }

    /// <summary>Descarta la actividad sin guardar nada.</summary>
    public async Task DiscardAsync()
    {
        await StopAsync();
        if (_backup is not null) File.Delete(_backup.FitPath);
        _store.DeleteRideBackup();
    }

    private bool _released;

    /// <summary>Para el bucle, suelta los sensores (siguen conectados para la próxima vez) y deja el rodillo en llano.</summary>
    private async Task StopAsync()
    {
        _cts.Cancel();
        if (_loop is not null) await _loop;
        if (_released) return;
        _released = true;
        foreach (var s in _src.Sensors)
        {
            _ride.Detach(s);
            if (_stateHandlers.TryGetValue(s, out var h)) s.StateChanged -= h;
        }
        if (_src.Trainer is { } t) try { await t.SetSimulationAsync(new SimParams(0), default); } catch (Exception) { }
    }

    public async ValueTask DisposeAsync() => await StopAsync();
}
