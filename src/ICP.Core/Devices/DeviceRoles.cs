namespace ICP.Core.Devices;

public enum Role { Power, Cadence, Speed, HeartRate, ControllableTrainer }

/// <summary>
/// Asignación de una fuente por rol. Cada rol escucha exactamente un dispositivo,
/// así el rodillo y el potenciómetro nunca compiten por la potencia.
/// </summary>
public sealed class DeviceRoles
{
    private readonly Dictionary<Role, string> _assigned = new();

    public event Action<Role, string?>? Changed;

    public string? this[Role role] => _assigned.GetValueOrDefault(role);

    public IReadOnlyDictionary<Role, string> All => _assigned;

    public void Assign(Role role, string? deviceId)
    {
        if (deviceId is null) _assigned.Remove(role);
        else _assigned[role] = deviceId;
        Changed?.Invoke(role, deviceId);
    }

    /// <summary>¿Debe usarse esta muestra para su métrica según las asignaciones?</summary>
    public bool Accepts(Sample s) => s.Metric switch
    {
        Metric.Power or Metric.PedalBalance => this[Role.Power] == s.DeviceId,
        Metric.Cadence => this[Role.Cadence] == s.DeviceId,
        Metric.Speed => this[Role.Speed] == s.DeviceId,
        Metric.HeartRate => this[Role.HeartRate] == s.DeviceId,
        _ => false,
    };
}

/// <summary>Último valor recibido por métrica (solo de las fuentes asignadas), con caducidad.</summary>
public sealed class LiveValues(DeviceRoles roles)
{
    private readonly Dictionary<Metric, Sample> _last = new();

    public TimeSpan MaxAge { get; init; } = TimeSpan.FromSeconds(3);

    public bool AnySimulated { get; private set; }

    public void Push(Sample s)
    {
        if (!roles.Accepts(s)) return;
        _last[s.Metric] = s;
        if (s.Origin == DataOrigin.Simulated) AnySimulated = true;
    }

    /// <summary>Valor vigente; null si no hay dato reciente (se trata como «sin dato», no como 0).</summary>
    public double? Get(Metric m, DateTimeOffset now)
        => _last.TryGetValue(m, out var s) && now - s.At <= MaxAge ? s.Value : null;
}
