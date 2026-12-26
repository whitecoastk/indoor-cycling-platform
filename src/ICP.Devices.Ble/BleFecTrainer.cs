using ICP.Core.Devices;
using ICP.Protocols.Ant;
using ICP.Protocols.Ble;

namespace ICP.Devices.Ble;

/// <summary>
/// Rodillo con FE-C sobre BLE (esquema Tacx, el que usa el Thinkrider X2 Max).
/// Las notificaciones de FEC2 y las escrituras en FEC3 son mensajes ANT completos.
/// </summary>
public sealed class BleFecTrainer : BleSensor, IControllableTrainer
{
    private readonly FecControl _fec;

    public BleFecTrainer(ulong address, string name, Func<IGattLink> linkFactory)
        : base(address, name, DeviceKind.SmartTrainer, new HashSet<Metric> { Metric.Power, Metric.Cadence, Metric.Speed }, linkFactory)
        => _fec = new FecControl(Emit);

    protected override double ExpectedHz => 4;

    public TrainerCapabilities? Capabilities => _fec.Capabilities;
    public double? TargetWatts => _fec.TargetWatts;

    protected override async Task SetupAsync(IGattLink link, CancellationToken ct)
    {
        if (!link.HasService(GattIds.FecService))
            throw new InvalidOperationException("El rodillo no tiene el servicio FE-C sobre BLE.");
        await link.SubscribeAsync(GattIds.FecService, GattIds.FecNotify, OnNotify, ct);
        _fec.Connected();
    }

    protected override Task RunWhileConnectedAsync(IGattLink link, CancellationToken ct) => _fec.PumpAsync(async page =>
    {
        var frame = AntFrame.Data(AntFrame.AcknowledgedData, AntFrame.BleFecChannel, page).ToBytes();
        await link.WriteAsync(GattIds.FecService, GattIds.FecWrite, frame, ct);
        return true;
    }, ct);

    public Task SetTargetPowerAsync(double watts, CancellationToken ct) => _fec.SetTargetPower(watts);
    public Task SetSimulationAsync(SimParams p, CancellationToken ct) => _fec.SetSimulation(p);
    public Task SetRiderAsync(double riderKg, double bikeKg, CancellationToken ct) => _fec.SetRider(riderKg, bikeKg);

    internal void OnNotify(byte[] data)
    {
        ReadOnlySpan<byte> rest = data;
        while (AntFrame.TryParse(rest, out var frame, out int used))
        {
            rest = rest[used..];
            if (!frame.TryGetPage(out _, out var page)) continue;
            MarkReceived();
            _fec.OnPage(page);
        }
    }
}
