using ICP.Protocols.Ant;

namespace ICP.Tests.Protocols;

// Vectores calculados a mano a partir de la especificación ANT+ FE-C.
public class AntFecTests
{
    private static byte[] B(params int[] v) => v.Select(x => (byte)x).ToArray();

    [Fact]
    public void TargetPower_200W_SeCodificaEnCuartosDeVatio()
        => Assert.Equal(B(0x31, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x20, 0x03), FecPages.TargetPower(200));

    [Fact]
    public void TargetPower_SeLimitaAlRangoValido()
    {
        Assert.Equal(B(0x31, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x00, 0x00), FecPages.TargetPower(-5));
        Assert.Equal(B(0x31, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x80, 0x3E), FecPages.TargetPower(9999)); // 4000 W
    }

    [Fact]
    public void TrackResistance_5PorCiento_ConCrr0004()
        => Assert.Equal(B(0x33, 0xFF, 0xFF, 0xFF, 0xFF, 0x14, 0x50, 0x50), FecPages.TrackResistance(5, 0.004));

    [Fact]
    public void TrackResistance_PendienteNegativa()
    {
        var p = FecPages.TrackResistance(-3.5);
        Assert.Equal(19650, p[5] | p[6] << 8); // (−3,5 + 200) / 0,01
    }

    [Fact]
    public void BasicResistance_CeroYMitad()
    {
        Assert.Equal(0, FecPages.BasicResistance(0)[7]);
        Assert.Equal(100, FecPages.BasicResistance(0.5)[7]);
    }

    [Fact]
    public void UserConfiguration_PesosYRueda()
    {
        var p = FecPages.UserConfiguration(riderKg: 75, bikeKg: 8.5, wheelDiameterM: 0.70);
        Assert.Equal(0x37, p[0]);
        Assert.Equal(7500, p[1] | p[2] << 8);
        int bike = (p[4] >> 4) | (p[5] << 4);
        Assert.Equal(170, bike);   // 8,5 kg / 0,05
        Assert.Equal(70, p[6]);    // 70 cm
        Assert.Equal(0, p[4] & 0x0F);
    }

    [Fact]
    public void Request_PideLaPagina54DosVeces()
        => Assert.Equal(B(0x46, 0xFF, 0xFF, 0xFF, 0xFF, 0x02, 0x36, 0x01), FecPages.Request(FecPages.CapabilitiesPage));

    [Fact]
    public void DecodeTrainer_PotenciaCadenciaYEstado()
    {
        var d = FecPages.DecodeTrainer(B(0x19, 7, 90, 0x10, 0x27, 0xC8, 0x30, 0x30));
        Assert.Equal(200, d.InstantaneousPower);
        Assert.Equal((byte)90, d.Cadence);
        Assert.Equal(10000, d.AccumulatedPower);
        Assert.Equal(FeState.InUse, d.State);
        Assert.True(d.NeedsCalibration);
        Assert.Equal(TargetPowerLimit.AtTarget, d.Limit);
    }

    [Fact]
    public void DecodeTrainer_PotenciaDe12Bits()
        => Assert.Equal(0x5DC, FecPages.DecodeTrainer(B(0x19, 0, 80, 0, 0, 0xDC, 0x05, 0x30)).InstantaneousPower); // 1500 W

    [Fact]
    public void DecodeTrainer_ValoresNoValidos()
    {
        var d = FecPages.DecodeTrainer(B(0x19, 0, 0xFF, 0, 0, 0xFF, 0x0F, 0x20));
        Assert.Null(d.InstantaneousPower);
        Assert.Null(d.Cadence);
    }

    [Fact]
    public void DecodeGeneral_VelocidadYTiempo()
    {
        var g = FecPages.DecodeGeneral(B(0x10, 25, 40, 100, 0x10, 0x27, 0xFF, 0x30));
        Assert.Equal(FecPages.EquipmentTypeTrainer, g.EquipmentType);
        Assert.Equal(10.0, g.ElapsedSeconds);
        Assert.Equal(10.0, g.SpeedMps);
        Assert.Null(g.HeartRate);
        Assert.Equal(FeState.InUse, g.State);
    }

    [Fact]
    public void DecodeCapabilities_TodosLosModos()
    {
        var c = FecPages.DecodeCapabilities(B(0x36, 0xFF, 0xFF, 0xFF, 0xFF, 0xE8, 0x03, 0x07));
        Assert.Equal((ushort)1000, c.MaxResistanceNewtons);
        Assert.True(c.BasicResistance && c.TargetPower && c.Simulation);
    }

    [Fact]
    public void DecodeCommandStatus_ConfirmaObjetivoErg()
    {
        var s = FecPages.DecodeCommandStatus(B(0x47, 0x31, 0x05, 0x00, 0xFF, 0xFF, 0x20, 0x03));
        Assert.Equal(CommandStatus.Pass, s.Status);
        Assert.Equal(200.0, s.ConfirmedTargetPower);
    }

    [Fact]
    public void Decode_PaginaEquivocada_Lanza()
        => Assert.Throws<ArgumentException>(() => FecPages.DecodeTrainer(B(0x10, 0, 0, 0, 0, 0, 0, 0)));
}

public class AntFrameTests
{
    [Fact]
    public void Trama_DeComandoParaFecSobreBle()
    {
        var bytes = AntFrame.Data(AntFrame.AcknowledgedData, AntFrame.BleFecChannel, FecPages.TargetPower(200)).ToBytes();
        Assert.Equal(new byte[] { 0xA4, 0x09, 0x4F, 0x05, 0x31, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x20, 0x03, 0x0A }, bytes);
    }

    [Fact]
    public void TryParse_IdaYVuelta()
    {
        var original = AntFrame.Data(AntFrame.BroadcastData, 0, FecPages.TrackResistance(2));
        var bytes = original.ToBytes();
        Assert.True(AntFrame.TryParse(bytes, out var frame, out var consumed));
        Assert.Equal(bytes.Length, consumed);
        Assert.True(frame.TryGetPage(out var ch, out var page));
        Assert.Equal(0, ch);
        Assert.Equal(FecPages.TrackResistance(2), page.ToArray());
    }

    [Fact]
    public void TryParse_ChecksumIncorrecto_Rechaza()
    {
        var bytes = AntFrame.Data(AntFrame.BroadcastData, 0, FecPages.TargetPower(100)).ToBytes();
        bytes[^1] ^= 0xFF;
        Assert.False(AntFrame.TryParse(bytes, out _, out _));
    }

    [Fact]
    public void TryParse_TramaIncompleta_EsperaMasBytes()
        => Assert.False(AntFrame.TryParse(new byte[] { 0xA4, 0x09, 0x4E, 0x00 }, out _, out _));
}

public class AntSensorTests
{
    [Fact]
    public void Potencia_Pagina10_ConBalance()
    {
        var p = AntPowerPages.DecodePowerOnly(new byte[] { 0x10, 1, 0xB2, 85, 0, 0, 0xFA, 0x00 });
        Assert.Equal((ushort)250, p.InstantaneousPower);
        Assert.Equal((byte)85, p.Cadence);
        Assert.Equal(new PedalBalance(50, true), p.Balance);
    }

    [Fact]
    public void Potencia_Pagina10_SinBalanceNiCadencia()
    {
        var p = AntPowerPages.DecodePowerOnly(new byte[] { 0x10, 1, 0xFF, 0xFF, 0, 0, 0x64, 0x00 });
        Assert.Null(p.Balance);
        Assert.Null(p.Cadence);
    }

    [Fact]
    public void FrecuenciaCardiaca_Byte7()
        => Assert.Equal((byte)142, AntHeartRatePages.DecodeHeartRate(new byte[] { 4, 0, 0, 0, 0, 0, 0, 142 }));
}
