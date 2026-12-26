using ICP.Core.Devices;
using ICP.Protocols.Ble;

namespace ICP.Devices.Ble;

/// <summary>Un anuncio BLE recibido durante la búsqueda.</summary>
public sealed record BleAdvertisement(ulong Address, string? Name, IReadOnlyList<Guid> Services, short Rssi, DateTimeOffset At);

public enum RadioStatus { Ready, Off, NoAdapter, NoLowEnergy, Denied, Unknown }

/// <summary>
/// Conexión GATT con un dispositivo. Separa la lógica de los sensores (que se prueba con
/// conexiones falsas) de la pila Bluetooth de cada sistema (Windows: WinRtGattLink; teléfono: PhoneGattLink).
/// </summary>
public interface IGattLink : IAsyncDisposable
{
    /// <summary>Conecta y lee los servicios. Lanza una excepción si no lo consigue.</summary>
    Task OpenAsync(CancellationToken ct);

    bool HasService(Guid service);

    /// <summary>Activa las notificaciones de una característica.</summary>
    Task SubscribeAsync(Guid service, Guid characteristic, Action<byte[]> onValue, CancellationToken ct);

    /// <summary>Escribe con confirmación. Lanza una excepción si el dispositivo no la acepta.</summary>
    Task WriteAsync(Guid service, Guid characteristic, byte[] value, CancellationToken ct);

    /// <summary>El dispositivo se ha desconectado.</summary>
    event Action? Lost;
}

/// <summary>Radio Bluetooth del equipo: búsqueda de anuncios y creación de conexiones.</summary>
public interface IBleRadio
{
    Task<RadioStatus> GetStatusAsync();
    void StartScan();
    void StopScan();
    bool Scanning { get; }
    event Action<BleAdvertisement>? Advertised;
    IGattLink CreateLink(ulong address);
}

public static class BleAddress
{
    public static string Format(ulong a) => string.Join(':', Enumerable.Range(0, 6).Select(i => ((a >> (8 * (5 - i))) & 0xFF).ToString("X2")));

    public static ulong Parse(string s) => Convert.ToUInt64(s.Replace(":", "").Replace("ble", "", StringComparison.OrdinalIgnoreCase), 16);

    public static string DeviceId(ulong a) => $"ble:{Format(a)}";
}

/// <summary>Qué tipo de dispositivo parece, según los servicios que anuncia.</summary>
public static class BleClassifier
{
    public static DeviceKind? Classify(IReadOnlyCollection<Guid> services, string? name)
    {
        if (services.Contains(GattIds.FecService)) return DeviceKind.SmartTrainer;
        // El X2 Max anuncia Cycling Power; el servicio FE-C solo aparece al leer su árbol GATT.
        if (name is not null && name.StartsWith("Think", StringComparison.OrdinalIgnoreCase)) return DeviceKind.SmartTrainer;
        if (services.Contains(GattIds.FitnessMachineService)) return DeviceKind.SmartTrainer;
        if (services.Contains(GattIds.CyclingPowerService)) return DeviceKind.PowerMeter;
        if (services.Contains(GattIds.HeartRateService)) return DeviceKind.HeartRateMonitor;
        return null;
    }
}
