using System.Buffers.Binary;

namespace ICP.Protocols.Ant;

/// <summary>Estado del equipo de fitness (FE State), bits 4-7 del último byte de las páginas generales.</summary>
public enum FeState : byte { Reserved = 0, Asleep = 1, Ready = 2, InUse = 3, Finished = 4 }

/// <summary>Resultado de un comando, según la página 71.</summary>
public enum CommandStatus : byte { Pass = 0, Fail = 1, NotSupported = 2, Rejected = 3, Pending = 4, Uninitialized = 255 }

/// <summary>Bits 0-3 del byte 7 de la página 25.</summary>
public enum TargetPowerLimit : byte { AtTarget = 0, SpeedTooLow = 1, SpeedTooHigh = 2, Undetermined = 3 }

public sealed record FecGeneralData(byte EquipmentType, double ElapsedSeconds, byte DistanceMeters, double? SpeedMps, byte? HeartRate, FeState State);

public sealed record FecTrainerData(byte EventCount, byte? Cadence, ushort AccumulatedPower, int? InstantaneousPower,
    byte TrainerStatus, TargetPowerLimit Limit, FeState State)
{
    /// <summary>Bit 0 del estado del rodillo: requiere calibración (bits 1-2: offset de par y spindown).</summary>
    public bool NeedsCalibration => (TrainerStatus & 0b0111) != 0;
}

public sealed record FecCapabilities(ushort? MaxResistanceNewtons, bool BasicResistance, bool TargetPower, bool Simulation);

public sealed record FecCommandStatus(byte LastCommandPage, byte Sequence, CommandStatus Status, byte[] Data)
{
    /// <summary>Objetivo de potencia confirmado (W), si el último comando fue la página 49.</summary>
    public double? ConfirmedTargetPower => LastCommandPage == FecPages.TargetPowerPage
        ? BinaryPrimitives.ReadUInt16LittleEndian(Data.AsSpan(2, 2)) / 4.0 : null;
}

/// <summary>
/// Páginas del perfil ANT+ FE-C (Fitness Equipment Control) para rodillos.
/// Se usan igual por ANT+ y por el servicio FE-C sobre BLE.
/// </summary>
public static class FecPages
{
    public const byte GeneralFeDataPage = 0x10;
    public const byte SpecificTrainerDataPage = 0x19;
    public const byte BasicResistancePage = 0x30;
    public const byte TargetPowerPage = 0x31;
    public const byte WindResistancePage = 0x32;
    public const byte TrackResistancePage = 0x33;
    public const byte CapabilitiesPage = 0x36;
    public const byte UserConfigurationPage = 0x37;
    public const byte RequestPage = 0x46;
    public const byte CommandStatusPage = 0x47;

    public const byte EquipmentTypeTrainer = 25;

    // ---- Decodificación ----

    public static FecGeneralData DecodeGeneral(ReadOnlySpan<byte> p)
    {
        Expect(p, GeneralFeDataPage);
        ushort speed = BinaryPrimitives.ReadUInt16LittleEndian(p[4..6]);
        return new FecGeneralData(
            EquipmentType: (byte)(p[1] & 0x1F),
            ElapsedSeconds: p[2] * 0.25,
            DistanceMeters: p[3],
            SpeedMps: speed == 0xFFFF ? null : speed / 1000.0,
            HeartRate: p[6] is 0xFF or 0 ? null : p[6],
            State: (FeState)(p[7] >> 4));
    }

    public static FecTrainerData DecodeTrainer(ReadOnlySpan<byte> p)
    {
        Expect(p, SpecificTrainerDataPage);
        int power = p[5] | ((p[6] & 0x0F) << 8);
        return new FecTrainerData(
            EventCount: p[1],
            Cadence: p[2] == 0xFF ? null : p[2],
            AccumulatedPower: BinaryPrimitives.ReadUInt16LittleEndian(p[3..5]),
            InstantaneousPower: power == 0xFFF ? null : power,
            TrainerStatus: (byte)(p[6] >> 4),
            Limit: (TargetPowerLimit)(p[7] & 0x0F),
            State: (FeState)(p[7] >> 4));
    }

    public static FecCapabilities DecodeCapabilities(ReadOnlySpan<byte> p)
    {
        Expect(p, CapabilitiesPage);
        ushort max = BinaryPrimitives.ReadUInt16LittleEndian(p[5..7]);
        return new FecCapabilities(max == 0xFFFF ? null : max, (p[7] & 1) != 0, (p[7] & 2) != 0, (p[7] & 4) != 0);
    }

    public static FecCommandStatus DecodeCommandStatus(ReadOnlySpan<byte> p)
    {
        Expect(p, CommandStatusPage);
        return new FecCommandStatus(p[1], p[2], (CommandStatus)p[3], p[4..8].ToArray());
    }

    // Lo mismo al revés, para el ANT+ del teléfono: entrega los datos ya descifrados y recibe las órdenes en unidades físicas.

    public static byte[] General(double? speedMps)
    {
        var p = Filled(GeneralFeDataPage);
        p[1] = EquipmentTypeTrainer;
        BinaryPrimitives.WriteUInt16LittleEndian(p.AsSpan(4), speedMps is { } v ? (ushort)Math.Round(Math.Clamp(v, 0, 65.534) * 1000) : (ushort)0xFFFF);
        p[7] = (byte)FeState.InUse << 4;
        return p;
    }

    public static byte[] Trainer(byte eventCount, byte? cadence, ushort accumulatedPower, int? watts)
    {
        int w = watts is { } x ? Math.Clamp(x, 0, 0xFFE) : 0xFFF;
        byte[] p = [SpecificTrainerDataPage, eventCount, cadence ?? 0xFF, 0, 0, (byte)w, (byte)(w >> 8), (byte)FeState.InUse << 4];
        BinaryPrimitives.WriteUInt16LittleEndian(p.AsSpan(3), accumulatedPower);
        return p;
    }

    public static byte[] Capabilities(FecCapabilities c)
    {
        var p = Filled(CapabilitiesPage);
        BinaryPrimitives.WriteUInt16LittleEndian(p.AsSpan(5), c.MaxResistanceNewtons ?? 0xFFFF);
        p[7] = (byte)((c.BasicResistance ? 1 : 0) | (c.TargetPower ? 2 : 0) | (c.Simulation ? 4 : 0));
        return p;
    }

    public static double DecodeTargetPower(ReadOnlySpan<byte> p)
    {
        Expect(p, TargetPowerPage);
        return BinaryPrimitives.ReadUInt16LittleEndian(p[6..]) / 4.0;
    }

    public static (double CwKgPerM, int WindKmh, double Drafting) DecodeWind(ReadOnlySpan<byte> p)
    {
        Expect(p, WindResistancePage);
        return (p[5] / 100.0, p[6] - 127, p[7] / 100.0);
    }

    public static (double GradePercent, double Crr) DecodeTrack(ReadOnlySpan<byte> p)
    {
        Expect(p, TrackResistancePage);
        return (BinaryPrimitives.ReadUInt16LittleEndian(p[5..7]) / 100.0 - 200, p[7] * 0.00005);
    }

    public static (double RiderKg, double BikeKg, double WheelDiameterM) DecodeUser(ReadOnlySpan<byte> p)
    {
        Expect(p, UserConfigurationPage);
        return (BinaryPrimitives.ReadUInt16LittleEndian(p[1..3]) / 100.0, (p[4] >> 4 | p[5] << 4) * 0.05, (p[6] * 10 + (p[4] & 0x0F)) / 1000.0);
    }

    // ---- Codificación de comandos ----

    /// <summary>Página 48: resistencia como fracción de la máxima (0-1), en pasos de 0,5 %.</summary>
    public static byte[] BasicResistance(double fraction)
    {
        var p = Filled(BasicResistancePage);
        p[7] = (byte)Math.Round(Math.Clamp(fraction, 0, 1) * 200);
        return p;
    }

    /// <summary>Página 49: potencia objetivo para ERG, en unidades de 0,25 W (0-4000 W).</summary>
    public static byte[] TargetPower(double watts)
    {
        var p = Filled(TargetPowerPage);
        BinaryPrimitives.WriteUInt16LittleEndian(p.AsSpan(6), (ushort)Math.Round(Math.Clamp(watts, 0, 4000) * 4));
        return p;
    }

    /// <summary>Página 50: resistencia del viento. <paramref name="cwKgPerM"/> = 0,5·ρ·CdA.</summary>
    public static byte[] WindResistance(double cwKgPerM, double windKmh = 0, double drafting = 1)
    {
        var p = Filled(WindResistancePage);
        p[5] = (byte)Math.Round(Math.Clamp(cwKgPerM, 0, 1.86) * 100);
        p[6] = (byte)Math.Round(Math.Clamp(windKmh, -127, 127) + 127);
        p[7] = (byte)Math.Round(Math.Clamp(drafting, 0, 1) * 100);
        return p;
    }

    /// <summary>Página 51: pendiente (%) y coeficiente de rodadura para el modo SIM.</summary>
    public static byte[] TrackResistance(double gradePercent, double crr = 0.004)
    {
        var p = Filled(TrackResistancePage);
        BinaryPrimitives.WriteUInt16LittleEndian(p.AsSpan(5), (ushort)Math.Round((Math.Clamp(gradePercent, -200, 200) + 200) * 100));
        p[7] = (byte)Math.Round(Math.Clamp(crr, 0, 0.0127) / 0.00005);
        return p;
    }

    /// <summary>Página 55: peso del ciclista y de la bici y diámetro de rueda.</summary>
    public static byte[] UserConfiguration(double riderKg, double bikeKg, double wheelDiameterM = 0.70)
    {
        var p = Filled(UserConfigurationPage);
        BinaryPrimitives.WriteUInt16LittleEndian(p.AsSpan(1), (ushort)Math.Round(Math.Clamp(riderKg, 0, 655.34) * 100));
        int bike = (int)Math.Round(Math.Clamp(bikeKg, 0, 50) / 0.05);       // 12 bits
        int wheelMm = (int)Math.Round(wheelDiameterM * 1000);
        p[4] = (byte)((wheelMm % 10) & 0x0F | (bike & 0x0F) << 4);           // offset de diámetro (mm) + LSN del peso
        p[5] = (byte)(bike >> 4);
        p[6] = (byte)(wheelMm / 10);                                        // diámetro en cm (el resto va en el offset)
        p[7] = 0x00;                                                        // relación de cambio: no válida
        return p;
    }

    /// <summary>Página 70: pide al rodillo que transmita una página (p. ej. 54 o 71) <paramref name="times"/> veces.</summary>
    public static byte[] Request(byte pageNumber, byte times = 2)
        => [RequestPage, 0xFF, 0xFF, 0xFF, 0xFF, (byte)(times & 0x7F), pageNumber, 0x01];

    private static byte[] Filled(byte page)
    {
        var p = new byte[8];
        Array.Fill(p, (byte)0xFF);
        p[0] = page;
        return p;
    }

    private static void Expect(ReadOnlySpan<byte> p, byte page)
    {
        if (p.Length != 8) throw new ArgumentException("Una página ANT ocupa 8 bytes.");
        if (p[0] != page) throw new ArgumentException($"Se esperaba la página {page}, llegó la {p[0]}.");
    }
}
