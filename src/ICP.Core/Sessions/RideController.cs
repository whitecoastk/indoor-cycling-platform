using ICP.Core.Devices;
using ICP.Core.Metrics;
using ICP.Core.Simulation;
using ICP.Core.Training;
using ICP.Core.Workouts;

namespace ICP.Core.Sessions;

public enum RideMode { Erg, Sim, FreeResistance }

/// <summary>Estado que la interfaz muestra cada segundo.</summary>
public sealed record RideStatus(
    SessionState State, MetricsSnapshot Metrics, WorkoutPosition? Workout, ErgDecision Erg,
    double? CommandedWatts, double GradePercent, bool ContainsSimulatedData, string? Notice);

/// <summary>
/// Orquesta un segundo de entrenamiento: lee las fuentes asignadas, consulta el entrenamiento,
/// decide el comando para el rodillo (ERG con power match, SIM o libre), avanza la física
/// y graba el segundo en la sesión. No depende de ningún transporte concreto.
/// </summary>
public sealed class RideController
{
    private readonly DeviceRoles _roles;
    private readonly LiveValues _live;
    private readonly WorkoutEngine? _workout;
    private readonly ErgController _erg = new();
    private readonly BikePhysics _physics;
    private double? _lastCommand;
    private double? _lastGrade;
    private double _lastDraft = 1;

    public RideController(DeviceRoles roles, ActivitySession session, IControllableTrainer? trainer,
        Workout? workout = null, RideMode mode = RideMode.Erg, BikePhysics? physics = null)
    {
        _roles = roles;
        _live = new LiveValues(roles);
        Session = session;
        Trainer = trainer;
        _workout = workout is null ? null : new WorkoutEngine(workout);
        Mode = mode;
        _physics = physics ?? new BikePhysics();
        if (workout is not null) session.WorkoutName = workout.Name;
    }

    public ActivitySession Session { get; }
    public IControllableTrainer? Trainer { get; }
    public RideMode Mode { get; set; }
    public double Difficulty { get; set; } = 0.5;
    public ErgController Erg => _erg;
    public BikePhysics Physics => _physics;
    public LiveValues Live => _live;

    /// <summary>Pendiente actual del recorrido (la fija el recorrido o el usuario en modo SIM).</summary>
    public double RouteGradePercent { get; set; }

    /// <summary>
    /// Rebufo actual (multiplicador del CdA, 1 = sin rebufo). Acelera la velocidad virtual en
    /// cualquier modo y, en SIM, se manda al rodillo en la página 50 para que se note en las piernas.
    /// </summary>
    public double DraftFactor { get => _physics.DraftFactor; set => _physics.DraftFactor = value; }

    public event Action<RideStatus>? Updated;

    /// <summary>Conecta los eventos de un sensor a los valores en vivo.</summary>
    public void Attach(ISensor sensor) => sensor.SampleReceived += _live.Push;

    /// <summary>Deja de escuchar un sensor (los reales siguen conectados después de la actividad).</summary>
    public void Detach(ISensor sensor) => sensor.SampleReceived -= _live.Push;

    public async Task<RideStatus> TickAsync(DateTimeOffset now, CancellationToken ct = default)
    {
        double? power = _live.Get(Metric.Power, now);
        double? cadence = _live.Get(Metric.Cadence, now);
        double? hr = _live.Get(Metric.HeartRate, now);
        double? balance = _live.Get(Metric.PedalBalance, now);
        if (_live.AnySimulated) Session.ContainsSimulatedData = true;

        var m = Session.Metrics.Snapshot();
        WorkoutPosition? pos = _workout?.PositionAt(Session.Metrics.RecordedSeconds, Session.Metrics.Ftp);
        double? target = Mode == RideMode.Erg ? pos?.TargetWatts : null;

        bool sourceIsTrainer = Trainer is not null && _roles[Role.Power] == Trainer.Id;
        var decision = _erg.Tick(target, m.Power10s ?? power, cadence, sourceIsTrainer);

        double grade = Mode == RideMode.Erg ? 0 : RouteGradePercent;
        double? commanded = null;
        if (Trainer is not null && Session.State == SessionState.Recording)
        {
            if (decision.Mode == ErgMode.Erg && decision.CommandWatts is { } w)
            {
                commanded = w;
                if (_lastCommand != w) { await Trainer.SetTargetPowerAsync(w, ct); _lastCommand = w; _lastGrade = null; }
            }
            else
            {
                // SIM (o ERG suspendido): la pendiente se envía al rodillo escalada por la dificultad.
                double g = BikePhysics.TrainerGrade(grade, Difficulty);
                double d = Math.Round(DraftFactor, 2);
                if (_lastGrade != g || _lastDraft != d)
                {
                    await Trainer.SetSimulationAsync(new SimParams(g, Drafting: d), ct);
                    _lastGrade = g; _lastDraft = d; _lastCommand = null;
                }
            }
        }

        if (Session.State == SessionState.Recording) _physics.Step(power ?? 0, grade, 1);
        Session.Tick(new SessionTick(now, power, cadence, hr, _physics.SpeedMps, _physics.DistanceM,
            AltitudeM: null, GradePercent: Mode == RideMode.Erg ? null : grade, TargetPower: target,
            BalancePercent: balance is { } b ? (byte)Math.Round(b) : null,
            LapLabel: pos is null ? null : $"{pos.StepIndex + 1}. {pos.Step.Label ?? pos.Step.Kind.ToString()}",
            LapKind: pos?.Step.Kind));

        var status = new RideStatus(Session.State, Session.Metrics.Snapshot(), pos, decision, commanded, grade,
            Session.ContainsSimulatedData, decision.Notice);
        Updated?.Invoke(status);
        return status;
    }

    public bool WorkoutFinished => _workout is not null && Session.Metrics.RecordedSeconds >= _workout.TotalSeconds;
}
