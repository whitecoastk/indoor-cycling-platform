namespace ICP.Core.Metrics;

/// <summary>Valores de un segundo de actividad grabada. Null = sin dato (sensor ausente o perdido).</summary>
public readonly record struct SecondInput(double? Power, double? Cadence, double? HeartRate, double SpeedMps, double DistanceM);

public sealed record MetricsSnapshot(
    int RecordedSeconds,
    double? Power, double? Power3s, double? Power10s, double? AvgPower, double? MaxPower,
    double? NormalizedPower, double? IntensityFactor, double? Tss,
    double? Cadence, double? AvgCadence,
    double? HeartRate, double? AvgHeartRate, double? MaxHeartRate,
    double SpeedMps, double AvgSpeedMps, double MaxSpeedMps, double DistanceM,
    double WorkKj, double Kcal, double Ftp, double? PercentFtp,
    IReadOnlyList<int> SecondsInHrZone);

/// <summary>
/// Métricas deportivas calculadas a 1 Hz sobre los segundos grabados (sin pausas).
/// NP: media móvil de 30 s elevada a la 4.ª, promediada y con raíz 4.ª; IF = NP/FTP;
/// TSS = s·NP·IF/(FTP·3600)·100.
/// </summary>
public sealed class MetricsEngine
{
    private readonly Queue<double> _last30 = new();
    private double _sum30;
    private readonly List<double> _recentPower = new();
    private long _powerSeconds;
    private double _powerSum, _maxPower;
    private double _np4Sum;
    private long _np4Count;
    private long _cadSeconds;
    private double _cadSum;
    private long _hrSeconds;
    private double _hrSum, _maxHr;
    private double _maxSpeed;
    private readonly int[] _zoneSeconds;
    private SecondInput _last;

    public MetricsEngine(double ftp, IReadOnlyList<int>? hrZoneUpperBounds = null, double kcalPerKj = 1.0)
    {
        Ftp = ftp;
        HrZoneUpperBounds = hrZoneUpperBounds ?? [114, 133, 152, 171, 999];
        KcalPerKj = kcalPerKj;
        _zoneSeconds = new int[HrZoneUpperBounds.Count];
    }

    public double Ftp { get; set; }
    public IReadOnlyList<int> HrZoneUpperBounds { get; }
    public double KcalPerKj { get; }
    public int RecordedSeconds { get; private set; }

    public void AddSecond(SecondInput s)
    {
        RecordedSeconds++;
        _last = s;
        if (s.Power is { } p)
        {
            _powerSeconds++;
            _powerSum += p;
            _maxPower = Math.Max(_maxPower, p);
            _recentPower.Add(p);
            if (_recentPower.Count > 10) _recentPower.RemoveAt(0);
            _last30.Enqueue(p);
            _sum30 += p;
            if (_last30.Count > 30) _sum30 -= _last30.Dequeue();
            if (_last30.Count == 30)
            {
                double avg = _sum30 / 30;
                _np4Sum += avg * avg * avg * avg;
                _np4Count++;
            }
        }
        if (s.Cadence is { } c && c > 0) { _cadSeconds++; _cadSum += c; }
        if (s.HeartRate is { } hr)
        {
            _hrSeconds++;
            _hrSum += hr;
            _maxHr = Math.Max(_maxHr, hr);
            int z = 0;
            while (z < HrZoneUpperBounds.Count - 1 && hr > HrZoneUpperBounds[z]) z++;
            _zoneSeconds[z]++;
        }
        _maxSpeed = Math.Max(_maxSpeed, s.SpeedMps);
    }

    public double? NormalizedPower => _np4Count == 0 ? null : Math.Pow(_np4Sum / _np4Count, 0.25);

    public MetricsSnapshot Snapshot()
    {
        double? np = NormalizedPower;
        double? ifactor = np is { } n && Ftp > 0 ? n / Ftp : null;
        double? tss = ifactor is { } f ? _powerSeconds * np!.Value * f / (Ftp * 3600) * 100 : null;
        double kj = _powerSum / 1000;
        double? power = _last.Power;
        return new MetricsSnapshot(
            RecordedSeconds,
            power, Avg(_recentPower, 3), Avg(_recentPower, 10),
            _powerSeconds == 0 ? null : _powerSum / _powerSeconds,
            _powerSeconds == 0 ? null : _maxPower,
            np, ifactor, tss,
            _last.Cadence, _cadSeconds == 0 ? null : _cadSum / _cadSeconds,
            _last.HeartRate, _hrSeconds == 0 ? null : _hrSum / _hrSeconds, _hrSeconds == 0 ? null : _maxHr,
            _last.SpeedMps, RecordedSeconds == 0 ? 0 : _last.DistanceM / RecordedSeconds, _maxSpeed, _last.DistanceM,
            kj, kj * KcalPerKj, Ftp, power is { } pw && Ftp > 0 ? pw / Ftp * 100 : null,
            _zoneSeconds.ToArray());
    }

    private static double? Avg(List<double> values, int n)
    {
        if (values.Count == 0) return null;
        int take = Math.Min(n, values.Count);
        double sum = 0;
        for (int i = values.Count - take; i < values.Count; i++) sum += values[i];
        return sum / take;
    }
}
