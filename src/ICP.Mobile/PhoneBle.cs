using System.Buffers.Binary;
using ICP.Devices.Ble;
using Plugin.BLE;
using Plugin.BLE.Abstractions;
using Plugin.BLE.Abstractions.Contracts;
using Plugin.BLE.Abstractions.EventArgs;

namespace ICP.Mobile;

/// <summary>Bluetooth del teléfono (Plugin.BLE).</summary>
internal sealed class PhoneRadio : IBleRadio
{
    private readonly IAdapter _adapter = CrossBluetoothLE.Current.Adapter;
    private bool _asked;

    public PhoneRadio()
    {
        _adapter.ScanMode = ScanMode.LowLatency;
        _adapter.ScanTimeout = 60_000; // la búsqueda la para antes DeviceManager
        _adapter.DeviceAdvertised += (_, e) => Advertised?.Invoke(new BleAdvertisement(
            PhoneAddress.From(e.Device.Id), NameOf(e.Device), ServicesOf(e.Device).ToList(), (short)e.Device.Rssi, DateTimeOffset.Now));
    }

    public event Action<BleAdvertisement>? Advertised;

    public bool Scanning => _adapter.IsScanning;

    public async Task<RadioStatus> GetStatusAsync()
    {
        try
        {
            if (!await AllowedAsync()) return RadioStatus.Denied;
            return CrossBluetoothLE.Current.State switch
            {
                BluetoothState.On => RadioStatus.Ready,
                BluetoothState.Unavailable => RadioStatus.NoAdapter,
                BluetoothState.Unauthorized => RadioStatus.Denied,
                BluetoothState.Unknown => RadioStatus.Unknown,
                _ => RadioStatus.Off,
            };
        }
        catch (Exception) { return RadioStatus.Unknown; }
    }

    /// <summary>Al abrir la app solo mira si hay permiso; lo pide cuando el usuario va a usar el Bluetooth.</summary>
    private async Task<bool> AllowedAsync()
    {
        bool ask = _asked;
        _asked = true;
        // Android 11 y anteriores: buscar por Bluetooth exige el permiso de ubicación.
        return OperatingSystem.IsAndroid() && !OperatingSystem.IsAndroidVersionAtLeast(31)
            ? await GrantedAsync<Permissions.LocationWhenInUse>(ask)
            : await GrantedAsync<Permissions.Bluetooth>(ask);
    }

    private static async Task<bool> GrantedAsync<T>(bool ask) where T : Permissions.BasePermission, new() =>
        await (ask ? Permissions.RequestAsync<T>() : Permissions.CheckStatusAsync<T>()) == PermissionStatus.Granted;

    public void StartScan() => _ = _adapter.StartScanningForDevicesAsync(allowDuplicatesKey: true);

    public void StopScan() => _ = _adapter.StopScanningForDevicesAsync();

    public IGattLink CreateLink(ulong address) => new PhoneGattLink(_adapter, address);

    private static string? NameOf(IDevice d) => string.IsNullOrWhiteSpace(d.Name) ? null : d.Name;

    /// <summary>Servicios que anuncia. Plugin.BLE entrega cada lista con los bytes en orden de lectura.</summary>
    private static IEnumerable<Guid> ServicesOf(IDevice d)
    {
        foreach (var r in d.AdvertisementRecords)
        {
            int size = r.Type switch
            {
                AdvertisementRecordType.UuidsComplete16Bit or AdvertisementRecordType.UuidsIncomplete16Bit => 2,
                AdvertisementRecordType.UuidsComplete128Bit or AdvertisementRecordType.UuidsIncomplete128Bit => 16,
                _ => 0,
            };
            if (size == 0) continue;
            foreach (var id in r.Data.Chunk(size).Where(c => c.Length == size))
                yield return size == 16 ? new Guid(id, bigEndian: true)
                    : new Guid($"0000{Convert.ToHexString(id)}-0000-1000-8000-00805f9b34fb");
        }
    }
}

/// <summary>
/// Plugin.BLE guarda la MAC en los 6 últimos bytes de su identificador.
/// shortcut: solo Android; el iPhone da un identificador al azar que no cabe en 48 bits y necesitará una tabla guardada.
/// </summary>
internal static class PhoneAddress
{
    public static ulong From(Guid id) => BinaryPrimitives.ReadUInt64BigEndian(id.ToByteArray().AsSpan(8));

    public static Guid ToGuid(ulong address)
    {
        var bytes = new byte[16];
        BinaryPrimitives.WriteUInt64BigEndian(bytes.AsSpan(8), address);
        return new Guid(bytes);
    }
}

/// <summary>Conexión GATT por Plugin.BLE.</summary>
internal sealed class PhoneGattLink : IGattLink
{
    private readonly IAdapter _adapter;
    private readonly Guid _id;
    private readonly List<(ICharacteristic Ch, EventHandler<CharacteristicUpdatedEventArgs> Handler)> _subs = [];
    private readonly Dictionary<(Guid, Guid), ICharacteristic> _chars = [];
    private IReadOnlyList<IService> _services = [];
    private IDevice? _device;

    public PhoneGattLink(IAdapter adapter, ulong address)
    {
        _adapter = adapter;
        _id = PhoneAddress.ToGuid(address);
        _adapter.DeviceConnectionLost += OnLost;
    }

    public event Action? Lost;

    private void OnLost(object? sender, DeviceErrorEventArgs e)
    {
        if (e.Device?.Id == _id) Lost?.Invoke();
    }

    public async Task OpenAsync(CancellationToken ct)
    {
        _device = await _adapter.ConnectToKnownDeviceAsync(_id, new ConnectParameters(autoConnect: false, forceBleTransport: true), ct);
        _services = await _device.GetServicesAsync(ct);
        if (_services.Count == 0) throw new InvalidOperationException("No se pudieron leer los servicios del dispositivo.");
    }

    public bool HasService(Guid service) => _services.Any(s => s.Id == service);

    private async Task<ICharacteristic> CharAsync(Guid service, Guid characteristic, CancellationToken ct)
    {
        if (_chars.TryGetValue((service, characteristic), out var ch)) return ch;
        var svc = _services.FirstOrDefault(s => s.Id == service) ?? throw new InvalidOperationException($"Falta el servicio {service}.");
        ch = await svc.GetCharacteristicAsync(characteristic, ct) ?? throw new InvalidOperationException($"No se pudo abrir la característica {characteristic}.");
        return _chars[(service, characteristic)] = ch;
    }

    public async Task SubscribeAsync(Guid service, Guid characteristic, Action<byte[]> onValue, CancellationToken ct)
    {
        var ch = await CharAsync(service, characteristic, ct);
        EventHandler<CharacteristicUpdatedEventArgs> handler = (_, e) => onValue(e.Value);
        ch.ValueUpdated += handler;
        _subs.Add((ch, handler));
        await ch.StartUpdatesAsync(ct);
    }

    public async Task WriteAsync(Guid service, Guid characteristic, byte[] value, CancellationToken ct)
    {
        var ch = await CharAsync(service, characteristic, ct);
        int result = await ch.WriteAsync(value, ct);
        if (result != 0) throw new InvalidOperationException($"El dispositivo rechazó la escritura ({result}).");
    }

    public async ValueTask DisposeAsync()
    {
        _adapter.DeviceConnectionLost -= OnLost;
        foreach (var (ch, handler) in _subs) ch.ValueUpdated -= handler;
        if (_device is null) return;
        try { await _adapter.DisconnectDeviceAsync(_device).WaitAsync(TimeSpan.FromSeconds(3)); }
        catch (Exception) { } // el enlace puede estar ya caído
    }
}
