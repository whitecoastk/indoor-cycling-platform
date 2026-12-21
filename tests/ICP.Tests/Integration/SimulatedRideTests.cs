using ICP.Core.Devices;
using ICP.Core.Sessions;
using ICP.Core.Training;
using ICP.Devices.Simulated;
using ICP.Fit;
using ICP.Tests.Core;

namespace ICP.Tests.Integration;

/// <summary>
/// Prueba de extremo a extremo con el banco simulado: entrenamiento estructurado,
/// ERG con potenciómetro externo como fuente (power match), pérdida de señal y FIT final.
/// </summary>
public class SimulatedRideTests
{
    private static readonly DateTimeOffset T0 = new(2026, 12, 19, 18, 0, 0, TimeSpan.Zero);

    private static (RideController ride, SimulatedRig rig) Setup()
    {
        var rig = new SimulatedRig(trainerReadsHighFactor: 1.05);
        var roles = new DeviceRoles();
        roles.Assign(Role.Power, rig.PowerMeter.Id);          // el potenciómetro manda
        roles.Assign(Role.Cadence, rig.PowerMeter.Id);
        roles.Assign(Role.HeartRate, rig.HeartRate.Id);
        roles.Assign(Role.ControllableTrainer, rig.Trainer.Id);
        var session = new ActivitySession(250);
        var ride = new RideController(roles, session, rig.Trainer, WorkoutTests.Example());
        foreach (var s in new ISensor[] { rig.Trainer, rig.PowerMeter, rig.HeartRate })
        {
            s.ConnectAsync(default).Wait();
            ride.Attach(s);
            session.AddDevice(new DeviceDescriptor(s.Id, s.Name, s.Kind, s.Transport));
        }
        return (ride, rig);
    }

    [Fact]
    public async Task EntrenamientoCompleto_ErgSigueLosIntervalos_YFitValido()
    {
        var (ride, rig) = Setup();
        ride.Session.Start(T0);
        var pmByStep = new Dictionary<int, List<double>>();
        int t = 0;
        while (!ride.WorkoutFinished)
        {
            t++;
            var now = T0.AddSeconds(t);
            rig.Advance(now);
            var st = await ride.TickAsync(now);
            if (st.Workout is { } pos && pos.SecondsIntoStep > 60 && st.Metrics.Power is { } p)
                (pmByStep.TryGetValue(pos.StepIndex, out var l) ? l : pmByStep[pos.StepIndex] = new()).Add(p);
        }
        var activity = ride.Session.Finish(T0.AddSeconds(t + 1));

        // El rodillo recibió los cambios de objetivo de cada intervalo.
        Assert.Contains(rig.Trainer.CommandLog, c => c.StartsWith("ERG 12"));
        Assert.Contains(rig.Trainer.CommandLog, c => c.StartsWith("ERG 25") || c.StartsWith("ERG 26"));

        // Con power match, el potenciómetro queda a ±5 % del objetivo en cada paso
        // (tras el primer minuto), aunque el rodillo lea un 5 % alto.
        double[] targets = [120, 250, 120, 250, 120, 100];
        foreach (var (step, values) in pmByStep)
        {
            double avg = values.Skip(values.Count / 2).Average();
            Assert.InRange(avg, targets[step] * 0.95, targets[step] * 1.05);
        }

        Assert.Equal(6, activity.Laps.Count);
        Assert.True(activity.ContainsSimulatedData);
        using var ms = new MemoryStream();
        FitActivityWriter.Write(activity, ms);
        var check = FitValidator.Check(ms);
        Assert.True(check.IsValid, string.Join("; ", check.Problems));
        Assert.Equal(activity.Records.Count, check.RecordsWithTargetPower);
        Assert.Equal(1, check.MessageCounts["DeviceInfo"]); // los simulados no se declaran como sensores reales
    }

    [Fact]
    public async Task PerdidaDeSenal_SinDato_YRecuperacion()
    {
        var (ride, rig) = Setup();
        ride.Session.Start(T0);
        RideStatus st = null!;
        for (int t = 1; t <= 120; t++)
        {
            rig.PowerMeter.Transmitting = t is < 60 or > 75;   // 15 s sin potenciómetro
            var now = T0.AddSeconds(t);
            rig.Advance(now);
            st = await ride.TickAsync(now);
            if (t == 70) Assert.Null(st.Metrics.Power);          // sin dato, no 0
        }
        Assert.NotNull(st.Metrics.Power);
        var recs = ride.Session.Records;
        int missing = recs.Count(r => r.Power is null);
        Assert.InRange(missing, 10, 15);                         // caducidad de 3 s
        Assert.Equal(ErgMode.Erg, st.Erg.Mode);
    }

    [Fact]
    public async Task DejarDePedalear_SuspendeErg_SinVentanas()
    {
        var (ride, rig) = Setup();
        ride.Session.Start(T0);
        ride.Session.AutoPause = false;
        RideStatus st = null!;
        var notices = new List<string>();
        for (int t = 1; t <= 40; t++)
        {
            rig.RiderCadence = t is > 20 and < 30 ? 25 : 88;
            var now = T0.AddSeconds(t);
            rig.Advance(now);
            st = await ride.TickAsync(now);
            if (st.Notice is { } n) notices.Add(n);
        }
        Assert.Contains(notices, n => n.Contains("cadencia"));
        Assert.Contains("ERG reactivado", notices);
        Assert.Contains(rig.Trainer.CommandLog, c => c.StartsWith("SIM"));   // mientras está suspendido, SIM
        Assert.Equal(ErgMode.Erg, st.Erg.Mode);
    }
}
