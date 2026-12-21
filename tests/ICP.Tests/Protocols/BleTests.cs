using ICP.Protocols.Ble;

namespace ICP.Tests.Protocols;

public class BleTests
{
    [Fact]
    public void CyclingPower_SoloPotenciaYBiela()
    {
        var m = CyclingPowerParser.Parse(new byte[] { 0x20, 0x00, 0xC8, 0x00, 0x0A, 0x00, 0x00, 0x04 });
        Assert.Equal(200, m.InstantaneousPower);
        Assert.Equal(((ushort)10, (ushort)1024), m.Crank);
        Assert.Null(m.BalancePercent);
    }

    [Fact]
    public void CyclingPower_ConBalanceYParAcumulado()
    {
        // flags: balance(1) + referencia izquierda(2) + par acumulado(4) + biela(0x20)
        var m = CyclingPowerParser.Parse(new byte[] { 0x27, 0x00, 0x2C, 0x01, 98, 0x10, 0x00, 0x05, 0x00, 0x00, 0x08 });
        Assert.Equal(300, m.InstantaneousPower);
        Assert.Equal((byte)49, m.BalancePercent);
        Assert.True(m.BalanceIsLeft);
        Assert.Equal(((ushort)5, (ushort)2048), m.Crank);
    }

    [Fact]
    public void CyclingPower_PotenciaNegativaEsValida()
        => Assert.Equal(-5, CyclingPowerParser.Parse(new byte[] { 0x00, 0x00, 0xFB, 0xFF }).InstantaneousPower);

    [Fact]
    public void FrecuenciaCardiaca_8y16Bits()
    {
        Assert.Equal(72, HeartRateParser.Parse(new byte[] { 0x00, 72 }));
        Assert.Equal(300, HeartRateParser.Parse(new byte[] { 0x01, 0x2C, 0x01 }));
    }

    [Fact]
    public void Cadencia_DesdeRevolucionesDeBiela()
    {
        var calc = new CrankCadenceCalculator();
        var t = DateTimeOffset.UnixEpoch;
        calc.Update(10, 0, t);
        Assert.Equal(90, calc.Update(11, 683, t.AddSeconds(0.7)), 0);
    }

    [Fact]
    public void Cadencia_ConDesbordamientoDe16Bits()
    {
        var calc = new CrankCadenceCalculator();
        var t = DateTimeOffset.UnixEpoch;
        calc.Update(65535, 65200, t);
        Assert.Equal(90, calc.Update(0, unchecked((ushort)(65200 + 683)), t.AddSeconds(0.7)), 0);
    }

    [Fact]
    public void Cadencia_CeroTrasDejarDePedalear()
    {
        var calc = new CrankCadenceCalculator();
        var t = DateTimeOffset.UnixEpoch;
        calc.Update(10, 0, t);
        calc.Update(11, 683, t.AddSeconds(1));
        Assert.True(calc.Update(11, 683, t.AddSeconds(2)) > 0);   // aún dentro del margen
        Assert.Equal(0, calc.Update(11, 683, t.AddSeconds(5)));
    }

    [Fact]
    public void Uuids_DelServicioFec()
    {
        Assert.Equal("00001818-0000-1000-8000-00805f9b34fb", GattIds.CyclingPowerService.ToString());
        Assert.Equal("6e40fec3-b5a3-f393-e0a9-e50e24dcca9e", GattIds.FecWrite.ToString());
    }
}
