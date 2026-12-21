using ICP.Core.Devices;

namespace ICP.Devices.Simulated;

/// <summary>
/// Banco de pruebas simulado: un rodillo, un potenciómetro y una banda que comparten
/// un «ciclista virtual». Todos los datos salen marcados como <see cref="DataOrigin.Simulated"/>.
/// Es determinista (semilla fija) y avanza con un reloj externo, así puede ejecutarse
/// más rápido que el tiempo real en pruebas.
/// </summary>
public sealed class SimulatedRig
{
    private readonly Random _rng;

    public SimulatedRig(int seed = 42, double trainerReadsHighFactor = 1.05)
    {
        _rng = new Random(seed);
        Trainer = new SimulatedTrainer(this);
        PowerMeter = new SimulatedSensor("sim:power", "Potenciómetro simulado", DeviceKind.PowerMeter, new HashSet<Metric> { Metric.Power, Metric.Cadence, Metric.PedalBalance });
        HeartRate = new SimulatedSensor("sim:hr", "Banda simulada", DeviceKind.HeartRateMonitor, new HashSet<Metric> { Metric.HeartRate });
        TrainerReadsHighFactor = trainerReadsHighFactor;
    }

    public SimulatedTrainer Trainer { get; }
    public SimulatedSensor PowerMeter { get; }
    public SimulatedSensor HeartRate { get; }

    /// <summary>El rodillo simulado lee este factor por encima del potenciómetro (para ejercitar el power match).</summary>
    public double TrainerReadsHighFactor { get; }

    /// <summary>Cadencia del ciclista virtual; ponerla a 0 simula dejar de pedalear.</summary>
    public double RiderCadence { get; set; } = 88;

    /// <summary>Potencia que el ciclista aporta cuando el rodillo no está en ERG.</summary>
    public double RiderFreePower { get; set; } = 180;

    public double TruePower { get; private set; }
    private double _hr = 95;

    /// <summary>Avanza el modelo <paramref name="dt"/> segundos y emite muestras.</summary>
    public void Advance(DateTimeOffset now, double dt = 1)
    {
        double desired = RiderCadence <= 0 ? 0
            : Trainer.ErgTargetWatts is { } t ? t / TrainerReadsHighFactor  // el rodillo regula con su propio sensor
            : RiderFreePower * (1 + Trainer.GradePercent / 20) * Math.Min(1, RiderCadence / 80);
        // respuesta de primer orden del freno (τ ≈ 2 s) y algo de ruido
        TruePower += (desired - TruePower) * (1 - Math.Exp(-dt / 2.0));
        // Sin pedalear, un potenciómetro real envía 0 W exactos (no ruido de unos pocos vatios).
        double noisy = RiderCadence <= 0 && TruePower < 15 ? 0 : Math.Max(0, TruePower + Noise(3));

        double hrTarget = 90 + noisy * 0.30;
        _hr += (hrTarget - _hr) * (1 - Math.Exp(-dt / 30.0));

        double cad = RiderCadence <= 0 ? 0 : RiderCadence + Noise(1.5);
        PowerMeter.Emit(Metric.Power, Math.Round(noisy), now);
        PowerMeter.Emit(Metric.Cadence, Math.Round(cad), now);
        PowerMeter.Emit(Metric.PedalBalance, 51, now);
        Trainer.Emit(Metric.Power, Math.Round(noisy * TrainerReadsHighFactor), now);
        Trainer.Emit(Metric.Cadence, Math.Round(cad), now);
        HeartRate.Emit(Metric.HeartRate, Math.Round(_hr + Noise(1)), now);
    }

    private double Noise(double sd)
    {
        double u1 = 1 - _rng.NextDouble(), u2 = _rng.NextDouble();
        return sd * Math.Sqrt(-2 * Math.Log(u1)) * Math.Cos(2 * Math.PI * u2);
    }
}

public class SimulatedSensor(string id, string name, DeviceKind kind, IReadOnlySet<Metric> provides) : ISensor
{
    public string Id { get; } = id;
    public string Name { get; } = name;
    public DeviceKind Kind { get; } = kind;
    public Transport Transport => Transport.Simulated;
    public ConnectionState State { get; private set; } = ConnectionState.Disconnected;
    public SignalQuality Quality => new(1, null);
    public IReadOnlySet<Metric> Provides { get; } = provides;

    public event Action<Sample>? SampleReceived;
    public event Action<ConnectionState>? StateChanged;

    /// <summary>Si es false, el sensor deja de emitir (simula una pérdida de señal).</summary>
    public bool Transmitting { get; set; } = true;

    public Task ConnectAsync(CancellationToken ct) { SetState(ConnectionState.Connected); return Task.CompletedTask; }
    public Task DisconnectAsync() { SetState(ConnectionState.Disconnected); return Task.CompletedTask; }

    internal void Emit(Metric m, double value, DateTimeOffset at)
    {
        if (State != ConnectionState.Connected || !Transmitting) return;
        SampleReceived?.Invoke(new Sample(m, value, at, Id, DataOrigin.Simulated));
    }

    private void SetState(ConnectionState s) { State = s; StateChanged?.Invoke(s); }
}

public sealed class SimulatedTrainer : SimulatedSensor, IControllableTrainer
{
    private readonly SimulatedRig _rig;

    internal SimulatedTrainer(SimulatedRig rig)
        : base("sim:trainer", "Rodillo simulado", DeviceKind.SmartTrainer, new HashSet<Metric> { Metric.Power, Metric.Cadence })
        => _rig = rig;

    public TrainerCapabilities Capabilities { get; } = new(true, true, true, 2000);
    public double? ErgTargetWatts { get; private set; }
    public double GradePercent { get; private set; }
    public double Drafting { get; private set; } = 1;
    public List<string> CommandLog { get; } = new();

    public Task SetTargetPowerAsync(double watts, CancellationToken ct)
    {
        ErgTargetWatts = watts;
        CommandLog.Add($"ERG {watts:0} W");
        return Task.CompletedTask;
    }

    public Task SetSimulationAsync(SimParams p, CancellationToken ct)
    {
        ErgTargetWatts = null;
        GradePercent = p.GradePercent;
        Drafting = p.Drafting;
        CommandLog.Add(p.Drafting < 1 ? $"SIM {p.GradePercent:0.0} % rebufo {p.Drafting:0.00}" : $"SIM {p.GradePercent:0.0} %");
        return Task.CompletedTask;
    }

    public Task SetResistanceAsync(double fraction, CancellationToken ct)
    {
        ErgTargetWatts = null;
        CommandLog.Add($"RES {fraction:P0}");
        return Task.CompletedTask;
    }

    public Task SetRiderAsync(double riderKg, double bikeKg, CancellationToken ct) => Task.CompletedTask;
}
