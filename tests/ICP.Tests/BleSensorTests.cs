using System.Collections.Concurrent;
using ICP.Core.Devices;
using ICP.Devices.Ble;
using ICP.Protocols.Ant;
using ICP.Protocols.Ble;

namespace ICP.Tests;

/// <summary>Conexión GATT falsa: permite probar los sensores BLE sin radio.</summary>
internal sealed class FakeLink(params Guid[] services) : IGattLink
{
    public int FailOpens { get; set; }
    public int FailWrites { get; set; }
    public bool Opened { get; private set; }
    public bool Disposed { get; private set; }
    public ConcurrentDictionary<Guid, Action<byte[]>> Subs { get; } = new();
    public ConcurrentQueue<byte[]> Writes { get; } = new();
    public event Action? Lost;

    public Task OpenAsync(CancellationToken ct)
    {
        if (FailOpens-- > 0) throw new InvalidOperationException("El dispositivo no responde.");
        Opened = true;
        return Task.CompletedTask;
    }

    public bool HasService(Guid service) => services.Contains(service);

    public Task SubscribeAsync(Guid service, Guid characteristic, Action<byte[]> onValue, CancellationToken ct)
    {
        Subs[characteristic] = onValue;
        return Task.CompletedTask;
    }

    public Task WriteAsync(Guid service, Guid characteristic, byte[] value, CancellationToken ct)
    {
        if (FailWrites-- > 0) throw new InvalidOperationException("Escritura rechazada.");
        Writes.Enqueue(value);
        return Task.CompletedTask;
    }

    public void Notify(Guid characteristic, byte[] data) => Subs[characteristic](data);
    public void Drop() => Lost?.Invoke();

    public ValueTask DisposeAsync() { Disposed = true; return ValueTask.CompletedTask; }
}

public class BleSensorTests
{
    private static readonly IReadOnlyList<TimeSpan> Fast = [TimeSpan.FromMilliseconds(10)];

    private static async Task Until(Func<bool> cond, int ms = 3000)
    {
        var end = DateTime.UtcNow.AddMilliseconds(ms);
        while (!cond())
        {
            if (DateTime.UtcNow > end) throw new TimeoutException("La condición no se cumplió a tiempo.");
            await Task.Delay(5);
        }
    }

    private static byte[] FecFrame(byte[] page) => AntFrame.Data(AntFrame.BroadcastData, AntFrame.BleFecChannel, page).ToBytes();

    [Fact]
    public async Task Potenciometro_PotenciaBalanceYCadencia()
    {
        var link = new FakeLink(GattIds.CyclingPowerService);
        var now = new DateTimeOffset(2026, 12, 19, 10, 0, 0, TimeSpan.Zero);
        var pm = new BlePowerMeter(0xAABBCCDDEE01, "PES P515", () => link) { Clock = () => now, RetryDelays = Fast };
        var samples = new List<Sample>();
        pm.SampleReceived += samples.Add;
        await pm.ConnectAsync(CancellationToken.None);

        // flags: balance presente (0x01) + referencia izquierda (0x02) + biela (0x20)
        byte[] Cps(short watts, byte balanceHalfPct, ushort revs, ushort t) =>
            [0x23, 0x00, (byte)watts, (byte)(watts >> 8), balanceHalfPct, (byte)revs, (byte)(revs >> 8), (byte)t, (byte)(t >> 8)];
        link.Notify(GattIds.CyclingPowerMeasurement, Cps(250, 104, 100, 0));
        now = now.AddSeconds(2);
        link.Notify(GattIds.CyclingPowerMeasurement, Cps(252, 104, 103, 2048)); // 3 vueltas en 2 s = 90 rpm

        Assert.Equal(252, samples.Last(s => s.Metric == Metric.Power).Value);
        Assert.Equal(48, samples.Last(s => s.Metric == Metric.PedalBalance).Value); // 52 % izquierda → 48 % derecha
        Assert.Equal(90, samples.Last(s => s.Metric == Metric.Cadence).Value);
        Assert.All(samples, s => Assert.Equal(DataOrigin.Real, s.Origin));
        Assert.Equal("ble:AA:BB:CC:DD:EE:01", pm.Id);
        await pm.DisconnectAsync();
    }

    [Fact]
    public async Task Banda_IgnoraCeroSinContacto()
    {
        var link = new FakeLink(GattIds.HeartRateService);
        var hr = new BleHeartRateMonitor(1, "Banda", () => link) { RetryDelays = Fast };
        var values = new List<double>();
        hr.SampleReceived += s => values.Add(s.Value);
        await hr.ConnectAsync(CancellationToken.None);
        link.Notify(GattIds.HeartRateMeasurement, [0x00, 142]);
        link.Notify(GattIds.HeartRateMeasurement, [0x00, 0]);
        link.Notify(GattIds.HeartRateMeasurement, [0x01, 0x90, 0x00]); // formato de 16 bits
        Assert.Equal([142.0, 144.0], values);
        await hr.DisconnectAsync();
    }

    [Fact]
    public async Task Rodillo_DecodificaPaginasYEnviaErg()
    {
        var link = new FakeLink(GattIds.FecService);
        var trainer = new BleFecTrainer(2, "Think X211", () => link) { RetryDelays = Fast };
        var samples = new List<Sample>();
        trainer.SampleReceived += samples.Add;
        await trainer.ConnectAsync(CancellationToken.None);

        // Al conectar pide la página 54 (capacidades).
        await Until(() => link.Writes.Any(w => w[4] == FecPages.RequestPage));
        // Página 25: cadencia 85, potencia 0x0C8 = 200 W. Página 54: ERG + SIM + resistencia, máx. 2000 N.
        link.Notify(GattIds.FecNotify, FecFrame([0x19, 1, 85, 0, 0, 0xC8, 0x00, 0x30]));
        link.Notify(GattIds.FecNotify, FecFrame([0x36, 0xFF, 0xFF, 0xFF, 0xFF, 0xD0, 0x07, 0x07]));
        Assert.Equal(200, samples.Single(s => s.Metric == Metric.Power).Value);
        Assert.Equal(85, samples.Single(s => s.Metric == Metric.Cadence).Value);
        Assert.Equal(new TrainerCapabilities(true, true, true, 2000), trainer.Capabilities);

        await trainer.SetTargetPowerAsync(180, CancellationToken.None);
        byte[] expected = FecFrame(FecPages.TargetPower(180));
        expected[2] = AntFrame.AcknowledgedData;
        expected[^1] = AntFrame.Checksum(expected.AsSpan(0, expected.Length - 1));
        await Until(() => link.Writes.Any(w => w.SequenceEqual(expected)));
        Assert.Equal(180, trainer.TargetWatts);
        await trainer.DisconnectAsync();
    }

    [Fact]
    public async Task Reconecta_TrasFallosYReenviaLaOrdenAlRodillo()
    {
        var links = new List<FakeLink>();
        FakeLink Next()
        {
            // Los dos primeros intentos fallan, como en la prueba H1 con poca señal.
            var l = new FakeLink(GattIds.FecService) { FailOpens = links.Count < 2 ? 1 : 0 };
            links.Add(l);
            return l;
        }
        var trainer = new BleFecTrainer(3, "Think X211", Next) { RetryDelays = Fast };
        var states = new ConcurrentQueue<ConnectionState>();
        trainer.StateChanged += states.Enqueue;

        await trainer.ConnectAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Equal(3, links.Count);
        Assert.All(links.Take(2), l => Assert.True(l.Disposed));
        await trainer.SetTargetPowerAsync(220, CancellationToken.None);
        await Until(() => links[2].Writes.Any(w => w[4] == FecPages.TargetPowerPage));

        links[2].Drop(); // se corta la conexión en mitad del entrenamiento
        await Until(() => links.Count == 4 && trainer.State == ConnectionState.Connected);
        Assert.Contains(ConnectionState.Lost, states);
        Assert.Contains(ConnectionState.Reconnecting, states);
        // El rodillo olvida el objetivo al reconectar: hay que volver a enviarlo.
        await Until(() => links[3].Writes.Any(w => w[4] == FecPages.TargetPowerPage));
        await trainer.DisconnectAsync();
        Assert.Equal(ConnectionState.Disconnected, trainer.State);
    }

    [Fact]
    public async Task Silencio_SeTrataComoConexionPerdida()
    {
        var links = new List<FakeLink>();
        var hr = new BleHeartRateMonitor(4, "Banda", () => { var l = new FakeLink(GattIds.HeartRateService); links.Add(l); return l; })
        {
            RetryDelays = Fast,
            SilenceTimeout = TimeSpan.FromMilliseconds(80),
        };
        var states = new ConcurrentQueue<ConnectionState>();
        hr.StateChanged += states.Enqueue;
        await hr.ConnectAsync(CancellationToken.None);
        await Until(() => links.Count >= 2);
        Assert.Contains(ConnectionState.Lost, states);
        Assert.True(links[0].Disposed);
        await hr.DisconnectAsync();
    }

    [Fact]
    public async Task EscrituraFallida_SeReintenta()
    {
        var link = new FakeLink(GattIds.FecService);
        var trainer = new BleFecTrainer(5, "Think X211", () => link) { RetryDelays = Fast };
        await trainer.ConnectAsync(CancellationToken.None);
        await Until(() => !link.Writes.IsEmpty);
        link.FailWrites = 1;
        await trainer.SetSimulationAsync(new SimParams(4), CancellationToken.None);
        await Until(() => link.Writes.Any(w => w[4] == FecPages.TrackResistancePage), 4000);
        await trainer.DisconnectAsync();
    }

    [Fact]
    public async Task SinServicio_ExplicaElMotivo()
    {
        var pm = new BlePowerMeter(6, "Otro", () => new FakeLink(GattIds.HeartRateService)) { RetryDelays = [TimeSpan.FromSeconds(5)] };
        _ = pm.ConnectAsync(CancellationToken.None);
        await Until(() => pm.LastError is not null);
        Assert.Contains("Cycling Power", pm.LastError);
        Assert.Equal(1, pm.FailedAttempts);
        await pm.DisconnectAsync();
    }

    [Theory]
    [InlineData("Think X211-0010001", new[] { "00001818-0000-1000-8000-00805f9b34fb" }, DeviceKind.SmartTrainer)]
    [InlineData("PES P515", new[] { "00001818-0000-1000-8000-00805f9b34fb" }, DeviceKind.PowerMeter)]
    [InlineData(null, new[] { "0000180d-0000-1000-8000-00805f9b34fb" }, DeviceKind.HeartRateMonitor)]
    [InlineData("KICKR", new[] { "6e40fec1-b5a3-f393-e0a9-e50e24dcca9e" }, DeviceKind.SmartTrainer)]
    public void Clasifica_PorServiciosYNombre(string? name, string[] services, DeviceKind kind)
        => Assert.Equal(kind, BleClassifier.Classify(services.Select(Guid.Parse).ToList(), name));

    [Fact]
    public void Direcciones_FormatoYLectura()
    {
        Assert.Equal("AA:BB:CC:DD:EE:01", BleAddress.Format(0xAABBCCDDEE01));
        Assert.Equal(0xAABBCCDDEE01UL, BleAddress.Parse("AA:BB:CC:DD:EE:01"));
    }
}
