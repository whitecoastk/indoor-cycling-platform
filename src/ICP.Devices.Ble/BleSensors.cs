using ICP.Core.Devices;
using ICP.Protocols.Ble;

namespace ICP.Devices.Ble;

/// <summary>
/// Potenciómetro por el servicio estándar Cycling Power (0x1818), como el Magene PES P515.
/// Da potencia, cadencia (a partir de las revoluciones de biela) y balance si lo envía.
/// </summary>
public sealed class BlePowerMeter : BleSensor
{
    private readonly CrankCadenceCalculator _cadence = new();

    public BlePowerMeter(ulong address, string name, Func<IGattLink> linkFactory)
        : base(address, name, DeviceKind.PowerMeter, new HashSet<Metric> { Metric.Power, Metric.Cadence, Metric.PedalBalance }, linkFactory) { }

    protected override double ExpectedHz => 1;

    protected override async Task SetupAsync(IGattLink link, CancellationToken ct)
    {
        if (!link.HasService(GattIds.CyclingPowerService))
            throw new InvalidOperationException("El dispositivo no tiene el servicio Cycling Power.");
        await link.SubscribeAsync(GattIds.CyclingPowerService, GattIds.CyclingPowerMeasurement, OnMeasurement, ct);
    }

    internal void OnMeasurement(byte[] data)
    {
        if (data.Length < 4) return;
        MarkReceived();
        var m = CyclingPowerParser.Parse(data);
        Emit(Metric.Power, Math.Max(0, (int)m.InstantaneousPower));
        // En la app y en el FIT el balance es el porcentaje de la pierna derecha.
        if (m.BalancePercent is { } b && b <= 100) Emit(Metric.PedalBalance, m.BalanceIsLeft ? 100 - b : b);
        if (m.Crank is { } c) Emit(Metric.Cadence, Math.Round(_cadence.Update(c.Revolutions, c.EventTime1024, Clock())));
    }
}

/// <summary>Banda de frecuencia cardiaca por el servicio estándar Heart Rate (0x180D).</summary>
public sealed class BleHeartRateMonitor : BleSensor
{
    public BleHeartRateMonitor(ulong address, string name, Func<IGattLink> linkFactory)
        : base(address, name, DeviceKind.HeartRateMonitor, new HashSet<Metric> { Metric.HeartRate }, linkFactory) { }

    protected override async Task SetupAsync(IGattLink link, CancellationToken ct)
    {
        if (!link.HasService(GattIds.HeartRateService))
            throw new InvalidOperationException("El dispositivo no tiene el servicio Heart Rate.");
        await link.SubscribeAsync(GattIds.HeartRateService, GattIds.HeartRateMeasurement, OnMeasurement, ct);
    }

    internal void OnMeasurement(byte[] data)
    {
        if (data.Length < 2) return;
        MarkReceived();
        int hr = HeartRateParser.Parse(data);
        // 0 ppm significa «banda sin contacto con la piel»: no es un dato.
        if (hr is > 0 and < 250) Emit(Metric.HeartRate, hr);
    }
}
