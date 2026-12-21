using System.Text.Json.Nodes;
using ICP.Core.Devices;
using ICP.Core.Sessions;
using ICP.Core.Simulation;
using ICP.Devices.Simulated;
using ICP.Host;
using ICP.Protocols.Ant;

namespace ICP.Tests.Core;

/// <summary>Rebufo: menos resistencia del aire en la física y en el rodillo (FE-C página 50).</summary>
public class DraftingTests
{
    private static readonly DateTimeOffset T0 = new(2026, 12, 20, 18, 0, 0, TimeSpan.Zero);

    [Fact]
    public void ARueda_MismaPotencia_VaMasRapido()
    {
        var solo = new BikePhysics();
        var draft = new BikePhysics { DraftFactor = 0.7 };
        double vSolo = solo.SteadySpeed(200, 0) * 3.6, vDraft = draft.SteadySpeed(200, 0) * 3.6;
        // 200 W en llano: unos 33 km/h solo; con un 30 % menos de CdA, unos 3-4 km/h más.
        Assert.InRange(vSolo, 31, 35);
        Assert.InRange(vDraft - vSolo, 2.5, 5);
        // En una subida del 8 % el aire pesa poco: la ganancia es mucho menor.
        double climbGain = draft.SteadySpeed(200, 8) - solo.SteadySpeed(200, 8);
        Assert.True(climbGain * 3.6 < 0.6, $"subiendo gana {climbGain * 3.6:0.00} km/h");
    }

    [Theory]
    [InlineData(0.1, 0.5)]
    [InlineData(1.4, 1)]
    [InlineData(double.NaN, 1)]
    public void FactorFueraDeRango_SeLimita(double input, double expected)
        => Assert.Equal(expected, new BikePhysics { DraftFactor = input }.DraftFactor);

    [Fact]
    public void Pagina50_LlevaElFactorDeRebufo()
    {
        var p = FecPages.WindResistance(0.51, 0, 0.72);
        Assert.Equal(0x32, p[0]);
        Assert.Equal(72, p[7]);
        Assert.Equal(100, FecPages.WindResistance(0.51)[7]);
    }

    [Fact]
    public async Task EnSim_ElRebufoSeMandaAlRodillo_SoloCuandoCambia()
    {
        var rig = new SimulatedRig(seed: 3) { RiderFreePower = 220 };
        var roles = new DeviceRoles();
        roles.Assign(Role.Power, rig.Trainer.Id);
        roles.Assign(Role.ControllableTrainer, rig.Trainer.Id);
        var ride = new RideController(roles, new ActivitySession(250), rig.Trainer, null, RideMode.Sim);
        await rig.Trainer.ConnectAsync(default);
        ride.Attach(rig.Trainer);
        ride.Session.Start(T0);

        for (int t = 1; t <= 3; t++) { rig.Advance(T0.AddSeconds(t)); await ride.TickAsync(T0.AddSeconds(t)); }
        Assert.Equal(1, rig.Trainer.Drafting);

        ride.DraftFactor = 0.74;
        for (int t = 4; t <= 6; t++) { rig.Advance(T0.AddSeconds(t)); await ride.TickAsync(T0.AddSeconds(t)); }
        Assert.Equal(0.74, rig.Trainer.Drafting);
        Assert.Single(rig.Trainer.CommandLog, c => c.Contains("rebufo 0.74") || c.Contains("rebufo 0,74"));

        ride.DraftFactor = 1;
        rig.Advance(T0.AddSeconds(7)); await ride.TickAsync(T0.AddSeconds(7));
        Assert.Equal(1, rig.Trainer.Drafting);
    }

    [Fact]
    public async Task Bridge_RideDraft_LlegaAlTick()
    {
        var store = new DataStore(Path.Combine(Path.GetTempPath(), "icp-draft-" + Guid.NewGuid().ToString("N")));
        await using var app = new AppService(store);
        var replies = new List<JsonNode>();
        var ticks = new List<JsonNode>();
        app.Send += m => { var n = JsonNode.Parse(m)!; lock (replies) { if (n["event"]?.GetValue<string>() == "ride.tick") ticks.Add(n["data"]!); else replies.Add(n); } };

        await app.HandleAsync("""{"id":1,"type":"ride.start","payload":{"workoutId":null,"simulated":true,"timeScale":20}}""");
        await app.HandleAsync("""{"id":2,"type":"ride.draft","payload":{"factor":0.8}}""");
        lock (replies) Assert.True(replies.Last()["ok"]!.GetValue<bool>(), replies.Last().ToJsonString());
        for (int i = 0; i < 50; i++)
        {
            await Task.Delay(50);
            lock (replies) if (ticks.Any(t => Math.Abs(t["draft"]!.GetValue<double>() - 0.8) < 1e-9)) break;
        }
        lock (replies) Assert.Contains(ticks, t => Math.Abs(t["draft"]!.GetValue<double>() - 0.8) < 1e-9);
        await app.HandleAsync("""{"id":3,"type":"ride.discard"}""");
    }
}
