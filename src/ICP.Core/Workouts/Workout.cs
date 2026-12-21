using System.Text.Json.Serialization;

namespace ICP.Core.Workouts;

public enum StepKind { Warmup, Interval, Recovery, Cooldown, Steady, FreeRide }

/// <summary>Objetivo de potencia: vatios absolutos o fracción del FTP (se recalcula si cambia el FTP).</summary>
[JsonPolymorphic(TypeDiscriminatorPropertyName = "type")]
[JsonDerivedType(typeof(Watts), "watts")]
[JsonDerivedType(typeof(FtpFraction), "ftp")]
public abstract record PowerTarget
{
    public abstract double Resolve(double ftp);
}

public sealed record Watts(double Value) : PowerTarget
{
    public override double Resolve(double ftp) => Value;
}

public sealed record FtpFraction(double Fraction) : PowerTarget
{
    public override double Resolve(double ftp) => Fraction * ftp;
}

[JsonPolymorphic(TypeDiscriminatorPropertyName = "item")]
[JsonDerivedType(typeof(WorkoutStep), "step")]
[JsonDerivedType(typeof(RepeatBlock), "repeat")]
public abstract record WorkoutItem;

/// <summary>
/// Un paso. Si <see cref="End"/> existe, el objetivo es una rampa lineal de Start a End.
/// En <see cref="StepKind.FreeRide"/> no hay objetivo (sin ERG).
/// </summary>
public sealed record WorkoutStep(StepKind Kind, int DurationSeconds, PowerTarget? Start, PowerTarget? End = null, string? Label = null)
    : WorkoutItem
{
    public double? TargetWatts(double secondsIntoStep, double ftp)
    {
        if (Start is null) return null;
        double a = Start.Resolve(ftp);
        if (End is null || DurationSeconds <= 0) return a;
        double b = End.Resolve(ftp);
        double f = Math.Clamp(secondsIntoStep / DurationSeconds, 0, 1);
        return a + (b - a) * f;
    }
}

public sealed record RepeatBlock(int Count, IReadOnlyList<WorkoutStep> Steps) : WorkoutItem;

public sealed record Workout(string Name, string? Description, IReadOnlyList<WorkoutItem> Items)
{
    /// <summary>Pasos en orden de ejecución, con las repeticiones expandidas.</summary>
    public IReadOnlyList<WorkoutStep> Flatten()
    {
        var steps = new List<WorkoutStep>();
        foreach (var item in Items)
        {
            switch (item)
            {
                case WorkoutStep s: steps.Add(s); break;
                case RepeatBlock r:
                    for (int i = 0; i < r.Count; i++) steps.AddRange(r.Steps);
                    break;
            }
        }
        return steps;
    }

    public int TotalSeconds => Flatten().Sum(s => s.DurationSeconds);
}
