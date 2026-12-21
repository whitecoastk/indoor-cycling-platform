using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using Dynastream.Fit;
using ICP.Fit;
using ICP.Host;

namespace ICP.Tests;

/// <summary>Importación de rutas GPX/FIT: lectura, proyección, suavizado, biblioteca y puente.</summary>
public class RouteImportTests
{
    // Recorrido sintético cerca de Ciudad de México (origen 19.43 N, −99.13 O).
    private const double Lat0 = 19.43, Lon0 = -99.13;
    private const double MPerDegLat = 6_371_000 * Math.PI / 180;

    /// <summary>GPX de una recta hacia el norte de <paramref name="km"/> km que sube <paramref name="climb"/> m.</summary>
    private static string StraightGpx(double km, double climb, double startEle = 2240, string? name = "Subida de prueba", Func<int, double, double>? eleNoise = null)
    {
        var sb = new StringBuilder("<?xml version=\"1.0\"?><gpx version=\"1.1\" creator=\"test\" xmlns=\"http://www.topografix.com/GPX/1/1\">");
        if (name is not null) sb.Append($"<metadata><name>{name}</name></metadata>");
        sb.Append("<trk><trkseg>");
        int n = (int)(km * 1000 / 7); // un punto cada ~7 m, como un GPS a 25 km/h
        for (int i = 0; i <= n; i++)
        {
            double f = (double)i / n, ele = startEle + climb * f;
            if (eleNoise is not null) ele = eleNoise(i, ele);
            sb.Append(CultureInfo.InvariantCulture, $"<trkpt lat=\"{Lat0 + f * km * 1000 / MPerDegLat:F7}\" lon=\"{Lon0:F7}\"><ele>{ele:F1}</ele></trkpt>");
        }
        return sb.Append("</trkseg></trk></gpx>").ToString();
    }

    /// <summary>GPX de un cuadrado cerrado de <paramref name="side"/> m de lado, sin altitud.</summary>
    private static string SquareGpx(double side)
    {
        var sb = new StringBuilder("<gpx><rte>");
        double dLat = side / MPerDegLat, dLon = side / (MPerDegLat * Math.Cos(Lat0 * Math.PI / 180));
        (double, double)[] corners = [(0, 0), (dLat, 0), (dLat, dLon), (0, dLon), (0, 0)];
        for (int c = 0; c < 4; c++)
            for (int k = 0; k < 50; k++)
            {
                double f = k / 50.0;
                double la = corners[c].Item1 + (corners[c + 1].Item1 - corners[c].Item1) * f, lo = corners[c].Item2 + (corners[c + 1].Item2 - corners[c].Item2) * f;
                sb.Append(CultureInfo.InvariantCulture, $"<rtept lat=\"{Lat0 + la:F7}\" lon=\"{Lon0 + lo:F7}\"/>");
            }
        return sb.Append("</rte></gpx>").ToString();
    }

    private static ImportedRoute Build(string gpx, string? theme = null) =>
        RouteBuilder.Build(TrackReader.ReadGpx(Encoding.UTF8.GetBytes(gpx)), "ruta:0000abcd", "x", theme, "a.gpx", DateTimeOffset.Now);

    [Fact]
    public void Gpx_SubidaRecta_LongitudDesnivelYOrientacion()
    {
        var track = TrackReader.ReadGpx(Encoding.UTF8.GetBytes(StraightGpx(2, 100)));
        Assert.Equal("Subida de prueba", track.Name);
        var r = Build(StraightGpx(2, 100));
        Assert.InRange(r.Info.LengthM, 1990, 2010);
        Assert.InRange(r.Info.ClimbM, 95, 101);
        Assert.InRange(r.Info.MaxGrade, 4.5, 5.6);
        Assert.InRange(r.Info.StartEle, 2239, 2242); // el suavizado mueve el primer punto como mucho 1 m
        Assert.False(r.Info.Loop);
        Assert.True(r.Info.HasElevation);
        Assert.Equal("bosque", r.Info.Theme); // 50 m/km de desnivel → montaña

        // Puntos cada 10 m; hacia el norte es −z; la altitud es relativa a la mínima.
        int m = r.Points.Length / 3;
        Assert.InRange(m, 199, 202);
        Assert.Equal(0, r.Points[0], 1);
        Assert.Equal(0, r.Points[1], 1);
        Assert.InRange(r.Points[(m - 1) * 3 + 1], -2010, -1990);
        Assert.InRange(Math.Abs(r.Points[(m - 1) * 3]), 0, 1);
        Assert.Equal(0, r.Points[2], 1);
        Assert.InRange(r.Points[(m - 1) * 3 + 2], 99, 101);
    }

    [Fact]
    public void Gpx_CuadradoCerrado_EsCircuitoYSinAltitudEsLlano()
    {
        var r = Build(SquareGpx(600));
        Assert.True(r.Info.Loop);
        Assert.False(r.Info.HasElevation);
        Assert.Equal(0, r.Info.ClimbM);
        Assert.Equal("barrio", r.Info.Theme);
        Assert.InRange(r.Info.LengthM, 2350, 2410); // 4 × 600 m, esquinas algo redondeadas
    }

    [Fact]
    public void Gpx_CasiCerrado_SeCierraComoCircuito()
    {
        // Cuadrado de 3 km de lado que acaba 200 m antes de la salida: vuelta real que termina cerca de casa.
        var sb = new StringBuilder("<gpx><trk><trkseg>");
        double dLat = 1 / MPerDegLat, dLon = 1 / (MPerDegLat * Math.Cos(Lat0 * Math.PI / 180));
        void Pt(double north, double east) => sb.Append(CultureInfo.InvariantCulture, $"<trkpt lat=\"{Lat0 + north * dLat:F7}\" lon=\"{Lon0 + east * dLon:F7}\"/>");
        for (int k = 0; k < 300; k++) Pt(k * 10, 0);
        for (int k = 0; k < 300; k++) Pt(3000, k * 10);
        for (int k = 0; k < 300; k++) Pt(3000 - k * 10, 3000);
        for (int k = 0; k <= 280; k++) Pt(0, 3000 - k * 10);
        var r = Build(sb.Append("</trkseg></trk></gpx>").ToString());
        Assert.True(r.Info.Loop);
        // Un recorrido corto que acaba a 200 m sigue siendo ida y vuelta.
        Assert.False(Build(StraightGpx(2, 0)).Info.Loop);
    }

    [Fact]
    public void Gpx_PicosDeAltitudRuidosos_SeSuavizanYLimitan()
    {
        // Cada 40 puntos un salto de +60 m (error típico del barómetro/GPS).
        var r = Build(StraightGpx(3, 30, eleNoise: (i, e) => i % 40 == 0 ? e + 60 : e));
        Assert.True(r.Info.MaxGrade <= RouteBuilder.MaxGrade + 0.01);
        Assert.InRange(r.Info.ClimbM, 25, 60); // sin suavizar serían > 1000 m
        for (int i = 1; i < r.Points.Length / 3; i++)
            Assert.True(Math.Abs(r.Points[i * 3 + 2] - r.Points[(i - 1) * 3 + 2]) <= 2.05);
    }

    [Fact]
    public void Gpx_GuardadoEnLatin1ConCabeceraUtf8_SeLeeIgual()
    {
        string gpx = StraightGpx(1, 10, name: "Subida sintética");
        var track = TrackReader.ReadGpx(Encoding.Latin1.GetBytes(gpx));
        Assert.Equal("Subida sintética", track.Name);
        Assert.True(track.Points.Count > 100);
    }

    [Fact]
    public void Gpx_Malos_DanErroresClaros()
    {
        Assert.Throws<FormatException>(() => Build("<gpx><trk><trkseg></trkseg></trk></gpx>"));
        Assert.Throws<FormatException>(() => Build(StraightGpx(0.1, 0))); // 100 m: demasiado corto
        Assert.Throws<FormatException>(() => TrackReader.ReadGpx(Encoding.UTF8.GetBytes("<gpx><trkpt lat=\"x\" lon=\"1\"/></gpx>")));
        // Sin DTD ni entidades externas (XXE).
        Assert.Throws<FormatException>(() => TrackReader.ReadGpx(Encoding.UTF8.GetBytes(
            "<?xml version=\"1.0\"?><!DOCTYPE gpx [<!ENTITY x SYSTEM \"file:///c:/windows/win.ini\">]><gpx><name>&x;</name></gpx>")));
    }

    [Fact]
    public void Fit_ConPosiciones_SeLeeComoRecorrido()
    {
        using var ms = new MemoryStream();
        var enc = new Encode(ProtocolVersion.V20);
        enc.Open(ms);
        var id = new FileIdMesg(); id.SetType(Dynastream.Fit.File.Course); id.SetManufacturer(Manufacturer.Development); enc.Write(id);
        var course = new CourseMesg(); course.SetName("Desierto de los Leones"); enc.Write(course);
        const double toSemi = 2147483648.0 / 180;
        for (int i = 0; i <= 300; i++)
        {
            var rec = new RecordMesg();
            rec.SetTimestamp(new Dynastream.Fit.DateTime(1_000_000_000u + (uint)i));
            rec.SetPositionLat((int)((Lat0 + i * 5 / MPerDegLat) * toSemi));
            rec.SetPositionLong((int)(Lon0 * toSemi));
            rec.SetEnhancedAltitude(2300 + i * 0.3f);
            enc.Write(rec);
        }
        enc.Close();

        var track = TrackReader.Read(ms.ToArray(), "curso.fit");
        Assert.Equal("Desierto de los Leones", track.Name);
        Assert.Equal(301, track.Points.Count);
        Assert.Equal(2300, track.Points[0].Ele!.Value, 0);
        var r = RouteBuilder.Build(track, "ruta:0000abcd", track.Name!, null, "curso.fit", DateTimeOffset.Now);
        Assert.InRange(r.Info.LengthM, 1490, 1510);
        Assert.InRange(r.Info.ClimbM, 85, 92);
    }

    [Fact]
    public void Biblioteca_ImportarListarCambiarYBorrar()
    {
        string root = Path.Combine(Path.GetTempPath(), "icp-routes-" + Guid.NewGuid().ToString("N"));
        var lib = new RouteLibrary(root);
        var r = lib.Import(Encoding.UTF8.GetBytes(StraightGpx(2, 100, name: null)), "Ajusco.gpx");
        Assert.True(RouteLibrary.IsImportedId(r.Info.Id));
        Assert.True(WorldSettings.IsRouteId(r.Info.Id));
        Assert.Equal("Ajusco", r.Info.Name);
        Assert.Equal("Ajusco.gpx", r.Info.SourceFile);

        var again = new RouteLibrary(root).All().Single();
        Assert.Equal(r.Info.Id, again.Info.Id);
        Assert.Equal(r.Points, again.Points);
        Assert.Equal(Lat0, again.OriginLat, 5);

        var upd = lib.Update(r.Info.Id, "Ajusco por Picacho", "selva");
        Assert.Equal("selva", upd.Info.Theme);
        Assert.Equal("Ajusco por Picacho", lib.Get(r.Info.Id)!.Info.Name);
        Assert.Throws<ArgumentException>(() => lib.Update(r.Info.Id, null, "luna"));

        lib.Delete(r.Info.Id);
        Assert.Empty(lib.All());
        Assert.Throws<ArgumentException>(() => lib.Get("../../x"));
        Assert.Throws<FormatException>(() => lib.Import([1, 2, 3], "ruta.kml"));
    }

    [Fact]
    public async Task Puente_ImportarYUsarEnLaSalida()
    {
        var store = new DataStore(Path.Combine(Path.GetTempPath(), "icp-routes-" + Guid.NewGuid().ToString("N")));
        await using var app = new AppService(store);
        var replies = new List<JsonNode>();
        app.Send += m => { lock (replies) replies.Add(JsonNode.Parse(m)!); };
        JsonNode Reply(int id) { lock (replies) return replies.Last(r => r["id"]?.GetValue<int>() == id); }

        string b64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(StraightGpx(2, 100)));
        await app.HandleAsync(new JsonObject { ["id"] = 1, ["type"] = "routes.import", ["payload"] = new JsonObject { ["fileName"] = "subida.gpx", ["data"] = b64 } }.ToJsonString());
        var r1 = Reply(1);
        Assert.True(r1["ok"]!.GetValue<bool>(), r1.ToJsonString());
        string id = r1["data"]!["info"]!["id"]!.GetValue<string>();
        Assert.Null(r1["data"]!["originLat"]); // el origen geográfico no sale hacia la interfaz
        Assert.True(r1["data"]!["points"]!.AsArray().Count >= 590); // ~200 puntos × 3

        await app.HandleAsync("""{"id":2,"type":"routes.list"}""");
        Assert.Single(Reply(2)["data"]!.AsArray());

        await app.HandleAsync(new JsonObject { ["id"] = 3, ["type"] = "routes.import", ["payload"] = new JsonObject { ["fileName"] = "x.gpx", ["data"] = Convert.ToBase64String(Encoding.UTF8.GetBytes("<gpx/>")) } }.ToJsonString());
        Assert.False(Reply(3)["ok"]!.GetValue<bool>());
        Assert.Contains("GPS", Reply(3)["error"]!.GetValue<string>());

        await app.HandleAsync(new JsonObject { ["id"] = 4, ["type"] = "world.save", ["payload"] = new JsonObject { ["routeId"] = id } }.ToJsonString());
        Assert.True(Reply(4)["ok"]!.GetValue<bool>(), Reply(4).ToJsonString());
        await app.HandleAsync(new JsonObject { ["id"] = 5, ["type"] = "routes.delete", ["payload"] = new JsonObject { ["id"] = id } }.ToJsonString());
        await app.HandleAsync("""{"id":6,"type":"state.get"}""");
        Assert.Null(Reply(6)["data"]!["world"]!["routeId"]);
    }
}
