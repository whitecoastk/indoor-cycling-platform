using System.Buffers.Binary;

namespace ICP.Protocols.Ble;

/// <summary>UUID de servicios y características BLE usados por la app.</summary>
public static class GattIds
{
    public static readonly Guid CyclingPowerService = Sig(0x1818);
    public static readonly Guid CyclingPowerMeasurement = Sig(0x2A63);
    public static readonly Guid HeartRateService = Sig(0x180D);
    public static readonly Guid HeartRateMeasurement = Sig(0x2A37);
    public static readonly Guid FitnessMachineService = Sig(0x1826);

    /// <summary>FE-C sobre BLE (esquema Tacx, también usado por Thinkrider).</summary>
    public static readonly Guid FecService = new("6e40fec1-b5a3-f393-e0a9-e50e24dcca9e");
    public static readonly Guid FecNotify = new("6e40fec2-b5a3-f393-e0a9-e50e24dcca9e");
    public static readonly Guid FecWrite = new("6e40fec3-b5a3-f393-e0a9-e50e24dcca9e");

    public static Guid Sig(ushort shortId) => new($"0000{shortId:x4}-0000-1000-8000-00805f9b34fb");
}

public sealed record CyclingPowerMeasurement(short InstantaneousPower, byte? BalancePercent, bool BalanceIsLeft,
    (ushort Revolutions, ushort EventTime1024)? Crank);

/// <summary>Característica Cycling Power Measurement (0x2A63).</summary>
public static class CyclingPowerParser
{
    public static CyclingPowerMeasurement Parse(ReadOnlySpan<byte> d)
    {
        ushort flags = BinaryPrimitives.ReadUInt16LittleEndian(d);
        short power = BinaryPrimitives.ReadInt16LittleEndian(d[2..]);
        int i = 4;
        byte? balance = null;
        if ((flags & 0x0001) != 0) { balance = d[i]; i += 1; }    // balance de pedaleo (0,5 %)
        if ((flags & 0x0004) != 0) i += 2;                        // par acumulado
        if ((flags & 0x0010) != 0) i += 6;                        // revoluciones de rueda
        (ushort, ushort)? crank = null;
        if ((flags & 0x0020) != 0)
        {
            crank = (BinaryPrimitives.ReadUInt16LittleEndian(d[i..]), BinaryPrimitives.ReadUInt16LittleEndian(d[(i + 2)..]));
        }
        // bit 1 «referencia del balance»: 1 = izquierda. El valor llega en unidades de 0,5 %.
        return new CyclingPowerMeasurement(power, balance is null ? null : (byte)(balance.Value / 2), (flags & 0x0002) != 0, crank);
    }
}

/// <summary>Característica Heart Rate Measurement (0x2A37).</summary>
public static class HeartRateParser
{
    public static int Parse(ReadOnlySpan<byte> d) => (d[0] & 0x01) != 0 ? BinaryPrimitives.ReadUInt16LittleEndian(d[1..]) : d[1];
}

/// <summary>
/// Calcula la cadencia a partir de revoluciones acumuladas y del tiempo del último evento
/// (1/1024 s), con desbordamiento de 16 bits. Si no hay revoluciones nuevas durante
/// <see cref="StopAfter"/>, la cadencia pasa a 0.
/// </summary>
public sealed class CrankCadenceCalculator
{
    private ushort? _revs, _time;
    private DateTimeOffset _lastChange;
    private double _cadence;

    public TimeSpan StopAfter { get; init; } = TimeSpan.FromSeconds(3);

    public double Update(ushort revs, ushort eventTime1024, DateTimeOffset now)
    {
        if (_revs is { } r0 && _time is { } t0)
        {
            int dRev = (ushort)(revs - r0);
            int dT = (ushort)(eventTime1024 - t0);
            if (dRev > 0 && dT > 0)
            {
                double rpm = dRev * 60.0 * 1024 / dT;
                if (rpm is > 0 and < 250) _cadence = rpm;
                _lastChange = now;
            }
            else if (now - _lastChange > StopAfter)
            {
                _cadence = 0;
            }
        }
        else
        {
            _lastChange = now;
        }
        _revs = revs;
        _time = eventTime1024;
        return _cadence;
    }
}
