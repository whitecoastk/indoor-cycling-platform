using System.Security.Cryptography;
using System.Text.Json;
using ICP.Fit;

namespace ICP.Host;

/// <summary>Resumen de una ruta importada (lo que enseña la lista).</summary>
public sealed record ImportedRouteInfo(
    string Id, string Name, string Theme, string SourceFile, DateTimeOffset ImportedAt,
    double LengthM, double ClimbM, double MaxGrade, double MinEle, double MaxEle, double StartEle,
    bool Loop, bool HasElevation);

/// <summary>
/// Ruta importada. <see cref="Points"/>: ternas x, z, y cada <see cref="RouteBuilder.Step"/> m, en metros:
/// x hacia el este, z hacia el sur, y = altitud sobre la mínima del recorrido. El origen geográfico se
/// guarda solo aquí, en la carpeta de datos del usuario.
/// </summary>
public sealed record ImportedRoute(ImportedRouteInfo Info, double OriginLat, double OriginLon, double[] Points);

/// <summary>Convierte un recorrido GPS en una ruta pedaleable: proyecta, remuestrea y suaviza.</summary>
public static class RouteBuilder
{
    public const double Step = 10;
    public const double MinLength = 300, MaxLength = 300_000;
    /// <summary>Pendiente máxima que se admite entre puntos (los GPS ruidosos dan picos irreales).</summary>
    public const double MaxGrade = 20;
    public static readonly string[] Themes = ["isla", "barrio", "bosque", "desierto", "selva"];

    public static ImportedRoute Build(Track track, string id, string name, string? theme, string sourceFile, DateTimeOffset now)
    {
        // 1) Quita puntos repetidos (GPS parado) y proyecta a metros alrededor del primero.
        var src = new List<TrackPoint>();
        foreach (var p in track.Points)
            if (src.Count == 0 || Haversine(src[^1], p) >= 1) src.Add(p);
        if (src.Count < 2) throw new FormatException("El archivo no tiene un recorrido con posiciones GPS.");
        double lat0 = src[0].Lat, lon0 = src[0].Lon;
        const double R = 6_371_000;
        double kx = Math.Cos(lat0 * Math.PI / 180) * R * Math.PI / 180, kz = R * Math.PI / 180;
        int n = src.Count;
        var x = new double[n]; var z = new double[n]; var cum = new double[n];
        for (int i = 0; i < n; i++)
        {
            x[i] = (src[i].Lon - lon0) * kx;
            z[i] = -(src[i].Lat - lat0) * kz;
            if (i > 0) cum[i] = cum[i - 1] + Math.Sqrt((x[i] - x[i - 1]) * (x[i] - x[i - 1]) + (z[i] - z[i - 1]) * (z[i] - z[i - 1]));
        }
        double length = cum[^1];
        if (length < MinLength) throw new FormatException($"El recorrido es demasiado corto ({length:0} m).");
        if (length > MaxLength) throw new FormatException($"El recorrido mide {length / 1000:0} km; el máximo es {MaxLength / 1000:0} km.");

        // 2) Altitud: rellena huecos interpolando; sin ninguna, llano.
        bool hasEle = src.Any(p => p.Ele is not null);
        var ele = new double[n];
        if (hasEle)
        {
            int prev = -1;
            for (int i = 0; i < n; i++)
            {
                if (src[i].Ele is not double e) continue;
                ele[i] = e;
                if (prev < 0) for (int k = 0; k < i; k++) ele[k] = e;
                else for (int k = prev + 1; k < i; k++) ele[k] = ele[prev] + (e - ele[prev]) * (cum[k] - cum[prev]) / Math.Max(1e-9, cum[i] - cum[prev]);
                prev = i;
            }
            for (int k = prev + 1; k < n; k++) ele[k] = ele[prev];
        }

        // 3) Remuestreo cada Step metros por longitud de arco.
        int m = (int)Math.Floor(length / Step) + 1;
        var rx = new double[m]; var rz = new double[m]; var ry = new double[m];
        for (int i = 0, j = 0; i < m; i++)
        {
            double s = Math.Min(length, i * Step);
            while (j < n - 2 && cum[j + 1] < s) j++;
            double f = (s - cum[j]) / Math.Max(1e-9, cum[j + 1] - cum[j]);
            rx[i] = x[j] + (x[j + 1] - x[j]) * f;
            rz[i] = z[j] + (z[j + 1] - z[j]) * f;
            ry[i] = ele[j] + (ele[j + 1] - ele[j]) * f;
        }

        // 4) Suavizado: trazado ±1 punto (temblor del GPS); altitud mediana ±2 y media ±4 (~90 m),
        //    y pendiente limitada a ±MaxGrade.
        rx = Average(rx, 1); rz = Average(rz, 1);
        if (hasEle) ry = Average(Median(ry, 2), 4);
        double maxStep = MaxGrade / 100 * Step;
        for (int i = 1; i < m; i++) ry[i] = Math.Clamp(ry[i], ry[i - 1] - maxStep, ry[i - 1] + maxStep);

        double minEle = ry.Min(), maxEle = ry.Max(), climb = 0, maxGrade = 0;
        for (int i = 1; i < m; i++) climb += Math.Max(0, ry[i] - ry[i - 1]);
        int w = (int)(100 / Step);
        for (int i = 0; i + w < m; i++) maxGrade = Math.Max(maxGrade, (ry[i + w] - ry[i]) / (w * Step) * 100);

        double endGap = Math.Sqrt((rx[^1] - rx[0]) * (rx[^1] - rx[0]) + (rz[^1] - rz[0]) * (rz[^1] - rz[0]));
        // Circuito si acaba en la salida, o casi (hasta el 5 % de la distancia y 3 km): una vuelta que
        // termina a dos calles de casa se cierra con un tramo recto en vez de volverse ida y vuelta.
        bool loop = (endGap < 150 && length > 1500) || (length > 10_000 && endGap <= Math.Min(3000, length * 0.05));

        var pts = new double[m * 3];
        for (int i = 0; i < m; i++)
        {
            pts[i * 3] = Math.Round(rx[i], 1);
            pts[i * 3 + 1] = Math.Round(rz[i], 1);
            pts[i * 3 + 2] = Math.Round(ry[i] - minEle, 1);
        }

        string th = theme is not null && Themes.Contains(theme) ? theme : SuggestTheme(length, climb);
        var info = new ImportedRouteInfo(id, CleanName(name), th, Path.GetFileName(sourceFile), now,
            Math.Round(length), Math.Round(climb), Math.Round(maxGrade, 1),
            Math.Round(minEle), Math.Round(maxEle), Math.Round(ry[0]), loop, hasEle);
        return new ImportedRoute(info, lat0, lon0, pts);
    }

    /// <summary>
    /// Paisaje propuesto. Un GPX solo trae posiciones y altitudes: no dice si hay casas o árboles.
    /// Con mucho desnivel por km se propone bosque de montaña; si no, barrio. El usuario lo cambia.
    /// </summary>
    public static string SuggestTheme(double lengthM, double climbM) => climbM / Math.Max(1, lengthM / 1000) >= 15 ? "bosque" : "barrio";

    public static string CleanName(string? name)
    {
        string s = new string((name ?? "").Where(c => !char.IsControl(c)).ToArray()).Trim();
        if (s.Length == 0) s = "Ruta importada";
        return s.Length > 60 ? s[..60].TrimEnd() : s;
    }

    private static double[] Average(double[] v, int r)
    {
        var o = new double[v.Length];
        for (int i = 0; i < v.Length; i++)
        {
            int a = Math.Max(0, i - r), b = Math.Min(v.Length - 1, i + r);
            double sum = 0; for (int k = a; k <= b; k++) sum += v[k];
            o[i] = sum / (b - a + 1);
        }
        o[0] = v[0]; o[^1] = v[^1]; // los extremos no se mueven
        return o;
    }

    private static double[] Median(double[] v, int r)
    {
        var o = new double[v.Length];
        var win = new List<double>(2 * r + 1);
        for (int i = 0; i < v.Length; i++)
        {
            win.Clear();
            for (int k = Math.Max(0, i - r); k <= Math.Min(v.Length - 1, i + r); k++) win.Add(v[k]);
            win.Sort();
            o[i] = win[win.Count / 2];
        }
        o[0] = v[0]; o[^1] = v[^1];
        return o;
    }

    private static double Haversine(TrackPoint a, TrackPoint b)
    {
        double dLat = (b.Lat - a.Lat) * Math.PI / 180, dLon = (b.Lon - a.Lon) * Math.PI / 180;
        double h = Math.Sin(dLat / 2) * Math.Sin(dLat / 2) + Math.Cos(a.Lat * Math.PI / 180) * Math.Cos(b.Lat * Math.PI / 180) * Math.Sin(dLon / 2) * Math.Sin(dLon / 2);
        return 2 * 6_371_000 * Math.Asin(Math.Min(1, Math.Sqrt(h)));
    }
}

/// <summary>Rutas importadas en <c>&lt;datos&gt;/routes/ruta-xxxxxxxx.json</c>. Id de mapa: «ruta:xxxxxxxx».</summary>
public sealed class RouteLibrary(string root)
{
    private static readonly JsonSerializerOptions Compact = new(DataStore.Json) { WriteIndented = false };
    public const int MaxFileBytes = 25 * 1024 * 1024;
    public const string Prefix = "ruta:";
    private string Dir => Path.Combine(root, "routes");

    public static bool IsImportedId(string? id) =>
        id is { Length: 13 } && id.StartsWith(Prefix, StringComparison.Ordinal) && id[5..].All(Uri.IsHexDigit);

    private string PathFor(string id) =>
        IsImportedId(id) ? Path.Combine(Dir, "ruta-" + id[5..].ToLowerInvariant() + ".json") : throw new ArgumentException("Ruta no válida.");

    public ImportedRoute Import(byte[] data, string fileName, string? name = null, string? theme = null)
    {
        if (data.Length == 0) throw new FormatException("El archivo está vacío.");
        if (data.Length > MaxFileBytes) throw new FormatException($"El archivo pesa más de {MaxFileBytes / 1024 / 1024} MB.");
        string ext = Path.GetExtension(fileName).ToLowerInvariant();
        if (ext is not (".gpx" or ".fit")) throw new FormatException("Solo se importan archivos .gpx o .fit.");
        var track = TrackReader.Read(data, fileName);
        string id = Prefix + Convert.ToHexString(RandomNumberGenerator.GetBytes(4)).ToLowerInvariant();
        string fallback = string.IsNullOrWhiteSpace(name) ? track.Name ?? Path.GetFileNameWithoutExtension(fileName) : name;
        var route = RouteBuilder.Build(track, id, fallback, theme, fileName, DateTimeOffset.Now);
        Save(route);
        return route;
    }

    public IReadOnlyList<ImportedRoute> All()
    {
        if (!Directory.Exists(Dir)) return [];
        var list = new List<ImportedRoute>();
        foreach (var f in Directory.EnumerateFiles(Dir, "ruta-*.json"))
            if (Load(f) is { } r) list.Add(r);
        return list.OrderByDescending(r => r.Info.ImportedAt).ToList();
    }

    public ImportedRoute? Get(string id)
    {
        string p = PathFor(id);
        return File.Exists(p) ? Load(p) : null;
    }

    public ImportedRoute Update(string id, string? name, string? theme)
    {
        var r = Get(id) ?? throw new ArgumentException("No existe esa ruta.");
        if (theme is not null && !RouteBuilder.Themes.Contains(theme)) throw new ArgumentException("Paisaje no válido.");
        var info = r.Info with { Name = name is null ? r.Info.Name : RouteBuilder.CleanName(name), Theme = theme ?? r.Info.Theme };
        var updated = r with { Info = info };
        Save(updated);
        return updated;
    }

    public void Delete(string id)
    {
        string p = PathFor(id);
        if (File.Exists(p)) File.Delete(p);
        if (File.Exists(OsmPath(id))) File.Delete(OsmPath(id));
    }

    // Edificios de OpenStreetMap descargados para la ruta: <datos>/routes/ruta-xxxxxxxx.osm.json.
    private string OsmPath(string id) => Path.ChangeExtension(PathFor(id), ".osm.json");
    public bool HasOsm(string id) => File.Exists(OsmPath(id));

    public OsmScenery? GetOsm(string id)
    {
        string p = OsmPath(id);
        if (!File.Exists(p)) return null;
        try { return JsonSerializer.Deserialize<OsmScenery>(File.ReadAllText(p), DataStore.Json); }
        catch (Exception ex) when (ex is JsonException or IOException) { return null; }
    }

    public void SaveOsm(string id, OsmScenery s)
    {
        if (Get(id) is null) throw new ArgumentException("No existe esa ruta.");
        string p = OsmPath(id), tmp = p + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(s, Compact));
        File.Move(tmp, p, overwrite: true);
    }

    public void DeleteOsm(string id) { if (File.Exists(OsmPath(id))) File.Delete(OsmPath(id)); }

    private void Save(ImportedRoute r)
    {
        Directory.CreateDirectory(Dir);
        string p = PathFor(r.Info.Id), tmp = p + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(r, Compact));
        File.Move(tmp, p, overwrite: true);
    }

    private static ImportedRoute? Load(string path)
    {
        try
        {
            var r = JsonSerializer.Deserialize<ImportedRoute>(File.ReadAllText(path), DataStore.Json);
            return r is { Points.Length: >= 6 } && r.Points.Length % 3 == 0 && IsImportedId(r.Info.Id) ? r : null;
        }
        catch (Exception ex) when (ex is JsonException or IOException) { return null; }
    }
}
