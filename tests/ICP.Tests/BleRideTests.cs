using System.Collections.Concurrent;
using ICP.Core.Devices;
using ICP.Core.Workouts;
using ICP.Devices.Ble;
using ICP.Host;
using ICP.Protocols.Ant;
using ICP.Protocols.Ble;

namespace ICP.Tests;

/// <summary>Radio falsa: entrega conexiones falsas por dirección.</summary>
internal sealed class FakeRadio(Dictionary<ulong, Func<FakeLink>> devices) : IBleRadio
{
    public ConcurrentDictionary<ulong, FakeLink> Current { get; } = new();
    public bool Scanning { get; private set; }
    public event Action<BleAdvertisement>? Advertised;
    public Task<RadioStatus> GetStatusAsync() => Task.FromResult(RadioStatus.Ready);
    public void StartScan() => Scanning = true;
    public void StopScan() => Scanning = false;
    public void Announce(BleAdvertisement a) => Advertised?.Invoke(a);
    public IGattLink CreateLink(ulong address) => Current[address] = devices[address]();
}

public class BleRideTests
{
    private const ulong Trainer = 0xAABBCCDDEE01, Power = 0xC0FFEE000001, Hr = 0xC0FFEE000002;

    private static async Task Until(Func<bool> cond, int ms = 5000)
    {
        var end = DateTime.UtcNow.AddMilliseconds(ms);
        while (!cond())
        {
            if (DateTime.UtcNow > end) throw new TimeoutException();
            await Task.Delay(10);
        }
    }

    [Fact]
    public async Task Actividad_ConDispositivosReales_PotenciaDelPotenciometroYErgAlRodillo()
    {
        string dir = Path.Combine(Path.GetTempPath(), "icp-ble-" + Guid.NewGuid().ToString("N"));
        var store = new DataStore(dir);
        var radio = new FakeRadio(new()
        {
            [Trainer] = () => new FakeLink(GattIds.FecService, GattIds.CyclingPowerService),
            [Power] = () => new FakeLink(GattIds.CyclingPowerService),
            [Hr] = () => new FakeLink(GattIds.HeartRateService),
        });
        await using var devices = new DeviceManager(store, radio);
        await devices.StartAsync();

        // La búsqueda solo enseña lo que sirve para entrenar, y clasifica el X2 Max por su nombre.
        radio.Announce(new(Trainer, "Think X211-0010001", [GattIds.CyclingPowerService], -60, DateTimeOffset.Now));
        radio.Announce(new(Power, "PES P515", [GattIds.CyclingPowerService], -70, DateTimeOffset.Now));
        radio.Announce(new(0x1234, "Auriculares", [], -50, DateTimeOffset.Now));
        Assert.Equal([DeviceKind.SmartTrainer, DeviceKind.PowerMeter], devices.Found().Select(f => f.Kind));

        devices.Add(BleAddress.Format(Trainer), DeviceKind.SmartTrainer, null);
        devices.Add(BleAddress.Format(Power), DeviceKind.PowerMeter, null);
        devices.Add(BleAddress.Format(Hr), DeviceKind.HeartRateMonitor, "Banda");
        await Until(() => devices.Sensors.Count() == 3 && devices.Sensors.All(s => s.State == ConnectionState.Connected));
        Assert.Equal(3, store.LoadDevices().Count); // emparejados guardados para la próxima vez

        var roles = devices.PlanRoles();
        Assert.Equal(BleAddress.DeviceId(Power), roles[Role.Power]);          // el potenciómetro manda
        Assert.Equal(BleAddress.DeviceId(Trainer), roles[Role.ControllableTrainer]);

        // Datos: el potenciómetro marca 205 W y el rodillo 230 W (no debe usarse).
        using var feed = new CancellationTokenSource();
        var feeding = Task.Run(async () =>
        {
            ushort revs = 0, t = 0;
            while (!feed.IsCancellationRequested)
            {
                revs += 1; t += 683; // ~90 rpm
                radio.Current[Power].Notify(GattIds.CyclingPowerMeasurement, [0x20, 0, 205, 0, (byte)revs, (byte)(revs >> 8), (byte)t, (byte)(t >> 8)]);
                radio.Current[Trainer].Notify(GattIds.FecNotify, AntFrame.Data(AntFrame.BroadcastData, 5, [0x19, 1, 90, 0, 0, 230, 0x00, 0x30]).ToBytes());
                radio.Current[Hr].Notify(GattIds.HeartRateMeasurement, [0x00, 140]);
                await Task.Delay(200);
            }
        });

        var workout = new Workout("ERG 200", null, [new WorkoutStep(StepKind.Steady, 60, new Watts(200))]);
        var profile = new Profile();
        var sources = new RideSources(devices.Sensors.ToList(), roles, devices.Trainer, null);
        var ride = new RideRunner(profile, store, null, workout, sources, timeScale: 30);
        ride.Start();
        await Until(() => ride.Last is { Elapsed: >= 3 }, 8000);

        var tick = ride.Last!;
        Assert.False(tick.Simulated);
        Assert.InRange(tick.Power!.Value, 204, 206);
        Assert.Equal(140, tick.HeartRate);
        Assert.Equal(200, tick.Target);
        var trainerLink = radio.Current[Trainer];
        await Until(() => trainerLink.Writes.Any(w => w[4] == FecPages.TargetPowerPage));

        var summary = await ride.FinishAsync();
        feed.Cancel();
        await feeding;
        Assert.False(summary.Entry.Simulated);
        Assert.DoesNotContain("SIMULADO", summary.Entry.FitPath);
        Assert.True(summary.Entry.FitValid);
        // Al terminar, el rodillo queda en llano (SIM 0 %) y los sensores siguen conectados.
        await Until(() => trainerLink.Writes.Any(w => w[4] == FecPages.TrackResistancePage));
        Assert.All(devices.Sensors, s => Assert.Equal(ConnectionState.Connected, s.State));
        await ride.DisposeAsync();
        Directory.Delete(dir, true);
    }
}
