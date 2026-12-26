using ICP.Core.Devices;
using ICP.Core.Metrics;
using ICP.Core.Workouts;

namespace ICP.Core.Sessions;

public enum SessionState { Ready, Recording, Paused, Finished }

/// <summary>Un registro de 1 Hz, tal como se guardará en el FIT.</summary>
public sealed record RecordPoint(
    DateTimeOffset Time, double? Power, double? Cadence, double? HeartRate, double SpeedMps, double DistanceM,
    double? AltitudeM, double? GradePercent, double? TargetPower, byte? BalancePercent);

public sealed record LapInfo(DateTimeOffset Start, DateTimeOffset End, int StartRecord, int EndRecordExclusive,
    string? Label, StepKind? Kind, double? TargetWatts);

public sealed record TimerEvent(DateTimeOffset Time, bool IsStart);

public sealed record DeviceDescriptor(string Id, string Name, DeviceKind Kind, Transport Transport);

/// <summary>Todo lo necesario para exportar y guardar una actividad terminada.</summary>
public sealed record ActivityData(
    DateTimeOffset StartTime, DateTimeOffset EndTime, double ElapsedSeconds, double TimerSeconds,
    IReadOnlyList<RecordPoint> Records, IReadOnlyList<LapInfo> Laps, IReadOnlyList<TimerEvent> TimerEvents,
    IReadOnlyList<DeviceDescriptor> Devices, MetricsSnapshot Summary, string? WorkoutName, double Ftp, bool ContainsSimulatedData);

/// <summary>Entrada de un segundo para la sesión.</summary>
public readonly record struct SessionTick(
    DateTimeOffset Time, double? Power, double? Cadence, double? HeartRate, double SpeedMps, double DistanceM,
    double? AltitudeM = null, double? GradePercent = null, double? TargetPower = null, byte? BalancePercent = null,
    string? LapLabel = null, StepKind? LapKind = null);

/// <summary>
/// Máquina de estados de una actividad: Ready → Recording ⇄ Paused → Finished.
/// Graba un registro por segundo, abre una vuelta nueva cuando cambia el paso del
/// entrenamiento (o manualmente) y aplica la autopausa (potencia y cadencia a 0 durante 3 s).
/// </summary>
public sealed class ActivitySession(double ftp)
{
    private readonly List<RecordPoint> _records = new();
    private readonly List<LapInfo> _laps = new();
    private readonly List<TimerEvent> _timer = new();
    private readonly List<DeviceDescriptor> _devices = new();
    private DateTimeOffset _lapStart;
    private int _lapStartRecord;
    private string? _lapLabel;
    private StepKind? _lapKind;
    private double? _lapTarget;
    private int _idleSeconds;
    private bool _autoPaused;

    public SessionState State { get; private set; } = SessionState.Ready;
    public MetricsEngine Metrics { get; } = new(ftp);
    public bool AutoPause { get; set; } = true;
    public int AutoPauseAfterSeconds { get; init; } = 3;
    public DateTimeOffset? StartTime { get; private set; }
    public bool ContainsSimulatedData { get; set; }
    public string? WorkoutName { get; set; }
    public IReadOnlyList<RecordPoint> Records => _records;

    public void AddDevice(DeviceDescriptor d)
    {
        if (_devices.All(x => x.Id != d.Id)) _devices.Add(d);
    }

    public void Start(DateTimeOffset now)
    {
        if (State != SessionState.Ready) throw new InvalidOperationException("La sesión ya empezó.");
        StartTime = now;
        _lapStart = now;
        _timer.Add(new TimerEvent(now, true));
        State = SessionState.Recording;
    }

    public void Pause(DateTimeOffset now)
    {
        if (State != SessionState.Recording) return;
        _timer.Add(new TimerEvent(now, false));
        State = SessionState.Paused;
    }

    public void Resume(DateTimeOffset now)
    {
        if (State != SessionState.Paused) return;
        _autoPaused = false;
        _timer.Add(new TimerEvent(now, true));
        State = SessionState.Recording;
    }

    /// <summary>Procesa un segundo. Devuelve true si el segundo se grabó.</summary>
    public bool Tick(SessionTick t)
    {
        if (State is SessionState.Ready or SessionState.Finished) return false;

        // Parado = ceros medidos. Si no hay dato (sensor perdido) no es una parada: se sigue grabando
        // con el segundo marcado «sin dato», para no confundir una pérdida de señal con una pausa.
        bool noData = t.Power is null && t.Cadence is null;
        bool idle = !noData && (t.Power ?? 0) <= 0 && (t.Cadence ?? 0) <= 0;
        if (AutoPause)
        {
            _idleSeconds = idle ? _idleSeconds + 1 : 0;
            if (State == SessionState.Recording && _idleSeconds >= AutoPauseAfterSeconds)
            {
                Pause(t.Time);
                _autoPaused = true;
            }
            else if (State == SessionState.Paused && _autoPaused && !idle)
            {
                Resume(t.Time);
            }
        }
        if (State != SessionState.Recording) return false;

        if (t.LapLabel != _lapLabel || t.LapKind != _lapKind)
        {
            if (_records.Count > _lapStartRecord) CloseLap(t.Time);
            _lapLabel = t.LapLabel;
            _lapKind = t.LapKind;
            _lapTarget = t.TargetPower;
        }

        _records.Add(new RecordPoint(t.Time, t.Power, t.Cadence, t.HeartRate, t.SpeedMps, t.DistanceM,
            t.AltitudeM, t.GradePercent, t.TargetPower, t.BalancePercent));
        Metrics.AddSecond(new SecondInput(t.Power, t.Cadence, t.HeartRate, t.SpeedMps, t.DistanceM));
        return true;
    }

    /// <summary>Vuelta manual.</summary>
    public void Lap(DateTimeOffset now)
    {
        if (_records.Count > _lapStartRecord) CloseLap(now);
    }

    public ActivityData Finish(DateTimeOffset now)
    {
        if (State == SessionState.Finished) throw new InvalidOperationException("La sesión ya terminó.");
        var data = Snapshot(now);
        State = SessionState.Finished;
        return data;
    }

    /// <summary>Lo grabado hasta ahora como actividad completa, sin terminar la sesión (para la copia de seguridad).</summary>
    public ActivityData Snapshot(DateTimeOffset now)
    {
        if (StartTime is null) throw new InvalidOperationException("La sesión no empezó.");
        return new ActivityData(StartTime.Value, now, (now - StartTime.Value).TotalSeconds, _records.Count,
            _records.ToArray(), _records.Count > _lapStartRecord ? [.. _laps, OpenLap(now)] : _laps.ToArray(),
            State == SessionState.Recording ? [.. _timer, new TimerEvent(now, false)] : _timer.ToArray(),
            _devices.ToArray(), Metrics.Snapshot(), WorkoutName, Metrics.Ftp, ContainsSimulatedData);
    }

    private LapInfo OpenLap(DateTimeOffset now) => new(_lapStart, now, _lapStartRecord, _records.Count, _lapLabel, _lapKind, _lapTarget);

    private void CloseLap(DateTimeOffset now)
    {
        _laps.Add(OpenLap(now));
        _lapStart = now;
        _lapStartRecord = _records.Count;
    }
}
