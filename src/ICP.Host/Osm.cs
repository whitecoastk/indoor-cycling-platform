using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ICP.Host;

/// <summary>Edificio real: planta en metros (x este, z sur, igual que la ruta), altura y una variante para el color.</summary>
public sealed record OsmBuilding(double H, int V, double[] P);

/// <summary>Zona verde o de agua: tipo (park, pitch, wood, cemetery, water) y contorno en metros.</summary>
public sealed record OsmArea(string K, double[] P);

/// <summary>Río, canal o arroyo: tipo, ancho (m) y línea en metros.</summary>
public sealed record OsmWaterway(string K, double W, double[] P);

/// <summary>
/// Edificios, parques y agua de OpenStreetMap junto a una ruta importada. Datos © OpenStreetMap contributors (ODbL).
/// Areas y Waterways son null en lo descargado antes de que existieran (solo edificios).
/// </summary>
public sealed record OsmScenery(string Attribution, DateTimeOffset FetchedAt, OsmBuilding[] Buildings,
    OsmArea[]? Areas = null, OsmWaterway[]? Waterways = null);

/// <summary>
/// Descarga y prepara los edificios, parques y agua de OpenStreetMap a lo largo de una ruta (API Overpass).
/// Solo se conecta cuando el usuario lo pide desde la tarjeta de la ruta: manda a overpass-api.de
/// (o a un servidor espejo si está saturado) el trazado simplificado (cada ~100 m) y nada más.
/// </summary>
public static class OsmBuildings
{
    public const string Attribution = "© OpenStreetMap contributors (ODbL)";
    public const string Endpoint = "https://overpass-api.de/api/interpreter";
    /// <summary>Franja a cada lado de la carretera (m).</summary>
    public const int Corridor = 150;
    /// <summary>Edificios a menos de esto del eje de la carretera se quitan: el GPS se desvía unos metros y quedarían encima.</summary>
    public const double RoadClear = 7;
    public const int MaxBuildings = 30_000;
    /// <summary>Franja para parques, bosques y agua (m): se ven desde más lejos que los edificios.</summary>
    public const int AreaCorridor = 250;
    public const int MaxAreas = 4_000;
    public const int MaxAreaPoints = 4_000;
    /// <summary>Etiquetas de zonas que se traen (clave y valores), para la consulta y para clasificarlas.</summary>
    private const string AreaKeys = "^(leisure|landuse|natural|waterway)$";
    private const string AreaValues = "^(park|garden|pitch|playground|golf_course|recreation_ground|village_green|grass|meadow|forest|orchard|cemetery|grassland|wood|scrub|wetland|water|reservoir|basin|riverbank|river|canal|stream)$";
    private const double R = 6_371_000;

    /// <summary>
    /// Consulta Overpass: edificios (vías cerradas) a menos de <see cref="Corridor"/> m del trazado (cada ~100 m) y
    /// parques, bosques y agua (vías y multipolígonos) a menos de <see cref="AreaCorridor"/> m (trazado cada ~200 m).
    /// </summary>
    public static string Query(ImportedRoute route)
    {
        string line100 = Line(route, 100), line200 = Line(route, 200);
        string area = $"[~\"{AreaKeys}\"~\"{AreaValues}\"](around:{AreaCorridor},{line200})";
        return $"[out:json][timeout:240];(way[\"building\"](around:{Corridor},{line100});way{area};rel[\"type\"=\"multipolygon\"]{area};);out geom tags;";
    }

    /// <summary>Trazado como lista lat,lon con un punto cada <paramref name="every"/> m (y el último).</summary>
    private static string Line(ImportedRoute route, double every)
    {
        var sb = new StringBuilder();
        double last = double.NegativeInfinity;
        var ll = LatLon(route);
        for (int i = 0; i < ll.Count; i++)
        {
            double s = i * RouteBuilder.Step;
            if (i != 0 && i != ll.Count - 1 && s - last < every) continue;
            last = s;
            if (sb.Length > 0) sb.Append(',');
            sb.Append(ll[i].Lat.ToString("0.00000", CultureInfo.InvariantCulture)).Append(',')
              .Append(ll[i].Lon.ToString("0.00000", CultureInfo.InvariantCulture));
        }
        return sb.ToString();
    }

    /// <summary>Tipo de zona para dibujarla, o null si no se dibuja.</summary>
    public static string? AreaKind(JsonObject? tags)
    {
        string? V(string k) => tags?[k]?.GetValue<string>();
        if (V("natural") is "water" || V("waterway") is "riverbank" || V("landuse") is "reservoir" or "basin") return "water";
        if (V("leisure") is "pitch" or "golf_course") return "pitch";
        if (V("landuse") is "forest" || V("natural") is "wood" or "scrub") return "wood";
        if (V("landuse") is "cemetery") return "cemetery";
        if (V("leisure") is "park" or "garden" or "playground" or "recreation_ground" or "village_green"
            || V("landuse") is "grass" or "meadow" or "recreation_ground" or "village_green" or "orchard"
            || V("natural") is "grassland" or "wetland") return "park";
        return null;
    }

    /// <summary>Servidores Overpass públicos (wiki de OSM): si el principal está saturado, se prueba el siguiente.</summary>
    public static readonly string[] Endpoints = [Endpoint, "https://overpass.private.coffee/api/interpreter"];

    /// <summary>Esperas antes de cada vuelta por los servidores (los públicos piden reintentar con espera creciente).</summary>
    public static TimeSpan[] RetryDelays { get; set; } = [TimeSpan.Zero, TimeSpan.FromSeconds(8), TimeSpan.FromSeconds(25)];

    public static async Task<OsmScenery> FetchAsync(HttpClient http, ImportedRoute route, CancellationToken ct = default)
    {
        string query = Query(route);
        string? error = null;
        foreach (var delay in RetryDelays)
        {
            if (delay > TimeSpan.Zero) await Task.Delay(delay, ct);
            foreach (string url in Endpoints)
            {
                using var req = new HttpRequestMessage(HttpMethod.Post, url)
                {
                    Content = new FormUrlEncodedContent([new KeyValuePair<string, string>("data", query)]),
                };
                req.Headers.UserAgent.ParseAdd("IndoorCyclingPlatform/0.2");
                HttpResponseMessage res;
                try { res = await http.SendAsync(req, ct); }
                catch (HttpRequestException) { error ??= "No se pudo conectar con OpenStreetMap (Overpass). ¿Hay internet?"; continue; }
                catch (TaskCanceledException) when (!ct.IsCancellationRequested) { error = "OpenStreetMap tardó demasiado en responder. Inténtalo otra vez en unos minutos."; continue; }
                using (res)
                {
                    if ((int)res.StatusCode is 429 or 502 or 503 or 504)
                    {
                        error = "El servidor de OpenStreetMap está ocupado. Inténtalo otra vez en uno o dos minutos.";
                        continue;
                    }
                    if (!res.IsSuccessStatusCode)
                        throw new InvalidOperationException($"OpenStreetMap respondió con un error ({(int)res.StatusCode}).");
                    string json = await res.Content.ReadAsStringAsync(ct);
                    // Un servidor con fallos internos contesta 200 con una página de error en HTML: se prueba otro.
                    if (!json.TrimStart().StartsWith('{'))
                    {
                        error = "El servidor de OpenStreetMap está ocupado. Inténtalo otra vez en uno o dos minutos.";
                        continue;
                    }
                    return Parse(json, route, DateTimeOffset.Now);
                }
            }
        }
        throw new InvalidOperationException(error ?? "No se pudo conectar con OpenStreetMap (Overpass). ¿Hay internet?");
    }

    /// <summary>Convierte la respuesta de Overpass en plantas locales, con altura, sin los que pisan la carretera.</summary>
    public static OsmScenery Parse(string overpassJson, ImportedRoute route, DateTimeOffset now)
    {
        JsonNode? doc;
        try { doc = JsonNode.Parse(overpassJson); }
        catch (JsonException) { throw new InvalidOperationException("OpenStreetMap devolvió una respuesta que no se entiende."); }
        var road = new RoadIndex(route);
        double lat0 = route.OriginLat, lon0 = route.OriginLon;
        double kx = Math.Cos(lat0 * Math.PI / 180) * R * Math.PI / 180, kz = R * Math.PI / 180;
        var found = new List<(double d, OsmBuilding b)>();
        var areas = new List<OsmArea>();
        var waterways = new List<OsmWaterway>();
        double[] Project(JsonArray geom)
        {
            var pts = new List<double>(geom.Count * 2);
            foreach (var g in geom)
            {
                if (g?["lat"] is null || g["lon"] is null) return [];
                pts.Add(Math.Round((g["lon"]!.GetValue<double>() - lon0) * kx, 1));
                pts.Add(Math.Round(-(g["lat"]!.GetValue<double>() - lat0) * kz, 1));
            }
            return pts.ToArray();
        }
        static double[] Open(double[] pts) => // cerrado: el último punto repite el primero; se quita
            pts.Length >= 4 && pts[0] == pts[^2] && pts[1] == pts[^1] ? pts[..^2] : pts;

        foreach (var el in doc?["elements"]?.AsArray() ?? [])
        {
            string? type = el?["type"]?.GetValue<string>();
            var tags = el?["tags"] as JsonObject;
            long id = el?["id"]?.GetValue<long>() ?? 0;
            if (type == "relation")
            {
                if (AreaKind(tags) is not { } rk || el!["members"] is not JsonArray members) continue;
                var outer = members.Where(m => m?["role"]?.GetValue<string>() is "outer" or "" && m?["geometry"] is JsonArray)
                                   .Select(m => Project((JsonArray)m!["geometry"]!)).Where(a => a.Length >= 4).ToList();
                foreach (var ring in Rings(outer))
                    if (areas.Count < MaxAreas) areas.Add(new OsmArea(rk, Thin(ring)));
                continue;
            }
            if (type != "way" || el!["geometry"] is not JsonArray geom || geom.Count < 2) continue;
            if (tags?["building"] is not null)
            {
                var pts = Open(Project(geom));
                if (geom.Count < 4 || pts.Length < 6) continue;
                double dist = road.Clearance([.. pts]);
                if (dist < RoadClear) continue;
                found.Add((dist, new OsmBuilding(Height(tags, id), (int)(Math.Abs(id * 2654435761L) % 256), pts)));
                continue;
            }
            string? ww = tags?["waterway"]?.GetValue<string>();
            if (ww is "river" or "canal" or "stream")
            {
                // Entubados (tunnel/culvert, muy comunes en la Ciudad de México): no se ven.
                if (tags?["tunnel"] is not null || tags?["layer"]?.GetValue<string>() is { } layer && layer.StartsWith('-')) continue;
                var line = Project(geom);
                double w = Num(tags?["width"]) is double tw and > 0.5 ? Math.Min(tw, 80) : ww switch { "river" => 14, "canal" => 8, _ => 3 };
                if (line.Length >= 4) waterways.Add(new OsmWaterway(ww, w, Thin(line)));
                continue;
            }
            if (AreaKind(tags) is { } kind)
            {
                var pts = Open(Project(geom));
                if (pts.Length >= 6 && areas.Count < MaxAreas) areas.Add(new OsmArea(kind, Thin(pts)));
            }
        }
        var list = found.OrderBy(f => f.d).Take(MaxBuildings).Select(f => f.b).ToArray();
        return new OsmScenery(Attribution, now, list, [.. areas], [.. waterways]);
    }

    /// <summary>Une los tramos exteriores de un multipolígono en anillos cerrados (sin el punto repetido).</summary>
    public static List<double[]> Rings(List<double[]> parts)
    {
        var rings = new List<double[]>();
        var left = new List<List<double>>(parts.Select(p => p.ToList()));
        static bool Same(List<double> a, int i, List<double> b, int j) => a[i] == b[j] && a[i + 1] == b[j + 1];
        while (left.Count > 0)
        {
            var cur = left[0]; left.RemoveAt(0);
            bool grew = true;
            while (!Same(cur, 0, cur, cur.Count - 2) && grew)
            {
                grew = false;
                for (int k = 0; k < left.Count; k++)
                {
                    var n = left[k];
                    if (Same(cur, cur.Count - 2, n, 0)) cur.AddRange(n.Skip(2));
                    else if (Same(cur, cur.Count - 2, n, n.Count - 2)) { var r = Reverse(n); cur.AddRange(r.Skip(2)); }
                    else continue;
                    left.RemoveAt(k); grew = true; break;
                }
            }
            if (!Same(cur, 0, cur, cur.Count - 2)) continue; // no se pudo cerrar (le faltan tramos fuera de la consulta)
            cur.RemoveRange(cur.Count - 2, 2);
            if (cur.Count >= 6) rings.Add([.. cur]);
        }
        return rings;
    }

    private static List<double> Reverse(List<double> p)
    {
        var r = new List<double>(p.Count);
        for (int i = p.Count - 2; i >= 0; i -= 2) { r.Add(p[i]); r.Add(p[i + 1]); }
        return r;
    }

    /// <summary>Contornos enormes (bosques de montaña): se deja como mucho <see cref="MaxAreaPoints"/> puntos.</summary>
    private static double[] Thin(double[] pts)
    {
        int n = pts.Length / 2;
        if (n <= MaxAreaPoints) return pts;
        int step = (int)Math.Ceiling(n / (double)MaxAreaPoints);
        var o = new List<double>();
        for (int i = 0; i < n; i += step) { o.Add(pts[i * 2]); o.Add(pts[i * 2 + 1]); }
        return [.. o];
    }

    /// <summary>
    /// Altura en metros: etiqueta height, si no building:levels × 3 m, si no según el tipo. Sin datos,
    /// entre 4.5 y 9 m (una a tres plantas, lo más común en Ciudad de México), fija para cada edificio.
    /// </summary>
    public static double Height(JsonObject? tags, long id)
    {
        if (Num(tags?["height"]) is double h and > 1) return Math.Clamp(h, 2.5, 300);
        if (Num(tags?["building:levels"]) is double lv and > 0) return Math.Clamp(lv * 3 + 1, 3, 300);
        string kind = tags?["building"]?.GetValue<string>() ?? "yes";
        return kind switch
        {
            "house" or "detached" or "semidetached_house" or "terrace" or "residential" => 6,
            "apartments" => 13,
            "commercial" or "retail" or "office" or "school" or "university" or "hospital" or "hotel" => 10,
            "church" or "cathedral" or "chapel" => 14,
            "industrial" or "warehouse" => 8,
            "garage" or "garages" or "shed" or "kiosk" or "roof" or "hut" or "cabin" or "construction" => 3.5,
            _ => 4.5 + (Math.Abs(id * 40503L) % 10) * 0.5,
        };
    }

    private static double? Num(JsonNode? n)
    {
        string? s = n?.GetValue<string>();
        if (string.IsNullOrWhiteSpace(s)) return null;
        int end = 0;
        while (end < s.Length && (char.IsDigit(s[end]) || s[end] == '.' || s[end] == ',')) end++;
        return double.TryParse(s[..end].Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out double v) ? v : null;
    }

    private static List<(double Lat, double Lon)> LatLon(ImportedRoute route)
    {
        double lat0 = route.OriginLat, lon0 = route.OriginLon;
        double kx = Math.Cos(lat0 * Math.PI / 180) * R * Math.PI / 180, kz = R * Math.PI / 180;
        var o = new List<(double, double)>(route.Points.Length / 3);
        for (int i = 0; i < route.Points.Length; i += 3)
            o.Add((lat0 - route.Points[i + 1] / kz, lon0 + route.Points[i] / kx));
        return o;
    }

    /// <summary>Puntos de la carretera (cada ≤10 m) en una rejilla, para medir distancias rápido. Incluye el cierre recto de un circuito.</summary>
    private sealed class RoadIndex
    {
        private const double Cell = 50;
        private readonly Dictionary<(int, int), List<(double x, double z)>> _grid = new();

        public RoadIndex(ImportedRoute route)
        {
            var p = route.Points;
            int m = p.Length / 3;
            for (int i = 0; i < m; i++) Add(p[i * 3], p[i * 3 + 1]);
            if (route.Info.Loop)
            {
                double ax = p[^3], az = p[^2], bx = p[0], bz = p[1];
                int k = (int)Math.Ceiling(Math.Sqrt((bx - ax) * (bx - ax) + (bz - az) * (bz - az)) / 5);
                for (int j = 1; j < k; j++) Add(ax + (bx - ax) * j / k, az + (bz - az) * j / k);
            }
        }

        private void Add(double x, double z)
        {
            var key = ((int)Math.Floor(x / Cell), (int)Math.Floor(z / Cell));
            if (!_grid.TryGetValue(key, out var l)) _grid[key] = l = [];
            l.Add((x, z));
        }

        /// <summary>Distancia mínima de la planta a la carretera (0 si la carretera la atraviesa). Más de 2 celdas: «lejos».</summary>
        public double Clearance(List<double> poly)
        {
            double minX = double.MaxValue, maxX = double.MinValue, minZ = double.MaxValue, maxZ = double.MinValue;
            for (int i = 0; i < poly.Count; i += 2)
            {
                minX = Math.Min(minX, poly[i]); maxX = Math.Max(maxX, poly[i]);
                minZ = Math.Min(minZ, poly[i + 1]); maxZ = Math.Max(maxZ, poly[i + 1]);
            }
            double best = 2 * Cell + Math.Max(maxX - minX, maxZ - minZ);
            for (int cx = (int)Math.Floor((minX - Cell) / Cell); cx <= (int)Math.Floor((maxX + Cell) / Cell); cx++)
            for (int cz = (int)Math.Floor((minZ - Cell) / Cell); cz <= (int)Math.Floor((maxZ + Cell) / Cell); cz++)
            {
                if (!_grid.TryGetValue((cx, cz), out var l)) continue;
                foreach (var (x, z) in l)
                {
                    if (Inside(poly, x, z)) return 0;
                    best = Math.Min(best, EdgeDistance(poly, x, z));
                }
            }
            return best;
        }

        private static bool Inside(List<double> poly, double x, double z)
        {
            bool c = false;
            int n = poly.Count / 2;
            for (int i = 0, j = n - 1; i < n; j = i++)
            {
                double xi = poly[i * 2], zi = poly[i * 2 + 1], xj = poly[j * 2], zj = poly[j * 2 + 1];
                if ((zi > z) != (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c;
            }
            return c;
        }

        private static double EdgeDistance(List<double> poly, double x, double z)
        {
            double best = double.MaxValue;
            int n = poly.Count / 2;
            for (int i = 0, j = n - 1; i < n; j = i++)
            {
                double ax = poly[j * 2], az = poly[j * 2 + 1], bx = poly[i * 2], bz = poly[i * 2 + 1];
                double dx = bx - ax, dz = bz - az, len = dx * dx + dz * dz;
                double t = len == 0 ? 0 : Math.Clamp(((x - ax) * dx + (z - az) * dz) / len, 0, 1);
                double ex = ax + dx * t - x, ez = az + dz * t - z;
                best = Math.Min(best, Math.Sqrt(ex * ex + ez * ez));
            }
            return best;
        }
    }
}
