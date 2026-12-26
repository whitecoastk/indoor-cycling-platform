using ICP.Core.Devices;
using ICP.Core.Sessions;
using ICP.Core.Workouts;

namespace ICP.Tests.Core;

public class SessionTests
{
    private static readonly DateTimeOffset T0 = new(2026, 12, 19, 18, 0, 0, TimeSpan.Zero);

    private static SessionTick Tick(int s, double? power, double? cad = 90, string? lap = "A")
        => new(T0.AddSeconds(s), power, cad, 130, 8, s * 8.0, LapLabel: lap);

    [Fact]
    public void GrabaUnRegistroPorSegundo()
    {
        var s = new ActivitySession(250);
        s.Start(T0);
        for (int i = 1; i <= 10; i++) Assert.True(s.Tick(Tick(i, 200)));
        var a = s.Finish(T0.AddSeconds(11));
        Assert.Equal(10, a.Records.Count);
        Assert.Equal(10, a.TimerSeconds);
        Assert.Single(a.Laps);
        Assert.Equal(200, a.Summary.AvgPower);
    }

    [Fact]
    public void Copia_NoCambiaLaSesion()
    {
        var s = new ActivitySession(250);
        s.Start(T0);
        for (int i = 1; i <= 10; i++) s.Tick(Tick(i, 200));
        var copy = s.Snapshot(T0.AddSeconds(10));
        Assert.Single(copy.Laps);
        Assert.Equal(2, copy.TimerEvents.Count); // inicio y fin: la copia es una actividad completa
        Assert.Equal(SessionState.Recording, s.State);

        s.Tick(Tick(11, 200));
        var a = s.Finish(T0.AddSeconds(12));
        Assert.Equal(10, copy.Records.Count);
        Assert.Equal(11, a.Records.Count);
        Assert.Single(a.Laps);
        Assert.Equal(2, a.TimerEvents.Count);
    }

    [Fact]
    public void Autopausa_YReanudacion()
    {
        var s = new ActivitySession(250);
        s.Start(T0);
        for (int i = 1; i <= 5; i++) s.Tick(Tick(i, 200));
        for (int i = 6; i <= 15; i++) s.Tick(Tick(i, 0, 0));
        Assert.Equal(SessionState.Paused, s.State);
        s.Tick(Tick(16, 180));
        Assert.Equal(SessionState.Recording, s.State);
        var a = s.Finish(T0.AddSeconds(17));
        Assert.Equal(5 + 2 + 1, a.Records.Count);  // 2 segundos parados antes de pausar
        Assert.Equal(4, a.TimerEvents.Count);      // start, stop (autopausa), start, stop (fin)
    }

    [Fact]
    public void PerdidaDeSenal_NoActivaLaAutopausa()
    {
        var s = new ActivitySession(250);
        s.Start(T0);
        for (int i = 1; i <= 10; i++) s.Tick(Tick(i, null, null));
        Assert.Equal(SessionState.Recording, s.State);
        Assert.Equal(10, s.Records.Count);
    }

    [Fact]
    public void PausaManual_NoSeReanudaSola()
    {
        var s = new ActivitySession(250);
        s.Start(T0);
        s.Tick(Tick(1, 200));
        s.Pause(T0.AddSeconds(2));
        Assert.False(s.Tick(Tick(3, 200)));
        Assert.Equal(SessionState.Paused, s.State);
    }

    [Fact]
    public void VueltaNuevaAlCambiarDePaso()
    {
        var s = new ActivitySession(250);
        s.Start(T0);
        for (int i = 1; i <= 5; i++) s.Tick(Tick(i, 120, lap: "Calentamiento") with { LapKind = StepKind.Warmup });
        for (int i = 6; i <= 8; i++) s.Tick(Tick(i, 250, lap: "Intervalo") with { LapKind = StepKind.Interval, TargetPower = 250 });
        var a = s.Finish(T0.AddSeconds(9));
        Assert.Equal(2, a.Laps.Count);
        Assert.Equal((0, 5), (a.Laps[0].StartRecord, a.Laps[0].EndRecordExclusive));
        Assert.Equal("Intervalo", a.Laps[1].Label);
        Assert.Equal(250, a.Laps[1].TargetWatts);
    }

    [Fact]
    public void DatosSimulados_QuedanMarcados()
    {
        var roles = new DeviceRoles();
        roles.Assign(Role.Power, "sim:power");
        var live = new LiveValues(roles);
        live.Push(new Sample(Metric.Power, 200, T0, "sim:power", DataOrigin.Simulated));
        live.Push(new Sample(Metric.Power, 999, T0, "ant:11:10001", DataOrigin.Real)); // no asignado: se ignora
        Assert.True(live.AnySimulated);
        Assert.Equal(200, live.Get(Metric.Power, T0.AddSeconds(1)));
        Assert.Null(live.Get(Metric.Power, T0.AddSeconds(10)));  // caducado → sin dato
    }
}
