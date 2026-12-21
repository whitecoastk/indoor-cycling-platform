using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.Advertisement;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using Windows.Devices.Radios;
using Windows.Storage.Streams;

namespace ICP.Devices.Ble.WinRt;

/// <summary>Radio Bluetooth de Windows (API WinRT, sin dependencias externas).</summary>
public sealed class WinRtRadio : IBleRadio
{
    private readonly BluetoothLEAdvertisementWatcher _watcher = new() { ScanningMode = BluetoothLEScanningMode.Active };

    public WinRtRadio()
    {
        _watcher.Received += (_, a) =>
        {
            var services = a.Advertisement.ServiceUuids.ToList();
            string? name = string.IsNullOrWhiteSpace(a.Advertisement.LocalName) ? null : a.Advertisement.LocalName;
            Advertised?.Invoke(new BleAdvertisement(a.BluetoothAddress, name, services, a.RawSignalStrengthInDBm, a.Timestamp));
        };
    }

    public event Action<BleAdvertisement>? Advertised;

    public bool Scanning => _watcher.Status == BluetoothLEAdvertisementWatcherStatus.Started;

    public async Task<RadioStatus> GetStatusAsync()
    {
        try
        {
            var adapter = await BluetoothAdapter.GetDefaultAsync();
            if (adapter is null) return RadioStatus.NoAdapter;
            if (!adapter.IsLowEnergySupported) return RadioStatus.NoLowEnergy;
            var radio = await adapter.GetRadioAsync();
            return radio?.State == RadioState.On ? RadioStatus.Ready : RadioStatus.Off;
        }
        catch (Exception) { return RadioStatus.Unknown; }
    }

    public void StartScan()
    {
        if (!Scanning) _watcher.Start();
    }

    public void StopScan()
    {
        if (Scanning) _watcher.Stop();
    }

    public IGattLink CreateLink(ulong address) => new WinRtGattLink(address);
}

/// <summary>Conexión GATT con la pila de Windows.</summary>
public sealed class WinRtGattLink(ulong address) : IGattLink
{
    private BluetoothLEDevice? _device;
    private GattSession? _session;
    private readonly Dictionary<Guid, GattDeviceService> _services = new();
    // Hay que conservar las características suscritas: si el recolector las libera, dejan de llegar notificaciones.
    private readonly List<(GattCharacteristic Ch, Windows.Foundation.TypedEventHandler<GattCharacteristic, GattValueChangedEventArgs> Handler)> _subs = new();
    private readonly Dictionary<(Guid, Guid), GattCharacteristic> _chars = new();
    private bool _disposed;

    public event Action? Lost;

    public async Task OpenAsync(CancellationToken ct)
    {
        _device = await BluetoothLEDevice.FromBluetoothAddressAsync(address).AsTask(ct)
            ?? throw new InvalidOperationException("Windows no encuentra el dispositivo. ¿Está encendido y cerca?");
        _device.ConnectionStatusChanged += OnStatus;
        try
        {
            _session = await GattSession.FromDeviceIdAsync(_device.BluetoothDeviceId).AsTask(ct);
            _session.MaintainConnection = true;
        }
        catch (Exception) { /* sin sesión, Windows puede cerrar la conexión antes; seguimos igual */ }

        // Primero la copia que Windows guarda de visitas anteriores: con poca señal, leer el árbol
        // completo es justo lo que se corta. Si no hay copia, se lee del dispositivo.
        var result = await _device.GetGattServicesAsync(BluetoothCacheMode.Cached).AsTask(ct);
        if (result.Status != GattCommunicationStatus.Success || result.Services.Count == 0)
            result = await _device.GetGattServicesAsync(BluetoothCacheMode.Uncached).AsTask(ct);
        if (result.Status != GattCommunicationStatus.Success)
            throw new InvalidOperationException(result.Status == GattCommunicationStatus.Unreachable
                ? "El dispositivo no responde (fuera de alcance o conectado a otra app, como Zwift)."
                : $"No se pudieron leer los servicios ({result.Status}).");
        foreach (var s in result.Services) _services[s.Uuid] = s;
    }

    private void OnStatus(BluetoothLEDevice d, object _)
    {
        if (d.ConnectionStatus == BluetoothConnectionStatus.Disconnected && !_disposed) Lost?.Invoke();
    }

    public bool HasService(Guid service) => _services.ContainsKey(service);

    private async Task<GattCharacteristic> CharAsync(Guid service, Guid characteristic, CancellationToken ct)
    {
        if (_chars.TryGetValue((service, characteristic), out var ch)) return ch;
        if (!_services.TryGetValue(service, out var svc)) throw new InvalidOperationException($"Falta el servicio {service}.");
        var r = await svc.GetCharacteristicsForUuidAsync(characteristic, BluetoothCacheMode.Cached).AsTask(ct);
        if (r.Status != GattCommunicationStatus.Success || r.Characteristics.Count == 0)
            r = await svc.GetCharacteristicsForUuidAsync(characteristic, BluetoothCacheMode.Uncached).AsTask(ct);
        if (r.Status != GattCommunicationStatus.Success || r.Characteristics.Count == 0)
            throw new InvalidOperationException($"No se pudo abrir la característica {characteristic} ({r.Status}).");
        ch = r.Characteristics[0];
        _chars[(service, characteristic)] = ch;
        return ch;
    }

    public async Task SubscribeAsync(Guid service, Guid characteristic, Action<byte[]> onValue, CancellationToken ct)
    {
        var ch = await CharAsync(service, characteristic, ct);
        Windows.Foundation.TypedEventHandler<GattCharacteristic, GattValueChangedEventArgs> handler = (_, e) =>
        {
            var bytes = new byte[e.CharacteristicValue.Length];
            using (var reader = DataReader.FromBuffer(e.CharacteristicValue)) reader.ReadBytes(bytes);
            onValue(bytes);
        };
        ch.ValueChanged += handler;
        _subs.Add((ch, handler));
        var cccd = ch.CharacteristicProperties.HasFlag(GattCharacteristicProperties.Notify)
            ? GattClientCharacteristicConfigurationDescriptorValue.Notify
            : GattClientCharacteristicConfigurationDescriptorValue.Indicate;
        var status = await ch.WriteClientCharacteristicConfigurationDescriptorAsync(cccd).AsTask(ct);
        if (status != GattCommunicationStatus.Success)
            throw new InvalidOperationException($"El dispositivo no aceptó las notificaciones ({status}).");
    }

    public async Task WriteAsync(Guid service, Guid characteristic, byte[] value, CancellationToken ct)
    {
        var ch = await CharAsync(service, characteristic, ct);
        using var writer = new DataWriter();
        writer.WriteBytes(value);
        var r = await ch.WriteValueWithResultAsync(writer.DetachBuffer(), GattWriteOption.WriteWithResponse).AsTask(ct);
        if (r.Status != GattCommunicationStatus.Success)
            throw new InvalidOperationException($"El dispositivo rechazó la escritura ({r.Status}).");
    }

    public async ValueTask DisposeAsync()
    {
        if (_disposed) return;
        _disposed = true;
        foreach (var (ch, handler) in _subs)
        {
            ch.ValueChanged -= handler;
            try
            {
                await ch.WriteClientCharacteristicConfigurationDescriptorAsync(GattClientCharacteristicConfigurationDescriptorValue.None)
                    .AsTask().WaitAsync(TimeSpan.FromSeconds(2));
            }
            catch (Exception) { /* el enlace puede estar ya caído */ }
        }
        _subs.Clear();
        _chars.Clear();
        foreach (var s in _services.Values) s.Dispose();
        _services.Clear();
        _session?.Dispose();
        if (_device is not null)
        {
            _device.ConnectionStatusChanged -= OnStatus;
            _device.Dispose();
        }
    }
}
