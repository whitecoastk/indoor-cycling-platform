using ICP.Core.Simulation;
using ICP.Core.Training;

namespace ICP.Tests.Core;

public class ErgControllerTests
{
    [Fact]
    public void SinObjetivo_ErgApagado()
        => Assert.Equal(ErgMode.Off, new ErgController().Tick(null, 150, 90, false).Mode);

    [Fact]
    public void FuenteRodillo_EnviaElObjetivoTalCual()
    {
        var c = new ErgController();
        for (int i = 0; i < 60; i++) Assert.Equal(200, c.Tick(200, 180, 90, sourceIsTrainer: true).CommandWatts);
    }

    [Fact]
    public void PowerMatch_CompensaUnRodilloQueLeeAlto()
    {
        // El rodillo entrega un 8 % menos de lo que se le pide (según el potenciómetro).
        var c = new ErgController();
        double sent = 200, pm = 0;
        for (int i = 0; i < 300; i++)
        {
            pm = sent * 0.92;
            sent = c.Tick(200, pm, 90, sourceIsTrainer: false).CommandWatts!.Value;
        }
        Assert.InRange(pm, 196, 204);   // el potenciómetro acaba en ±2 % del objetivo
        Assert.InRange(sent, 215, 220);
    }

    [Fact]
    public void PowerMatch_CorreccionLimitada()
    {
        var c = new ErgController();
        for (int i = 0; i < 600; i++) c.Tick(200, 100, 90, false); // potenciómetro muy por debajo
        Assert.Equal(0.15, c.Correction, 6);
        Assert.Equal(230, c.Tick(200, 100, 90, false).CommandWatts);
    }

    [Fact]
    public void PowerMatch_CongeladoTrasCambioDeObjetivo()
    {
        var c = new ErgController();
        c.Tick(200, 150, 90, false);
        for (int i = 0; i < 4; i++) c.Tick(200, 150, 90, false);
        Assert.Equal(0, c.Correction);              // 5 s sin integrar
        c.Tick(200, 150, 90, false);
        Assert.True(c.Correction > 0);
    }

    [Fact]
    public void CadenciaBaja_SuspendeYLuegoReactiva()
    {
        var c = new ErgController();
        c.Tick(200, 200, 90, true);
        ErgDecision d = null!;
        for (int i = 0; i < 3; i++) d = c.Tick(200, 200, 30, true);
        Assert.Equal(ErgMode.Suspended, d.Mode);
        Assert.Contains("cadencia", d.Notice);
        Assert.Null(d.CommandWatts);
        for (int i = 0; i < 4; i++) Assert.Equal(ErgMode.Suspended, c.Tick(200, 200, 85, true).Mode);
        d = c.Tick(200, 200, 85, true);
        Assert.Equal(ErgMode.Erg, d.Mode);
        Assert.Equal("ERG reactivado", d.Notice);
    }

    [Fact]
    public void BajadaDeObjetivo_NoSeConfundeConSprint()
    {
        // De 250 W a 120 W: la media de 10 s tarda en bajar y no debe suspender ERG.
        var c = new ErgController();
        for (int i = 0; i < 60; i++) c.Tick(250, 250, 90, true);
        double avg10 = 250;
        for (int i = 0; i < 15; i++)
        {
            avg10 = Math.Max(120, avg10 - 13);
            Assert.Equal(ErgMode.Erg, c.Tick(120, avg10, 90, true).Mode);
        }
    }

    [Fact]
    public void Sprint_SuspendeErg()
    {
        var c = new ErgController();
        ErgDecision d = null!;
        for (int i = 0; i < 30; i++) c.Tick(150, 150, 90, true);    // estable en el objetivo
        for (int i = 0; i < 4; i++) d = c.Tick(150, 400, 110, true); // sprint sostenido
        Assert.Equal(ErgMode.Suspended, d.Mode);
    }
}

public class BikePhysicsTests
{
    [Fact]
    public void LlanoA200W_VelocidadDeEquilibrioRazonable()
    {
        var b = new BikePhysics { TotalMassKg = 80 };
        double v = b.SteadySpeed(200, 0) * 3.6;
        Assert.InRange(v, 32, 36);
    }

    [Fact]
    public void Integracion_ConvergeAlEquilibrio()
    {
        var b = new BikePhysics();
        for (int i = 0; i < 300; i++) b.Step(250, 2, 1);
        Assert.Equal(b.SteadySpeed(250, 2), b.SpeedMps, 2);
        Assert.True(b.DistanceM > 0);
    }

    [Fact]
    public void Subida_MasLentaQueLlano()
    {
        var b = new BikePhysics();
        Assert.True(b.SteadySpeed(250, 8) < b.SteadySpeed(250, 0) / 2);
    }

    [Fact]
    public void SinPotencia_Frena()
    {
        var b = new BikePhysics();
        for (int i = 0; i < 60; i++) b.Step(250, 0, 1);
        double v = b.SpeedMps;
        for (int i = 0; i < 10; i++) b.Step(0, 0, 1);
        Assert.True(b.SpeedMps < v);
    }

    [Theory]
    [InlineData(10, 0.5, 5)]
    [InlineData(25, 1.0, 18)]
    [InlineData(-15, 1.0, -10)]
    [InlineData(6, 0, 0)]
    public void PendienteDelRodillo_ConDificultadYLimites(double route, double difficulty, double expected)
        => Assert.Equal(expected, BikePhysics.TrainerGrade(route, difficulty));
}
