using System.Runtime.InteropServices;

namespace ICP.Devices.Ant;

/// <summary>Error de la llave USB, con el motivo en español para la interfaz.</summary>
public sealed class AntUsbException(string message, bool deviceMissing = false) : Exception(message)
{
    /// <summary>La llave no está enchufada (o Windows no la ve).</summary>
    public bool DeviceMissing { get; } = deviceMissing;
}

/// <summary>Canal USB con la llave ANT: bytes en bruto, sin protocolo. Separado para probar sin llave.</summary>
public interface IAntUsb : IDisposable
{
    /// <summary>Abre la llave. Lanza <see cref="AntUsbException"/> si no puede.</summary>
    void Open();

    void Write(byte[] data);

    /// <summary>Lee lo que haya; devuelve 0 si pasa el tiempo sin datos. Lanza una excepción si la llave desaparece.</summary>
    int Read(byte[] buffer, int timeoutMs);
}

/// <summary>
/// Llave ANT USB Stick 2 (0FCF:1008) con el controlador libusb-win32 que ya instalan Zwift y
/// Garmin (libusb0.dll en System32). Se llama a la DLL directamente: no hace falta Zadig ni
/// ninguna librería externa. Es la misma vía que la sonda <c>ant_probe.py</c> (H5).
/// </summary>
public sealed class LibUsb0Stick : IAntUsb
{
    public const ushort Vendor = 0x0FCF;
    public static readonly ushort[] Products = [0x1008, 0x1009]; // USB Stick 2 y USB-m

    private const int EpOut = 0x01, EpIn = 0x81;
    private const int LibusbPathMax = 512;
    private const int ETimedOut = -116;

    private IntPtr _handle;
    private readonly object _writeLock = new();

    public void Open()
    {
        try { Native.usb_init(); }
        catch (DllNotFoundException)
        {
            throw new AntUsbException("Falta el controlador libusb-win32 (libusb0.dll). Se instala con Zwift o con el controlador de la llave ANT.", deviceMissing: true);
        }
        Native.usb_find_busses();
        Native.usb_find_devices();
        IntPtr dev = Find();
        if (dev == IntPtr.Zero)
            throw new AntUsbException("No se encuentra la llave ANT USB. ¿Está enchufada?", deviceMissing: true);
        _handle = Native.usb_open(dev);
        if (_handle == IntPtr.Zero) throw new AntUsbException("Windows no deja abrir la llave ANT.");
        Native.usb_set_configuration(_handle, 1);
        if (Native.usb_claim_interface(_handle, 0) < 0)
        {
            Native.usb_close(_handle);
            _handle = IntPtr.Zero;
            throw new AntUsbException("La llave ANT está en uso por otra app. Cierra Zwift, Garmin Express o TrainerRoad.");
        }
    }

    /// <summary>Recorre la lista de libusb0 (usb_bus → usb_device) buscando la llave por VID/PID.</summary>
    private static IntPtr Find()
    {
        // usb_bus: next, prev, dirname[512], devices…   usb_device: next, prev, filename[512], bus, descriptor…
        int busDevices = 2 * IntPtr.Size + LibusbPathMax;
        int devDescriptor = 2 * IntPtr.Size + LibusbPathMax + IntPtr.Size;
        for (IntPtr bus = Native.usb_get_busses(); bus != IntPtr.Zero; bus = Marshal.ReadIntPtr(bus))
        {
            for (IntPtr dev = Marshal.ReadIntPtr(bus, busDevices); dev != IntPtr.Zero; dev = Marshal.ReadIntPtr(dev))
            {
                ushort vid = (ushort)Marshal.ReadInt16(dev, devDescriptor + 8);
                ushort pid = (ushort)Marshal.ReadInt16(dev, devDescriptor + 10);
                if (vid == Vendor && Products.Contains(pid)) return dev;
            }
        }
        return IntPtr.Zero;
    }

    // libusb0 no comprueba el identificador: escribir o leer con uno nulo o ya cerrado tumba el
    // proceso entero (0xC0000005, no se puede capturar). Lecturas y escrituras van con el cerrojo
    // compartido y el cierre con el exclusivo, así nunca se cierra con una operación en marcha.
    private readonly ReaderWriterLockSlim _life = new();

    public void Write(byte[] data)
    {
        _life.EnterReadLock();
        try
        {
            lock (_writeLock)
            {
                if (_handle == IntPtr.Zero) throw new AntUsbException("La llave ANT no está abierta.");
                int n = Native.usb_bulk_write(_handle, EpOut, data, data.Length, 1000);
                if (n < 0) throw new AntUsbException($"No se pudo escribir en la llave ANT ({n}).");
            }
        }
        finally { _life.ExitReadLock(); }
    }

    public int Read(byte[] buffer, int timeoutMs)
    {
        _life.EnterReadLock();
        try
        {
            if (_handle == IntPtr.Zero) throw new AntUsbException("La llave ANT no está abierta.");
            int n = Native.usb_bulk_read(_handle, EpIn, buffer, buffer.Length, timeoutMs);
            if (n == ETimedOut) return 0;
            if (n < 0) throw new AntUsbException($"Se perdió la llave ANT ({n}). ¿Se ha desenchufado?");
            return n;
        }
        finally { _life.ExitReadLock(); }
    }

    public void Dispose()
    {
        _life.EnterWriteLock();
        try
        {
            if (_handle == IntPtr.Zero) return;
            Native.usb_release_interface(_handle, 0);
            Native.usb_close(_handle);
            _handle = IntPtr.Zero;
        }
        finally { _life.ExitWriteLock(); }
    }

    private static class Native
    {
        private const string Dll = "libusb0.dll";
        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern void usb_init();
        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern int usb_find_busses();
        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern int usb_find_devices();
        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern IntPtr usb_get_busses();
        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern IntPtr usb_open(IntPtr dev);
        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern int usb_close(IntPtr h);
        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern int usb_set_configuration(IntPtr h, int configuration);
        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern int usb_claim_interface(IntPtr h, int iface);
        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern int usb_release_interface(IntPtr h, int iface);
        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern int usb_bulk_write(IntPtr h, int ep, byte[] bytes, int size, int timeout);
        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] public static extern int usb_bulk_read(IntPtr h, int ep, byte[] bytes, int size, int timeout);
    }
}
