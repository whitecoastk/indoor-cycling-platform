using System.Text.Json;
using ICP.Core.Workouts;

namespace ICP.Tests.Core;

public class WorkoutTests
{
    // El ejemplo del enunciado del proyecto.
    public static Workout Example() => new("Intervalos 2×5", null,
    [
        new WorkoutStep(StepKind.Warmup, 600, new Watts(120), Label: "Calentamiento"),
        new RepeatBlock(2,
        [
            new WorkoutStep(StepKind.Interval, 300, new Watts(250), Label: "Intervalo"),
            new WorkoutStep(StepKind.Recovery, 180, new Watts(120), Label: "Recuperación"),
        ]),
        new WorkoutStep(StepKind.Cooldown, 600, new Watts(100), Label: "Enfriamiento"),
    ]);

    [Fact]
    public void Ejemplo_DuracionYPasos()
    {
        var e = new WorkoutEngine(Example());
        Assert.Equal(6, e.Steps.Count);
        Assert.Equal(600 + 2 * 480 + 600, e.TotalSeconds);
    }

    [Theory]
    [InlineData(0, 0, 120)]
    [InlineData(599.9, 0, 120)]
    [InlineData(600, 1, 250)]
    [InlineData(900, 2, 120)]
    [InlineData(1080, 3, 250)]
    [InlineData(1560, 5, 100)]
    public void Posicion_ObjetivoPorTiempo(double t, int step, double watts)
    {
        var p = new WorkoutEngine(Example()).PositionAt(t, ftp: 250);
        Assert.Equal(step, p.StepIndex);
        Assert.Equal(watts, p.TargetWatts);
        Assert.False(p.Finished);
    }

    [Fact]
    public void Posicion_TiempoRestanteYSiguiente()
    {
        var p = new WorkoutEngine(Example()).PositionAt(650, 250);
        Assert.Equal(250, p.SecondsRemainingInStep, 6);
        Assert.Equal(StepKind.Recovery, p.NextStep!.Kind);
        Assert.Equal(120, p.NextTargetWatts);
    }

    [Fact]
    public void Final_SinObjetivo()
        => Assert.True(new WorkoutEngine(Example()).PositionAt(5000, 250).Finished);

    [Fact]
    public void PorcentajeFtp_SeRecalculaConElFtp()
    {
        var w = new Workout("Z2", null, [new WorkoutStep(StepKind.Steady, 3600, new FtpFraction(0.65))]);
        var e = new WorkoutEngine(w);
        Assert.Equal(162.5, e.PositionAt(10, 250).TargetWatts);
        Assert.Equal(195, e.PositionAt(10, 300).TargetWatts!.Value, 6);
    }

    [Fact]
    public void Rampa_Lineal()
    {
        var w = new Workout("R", null, [new WorkoutStep(StepKind.Warmup, 100, new Watts(100), new Watts(200))]);
        Assert.Equal(150, new WorkoutEngine(w).PositionAt(50, 250).TargetWatts);
    }

    [Fact]
    public void Json_IdaYVuelta()
    {
        var json = JsonSerializer.Serialize(Example());
        var back = JsonSerializer.Deserialize<Workout>(json)!;
        Assert.Equal(Example().TotalSeconds, back.TotalSeconds);
        Assert.Equal(new WorkoutEngine(Example()).PositionAt(700, 250), new WorkoutEngine(back).PositionAt(700, 250));
    }

    [Fact]
    public void Zwo_ImportaBloquesComunes()
    {
        const string zwo = """
            <workout_file>
              <name>Prueba</name>
              <sportType>bike</sportType>
              <workout>
                <Warmup Duration="600" PowerLow="0.25" PowerHigh="0.75"/>
                <SteadyState Duration="480" Power="0.8094"/>
                <IntervalsT Repeat="3" OnDuration="60" OffDuration="30" OnPower="1.2" OffPower="0.5"/>
                <FreeRide Duration="120"/>
                <Cooldown Duration="600" PowerLow="0.75" PowerHigh="0.25"/>
              </workout>
            </workout_file>
            """;
        var w = ZwoImporter.Parse(zwo);
        var e = new WorkoutEngine(w);
        Assert.Equal("Prueba", w.Name);
        Assert.Equal(600 + 480 + 3 * 90 + 120 + 600, e.TotalSeconds);
        Assert.Equal(125, e.PositionAt(300, 250).TargetWatts!.Value, 6);        // mitad del calentamiento (0,5·FTP)
        Assert.Equal(300, e.PositionAt(1080, 250).TargetWatts!.Value, 6);       // primer «on» 1,2·FTP
        Assert.Null(e.PositionAt(1350 + 10, 250).TargetWatts);                  // FreeRide sin ERG
    }
}
