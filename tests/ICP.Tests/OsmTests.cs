using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using ICP.Fit;
using ICP.Host;

namespace ICP.Tests;

/// <summary>Edificios de OpenStreetMap junto a una ruta: consulta, proyección, alturas y limpieza de la calzada.</summary>
public class OsmTests
{
    private const double Lat0 = 19.43, Lon0 = -99.13;
    private const double MPerDegLat = 6_371_000 * Math.PI / 180;
    private static readonly double MPerDegLon = MPerDegLat * Math.Cos(Lat0 * Math.PI / 180);

    /// <summary>Recta de 2 km hacia el norte desde (Lat0, Lon0).</summary>
    private static ImportedRoute Route()
    {
        var sb = new StringBuilder("<gpx><trk><trkseg>");
        for (int i = 0; i <= 200; i++) sb.Append(CultureInfo.InvariantCulture, $"<trkpt lat=\"{Lat0 + i * 10 / MPerDegLat:F7}\" lon=\"{Lon0:F7}\"><ele>2240</ele></trkpt>");
        sb.Append("</trkseg></trk></gpx>");
        return RouteBuilder.Build(TrackReader.ReadGpx(Encoding.UTF8.GetBytes(sb.ToString())), "ruta:0000abcd", "x", null, "a.gpx", DateTimeOffset.Now);
    }

    /// <summary>Vía cerrada cuadrada de lado <paramref name="side"/> m centrada <paramref name="north"/> m al norte y <paramref name="east"/> m al este.</summary>
    private static string Way(long id, double north, double east, double side, string tags)
    {
        double h = side / 2;
        (double n, double e)[] c = [(north - h, east - h), (north - h, east + h), (north + h, east + h), (north + h, east - h), (north - h, east - h)];
        var g = string.Join(",", c.Select(p => string.Create(CultureInfo.InvariantCulture, $"{{\"lat\":{Lat0 + p.n / MPerDegLat:F7},\"lon\":{Lon0 + p.e / MPerDegLon:F7}}}")));
        return $"{{\"type\":\"way\",\"id\":{id},\"tags\":{{{tags}}},\"geometry\":[{g}]}}";
    }

    [Fact]
    public void Parse_ProyectaAlturasYQuitaLosQuePisanLaCarretera()
    {
        string json = "{\"elements\":[" + string.Join(",",
            Way(1, 1000, 25, 10, "\"building\":\"yes\",\"building:levels\":\"4\""), // al lado: se queda, 4 plantas
            Way(2, 1500, 0, 12, "\"building\":\"house\""),                         // la carretera lo cruza: fuera
            Way(3, 500, 6, 4, "\"building\":\"yes\",\"height\":\"20 m\""),         // a 4 m del eje: fuera
            Way(4, 300, -40, 8, "\"building\":\"apartments\",\"height\":\"18,5\""), // altura con coma decimal
            Way(5, 800, 60, 8, "\"highway\":\"residential\"")                     // no es edificio
        ) + "]}";
        var s = OsmBuildings.Parse(json, Route(), DateTimeOffset.Now);
        Assert.Equal(OsmBuildings.Attribution, s.Attribution);
        Assert.Equal(2, s.Buildings.Length);
        var a = s.Buildings.Single(b => b.H == 13);
        Assert.Equal(8, a.P.Length); // 4 esquinas, sin repetir la primera
        // Hacia el norte es −z y hacia el este +x, como la ruta.
        Assert.InRange(a.P.Where((_, i) => i % 2 == 0).Average(), 24, 26);
        Assert.InRange(a.P.Where((_, i) => i % 2 == 1).Average(), -1001, -999);
        Assert.Contains(s.Buildings, b => b.H == 18.5);
        Assert.All(s.Buildings, b => Assert.InRange(b.V, 0, 255));
    }

    [Fact]
    public void Parse_TraeParquesAguaYRios_YQuitaLosEntubados()
    {
        string Line(long id, string tags, params (double n, double e)[] c) =>
            $"{{\"type\":\"way\",\"id\":{id},\"tags\":{{{tags}}},\"geometry\":[" + string.Join(",", c.Select(p => string.Create(CultureInfo.InvariantCulture, $"{{\"lat\":{Lat0 + p.n / MPerDegLat:F7},\"lon\":{Lon0 + p.e / MPerDegLon:F7}}}"))) + "]}";
        // Multipolígono cuyo contorno exterior viene en dos tramos (uno al revés).
        string half1 = Line(0, "", (0, 100), (0, 200), (100, 200)), half2 = Line(0, "", (0, 100), (100, 100), (100, 200));
        string rel = "{\"type\":\"relation\",\"id\":9,\"tags\":{\"type\":\"multipolygon\",\"leisure\":\"park\"},\"members\":["
            + half1.Replace("\"type\":\"way\",\"id\":0,\"tags\":{},", "\"type\":\"way\",\"role\":\"outer\",") + ","
            + half2.Replace("\"type\":\"way\",\"id\":0,\"tags\":{},", "\"type\":\"way\",\"role\":\"outer\",") + "]}";
        string json = "{\"elements\":[" + string.Join(",",
            Way(1, 600, 80, 60, "\"leisure\":\"park\""),
            Way(2, 900, -90, 50, "\"natural\":\"water\""),
            Way(3, 1200, 70, 40, "\"landuse\":\"forest\""),
            Way(4, 1400, 70, 40, "\"landuse\":\"residential\""),                       // no se dibuja
            Line(5, "\"waterway\":\"river\"", (300, -200), (300, 200)),
            Line(6, "\"waterway\":\"canal\",\"width\":\"5\"", (400, -200), (400, 200)),
            Line(7, "\"waterway\":\"river\",\"tunnel\":\"culvert\"", (500, -200), (500, 200)), // entubado
            rel) + "]}";
        var s = OsmBuildings.Parse(json, Route(), DateTimeOffset.Now);
        Assert.Empty(s.Buildings);
        Assert.Equal(["park", "water", "wood", "park"], s.Areas!.Select(a => a.K));
        Assert.Equal(8, s.Areas![^1].P.Length); // los dos tramos unidos en un anillo de 4 esquinas
        Assert.Equal(2, s.Waterways!.Length);
        Assert.Equal(14, s.Waterways![0].W);
        Assert.Equal(5, s.Waterways![1].W);
    }

    private sealed class Answers(params (int code, string body)[] replies) : HttpMessageHandler
    {
        private int _n;
        public List<string> Hosts { get; } = [];
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Hosts.Add(request.RequestUri!.Host);
            var (code, body) = replies[Math.Min(_n++, replies.Length - 1)];
            return Task.FromResult(new HttpResponseMessage((System.Net.HttpStatusCode)code) { Content = new StringContent(body) });
        }
    }

    [Fact]
    public async Task Descarga_SiUnServidorEstaOcupadoOContestaHtml_PruebaOtroYReintenta()
    {
        var saved = OsmBuildings.RetryDelays;
        OsmBuildings.RetryDelays = [TimeSpan.Zero, TimeSpan.Zero];
        try
        {
            var h = new Answers((502, "busy"), (200, "<html>runtime error</html>"), (200, "{\"elements\":[]}"));
            var s = await OsmBuildings.FetchAsync(new HttpClient(h), Route());
            Assert.Empty(s.Buildings);
            Assert.Equal(["overpass-api.de", "overpass.private.coffee", "overpass-api.de"], h.Hosts);

            var down = new Answers((503, "busy"));
            var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => OsmBuildings.FetchAsync(new HttpClient(down), Route()));
            Assert.Contains("ocupado", ex.Message);
            Assert.Equal(4, down.Hosts.Count); // dos vueltas por los dos servidores
        }
        finally { OsmBuildings.RetryDelays = saved; }
    }

    [Theory]
    [InlineData("natural", "water", "water")]
    [InlineData("waterway", "riverbank", "water")]
    [InlineData("leisure", "pitch", "pitch")]
    [InlineData("natural", "wood", "wood")]
    [InlineData("landuse", "cemetery", "cemetery")]
    [InlineData("leisure", "garden", "park")]
    [InlineData("landuse", "residential", null)]
    public void TipoDeZona(string key, string value, string? kind) =>
        Assert.Equal(kind, OsmBuildings.AreaKind(new JsonObject { [key] = value }));

    [Fact]
    public void Altura_SinDatos_EsDeUnaATresPlantasYFija()
    {
        double h = OsmBuildings.Height(new JsonObject { ["building"] = "yes" }, 12345);
        Assert.InRange(h, 4.5, 9);
        Assert.Equal(h, OsmBuildings.Height(new JsonObject { ["building"] = "yes" }, 12345));
        Assert.Equal(3.5, OsmBuildings.Height(new JsonObject { ["building"] = "garage" }, 1));
        Assert.Equal(300, OsmBuildings.Height(new JsonObject { ["building"] = "yes", ["height"] = "9000" }, 1));
    }

    [Fact]
    public void Consulta_LlevaElTrazadoCadaCienMetrosYNadaMas()
    {
        string q = OsmBuildings.Query(Route());
        Assert.StartsWith("[out:json]", q);
        Assert.Contains("way[\"building\"](around:150,19.43000,-99.13000,", q);
        int pairs = q.Split("around:150,")[1].Split(')')[0].Split(',').Length / 2;
        Assert.InRange(pairs, 20, 23); // 2 km cada 100 m, más el final
        Assert.EndsWith("out geom tags;", q);
        Assert.Contains("rel[\"type\"=\"multipolygon\"][~", q);
        Assert.Contains("(around:250,", q);
    }

    [Fact]
    public void Biblioteca_GuardaLeeYBorraLosEdificiosConLaRuta()
    {
        string dir = Path.Combine(Path.GetTempPath(), "icp-osm-" + Guid.NewGuid().ToString("N"));
        try
        {
            var lib = new RouteLibrary(dir);
            var gpx = new StringBuilder("<gpx><trk><trkseg>");
            for (int i = 0; i <= 100; i++) gpx.Append(CultureInfo.InvariantCulture, $"<trkpt lat=\"{Lat0 + i * 10 / MPerDegLat:F7}\" lon=\"{Lon0:F7}\"/>");
            var r = lib.Import(Encoding.UTF8.GetBytes(gpx.Append("</trkseg></trk></gpx>").ToString()), "a.gpx");
            Assert.False(lib.HasOsm(r.Info.Id));
            Assert.Throws<ArgumentException>(() => lib.SaveOsm("ruta:ffffffff", new OsmScenery("x", DateTimeOffset.Now, [])));
            lib.SaveOsm(r.Info.Id, new OsmScenery(OsmBuildings.Attribution, DateTimeOffset.Now, [new OsmBuilding(6, 3, [10, 0, 20, 0, 20, 10])]));
            Assert.True(lib.HasOsm(r.Info.Id));
            Assert.Equal(6, lib.GetOsm(r.Info.Id)!.Buildings[0].H);
            lib.Delete(r.Info.Id);
            Assert.False(lib.HasOsm(r.Info.Id));
            Assert.Empty(Directory.GetFiles(Path.Combine(dir, "routes")));
        }
        finally { if (Directory.Exists(dir)) Directory.Delete(dir, true); }
    }
}
