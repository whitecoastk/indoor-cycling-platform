namespace ICP.Core.Workouts;

public sealed record WorkoutPosition(
    int StepIndex, WorkoutStep Step, double SecondsIntoStep, double SecondsRemainingInStep,
    double? TargetWatts, WorkoutStep? NextStep, double? NextTargetWatts, bool Finished);

/// <summary>
/// Ejecuta un entrenamiento sobre el tiempo grabado (las pausas no consumen entrenamiento).
/// Es determinista: la posición depende solo del tiempo transcurrido y del FTP.
/// </summary>
public sealed class WorkoutEngine
{
    private readonly IReadOnlyList<WorkoutStep> _steps;
    private readonly int[] _startSecond;

    public WorkoutEngine(Workout workout)
    {
        Workout = workout;
        _steps = workout.Flatten();
        if (_steps.Count == 0) throw new ArgumentException("El entrenamiento no tiene pasos.", nameof(workout));
        _startSecond = new int[_steps.Count];
        int acc = 0;
        for (int i = 0; i < _steps.Count; i++) { _startSecond[i] = acc; acc += _steps[i].DurationSeconds; }
        TotalSeconds = acc;
    }

    public Workout Workout { get; }
    public IReadOnlyList<WorkoutStep> Steps => _steps;
    public int TotalSeconds { get; }

    public int StepStartSecond(int index) => _startSecond[index];

    public WorkoutPosition PositionAt(double elapsedSeconds, double ftp)
    {
        if (elapsedSeconds >= TotalSeconds)
        {
            var last = _steps[^1];
            return new WorkoutPosition(_steps.Count - 1, last, last.DurationSeconds, 0, null, null, null, true);
        }
        int i = Array.BinarySearch(_startSecond, (int)Math.Floor(Math.Max(0, elapsedSeconds)));
        if (i < 0) i = ~i - 1;
        // saltar pasos de duración cero
        while (i < _steps.Count - 1 && _startSecond[i + 1] <= elapsedSeconds) i++;
        var step = _steps[i];
        double into = elapsedSeconds - _startSecond[i];
        var next = i + 1 < _steps.Count ? _steps[i + 1] : null;
        return new WorkoutPosition(i, step, into, step.DurationSeconds - into, step.TargetWatts(into, ftp),
            next, next?.TargetWatts(0, ftp), false);
    }
}
