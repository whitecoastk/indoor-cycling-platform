using System.Text.Json;
using System.Text.Json.Serialization;

namespace ICP.Host;

/// <summary>Modo de pantalla del HUD: monitor cercano, pantalla lejana (2–3 m) o portátil sobre la bici.</summary>
public enum DisplayMode { Near, Far, Laptop }

public sealed record Profile(
    string Name = "Ciclista",
    double FtpW = 200,
    double WeightKg = 70,
    double BikeWeightKg = 9,
    int MaxHr = 185,
    int[]? HrZoneUpperBounds = null,
    DisplayMode Display = DisplayMode.Near)
{
    /// <summary>Límites superiores de las zonas 1–4 de FC (la 5 no tiene techo). Por defecto, % de la FC máxima.</summary>
    public int[] Zones => HrZoneUpperBounds is { Length: 4 } z ? z
        : [(int)(MaxHr * 0.60), (int)(MaxHr * 0.70), (int)(MaxHr * 0.80), (int)(MaxHr * 0.90)];

    public string? Validate()
    {
        if (string.IsNullOrWhiteSpace(Name)) return "El nombre no puede estar vacío.";
        if (FtpW is < 50 or > 600) return "El FTP debe estar entre 50 y 600 W.";
        if (WeightKg is < 30 or > 200) return "El peso debe estar entre 30 y 200 kg.";
        if (BikeWeightKg is < 3 or > 30) return "El peso de la bici debe estar entre 3 y 30 kg.";
        if (MaxHr is < 120 or > 230) return "La FC máxima debe estar entre 120 y 230 ppm.";
        var z = Zones;
        for (int i = 1; i < z.Length; i++)
            if (z[i] <= z[i - 1]) return "Los límites de las zonas de FC deben ser crecientes.";
        return null;
    }
}

/// <summary>Colores del ciclista del mundo 3D, en «#rrggbb».</summary>
public sealed record Avatar(
    string Helmet = "#ffffff",
    string Skin = "#e8b48a",
    string Bike = "#2b6cff",
    string Rims = "#ff4d6d",
    string Jersey = "#f5c518",
    string Bib = "#1d2433")
{
    public string? Validate()
    {
        foreach (var (name, value) in new[] { ("casco", Helmet), ("piel", Skin), ("bici", Bike), ("llantas", Rims), ("maillot", Jersey), ("culotte", Bib) })
            if (!IsColor(value)) return $"El color de {name} no es válido (se espera #rrggbb).";
        return null;
    }

    public static bool IsColor(string? s) =>
        s is { Length: 7 } && s[0] == '#' && s.Skip(1).All(Uri.IsHexDigit);
}

/// <summary>Preferencias del mundo 3D: aspecto del ciclista y último mapa elegido.</summary>
public sealed record WorldSettings(Avatar? Avatar = null, string? RouteId = null)
{
    public Avatar Look => Avatar ?? new Avatar();

    /// <summary>Identificador de mapa: letras, cifras, «-» y «:» (los aleatorios llevan semilla), hasta 40.</summary>
    public static bool IsRouteId(string? s) =>
        s is { Length: > 0 and <= 40 } && s.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or ':');
}

public sealed record HistoryEntry(
    string Id, string Name, DateTimeOffset StartedAt, int DurationSeconds, double DistanceM,
    double? AvgPower, double? NormalizedPower, double? Tss, double? AvgHeartRate, double Kcal,
    string FitPath, bool Simulated, bool FitValid);

/// <summary>
/// Dispositivo emparejado. <paramref name="Address"/> es la MAC (AA:BB:CC:DD:EE:FF) en BLE o el
/// número de dispositivo en ANT+. Los guardados antes de ANT+ no traen transporte: son BLE.
/// </summary>
public sealed record SavedDevice(string Address, string Name, ICP.Core.Devices.DeviceKind Kind,
    ICP.Core.Devices.Transport Transport = ICP.Core.Devices.Transport.Ble);

/// <summary>
/// Carpeta de datos del usuario: perfil, historial, entrenamientos y archivos FIT.
/// Orden de búsqueda: variable ICP_DATA_DIR, carpeta «data» del repositorio (si se ejecuta
/// desde él) o %LOCALAPPDATA%\IndoorCyclingPlatform.
/// </summary>
public sealed class DataStore
{
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        AllowOutOfOrderMetadataProperties = true, // el editor no garantiza que «type» o «item» vayan primero
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) },
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    public DataStore(string? root = null)
    {
        Root = root ?? ResolveRoot();
        _repoConfig = root is null; // con una carpeta explícita (pruebas) no se mira la del repositorio
        Directory.CreateDirectory(Root);
        Directory.CreateDirectory(ActivitiesDir);
        Directory.CreateDirectory(WorkoutsDir);
    }

    public string Root { get; }
    private readonly bool _repoConfig;
    public string ActivitiesDir => Path.Combine(Root, "activities");
    public string WorkoutsDir => Path.Combine(Root, "workouts");
    private string ProfilePath => Path.Combine(Root, "profile.json");
    private string HistoryPath => Path.Combine(ActivitiesDir, "index.json");

    public static string ResolveRoot()
    {
        if (Environment.GetEnvironmentVariable("ICP_DATA_DIR") is { Length: > 0 } env) return env;
        // data-dir.txt junto al .exe: para que otra versión (p. ej. la del mundo 3D) use los mismos datos.
        string pointer = Path.Combine(AppContext.BaseDirectory, "data-dir.txt");
        if (File.Exists(pointer) && File.ReadAllText(pointer).Trim() is { Length: > 0 } shared && Directory.Exists(shared)) return shared;
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
            if (File.Exists(Path.Combine(dir.FullName, "ICP.slnx"))) return Path.Combine(dir.FullName, "data");
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IndoorCyclingPlatform");
    }

    public bool HasProfile => File.Exists(ProfilePath);

    public Profile LoadProfile() => Read<Profile>(ProfilePath) ?? new Profile();

    public void SaveProfile(Profile p) => Write(ProfilePath, p);

    public List<HistoryEntry> LoadHistory() => Read<List<HistoryEntry>>(HistoryPath) ?? new();

    public void AddHistory(HistoryEntry e)
    {
        var all = LoadHistory();
        all.RemoveAll(x => x.Id == e.Id); // guardar dos veces la misma no la duplica
        all.Insert(0, e);
        Write(HistoryPath, all);
    }

    private string RidePath => Path.Combine(Root, "ride-in-progress.json");

    /// <summary>Apunta la copia de seguridad de la actividad en curso (su FIT ya está escrito).</summary>
    public void SaveRideBackup(HistoryEntry e) => Write(RidePath, e);

    public void DeleteRideBackup() => File.Delete(RidePath);

    /// <summary>Al abrir: si la app murió con una actividad en curso, pasa su copia al historial.</summary>
    public void RecoverRide()
    {
        try
        {
            if (Read<HistoryEntry>(RidePath) is { } e && File.Exists(e.FitPath)) AddHistory(e);
            DeleteRideBackup();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { } // sigue ahí para la próxima vez
    }

    private string DevicesPath => Path.Combine(Root, "devices.json");

    /// <summary>Dispositivos emparejados en este PC (no van en el perfil: son del equipo, no del ciclista).</summary>
    public List<SavedDevice> LoadDevices() => Read<List<SavedDevice>>(DevicesPath) ?? new();

    public void SaveDevices(IReadOnlyList<SavedDevice> devices) => Write(DevicesPath, devices);

    private string WorldPath => Path.Combine(Root, "world.json");

    /// <summary>Ciclista y mapa del mundo 3D (archivo aparte: la versión sin mundo no lo toca).</summary>
    public WorldSettings LoadWorld() => Read<WorldSettings>(WorldPath) ?? new WorldSettings();

    public void SaveWorld(WorldSettings w) => Write(WorldPath, w);

    public const string AntKeyFileName = "ant-network-key.txt";

    /// <summary>
    /// Clave incluida en el exe al publicarlo (tools/publicar-app.cmd con config/ant-network-key.txt).
    /// Solo se usa si el usuario no guardó la suya. El código fuente nunca la contiene.
    /// </summary>
    public byte[]? BuiltInAntKey { get; set; }

    /// <summary>
    /// Clave de red ANT+ (8 bytes). Se busca en la carpeta de datos, si se ejecuta desde el
    /// repositorio en config/, y por último la incluida en el exe. Nunca va en el repositorio ni en el perfil.
    /// </summary>
    public byte[]? LoadAntKey()
    {
        var candidates = new List<string> { Path.Combine(Root, AntKeyFileName) };
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); _repoConfig && dir is not null; dir = dir.Parent)
            if (File.Exists(Path.Combine(dir.FullName, "ICP.slnx"))) { candidates.Add(Path.Combine(dir.FullName, "config", AntKeyFileName)); break; }
        foreach (var path in candidates)
            if (File.Exists(path) && ParseAntKey(File.ReadAllText(path)) is { } key) return key;
        return BuiltInAntKey is { Length: 8 } builtIn ? builtIn : null;
    }

    public bool HasAntKey => LoadAntKey() is not null;

    public void SaveAntKey(string text)
    {
        var key = ParseAntKey(text) ?? throw new ArgumentException("La clave de red ANT+ son 8 bytes: 16 cifras hexadecimales (0-9, A-F).");
        File.WriteAllText(Path.Combine(Root, AntKeyFileName), Convert.ToHexString(key) + "\n");
    }

    /// <summary>Acepta «0123…», «01 23 …» o «0x01, 0x23, …».</summary>
    public static byte[]? ParseAntKey(string text)
    {
        string hex = text.Replace("0x", "", StringComparison.OrdinalIgnoreCase);
        hex = new string(hex.Where(Uri.IsHexDigit).ToArray());
        if (hex.Length != 16) return null;
        return Convert.FromHexString(hex);
    }

    /// <summary>Lee un JSON de la carpeta de datos por nombre de archivo (null si no existe o está dañado; el dañado se conserva aparte).</summary>
    public T? ReadJson<T>(string fileName) => Read<T>(Path.Combine(Root, fileName));

    /// <summary>Guarda un JSON en la carpeta de datos (escritura atómica).</summary>
    public void WriteJson<T>(string fileName, T value) => Write(Path.Combine(Root, fileName), value);

    private static readonly Lock Files = new(); // leer mientras otro hilo sustituye el archivo falla en Windows

    private static T? Read<T>(string path)
    {
        lock (Files)
        {
            if (!File.Exists(path)) return default;
            try { return JsonSerializer.Deserialize<T>(File.ReadAllText(path), Json); }
            catch (JsonException)
            {
                // Se aparta para poder rescatarlo: lo siguiente que se guarde lo sobrescribiría.
                File.Move(path, $"{path}.dañado-{DateTime.Now:yyyyMMddHHmmss}", overwrite: true);
                return default;
            }
        }
    }

    private static void Write<T>(string path, T value)
    {
        // Escritura atómica: un corte de luz no deja el archivo a medias.
        string tmp = path + ".tmp";
        lock (Files)
        {
            File.WriteAllText(tmp, JsonSerializer.Serialize(value, Json));
            File.Move(tmp, path, overwrite: true);
        }
    }
}
