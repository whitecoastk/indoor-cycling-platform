using ICP.Core.Metrics;

namespace ICP.Tests.Core;

public class MetricsTests
{
    private static MetricsEngine Run(IEnumerable<double?> powers, double ftp = 250)
    {
        var m = new MetricsEngine(ftp);
        double dist = 0;
        foreach (var p in powers) { dist += 8; m.AddSecond(new SecondInput(p, 90, 140, 8, dist)); }
        return m;
    }

    [Fact]
    public void PotenciaConstante_NpIgualAMedia_IfYTss()
    {
        // 1 h a FTP: NP = FTP, IF = 1, TSS = 100
        var s = Run(Enumerable.Repeat<double?>(250, 3600)).Snapshot();
        Assert.Equal(250, s.AvgPower!.Value, 6);
        Assert.Equal(250, s.NormalizedPower!.Value, 6);
        Assert.Equal(1.0, s.IntensityFactor!.Value, 6);
        Assert.Equal(100, s.Tss!.Value, 3);
        Assert.Equal(900, s.WorkKj, 6);
    }

    [Fact]
    public void Intervalos_NpMayorQueMedia()
    {
        var powers = Enumerable.Range(0, 1200).Select(i => (double?)(i / 60 % 2 == 0 ? 350 : 100));
        var s = Run(powers).Snapshot();
        Assert.Equal(225, s.AvgPower!.Value, 6);
        Assert.True(s.NormalizedPower > s.AvgPower + 20, $"NP={s.NormalizedPower}");
    }

    [Fact]
    public void NpNoSeCalculaAntesDe30s()
        => Assert.Null(Run(Enumerable.Repeat<double?>(200, 29)).Snapshot().NormalizedPower);

    [Fact]
    public void Medias3sY10s()
    {
        var s = Run(new double?[] { 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 200, 200, 200 }).Snapshot();
        Assert.Equal(200, s.Power3s!.Value, 6);
        Assert.Equal(130, s.Power10s!.Value, 6);
        Assert.Equal(200, s.MaxPower!.Value, 6);
    }

    [Fact]
    public void SegundosSinDato_NoCuentanComoCero()
    {
        var s = Run(new double?[] { 200, null, null, 200 }).Snapshot();
        Assert.Equal(200, s.AvgPower!.Value, 6);
        Assert.Equal(4, s.RecordedSeconds);
    }

    [Fact]
    public void PotenciometroPerdido_NoSeQuedaConLosUltimosVatios()
        => Assert.Null(Run(new double?[] { 200, 200, 200, null }).Snapshot().Power3s);

    [Fact]
    public void FrecuenciaCardiaca_MediaYMaxima()
    {
        var m = new MetricsEngine(250);
        foreach (var hr in new double?[] { 110, 130, 130, 150, null })
            m.AddSecond(new SecondInput(200, 90, hr, 8, 0));
        var s = m.Snapshot();
        Assert.Equal(150, s.MaxHeartRate);
        Assert.Equal(130, s.AvgHeartRate!.Value, 6);
    }
}
