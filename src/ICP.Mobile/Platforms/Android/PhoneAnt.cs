using System.Collections.Concurrent;
using System.Globalization;
using Android.Content;
using Android.Content.PM;
using Com.Dsi.Ant.Plugins.Antplus.Pcc;
using Com.Dsi.Ant.Plugins.Antplus.Pcc.Defines;
using Com.Dsi.Ant.Plugins.Antplus.Pccbase;
using ICP.Core.Devices;
using ICP.Devices.Ant;
using ICP.Protocols.Ant;
using Java.Math;
using EnumSet = Java.Util.EnumSet;
using DeviceType = Com.Dsi.Ant.Plugins.Antplus.Pcc.Defines.DeviceType;
using Fe = Com.Dsi.Ant.Plugins.Antplus.Pcc.AntPlusFitnessEquipmentPcc;
using MultiDeviceSearch = Com.Dsi.Ant.Plugins.Antplus.Pcc.MultiDeviceSearch;
using Power = Com.Dsi.Ant.Plugins.Antplus.Pcc.AntPlusBikePowerPcc;
using Pulse = Com.Dsi.Ant.Plugins.Antplus.Pcc.AntPlusHeartRatePcc;
using Result = Com.Dsi.Ant.Plugins.Antplus.Pcc.Defines.RequestAccessResult;

namespace ICP.Mobile;

/// <summary>
/// ANT+ del teléfono con la biblioteca oficial (ANT+ PluginLib). Quien maneja la radio, y tiene la clave
/// de red, son las apps «ANT Radio Service» y «ANT+ Plugins Service».
/// </summary>
internal sealed class PhoneAnt : IAntRadio
{
    private readonly ConcurrentDictionary<IAntChannelUser, PhoneAntLink> _links = new();
    private readonly ConcurrentDictionary<(DeviceKind, ushort), AntFound> _found = new();
    private MultiDeviceSearch? _search;

    internal static Context App => Android.App.Application.Context;

    public AntStatus Status { get; private set; } = AntStatus.Unsupported;
    public bool Searching => _search is not null;
    public IReadOnlyCollection<AntFound> Found => _found.Values.ToList();
    public event Action? Changed;

    public void Start()
    {
        bool radio = Installed("com.dsi.ant.service.socket"), plugins = Installed("com.dsi.ant.plugins.antplus");
        // Los fabricantes que montan ANT+ añaden esta biblioteca al sistema.
        bool hardware = App.PackageManager!.GetSystemSharedLibraryNames()?.Contains("com.dsi.ant.antradio_library") ?? false;
        SetStatus(radio && plugins ? AntStatus.Ready : radio || plugins || hardware ? AntStatus.NoService : AntStatus.Unsupported);
        foreach (var link in _links.Values) link.Open();
    }

    private static bool Installed(string package)
    {
        try { return App.PackageManager!.GetApplicationEnabledSetting(package) is ComponentEnabledState.Default or ComponentEnabledState.Enabled; }
        catch (Java.Lang.IllegalArgumentException) { return false; } // no existe
    }

    internal void SetStatus(AntStatus s)
    {
        if (Status == s) return;
        Status = s;
        Changed?.Invoke();
    }

    /// <summary>La para DeviceManager cuando pasa el tiempo.</summary>
    public void StartSearch(TimeSpan duration)
    {
        StopSearch();
        _search = new MultiDeviceSearch(App, EnumSet.Of(DeviceType.FitnessEquipment!, DeviceType.BikePower!, DeviceType.Heartrate!), new SearchEvents(this));
        Changed?.Invoke();
    }

    public void StopSearch()
    {
        var search = Interlocked.Exchange(ref _search, null);
        if (search is null) return;
        search.Close();
        Changed?.Invoke();
    }

    public void Attach(IAntChannelUser user) => _links.GetOrAdd(user, u => new PhoneAntLink(this, u)).Open();

    public Task DetachAsync(IAntChannelUser user)
    {
        if (_links.TryRemove(user, out var link)) link.Close();
        return Task.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        StopSearch();
        foreach (var user in _links.Keys) await DetachAsync(user);
    }

    private sealed class SearchEvents(PhoneAnt owner) : Java.Lang.Object, MultiDeviceSearch.ISearchCallbacks
    {
        public void OnDeviceFound(Com.Dsi.Ant.Plugins.Antplus.Pccbase.MultiDeviceSearch.MultiDeviceSearchResult? d)
        {
            if (d?.AntDeviceType is not { } type) return;
            var kind = type.Equals(DeviceType.FitnessEquipment) ? DeviceKind.SmartTrainer
                : type.Equals(DeviceType.BikePower) ? DeviceKind.PowerMeter : DeviceKind.HeartRateMonitor;
            var number = (ushort)d.AntDeviceNumber;
            owner._found[(kind, number)] = new AntFound(number, kind, null, DateTimeOffset.Now);
            owner.Changed?.Invoke();
        }

        public void OnSearchStarted(MultiDeviceSearch.RssiSupport? support) { }

        public void OnSearchStopped(Result? reason)
        {
            owner._search = null;
            if (Result.AdapterNotDetected!.Equals(reason)) owner.SetStatus(AntStatus.NoRadio);
            owner.Changed?.Invoke();
        }
    }
}

/// <summary>
/// Un dispositivo ANT+ abierto en el teléfono. La biblioteca da los datos descifrados y se vuelven a poner
/// en páginas ANT+, para usar los mismos sensores que con la llave USB; con las órdenes, al revés.
/// </summary>
internal sealed class PhoneAntLink(PhoneAnt owner, IAntChannelUser user) : Java.Lang.Object,
    AntPluginPcc.IPluginAccessResultReceiver, AntPluginPcc.IDeviceStateChangeReceiver,
    Pulse.IHeartRateDataReceiver,
    Power.IRawPowerOnlyDataReceiver, Power.IInstantaneousCadenceReceiver, Power.IPedalPowerBalanceReceiver, Power.ICalculatedPowerReceiver,
    Fe.IFitnessEquipmentStateReceiver, Fe.IGeneralFitnessEquipmentDataReceiver, Fe.IRawTrainerDataReceiver, Fe.ICapabilitiesReceiver
{
    private readonly object _lock = new();
    private PccReleaseHandle? _handle;
    private readonly Dictionary<byte, (byte[] Page, long At)> _last = [];
    private Timer? _repeat;
    private bool _closed, _tracking;
    private int _opened;
    private byte? _cadence;
    private PedalBalance? _balance;
    private AntPowerOnly? _power;

    public void Open()
    {
        lock (_lock)
        {
            _repeat ??= new Timer(_ => Repeat(), null, 1000, 1000);
            if (_closed || _handle is not null || owner.Status is AntStatus.NoService or AntStatus.Unsupported) return;
            _opened++;
            int n = user.DeviceNumber;
            _handle = user.Kind switch
            {
                DeviceKind.HeartRateMonitor => Pulse.RequestAccess(PhoneAnt.App, n, 0, this, this),
                DeviceKind.PowerMeter => Power.RequestAccess(PhoneAnt.App, n, 0, this, this),
                _ => Fe.RequestNewOpenAccess(PhoneAnt.App, n, 0, this, this, this),
            };
        }
    }

    public void Close()
    {
        lock (_lock) { _closed = true; _repeat?.Dispose(); _handle?.Close(); _handle = null; }
        user.ChannelDown();
    }

    private async void Reopen(int seconds)
    {
        int opened = _opened;
        await Task.Delay(TimeSpan.FromSeconds(seconds));
        lock (_lock)
        {
            if (_opened != opened) return; // ya se reabrió
            _handle?.Close();
            _handle = null;
        }
        Open();
    }

    public void OnResultReceived(Java.Lang.Object? pcc, Result? result, DeviceState? state)
    {
        if (_closed) return;
        if (Result.Success!.Equals(result))
        {
            owner.SetStatus(AntStatus.Ready);
            _tracking = DeviceState.Tracking!.Equals(state);
            var fe = pcc as Fe;
            user.ChannelUp((page, _) => fe is null ? Task.FromResult(false) : SendAsync(fe, page));
            Subscribe(pcc);
            return;
        }
        // Tiempo de búsqueda agotado: el dispositivo duerme. Se sigue buscando.
        if (Result.SearchTimeout!.Equals(result)) { Reopen(1); return; }
        if (Result.DependencyNotInstalled!.Equals(result)) owner.SetStatus(AntStatus.NoService);
        else if (Result.AdapterNotDetected!.Equals(result)) owner.SetStatus(AntStatus.NoRadio);
        else user.ChannelUnavailable(Result.ChannelNotAvailable!.Equals(result)
            ? "El ANT+ del aparato no tiene canales libres. Cierra las otras apps que lo usen."
            : $"El ANT+ del aparato no pudo abrir el dispositivo ({result}).");
        Reopen(5);
    }

    private void Subscribe(Java.Lang.Object? pcc)
    {
        switch (pcc)
        {
            case Pulse p: p.SubscribeHeartRateDataEvent(this); break;
            case Power p:
                p.SubscribeInstantaneousCadenceEvent(this);
                p.SubscribePedalPowerBalanceEvent(this);
                p.SubscribeCalculatedPowerEvent(this);
                p.SubscribeRawPowerOnlyDataEvent(this);
                break;
            case Fe f:
                f.SubscribeGeneralFitnessEquipmentDataEvent(this);
                f.SubscribeCapabilitiesEvent(this);
                f.GetTrainerMethods()?.SubscribeRawTrainerDataEvent(this);
                break;
        }
    }

    public void OnDeviceStateChange(DeviceState? state)
    {
        _tracking = DeviceState.Tracking!.Equals(state);
        if (DeviceState.Searching!.Equals(state)) user.OnEvent(AntMsg.EvRxFailGoToSearch);
        if (!DeviceState.Dead!.Equals(state)) return;
        user.ChannelDown();
        user.ChannelUnavailable("Se cortó el ANT+ del aparato. Volviendo a conectar…");
        Reopen(2);
    }

    // ---- Datos ----

    private void Page(byte[] page)
    {
        lock (_last)
        {
            _last[page[0]] = (page, Environment.TickCount64);
            user.OnPage(page, null, null);
        }
    }

    /// <summary>La biblioteca calla cuando un dato no cambia; por radio llega repetido, y los sensores dan por perdido al que calla.</summary>
    private void Repeat()
    {
        if (!_tracking) return;
        lock (_last)
            foreach (var (page, at) in _last.Values)
                if (Environment.TickCount64 - at >= 1000) user.OnPage(page, null, null);
    }

    public void OnNewHeartRateData(long time, EnumSet? flags, int bpm, long beats, BigDecimal? beatTime, Pulse.DataState? state) =>
        Page(AntHeartRatePages.HeartRate((byte)Math.Clamp(bpm, 0, 255)));

    public void OnNewInstantaneousCadence(long time, EnumSet? flags, Power.DataSource? source, int rpm) => _cadence = Byte(rpm);

    /// <summary>Solo interesa el aviso de piernas paradas: la misma página sin cadencia, que el sensor lee como 0 W.</summary>
    public void OnNewCalculatedPower(long time, EnumSet? flags, Power.DataSource? source, BigDecimal? watts)
    {
        if (_power is { } p && Power.DataSource.CoastOrStopDetected!.Equals(source)) Page(AntPowerPages.PowerOnly(p with { Cadence = 0 }));
    }

    public void OnNewPedalPowerBalance(long time, EnumSet? flags, bool right, int percent) =>
        _balance = percent is >= 0 and <= 100 ? new PedalBalance((byte)percent, right) : null;

    public void OnNewRawPowerOnlyData(long time, EnumSet? flags, long events, int watts, long accumulated)
    {
        var p = new AntPowerOnly((byte)events, _balance, _cadence, (ushort)accumulated, (ushort)Math.Clamp(watts, 0, 65535));
        _power = p;
        Page(AntPowerPages.PowerOnly(p));
    }

    public void OnNewFitnessEquipmentState(long time, EnumSet? flags, Fe.EquipmentType? type, Fe.EquipmentState? state) { }

    public void OnNewGeneralFitnessEquipmentData(long time, EnumSet? flags, BigDecimal? elapsed, long distance, BigDecimal? speed, bool virtualSpeed, int bpm, Fe.HeartRateDataSource? source) =>
        Page(FecPages.General(speed?.DoubleValue() is >= 0 and var v ? v : null));

    public void OnNewRawTrainerData(long time, EnumSet? flags, long events, int rpm, int watts, long accumulated) =>
        Page(FecPages.Trainer((byte)events, Byte(rpm), (ushort)accumulated, watts < 0 ? null : watts));

    public void OnNewCapabilities(long time, EnumSet? flags, Fe.Capabilities? c)
    {
        if (c is not null)
            Page(FecPages.Capabilities(new((ushort?)c.MaximumResistance?.IntValue(), c.BasicResistanceModeSupport, c.TargetPowerModeSupport, c.SimulationModeSupport)));
    }

    /// <summary>La biblioteca marca con -1 los datos que el sensor no da.</summary>
    private static byte? Byte(int value) => value is >= 0 and < 255 ? (byte)value : null;

    // ---- Órdenes al rodillo ----

    private async Task<bool> SendAsync(Fe fe, byte[] page)
    {
        if (fe.GetTrainerMethods() is not { } trainer) return false;
        var done = new Finished();
        if (!Submit(fe, trainer, page, done)) return false;
        if (page[0] == FecPages.RequestPage) return true; // la respuesta llega a OnNewCapabilities; esperarla retrasaría la resistencia
        try { return await done.Task.WaitAsync(TimeSpan.FromSeconds(5)); }
        catch (TimeoutException) { return false; }
    }

    private bool Submit(Fe fe, Fe.TrainerMethods trainer, byte[] page, Finished done)
    {
        switch (page[0])
        {
            case FecPages.TargetPowerPage:
                return trainer.RequestSetTargetPower(Num(FecPages.DecodeTargetPower(page)), done);
            case FecPages.WindResistancePage:
                var wind = FecPages.DecodeWind(page);
                return trainer.RequestSetWindResistance(Num(wind.CwKgPerM), Java.Lang.Integer.ValueOf(wind.WindKmh), Num(wind.Drafting), done);
            case FecPages.TrackResistancePage:
                var track = FecPages.DecodeTrack(page);
                return trainer.RequestSetTrackResistance(Num(track.GradePercent), Num(track.Crr), done);
            case FecPages.UserConfigurationPage:
                var u = FecPages.DecodeUser(page);
                return fe.RequestSetUserConfiguration(new Fe.UserConfiguration
                    { UserWeight = Num(u.RiderKg), BicycleWeight = Num(u.BikeKg), BicycleWheelDiameter = Num(u.WheelDiameterM) }, done);
            case FecPages.RequestPage when page[6] == FecPages.CapabilitiesPage:
                return fe.RequestCapabilities(done, this);
            default: return false;
        }
    }

    private static BigDecimal Num(double v) => new(v.ToString("0.#####", CultureInfo.InvariantCulture));

    private sealed class Finished : Java.Lang.Object, AntPlusCommonPcc.IRequestFinishedReceiver
    {
        private readonly TaskCompletionSource<bool> _done = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public Task<bool> Task => _done.Task;

        /// <summary>Una orden que el rodillo no admite también se da por entregada: repetirla no serviría.</summary>
        public void OnNewRequestFinished(RequestStatus? status) => _done.TrySetResult(
            RequestStatus.Success!.Equals(status) || RequestStatus.FailNotSupported!.Equals(status) || RequestStatus.FailBadParams!.Equals(status));
    }
}
