namespace ICP.Core.Training;

public enum ErgMode { Off, Erg, Suspended }

public sealed record ErgDecision(ErgMode Mode, double? CommandWatts, double Correction, string? Notice);

/// <summary>
/// Decide qué potencia objetivo enviar al rodillo cada segundo.
///
/// - <b>Power match:</b> si la fuente de potencia no es el rodillo (p. ej. el PES P515),
///   corrige el objetivo enviado con un integrador lento y limitado, para que la potencia
///   medida por el potenciómetro coincida con el objetivo.
/// - <b>Protección:</b> suspende ERG si la cadencia es muy baja (evita la espiral de ERG)
///   o si hay un sprint sostenido; se reactiva tras unos segundos estables.
/// </summary>
public sealed class ErgController
{
    private double _correction;           // fracción del objetivo, ±MaxCorrection
    private double _lowCadSecs, _sprintSecs, _steadySecs, _secsSinceTargetChange;
    private double? _lastTarget;

    public bool PowerMatch { get; set; } = true;
    public double MaxCorrection { get; init; } = 0.15;
    public double IntegralGainPerSecond { get; init; } = 0.05;
    public double FreezeAfterTargetChangeSeconds { get; init; } = 5;
    public double SuspendCadenceRpm { get; init; } = 40;
    public double FreezeCadenceRpm { get; init; } = 50;
    public double SuspendAfterSeconds { get; init; } = 3;
    public double ResumeAfterSeconds { get; init; } = 5;
    public double SprintRatio { get; init; } = 1.5;
    public double SprintGraceSeconds { get; init; } = 12;

    public ErgMode Mode { get; private set; } = ErgMode.Off;
    public double Correction => _correction;

    /// <param name="target">Objetivo del entrenamiento (null = sin ERG).</param>
    /// <param name="measuredPower10s">Potencia media de 10 s de la fuente elegida.</param>
    /// <param name="cadence">Cadencia actual (null = desconocida).</param>
    /// <param name="sourceIsTrainer">True si la fuente de potencia es el propio rodillo (no hace falta power match).</param>
    public ErgDecision Tick(double? target, double? measuredPower10s, double? cadence, bool sourceIsTrainer, double dt = 1)
    {
        if (target is not { } t || t <= 0)
        {
            Mode = ErgMode.Off;
            _lastTarget = null;
            return new ErgDecision(ErgMode.Off, null, _correction, null);
        }

        if (_lastTarget is not { } lt || Math.Abs(lt - t) > 1) _secsSinceTargetChange = 0;
        else _secsSinceTargetChange += dt;
        _lastTarget = t;
        if (Mode == ErgMode.Off) Mode = ErgMode.Erg;

        string? notice = null;
        bool lowCad = cadence is { } c && c < SuspendCadenceRpm;
        // Tras un cambio de objetivo la media de 10 s todavía refleja el paso anterior:
        // no se evalúa el sprint hasta que la ventana se haya renovado.
        bool sprint = _secsSinceTargetChange >= SprintGraceSeconds && measuredPower10s is { } p && p > t * SprintRatio;
        _lowCadSecs = lowCad ? _lowCadSecs + dt : 0;
        _sprintSecs = sprint ? _sprintSecs + dt : 0;

        if (Mode == ErgMode.Erg && (_lowCadSecs >= SuspendAfterSeconds || _sprintSecs >= SuspendAfterSeconds))
        {
            Mode = ErgMode.Suspended;
            _steadySecs = 0;
            notice = lowCad ? "ERG en pausa: cadencia baja" : "ERG en pausa: esfuerzo por encima del objetivo";
        }
        else if (Mode == ErgMode.Suspended)
        {
            bool steady = cadence is { } c2 && c2 >= FreezeCadenceRpm && !sprint;
            _steadySecs = steady ? _steadySecs + dt : 0;
            if (_steadySecs >= ResumeAfterSeconds)
            {
                Mode = ErgMode.Erg;
                notice = "ERG reactivado";
            }
        }

        if (Mode == ErgMode.Suspended) return new ErgDecision(ErgMode.Suspended, null, _correction, notice);

        bool canIntegrate = PowerMatch && !sourceIsTrainer && measuredPower10s is not null
            && _secsSinceTargetChange >= FreezeAfterTargetChangeSeconds
            && cadence is { } c3 && c3 >= FreezeCadenceRpm;
        if (canIntegrate)
        {
            double error = (t - measuredPower10s!.Value) / t;
            _correction = Math.Clamp(_correction + IntegralGainPerSecond * error * dt, -MaxCorrection, MaxCorrection);
        }
        double command = sourceIsTrainer || !PowerMatch ? t : t * (1 + _correction);
        return new ErgDecision(ErgMode.Erg, Math.Round(command), _correction, notice);
    }

    public void ResetCorrection() => _correction = 0;
}
