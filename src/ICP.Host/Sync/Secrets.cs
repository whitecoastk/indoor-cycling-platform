using System.Runtime.InteropServices;
using System.Text;

namespace ICP.Host.Sync;

/// <summary>Guarda secretos (claves de API, tokens) fuera de los JSON normales.</summary>
public interface ISecretStore
{
    string? Get(string name);
    void Set(string name, string? value);
}

/// <summary>
/// Secretos cifrados con DPAPI de Windows (ámbito del usuario actual): el archivo
/// <c>secrets\&lt;nombre&gt;.bin</c> solo lo puede descifrar esta cuenta de Windows en este PC.
/// Copiar la carpeta de datos a otro equipo no copia las claves utilizables.
/// </summary>
public sealed class DpapiSecretStore(string dir) : ISecretStore
{
    private static readonly byte[] Entropy = "ICP.Sync.v1"u8.ToArray();

    public string? Get(string name)
    {
        string path = PathFor(name);
        if (!File.Exists(path)) return null;
        try { return Encoding.UTF8.GetString(Dpapi.Unprotect(File.ReadAllBytes(path), Entropy)); }
        catch (Exception ex) when (ex is IOException or System.ComponentModel.Win32Exception) { return null; }
    }

    public void Set(string name, string? value)
    {
        string path = PathFor(name);
        if (string.IsNullOrEmpty(value)) { if (File.Exists(path)) File.Delete(path); return; }
        Directory.CreateDirectory(dir);
        string tmp = path + ".tmp";
        File.WriteAllBytes(tmp, Dpapi.Protect(Encoding.UTF8.GetBytes(value), Entropy));
        File.Move(tmp, path, overwrite: true);
    }

    private string PathFor(string name)
    {
        if (name.Length == 0 || !name.All(c => char.IsAsciiLetterOrDigit(c) || c == '-')) throw new ArgumentException("Nombre de secreto no válido.");
        return Path.Combine(dir, name + ".bin");
    }
}

/// <summary>CryptProtectData / CryptUnprotectData de crypt32 (sin paquetes NuGet).</summary>
internal static class Dpapi
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Blob { public int Size; public IntPtr Data; }

    [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool CryptProtectData(ref Blob input, string? description, ref Blob entropy, IntPtr reserved, IntPtr prompt, int flags, out Blob output);

    [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool CryptUnprotectData(ref Blob input, IntPtr description, ref Blob entropy, IntPtr reserved, IntPtr prompt, int flags, out Blob output);

    [DllImport("kernel32.dll")]
    private static extern IntPtr LocalFree(IntPtr mem);

    private const int UiForbidden = 0x1;

    public static byte[] Protect(byte[] data, byte[] entropy) => Run(data, entropy, true);
    public static byte[] Unprotect(byte[] data, byte[] entropy) => Run(data, entropy, false);

    private static byte[] Run(byte[] data, byte[] entropy, bool protect)
    {
        var hData = GCHandle.Alloc(data, GCHandleType.Pinned);
        var hEnt = GCHandle.Alloc(entropy, GCHandleType.Pinned);
        try
        {
            var input = new Blob { Size = data.Length, Data = hData.AddrOfPinnedObject() };
            var ent = new Blob { Size = entropy.Length, Data = hEnt.AddrOfPinnedObject() };
            bool ok = protect
                ? CryptProtectData(ref input, "ICP", ref ent, IntPtr.Zero, IntPtr.Zero, UiForbidden, out var output)
                : CryptUnprotectData(ref input, IntPtr.Zero, ref ent, IntPtr.Zero, IntPtr.Zero, UiForbidden, out output);
            if (!ok) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            try
            {
                var result = new byte[output.Size];
                Marshal.Copy(output.Data, result, 0, output.Size);
                return result;
            }
            finally { LocalFree(output.Data); }
        }
        finally { hData.Free(); hEnt.Free(); }
    }
}
