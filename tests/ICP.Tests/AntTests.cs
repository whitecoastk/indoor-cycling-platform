using System.Collections.Concurrent;
using ICP.Core.Devices;
using ICP.Devices.Ant;
using ICP.Host;
using ICP.Protocols.Ant;

namespace ICP.Tests;

/// <summary>
/// Llave ANT USB falsa: contesta a las órdenes como una USB-m/USB2 real y hace de «aire»: las
/// páginas que emite un dispositivo simulado llegan a los canales abiertos que lo aceptan
/// (mismo tipo y número, o comodín sin excluirlo). Se puede desenchufar y volver a enchufar.
/// </summary>
internal sealed class FakeAntUsb : IAntUsb
{
    private sealed class Ch
    {
        public byte Type;
        public ushort Number;
        public bool Open;
        public ushort? Paired;
        public readonly List<ushort> List = new();
        public bool Exclude;
    }

    private readonly BlockingCollection<byte[]> _out = new();
    private readonly ConcurrentDictionary<byte, Ch> _ch = new();
    private volatile bool _plugged = true, _open;

    public bool RejectLowPriority { get; init; }
    public int AcksToFail { get; set; }
    public ConcurrentQueue<(byte Ch, byte[] Page)> Acknowledged { get; } = new();
    public byte[]? NetworkKey { get; private set; }

    public void Open()
    {
        if (!_plugged) throw new AntUsbException("No se encuentra la llave ANT USB. ¿Está enchufada?");
        _ch.Clear();
        while (_out.TryTake(out _)) { }
        _open = true;
    }

    public void Unplug() { _plugged = false; _open = false; }
    public void Plug() => _plugged = true;

    public int Read(byte[] buffer, int timeoutMs)
    {
        if (!_open) throw new AntUsbException("Se perdió la llave ANT (-5). ¿Se ha desenchufado?");
        if (!_out.TryTake(out var msg, Math.Min(timeoutMs, 50))) return 0;
        msg.CopyTo(buffer, 0);
        return msg.Length;
    }

    public void Dispose() => _open = false;

    private void Reply(byte id, params byte[] data) => _out.Add(new AntFrame(id, data).ToBytes());
    private void Ok(byte ch, byte msg) => Reply(AntMsg.ChannelResponse, ch, msg, 0);
    private void Event(byte ch, byte ev) => Reply(AntMsg.ChannelResponse, ch, 1, ev);

    public void Write(byte[] bytes)
    {
        if (!_open) throw new AntUsbException("Llave desenchufada.");
        Assert.True(AntFrame.TryParse(bytes, out var f, out _));
        var d = f.Payload;
        byte ch = d.Length > 0 ? d[0] : (byte)0;
        Ch C() => _ch.GetOrAdd(ch, _ => new Ch());
        switch (f.MessageId)
        {
            case AntMsg.ResetSystem: _ch.Clear(); Reply(AntMsg.StartupMessage, 0x20); break;
            case AntMsg.RequestMessage when d[1] == AntMsg.Capabilities: Reply(AntMsg.Capabilities, 8, 3, 0, 0, 0, 0); break;
            case AntMsg.RequestMessage when d[1] == AntMsg.Version: Reply(AntMsg.Version, "AP2USB1.05\0"u8.ToArray()); break;
            case AntMsg.SetNetworkKey: NetworkKey = d[1..]; Ok(0, f.MessageId); break;
            case AntMsg.LowPrioritySearchTimeout when RejectLowPriority: Reply(AntMsg.ChannelResponse, ch, f.MessageId, 0x28); break;
            case AntMsg.AssignChannel: _ch[ch] = new Ch(); Ok(ch, f.MessageId); break;
            case AntMsg.ChannelId: C().Number = (ushort)(d[1] | d[2] << 8); C().Type = d[3]; Ok(ch, f.MessageId); break;
            case AntMsg.AddChannelIdToList: C().List.Add((ushort)(d[1] | d[2] << 8)); Ok(ch, f.MessageId); break;
            case AntMsg.ConfigIdList: C().Exclude = d[2] == 1; Ok(ch, f.MessageId); break;
            case AntMsg.OpenChannel: C().Open = true; Ok(ch, f.MessageId); break;
            case AntMsg.CloseChannel:
                if (_ch.TryGetValue(ch, out var c)) c.Open = false;
                Ok(ch, f.MessageId);
                Event(ch, AntMsg.EvChannelClosed);
                break;
            case AntMsg.UnassignChannel: _ch.TryRemove(ch, out _); Ok(ch, f.MessageId); break;
            case AntMsg.AcknowledgedData:
                if (AcksToFail > 0) { AcksToFail--; Event(ch, AntMsg.EvTransferTxFailed); }
                else { Acknowledged.Enqueue((ch, d[1..9])); Event(ch, AntMsg.EvTransferTxCompleted); }
                break;
            default: Ok(ch, f.MessageId); break;
        }
    }

    /// <summary>Un dispositivo emite una página: llega a cada canal abierto que lo acepte.</summary>
    public void Air(byte type, ushort number, byte[] page, sbyte rssi = -55)
    {
        if (!_open) return;
        foreach (var (ch, c) in _ch)
        {
            if (!c.Open || c.Type != type) continue;
            if (c.Paired is { } p && p != number) continue;
            if (c.Paired is null)
            {
                if (c.Number != 0 && c.Number != number) continue;
                if (c.Number == 0 && c.Exclude && c.List.Contains(number)) continue;
                c.Paired = number;
            }
            _out.Add(new AntFrame(AntMsg.BroadcastData,
                [ch, .. page, 0xC0, (byte)number, (byte)(number >> 8), type, 1, 0x20, (byte)rssi, 0]).ToBytes());
        }
    }

    /// <summary>Simula que la llave deja de oír al dispositivo y vuelve a buscarlo.</summary>
    public void DropSignal(byte type)
    {
        foreach (var (ch, c) in _ch) if (c.Open && c.Type == type) Event(ch, AntMsg.EvRxFailGoToSearch);
    }
}

public class AntTests
{
    private const ushort X2Max = 10001, Pes = 20002, Strap = 30003, OtherStrap = 777;
    private static readonly byte[] Key = [1, 2, 3, 4, 5, 6, 7, 8];

    private static async Task Until(Func<bool> cond, int ms = 5000, Action? tick = null)
    {
        var end = DateTime.UtcNow.AddMilliseconds(ms);
        while (!cond())
        {
            if (DateTime.UtcNow > end) throw new TimeoutException();
            tick?.Invoke();
            await Task.Delay(20);
        }
    }

    private static byte[] TrainerPage(int watts, int cadence) =>
        [FecPages.SpecificTrainerDataPage, 1, (byte)cadence, 0, 0, (byte)watts, (byte)(watts >> 8 & 0x0F), 0x30];

    private static byte[] PowerPage(byte events, int watts, int cadence) =>
        [AntPowerPages.PowerOnlyPage, events, 0xFF, (byte)cadence, 0, 0, (byte)watts, (byte)(watts >> 8)];

    private static byte[] HrPage(int bpm) => [0x04, 0, 0, 0, 0, 0, 0, (byte)bpm];

    private static (DataStore Store, string Dir) NewStore()
    {
        string dir = Path.Combine(Path.GetTempPath(), "icp-ant-" + Guid.NewGuid().ToString("N"));
        return (new DataStore(dir), dir);
    }

    /// <summary>El ANT+ del teléfono da y recibe datos descifrados: pasarlos a página y leerlos no debe cambiarlos.</summary>
    [Fact]
    public void Paginas_DeIdaYVuelta()
    {
        var power = new AntPowerOnly(250, new PedalBalance(52, true), 91, 60000, 1234);
        Assert.Equal(power, AntPowerPages.DecodePowerOnly(AntPowerPages.PowerOnly(power)));
        var bare = new AntPowerOnly(1, null, null, 0, 0);
        Assert.Equal(bare, AntPowerPages.DecodePowerOnly(AntPowerPages.PowerOnly(bare)));
        Assert.Equal((byte)151, AntHeartRatePages.DecodeHeartRate(AntHeartRatePages.HeartRate(151)));

        Assert.Equal(9.25, FecPages.DecodeGeneral(FecPages.General(9.25)).SpeedMps);
        Assert.Null(FecPages.DecodeGeneral(FecPages.General(null)).SpeedMps);
        var t = FecPages.DecodeTrainer(FecPages.Trainer(7, 88, 50000, 1501));
        Assert.Equal((7, 88, 50000, 1501), (t.EventCount, t.Cadence!.Value, t.AccumulatedPower, t.InstantaneousPower!.Value));
        t = FecPages.DecodeTrainer(FecPages.Trainer(7, null, 0, null));
        Assert.Equal((null, null), (t.Cadence, t.InstantaneousPower));
        var caps = new FecCapabilities(1200, false, true, true);
        Assert.Equal(caps, FecPages.DecodeCapabilities(FecPages.Capabilities(caps)));

        Assert.Equal(203.25, FecPages.DecodeTargetPower(FecPages.TargetPower(203.25)));
        Assert.Equal((0.51, -20, 0.8), FecPages.DecodeWind(FecPages.WindResistance(0.51, -20, 0.8)));
        var (grade, crr) = FecPages.DecodeTrack(FecPages.TrackResistance(-7.35, 0.004));
        Assert.Equal((-7.35, 0.004), (Math.Round(grade, 4), Math.Round(crr, 6)));
        var (rider, bike, wheel) = FecPages.DecodeUser(FecPages.UserConfiguration(72.4, 8.35, 0.668));
        Assert.Equal((72.4, 8.35, 0.668), (rider, Math.Round(bike, 4), wheel));
    }

    [Theory]
    [InlineData("0x01, 0x23, 0x45, 0x67, 0x89, 0xAB, 0xCD, 0xEF")]
    [InlineData("0123456789ABCDEF")]
    [InlineData("01 23 45 67 89 ab cd ef\n")]
    public void Clave_AceptaLosFormatosHabituales(string text) =>
        Assert.Equal("0123456789ABCDEF", Convert.ToHexString(DataStore.ParseAntKey(text)!));

    [Theory]
    [InlineData("")]
    [InlineData("0123456789ABCD")]
    [InlineData("0123456789ABCDEF00")]
    public void Clave_RechazaLongitudesIncorrectas(string text) => Assert.Null(DataStore.ParseAntKey(text));

    [Fact]
    public async Task SinClave_LaLlaveSeAbrePeroNoEscucha_YAlGuardarlaQuedaLista()
    {
        var (store, _) = NewStore();
        var usb = new FakeAntUsb();
        await using var radio = new AntRadio(() => usb, store.LoadAntKey) { RetryDelay = TimeSpan.FromMilliseconds(50) };
        radio.Start();
        await Until(() => radio.Status == AntStatus.NoKey);
        Assert.Equal("AP2USB1.05", radio.StickVersion);
        Assert.Null(usb.NetworkKey);
        Assert.Throws<InvalidOperationException>(() => radio.StartSearch(TimeSpan.FromSeconds(5)));

        store.SaveAntKey("0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08");
        radio.KeyChanged();
        await Until(() => radio.Status == AntStatus.Ready);
        Assert.Equal(Key, usb.NetworkKey);
    }

    [Fact]
    public void Clave_LaDelExeSoloSeUsaSiElUsuarioNoGuardoLaSuya()
    {
        var (store, _) = NewStore();
        Assert.False(store.HasAntKey);

        store.BuiltInAntKey = DataStore.ParseAntKey("0123456789ABCDEF");
        Assert.Equal(Convert.FromHexString("0123456789ABCDEF"), store.LoadAntKey());

        store.SaveAntKey("0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08");
        Assert.Equal(Key, store.LoadAntKey());
    }

    [Fact]
    public async Task SinLlave_LoDiceYLaEncuentraAlEnchufarla()
    {
        var usb = new FakeAntUsb();
        usb.Unplug();
        await using var radio = new AntRadio(() => usb, () => Key) { RetryDelay = TimeSpan.FromMilliseconds(50) };
        radio.Start();
        await Until(() => radio.Status == AntStatus.NoStick);
        usb.Plug();
        await Until(() => radio.Status == AntStatus.Ready);
    }

    [Fact]
    public async Task Busqueda_EncuentraUnoDeCadaTipo_YSigueBuscandoOtrosDelMismoTipo()
    {
        var usb = new FakeAntUsb();
        await using var radio = new AntRadio(() => usb, () => Key);
        radio.Start();
        await Until(() => radio.Status == AntStatus.Ready);
        radio.StartSearch(TimeSpan.FromSeconds(30));
        Assert.True(radio.Searching);

        await Until(() => radio.Found.Count == 4, tick: () =>
        {
            usb.Air(AntFecProfile.DeviceType, X2Max, TrainerPage(0, 0), -48);
            usb.Air(AntPowerPages.DeviceType, Pes, PowerPage(1, 0, 0));
            usb.Air(AntHeartRatePages.DeviceType, Strap, HrPage(60));
            usb.Air(AntHeartRatePages.DeviceType, OtherStrap, HrPage(70)); // la exclusión deja oír la segunda banda
        });
        Assert.Contains(radio.Found, f => f.Kind == DeviceKind.SmartTrainer && f.Number == X2Max && f.Rssi == -48);
        Assert.Contains(radio.Found, f => f.Kind == DeviceKind.HeartRateMonitor && f.Number == OtherStrap);

        radio.StopSearch();
        Assert.False(radio.Searching);
    }

    [Fact]
    public async Task Busqueda_FuncionaAunqueLaLlaveNoAdmitaBusquedaDeBajaPrioridad()
    {
        var usb = new FakeAntUsb { RejectLowPriority = true };
        await using var radio = new AntRadio(() => usb, () => Key);
        radio.Start();
        await Until(() => radio.Status == AntStatus.Ready);
        radio.StartSearch(TimeSpan.FromSeconds(30));
        await Until(() => radio.Found.Count == 1, tick: () => usb.Air(AntHeartRatePages.DeviceType, Strap, HrPage(60)));
    }

    [Fact]
    public async Task TresSensoresALaVez_DatosEnVivo_YLaPotenciaSaleDelPotenciometro()
    {
        var (store, _) = NewStore();
        var usb = new FakeAntUsb();
        var ant = new AntRadio(() => usb, () => Key);
        await using var devices = new DeviceManager(store, null, ant);
        await devices.StartAsync();
        await Until(() => devices.Ant == AntStatus.Ready);

        devices.StartScan();
        await Until(() => devices.Found().Count == 3, tick: () =>
        {
            usb.Air(AntFecProfile.DeviceType, X2Max, TrainerPage(230, 88));
            usb.Air(AntPowerPages.DeviceType, Pes, PowerPage(1, 205, 90));
            usb.Air(AntHeartRatePages.DeviceType, Strap, HrPage(131));
        });
        Assert.All(devices.Found(), f => Assert.Equal(Transport.Ant, f.Transport));
        devices.StopScan();

        foreach (var f in devices.Found()) devices.Add(f.Address, f.Kind, null, Transport.Ant);
        Assert.Equal(3, store.LoadDevices().Count(d => d.Transport == Transport.Ant));

        byte ev = 1;
        await Until(() => devices.Sensors.All(s => s.State == ConnectionState.Connected), tick: () =>
        {
            usb.Air(AntFecProfile.DeviceType, X2Max, TrainerPage(230, 88));
            usb.Air(AntPowerPages.DeviceType, Pes, PowerPage(ev++, 205, 90));
            usb.Air(AntHeartRatePages.DeviceType, Strap, HrPage(131));
        });
        Assert.Equal(205, devices.LiveValues($"ant:0B:{Pes}")["power"]);
        Assert.Equal(131, devices.LiveValues($"ant:78:{Strap}")["heartRate"]);
        Assert.Equal(230, devices.LiveValues($"ant:11:{X2Max}")["power"]);

        var roles = devices.PlanRoles();
        Assert.Equal($"ant:0B:{Pes}", roles.All[Role.Power]);
        Assert.Equal($"ant:11:{X2Max}", roles.All[Role.ControllableTrainer]);
        Assert.Equal($"ant:78:{Strap}", roles.All[Role.HeartRate]);
    }

    [Fact]
    public async Task Rodillo_ErgSeEnviaConConfirmacion_YSeReintentaSiNoConfirma()
    {
        var usb = new FakeAntUsb();
        await using var radio = new AntRadio(() => usb, () => Key);
        radio.Start();
        await Until(() => radio.Status == AntStatus.Ready);
        var trainer = new AntFecTrainer(radio, X2Max, "X2 Max");
        var written = new ConcurrentQueue<byte[]>();
        trainer.PageWritten += written.Enqueue;
        _ = trainer.ConnectAsync(CancellationToken.None);
        await Until(() => trainer.State == ConnectionState.Connected, tick: () => usb.Air(AntFecProfile.DeviceType, X2Max, TrainerPage(0, 0)));

        // Al conectar pide las capacidades (página 70 → 54).
        await Until(() => written.Any(p => p[0] == 70 && p[6] == FecPages.CapabilitiesPage));

        usb.AcksToFail = 2;
        await trainer.SetTargetPowerAsync(200, CancellationToken.None);
        await Until(() => usb.Acknowledged.Any(a => a.Page[0] == 49), 6000);
        var erg = usb.Acknowledged.Last(a => a.Page[0] == 49).Page;
        Assert.Equal(200 * 4, erg[6] | erg[7] << 8);
        Assert.Equal(0, usb.AcksToFail); // los dos fallos se reintentaron
        Assert.Equal(200, trainer.TargetWatts);
        await trainer.DisconnectAsync();
    }

    [Fact]
    public async Task LlaveDesenchufada_SensoresPierdenSenal_YAlVolverReenviaElErg()
    {
        var usb = new FakeAntUsb();
        await using var radio = new AntRadio(() => usb, () => Key) { RetryDelay = TimeSpan.FromMilliseconds(50) };
        radio.Start();
        await Until(() => radio.Status == AntStatus.Ready);
        var trainer = new AntFecTrainer(radio, X2Max, "X2 Max");
        _ = trainer.ConnectAsync(CancellationToken.None);
        await Until(() => trainer.State == ConnectionState.Connected, tick: () => usb.Air(AntFecProfile.DeviceType, X2Max, TrainerPage(150, 85)));
        await trainer.SetTargetPowerAsync(180, CancellationToken.None);
        await Until(() => usb.Acknowledged.Any(a => a.Page[0] == 49));

        usb.Unplug();
        await Until(() => trainer.State == ConnectionState.Lost && radio.Status == AntStatus.NoStick);
        Assert.Equal("Se perdió la llave ANT+.", trainer.LastError);

        while (usb.Acknowledged.TryDequeue(out _)) { }
        usb.Plug();
        await Until(() => trainer.State == ConnectionState.Connected, tick: () => usb.Air(AntFecProfile.DeviceType, X2Max, TrainerPage(150, 85)));
        await Until(() => usb.Acknowledged.Any(a => a.Page[0] == 49));
        await trainer.DisconnectAsync();
    }

    [Fact]
    public async Task SenalPerdida_PasaAReconectando_YVuelveConElSiguienteDato()
    {
        var usb = new FakeAntUsb();
        await using var radio = new AntRadio(() => usb, () => Key);
        radio.Start();
        await Until(() => radio.Status == AntStatus.Ready);
        var hr = new AntHeartRateMonitor(radio, Strap, "Banda");
        var states = new ConcurrentQueue<ConnectionState>();
        hr.StateChanged += states.Enqueue;
        _ = hr.ConnectAsync(CancellationToken.None);
        await Until(() => hr.State == ConnectionState.Connected, tick: () => usb.Air(AntHeartRatePages.DeviceType, Strap, HrPage(120)));

        usb.DropSignal(AntHeartRatePages.DeviceType);
        await Until(() => hr.State == ConnectionState.Reconnecting);
        usb.Air(AntHeartRatePages.DeviceType, Strap, HrPage(121));
        await Until(() => hr.State == ConnectionState.Connected);
        Assert.Contains(ConnectionState.Reconnecting, states);
        await hr.DisconnectAsync();
        Assert.Equal(ConnectionState.Disconnected, hr.State);
    }

    [Fact]
    public void Potenciometro_BalanceSoloSiSabeDeQuePiernaEs()
    {
        var radio = new AntRadio(() => new FakeAntUsb(), () => Key);
        var pm = new AntPowerMeter(radio, Pes, "PES");
        var samples = new List<Sample>();
        pm.SampleReceived += samples.Add;
        IAntChannelUserTestHook.Page(pm, [0x10, 1, 0x80 | 52, 90, 0, 0, 200, 0]);
        IAntChannelUserTestHook.Page(pm, [0x10, 2, 48, 90, 0, 0, 210, 0]); // sin bit de pierna derecha
        Assert.Equal([52.0], samples.Where(s => s.Metric == Metric.PedalBalance).Select(s => s.Value));
        Assert.Equal([200.0, 210.0], samples.Where(s => s.Metric == Metric.Power).Select(s => s.Value));
    }
}

/// <summary>Acceso de prueba a la entrada de páginas de un sensor ANT+ sin llave.</summary>
internal static class IAntChannelUserTestHook
{
    public static void Page(AntSensor sensor, byte[] page) => ((IAntChannelUser)sensor).OnPage(page, null, null);
}
