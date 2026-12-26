using System.Buffers.Binary;

namespace ICP.Protocols.Ant;

/// <summary>Balance de pedaleo. <see cref="RightKnown"/> indica si el porcentaje corresponde a la pierna derecha.</summary>
public readonly record struct PedalBalance(byte Percent, bool RightKnown);

public sealed record AntPowerOnly(byte EventCount, PedalBalance? Balance, byte? Cadence, ushort AccumulatedPower, ushort InstantaneousPower);

/// <summary>Perfil ANT+ Bicycle Power (tipo 11): página 0x10, potencia estándar.</summary>
public static class AntPowerPages
{
    public const byte DeviceType = 0x0B;
    public const ushort ChannelPeriod = 8182;
    public const byte PowerOnlyPage = 0x10;

    public static AntPowerOnly DecodePowerOnly(ReadOnlySpan<byte> p)
    {
        if (p.Length != 8 || p[0] != PowerOnlyPage) throw new ArgumentException("No es la página 0x10 de potencia.");
        PedalBalance? balance = p[2] == 0xFF ? null : new PedalBalance((byte)(p[2] & 0x7F), (p[2] & 0x80) != 0);
        return new AntPowerOnly(p[1], balance, p[3] == 0xFF ? null : p[3],
            BinaryPrimitives.ReadUInt16LittleEndian(p[4..6]), BinaryPrimitives.ReadUInt16LittleEndian(p[6..8]));
    }

    /// <summary>La página que daría esos datos (el ANT+ del teléfono los entrega ya descifrados).</summary>
    public static byte[] PowerOnly(AntPowerOnly d)
    {
        byte balance = d.Balance is { } b ? (byte)(b.Percent & 0x7F | (b.RightKnown ? 0x80 : 0)) : (byte)0xFF;
        byte[] p = [PowerOnlyPage, d.EventCount, balance, d.Cadence ?? 0xFF, 0, 0, 0, 0];
        BinaryPrimitives.WriteUInt16LittleEndian(p.AsSpan(4), d.AccumulatedPower);
        BinaryPrimitives.WriteUInt16LittleEndian(p.AsSpan(6), d.InstantaneousPower);
        return p;
    }
}

/// <summary>Perfil ANT+ Heart Rate (tipo 120): la FC calculada va en el byte 7 de todas las páginas.</summary>
public static class AntHeartRatePages
{
    public const byte DeviceType = 0x78;
    public const ushort ChannelPeriod = 8070;

    public static byte? DecodeHeartRate(ReadOnlySpan<byte> p)
    {
        if (p.Length != 8) throw new ArgumentException("Una página ANT ocupa 8 bytes.");
        return p[7] == 0 ? null : p[7];
    }

    public static byte[] HeartRate(byte bpm) => [0, 0, 0, 0, 0, 0, 0, bpm];
}

/// <summary>Constantes del perfil FE-C por ANT+.</summary>
public static class AntFecProfile
{
    public const byte DeviceType = 0x11;
    public const ushort ChannelPeriod = 8192;
    public const byte RfFrequency = 57; // 2457 MHz, común a ANT+
}
