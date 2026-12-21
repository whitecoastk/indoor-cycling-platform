namespace ICP.Core.Devices;

/// <summary>Procedencia de un dato. Los datos simulados nunca se mezclan con los reales sin marcarlos.</summary>
public enum DataOrigin { Real, Simulated }

public enum Metric { Power, Cadence, Speed, HeartRate, PedalBalance }

public enum DeviceKind { SmartTrainer, PowerMeter, HeartRateMonitor, CadenceSensor }

public enum Transport { Ant, Ble, Simulated }

public enum ConnectionState { Disconnected, Searching, Connecting, Connected, Lost, Reconnecting }

/// <summary>Una lectura de un sensor.</summary>
public readonly record struct Sample(Metric Metric, double Value, DateTimeOffset At, string DeviceId, DataOrigin Origin);

/// <summary>Calidad de señal: fracción de mensajes recibidos frente a los esperados en la ventana reciente.</summary>
public readonly record struct SignalQuality(double ReceivedRatio, int? Rssi)
{
    public static readonly SignalQuality Unknown = new(0, null);
}

/// <summary>Sensor de solo lectura (potenciómetro, banda o la parte de lectura de un rodillo).</summary>
public interface ISensor
{
    /// <summary>Identificador estable: "ant:0B:20002", "ble:AA:BB:CC:DD:EE:01", "sim:power".</summary>
    string Id { get; }
    string Name { get; }
    DeviceKind Kind { get; }
    Transport Transport { get; }
    ConnectionState State { get; }
    SignalQuality Quality { get; }
    IReadOnlySet<Metric> Provides { get; }
    DataOrigin Origin => Transport == Transport.Simulated ? DataOrigin.Simulated : DataOrigin.Real;

    event Action<Sample>? SampleReceived;
    event Action<ConnectionState>? StateChanged;

    Task ConnectAsync(CancellationToken ct);
    Task DisconnectAsync();
}

public sealed record TrainerCapabilities(bool Erg, bool Simulation, bool BasicResistance, double? MaxResistanceNewtons,
    double MaxGradePercent = 18, double MinGradePercent = -10);

/// <summary>Parámetros físicos del modo SIM.</summary>
/// <param name="Drafting">Factor de rebufo de FE-C (página 50): 1 = viento de cara completo, 0,7 = 30 % menos resistencia del aire.</param>
public sealed record SimParams(double GradePercent, double Crr = 0.004, double CwKgPerM = 0.51, double WindKmh = 0, double Drafting = 1);

/// <summary>Rodillo capaz de recibir órdenes (ERG, SIM, resistencia).</summary>
public interface IControllableTrainer : ISensor
{
    TrainerCapabilities? Capabilities { get; }
    Task SetTargetPowerAsync(double watts, CancellationToken ct);
    Task SetSimulationAsync(SimParams parameters, CancellationToken ct);
    Task SetResistanceAsync(double fraction, CancellationToken ct);
    Task SetRiderAsync(double riderKg, double bikeKg, CancellationToken ct);
}
