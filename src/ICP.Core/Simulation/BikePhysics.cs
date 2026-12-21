namespace ICP.Core.Simulation;

/// <summary>
/// Modelo físico del ciclista para la velocidad virtual:
/// P·η = v·(m·g·(Crr·cosθ + sinθ) + ½·ρ·CdA·v²) + m·v·dv/dt.
/// La velocidad, y con ella el avance por el recorrido, depende de la potencia real
/// y de la pendiente, no del volante del rodillo.
/// </summary>
public sealed class BikePhysics
{
    public const double G = 9.80665;

    public double TotalMassKg { get; set; } = 83;
    public double CdA { get; set; } = 0.32;
    public double Crr { get; set; } = 0.004;
    public double AirDensity { get; set; } = 1.225;
    public double DrivetrainEfficiency { get; set; } = 0.976;

    /// <summary>
    /// Multiplicador del CdA por ir a rueda de otro ciclista (1 = sin rebufo). Lo calcula el mundo
    /// según la distancia al ciclista de delante; se limita a 0,5-1.
    /// </summary>
    public double DraftFactor { get => _draft; set => _draft = double.IsFinite(value) ? Math.Clamp(value, 0.5, 1) : 1; }
    private double _draft = 1;

    public double SpeedMps { get; private set; }
    public double DistanceM { get; private set; }

    /// <summary>Avanza la simulación <paramref name="dt"/> segundos con la potencia y la pendiente dadas.</summary>
    public void Step(double powerW, double gradePercent, double dt)
    {
        // subpasos de 0,1 s para estabilidad numérica
        int n = Math.Max(1, (int)Math.Ceiling(dt / 0.1));
        double h = dt / n;
        for (int i = 0; i < n; i++)
        {
            double v = SpeedMps;
            double drive = Math.Max(0, powerW) * DrivetrainEfficiency / Math.Max(v, 1.0);
            double accel = (drive - ResistiveForce(v, gradePercent)) / TotalMassKg;
            double nv = Math.Max(0, v + accel * h);
            DistanceM += (v + nv) / 2 * h;
            SpeedMps = nv;
        }
    }

    public double ResistiveForce(double v, double gradePercent)
    {
        double theta = Math.Atan(gradePercent / 100);
        double rolling = v > 0.01 ? Crr * TotalMassKg * G * Math.Cos(theta) : 0;
        return rolling + TotalMassKg * G * Math.Sin(theta) + 0.5 * AirDensity * CdA * _draft * v * v;
    }

    /// <summary>Velocidad de equilibrio para una potencia y pendiente constantes (bisección).</summary>
    public double SteadySpeed(double powerW, double gradePercent)
    {
        double lo = 0, hi = 40;
        for (int i = 0; i < 80; i++)
        {
            double mid = (lo + hi) / 2;
            if (mid * ResistiveForce(mid, gradePercent) < powerW * DrivetrainEfficiency) lo = mid; else hi = mid;
        }
        return (lo + hi) / 2;
    }

    public void Reset() { SpeedMps = 0; DistanceM = 0; }

    /// <summary>Pendiente que se envía al rodillo: pendiente del recorrido × dificultad, limitada al rango del rodillo.</summary>
    public static double TrainerGrade(double routeGradePercent, double difficulty, double min = -10, double max = 18)
        => Math.Clamp(routeGradePercent * Math.Clamp(difficulty, 0, 1), min, max);
}
