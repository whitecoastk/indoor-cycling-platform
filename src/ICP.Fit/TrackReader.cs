using System.Globalization;
using System.Text;
using System.Xml;
using Dynastream.Fit;

namespace ICP.Fit;

/// <summary>Un punto de un recorrido: grados WGS84 y altitud en metros (null si el archivo no la trae).</summary>
public readonly record struct TrackPoint(double Lat, double Lon, double? Ele);

/// <summary>Recorrido leído de un archivo: nombre (si lo trae) y puntos en orden.</summary>
public sealed record Track(string? Name, IReadOnlyList<TrackPoint> Points);

/// <summary>
/// Lee recorridos de GPX (trkpt o rtept, con ele) y FIT (mensajes Record con posición y altitud,
/// tanto actividades como cursos). No interpreta nada más: tiempos, potencia y pulso se ignoran.
/// </summary>
public static class TrackReader
{
    public const int MaxPoints = 400_000;

    /// <summary>Lee según la extensión o, si no es clara, según el contenido.</summary>
    public static Track Read(byte[] data, string fileName)
    {
        string ext = Path.GetExtension(fileName).ToLowerInvariant();
        if (ext == ".fit" || (ext != ".gpx" && LooksLikeFit(data))) return ReadFit(data);
        return ReadGpx(data);
    }

    private static bool LooksLikeFit(byte[] d) => d.Length > 12 && d[8] == '.' && d[9] == 'F' && d[10] == 'I' && d[11] == 'T';

    public static Track ReadGpx(byte[] data)
    {
        try { return ParseGpx(XmlReader.Create(new MemoryStream(data), XmlSettings)); }
        catch (FormatException ex) when (ex.InnerException is XmlException { Message: var m } && m.Contains("encoding", StringComparison.OrdinalIgnoreCase))
        {
            // Hay programas que guardan en Windows-1252/Latin-1 aunque la cabecera diga UTF-8: se reintenta así.
            return ParseGpx(XmlReader.Create(new StringReader(Encoding.Latin1.GetString(data)), XmlSettings));
        }
    }

    private static readonly XmlReaderSettings XmlSettings = new() { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, IgnoreComments = true };

    private static Track ParseGpx(XmlReader xml)
    {
        var pts = new List<TrackPoint>();
        string? name = null;
        try
        {
            using var reader = xml;
            bool inPoint = false;
            double lat = 0, lon = 0;
            double? ele = null;
            int depth = 0;
            while (reader.Read())
            {
                if (reader.NodeType == XmlNodeType.Element)
                {
                    string ln = reader.LocalName;
                    if (ln is "trkpt" or "rtept")
                    {
                        if (!TryDouble(reader.GetAttribute("lat"), out lat) || !TryDouble(reader.GetAttribute("lon"), out lon))
                            throw new FormatException("Hay un punto del GPX sin latitud o longitud válidas.");
                        ele = null;
                        if (reader.IsEmptyElement) { Add(pts, lat, lon, null); continue; }
                        inPoint = true; depth = reader.Depth;
                    }
                    else if (inPoint && ln == "ele" && reader.Depth == depth + 1)
                    {
                        if (TryDouble(Text(reader), out double e)) ele = e;
                    }
                    else if (!inPoint && ln == "name" && name is null && reader.Depth <= 3)
                    {
                        string n = (Text(reader) ?? "").Trim();
                        if (n.Length > 0) name = n;
                    }
                }
                else if (reader.NodeType == XmlNodeType.EndElement && inPoint && reader.LocalName is "trkpt" or "rtept" && reader.Depth == depth)
                {
                    Add(pts, lat, lon, ele);
                    inPoint = false;
                }
            }
        }
        catch (XmlException ex) { throw new FormatException($"El GPX no se puede leer: {ex.Message}", ex); }
        return new Track(name, pts);
    }

    public static Track ReadFit(byte[] data)
    {
        var pts = new List<TrackPoint>();
        string? name = null;
        using var s = new MemoryStream(data);
        var dec = new Decode();
        if (!dec.IsFIT(s)) throw new FormatException("No es un archivo FIT.");
        s.Position = 0;
        dec.MesgEvent += (_, e) =>
        {
            var m = e.mesg;
            if (m.Num == MesgNum.Record)
            {
                var r = new RecordMesg(m);
                int? la = r.GetPositionLat(), lo = r.GetPositionLong();
                if (la is null || lo is null) return;
                double? ele = r.GetEnhancedAltitude() ?? r.GetAltitude();
                if (ele is double f && (double.IsNaN(f) || f > 9000 || f < -500)) ele = null;
                Add(pts, la.Value * (180.0 / 2147483648.0), lo.Value * (180.0 / 2147483648.0), ele);
            }
            else if (m.Num == MesgNum.Course && name is null)
            {
                name = new CourseMesg(m).GetNameAsString();
            }
        };
        try { dec.Read(s); }
        catch (FitException ex) when (pts.Count > 0) { _ = ex; } // FIT cortado al final: se usa lo leído
        catch (FitException ex) { throw new FormatException($"El FIT no se puede leer: {ex.Message}"); }
        return new Track(string.IsNullOrWhiteSpace(name) ? null : name.Trim(), pts);
    }

    private static void Add(List<TrackPoint> pts, double lat, double lon, double? ele)
    {
        if (lat is < -90 or > 90 || lon is < -180 or > 180 || (lat == 0 && lon == 0)) return;
        if (pts.Count >= MaxPoints) throw new FormatException($"El recorrido tiene más de {MaxPoints:N0} puntos.");
        pts.Add(new TrackPoint(lat, lon, ele));
    }

    /// <summary>Texto de un elemento simple sin consumir su cierre (ReadElementContentAsString se come el nodo siguiente).</summary>
    private static string? Text(XmlReader r)
    {
        if (r.IsEmptyElement) return null;
        if (!r.Read()) return null;
        return r.NodeType is XmlNodeType.Text or XmlNodeType.CDATA or XmlNodeType.SignificantWhitespace ? r.Value : null;
    }

    private static bool TryDouble(string? s, out double v) =>
        double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out v) && double.IsFinite(v);
}
