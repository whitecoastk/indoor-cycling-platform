using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;
using ICP.Host;
using ICP.Host.Sync;

namespace ICP.Tests;

/// <summary>Subidas a Intervals.icu y Strava contra un servidor HTTP falso (nunca se llama a los servicios reales).</summary>
public class SyncTests
{
    private sealed class MemorySecrets : ISecretStore
    {
        public readonly Dictionary<string, string> Values = new();
        public string? Get(string name) => Values.GetValueOrDefault(name);
        public void Set(string name, string? value) { if (value is null) Values.Remove(name); else Values[name] = value; }
    }

    /// <summary>Servidor falso: cada petición pasa por <see cref="Reply"/>; se guardan para comprobarlas.</summary>
    private sealed class FakeHttp : HttpMessageHandler
    {
        public readonly List<(HttpRequestMessage Req, string Body)> Seen = new();
        public Func<HttpRequestMessage, string, HttpResponseMessage> Reply = (_, _) => new(HttpStatusCode.NotFound);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            string body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(ct);
            lock (Seen) Seen.Add((request, body));
            return Reply(request, body);
        }
    }

    private static HttpResponseMessage Json(HttpStatusCode code, string json) =>
        new(code) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    private static (DataStore store, HistoryEntry entry) StoreWithActivity(bool simulated = false)
    {
        var store = new DataStore(Path.Combine(Path.GetTempPath(), "icp-sync-" + Guid.NewGuid().ToString("N")));
        string fit = Path.Combine(store.ActivitiesDir, "20261220-180000.fit");
        File.WriteAllBytes(fit, [14, 16, 1, 2, 3, 4]);
        var e = new HistoryEntry("20261220-180000", "Rodaje Z2", DateTimeOffset.Now, 3600, 30000, 180, 190, 55, 130, 650, fit, simulated, true);
        store.AddHistory(e);
        return (store, e);
    }

    [Fact]
    public void Dpapi_GuardaCifradoYLoRecupera()
    {
        string dir = Path.Combine(Path.GetTempPath(), "icp-secret-" + Guid.NewGuid().ToString("N"));
        var s = new DpapiSecretStore(dir);
        s.Set("intervals-api-key", "clave-de-prueba-0123456789");
        Assert.Equal("clave-de-prueba-0123456789", new DpapiSecretStore(dir).Get("intervals-api-key"));
        string raw = Encoding.UTF8.GetString(File.ReadAllBytes(Path.Combine(dir, "intervals-api-key.bin")));
        Assert.DoesNotContain("clave-de-prueba", raw);
        s.Set("intervals-api-key", null);
        Assert.Null(s.Get("intervals-api-key"));
        Assert.Throws<ArgumentException>(() => s.Set("../fuera", "x"));
    }

    [Theory]
    [InlineData("i12345", true)]
    [InlineData("12345", true)]
    [InlineData("0", true)]
    [InlineData("i12a", false)]
    [InlineData("", false)]
    [InlineData("../x", false)]
    public void Intervals_IdDeAtleta(string id, bool ok) => Assert.Equal(ok, IntervalsClient.IsAthleteId(id));

    [Fact]
    public async Task Intervals_ConClaveMala_NoSeGuardaNada()
    {
        var (store, _) = StoreWithActivity();
        var http = new FakeHttp { Reply = (_, _) => new HttpResponseMessage(HttpStatusCode.Unauthorized) };
        var secrets = new MemorySecrets();
        await using var sync = new SyncService(store, secrets, http);
        var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => sync.SaveIntervalsAsync("i42", "mala", true));
        Assert.Contains("401", ex.Message);
        Assert.Empty(secrets.Values);
        Assert.False(sync.IntervalsReady);
    }

    [Fact]
    public async Task Intervals_SubeAlTerminar_ConClaveYArchivoCorrectos()
    {
        var (store, entry) = StoreWithActivity();
        var http = new FakeHttp();
        http.Reply = (req, body) => req.Method == HttpMethod.Get
            ? Json(HttpStatusCode.OK, """{"id":"i42","name":"Ana"}""")
            : Json(HttpStatusCode.Created, """{"icu_athlete_id":"i42","id":"i777","activities":[{"icu_athlete_id":"i42","id":"i777"}]}""");
        var secrets = new MemorySecrets();
        await using var sync = new SyncService(store, secrets, http);

        Assert.Equal("Ana", await sync.SaveIntervalsAsync("i42", "abc123", auto: true));
        sync.OnActivitySaved(entry);
        Assert.True(await sync.WaitIdleAsync(TimeSpan.FromSeconds(5)));

        var post = http.Seen.Single(s => s.Req.Method == HttpMethod.Post);
        Assert.Equal("https://intervals.icu/api/v1/athlete/i42/activities", post.Req.RequestUri!.GetLeftPart(UriPartial.Path));
        Assert.Contains("external_id=icp-20261220-180000", post.Req.RequestUri.Query);
        Assert.Contains("name=Rodaje%20Z2", post.Req.RequestUri.Query);
        Assert.Equal("Basic", post.Req.Headers.Authorization!.Scheme);
        Assert.Equal("API_KEY:abc123", Encoding.UTF8.GetString(Convert.FromBase64String(post.Req.Headers.Authorization.Parameter!)));
        Assert.Contains("name=file", post.Body);
        Assert.Contains("filename=20261220-180000.fit", post.Body);

        var status = JsonNode.Parse(System.Text.Json.JsonSerializer.Serialize(sync.Status(), DataStore.Json))!;
        var rec = status["uploads"]!["20261220-180000"]!["intervals"]!;
        Assert.Equal("done", rec["state"]!.GetValue<string>());
        Assert.Equal("https://intervals.icu/activities/i777", rec["url"]!.GetValue<string>());
        Assert.DoesNotContain("abc123", File.ReadAllText(Path.Combine(store.Root, "sync.json")));
    }

    [Fact]
    public async Task Simuladas_NoSeSuben_SalvoQueSePida()
    {
        var (store, entry) = StoreWithActivity(simulated: true);
        var http = new FakeHttp { Reply = (req, _) => Json(req.Method == HttpMethod.Get ? HttpStatusCode.OK : HttpStatusCode.Created, """{"name":"B","activities":[{"id":"i1"}]}""") };
        await using var sync = new SyncService(store, new MemorySecrets(), http);
        await sync.SaveIntervalsAsync("i42", "k", true);
        sync.OnActivitySaved(entry);
        Assert.True(await sync.WaitIdleAsync(TimeSpan.FromSeconds(2)));
        Assert.DoesNotContain(http.Seen, s => s.Req.Method == HttpMethod.Post);
    }

    [Fact]
    public async Task SinInternet_SeReintenta_YLaDuplicadaCuentaComoSubida()
    {
        var (store, entry) = StoreWithActivity();
        int posts = 0;
        var http = new FakeHttp();
        http.Reply = (req, _) =>
        {
            if (req.Method == HttpMethod.Get) return Json(HttpStatusCode.OK, """{"name":"B"}""");
            if (++posts == 1) throw new HttpRequestException("sin red");
            return posts == 2 ? new HttpResponseMessage(HttpStatusCode.ServiceUnavailable) : Json(HttpStatusCode.OK, """{"id":"i5","activities":[]}""");
        };
        await using var sync = new SyncService(store, new MemorySecrets(), http) { Backoff = _ => TimeSpan.FromMilliseconds(30) };
        await sync.SaveIntervalsAsync("i42", "k", true);
        sync.OnActivitySaved(entry);
        for (int i = 0; i < 100 && posts < 3; i++) await Task.Delay(30);
        Assert.True(await sync.WaitIdleAsync(TimeSpan.FromSeconds(5)));
        Assert.Equal(3, posts);
        var log = store.ReadJson<Dictionary<string, Dictionary<string, UploadRecord>>>("uploads.json")!;
        Assert.Equal(UploadState.Duplicate, log[entry.Id]["intervals"].State); // 200 = ya estaba en Intervals
        Assert.Equal(3, log[entry.Id]["intervals"].Attempts);
    }

    [Fact]
    public async Task ReintentarAMano_EmpiezaLaCuentaDeNuevo()
    {
        var (store, entry) = StoreWithActivity();
        store.WriteJson("uploads.json", new Dictionary<string, Dictionary<string, UploadRecord>>
            { [entry.Id] = new() { ["intervals"] = new(UploadState.Failed, null, null, "sin red", DateTimeOffset.Now, 8) } });
        int posts = 0;
        var http = new FakeHttp();
        http.Reply = (req, _) => req.Method == HttpMethod.Get ? Json(HttpStatusCode.OK, """{"name":"B"}""")
            : ++posts == 1 ? throw new HttpRequestException("sin red") : Json(HttpStatusCode.Created, """{"activities":[{"id":"i1"}]}""");
        await using var sync = new SyncService(store, new MemorySecrets(), http) { Backoff = _ => TimeSpan.FromMilliseconds(30) };
        await sync.SaveIntervalsAsync("i42", "k", true);
        sync.Upload(entry.Id, "intervals");
        for (int i = 0; i < 100 && posts < 2; i++) await Task.Delay(30);
        Assert.Equal(2, posts); // antes, con los 8 intentos ya gastados, un solo fallo la daba por perdida
    }

    [Fact]
    public async Task Strava_DesconectarSinRespuesta_BorraIgualLosPermisos()
    {
        var (sync, http, secrets, _) = await StravaReady(expiresAt: 9999999999);
        http.Reply = (_, _) => throw new TaskCanceledException("tiempo agotado");
        await sync.DisconnectStravaAsync();
        Assert.Null(secrets.Get("strava-tokens"));
        await sync.DisposeAsync();
    }

    private static async Task<(SyncService sync, FakeHttp http, MemorySecrets secrets, HistoryEntry entry)> StravaReady(long expiresAt)
    {
        var (store, entry) = StoreWithActivity();
        var http = new FakeHttp();
        var secrets = new MemorySecrets();
        var sync = new SyncService(store, secrets, http);
        sync.StravaApi.Delay = (_, _) => Task.CompletedTask;
        sync.SaveStravaApp("12345", "0123456789abcdef0123456789abcdef01234567", auto: true);
        secrets.Set("strava-tokens", $$"""{"access":"tok-old","refresh":"ref-1","expiresAt":{{expiresAt}},"athlete":"Ana V"}""");
        await Task.Yield();
        return (sync, http, secrets, entry);
    }

    [Fact]
    public async Task Strava_RenuevaElTokenSubeYEsperaAlProcesado()
    {
        var (sync, http, secrets, entry) = await StravaReady(expiresAt: 1000);
        int polls = 0;
        http.Reply = (req, body) => req.RequestUri!.AbsolutePath switch
        {
            "/oauth/token" => Json(HttpStatusCode.OK, """{"access_token":"tok-new","refresh_token":"ref-2","expires_at":9999999999}"""),
            "/api/v3/uploads" => Json(HttpStatusCode.Created, """{"id":55,"status":"Your activity is still being processed.","error":null,"activity_id":null}"""),
            "/api/v3/uploads/55" => ++polls < 2
                ? Json(HttpStatusCode.OK, """{"id":55,"status":"Your activity is still being processed.","error":null,"activity_id":null}""")
                : Json(HttpStatusCode.OK, """{"id":55,"status":"Your activity is ready.","error":null,"activity_id":987654}"""),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        };
        await using (sync)
        {
            sync.OnActivitySaved(entry);
            Assert.True(await sync.WaitIdleAsync(TimeSpan.FromSeconds(5)));
            var token = http.Seen.First(s => s.Req.RequestUri!.AbsolutePath == "/oauth/token");
            Assert.Contains("grant_type=refresh_token", token.Body);
            Assert.Contains("refresh_token=ref-1", token.Body);
            var up = http.Seen.First(s => s.Req.RequestUri!.AbsolutePath == "/api/v3/uploads");
            Assert.Equal("tok-new", up.Req.Headers.Authorization!.Parameter);
            Assert.Contains("name=data_type", up.Body);
            Assert.Contains("fit", up.Body);
            Assert.Contains("name=trainer", up.Body);
            Assert.Contains("icp-20261220-180000", up.Body);
            Assert.Contains("tok-new", secrets.Get("strava-tokens"));
            var log = JsonNode.Parse(System.Text.Json.JsonSerializer.Serialize(sync.Status(), DataStore.Json))!["uploads"]![entry.Id]!["strava"]!;
            Assert.Equal("done", log["state"]!.GetValue<string>());
            Assert.Equal("https://www.strava.com/activities/987654", log["url"]!.GetValue<string>());
        }
    }

    [Fact]
    public async Task Strava_Duplicada_Y_SinSuscripcion()
    {
        var (sync, http, _, entry) = await StravaReady(expiresAt: 9999999999);
        http.Reply = (req, _) => req.RequestUri!.AbsolutePath == "/api/v3/uploads"
            ? Json(HttpStatusCode.Created, """{"id":56,"error":"20261220-180000.fit duplicate of <a href='/activities/111222'>Rodaje Z2</a>","status":"There was an error processing your activity.","activity_id":null}""")
            : new HttpResponseMessage(HttpStatusCode.NotFound);
        await using (sync)
        {
            sync.OnActivitySaved(entry);
            Assert.True(await sync.WaitIdleAsync(TimeSpan.FromSeconds(5)));
            var rec = JsonNode.Parse(System.Text.Json.JsonSerializer.Serialize(sync.Status(), DataStore.Json))!["uploads"]![entry.Id]!["strava"]!;
            Assert.Equal("duplicate", rec["state"]!.GetValue<string>());
            Assert.Equal("https://www.strava.com/activities/111222", rec["url"]!.GetValue<string>());
        }

        var (sync2, http2, _, entry2) = await StravaReady(expiresAt: 9999999999);
        http2.Reply = (_, _) => Json(HttpStatusCode.Forbidden, """{"message":"Forbidden"}""");
        await using (sync2)
        {
            sync2.OnActivitySaved(entry2);
            Assert.True(await sync2.WaitIdleAsync(TimeSpan.FromSeconds(5)));
            var rec = JsonNode.Parse(System.Text.Json.JsonSerializer.Serialize(sync2.Status(), DataStore.Json))!["uploads"]![entry2.Id]!["strava"]!;
            Assert.Equal("failed", rec["state"]!.GetValue<string>());
            Assert.Contains("suscripción", rec["error"]!.GetValue<string>());
        }
    }

    [Fact]
    public async Task Strava_ConectarConElNavegador_GuardaLosTokens()
    {
        var (store, _) = StoreWithActivity();
        var http = new FakeHttp
        {
            Reply = (req, body) => req.RequestUri!.AbsolutePath == "/oauth/token" && body.Contains("code=CODIGO")
                ? Json(HttpStatusCode.OK, """{"access_token":"a1","refresh_token":"r1","expires_at":9999999999,"athlete":{"firstname":"Ana","lastname":"V"}}""")
                : new HttpResponseMessage(HttpStatusCode.BadRequest),
        };
        var secrets = new MemorySecrets();
        await using var sync = new SyncService(store, secrets, http);
        sync.SaveStravaApp("12345", "0123456789abcdef0123456789abcdef01234567", true);
        Task? browser = null;
        sync.OpenUrl = url =>
        {
            // Hace de navegador: Strava devolvería a la redirect_uri con el mismo «state» y el código.
            var q = LoopbackAuthQuery(url);
            Assert.Equal("activity:write", q["scope"]);
            string back = $"{q["redirect_uri"]}?state={q["state"]}&code=CODIGO&scope=read,activity:write";
            browser = Task.Run(async () =>
            {
                using var c = new HttpClient();
                await c.GetAsync(back.Replace("/strava", "/favicon.ico")); // el navegador también pide el icono
                var page = await c.GetStringAsync(back);
                Assert.Contains("Strava conectado", page);
            });
        };
        Assert.Equal("Ana V", await sync.ConnectStravaAsync(TimeSpan.FromSeconds(10)));
        await browser!;
        Assert.True(sync.StravaReady);
        Assert.Equal("a1", JsonNode.Parse(secrets.Get("strava-tokens")!)!["access"]!.GetValue<string>());
    }

    private static Dictionary<string, string> LoopbackAuthQuery(string url)
    {
        var d = new Dictionary<string, string>();
        foreach (var kv in new Uri(url).Query.TrimStart('?').Split('&'))
        {
            var p = kv.Split('=', 2);
            d[Uri.UnescapeDataString(p[0])] = Uri.UnescapeDataString(p[1]);
        }
        return d;
    }

    [Fact]
    public async Task Strava_SiNoSeMarcaElPermisoDeSubir_LoDice()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        try
        {
            int port = ((IPEndPoint)listener.LocalEndpoint).Port;
            var wait = LoopbackAuth.WaitForCodeAsync(listener, "S1", new CancellationTokenSource(5000).Token);
            using var c = new HttpClient();
            var bad = await c.GetAsync($"http://127.0.0.1:{port}/strava?state=OTRO&code=x&scope=read");
            Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode); // otro «state»: se ignora
            await c.GetAsync($"http://127.0.0.1:{port}/strava?state=S1&code=x&scope=read");
            var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => wait);
            Assert.Contains("activity:write", ex.Message);
        }
        finally { listener.Stop(); }
    }

    [Fact]
    public async Task Bridge_Conexiones_EnElEstadoYErroresClaros()
    {
        var (store, _) = StoreWithActivity();
        await using var app = new AppService(store, sync: new SyncService(store, new MemorySecrets(), new FakeHttp()));
        var replies = new List<JsonNode>();
        app.Send += m => { lock (replies) replies.Add(JsonNode.Parse(m)!); };

        await app.HandleAsync("""{"id":1,"type":"state.get"}""");
        var st = replies.Last(r => r["id"] is not null)["data"]!["sync"]!;
        Assert.False(st["intervals"]!["connected"]!.GetValue<bool>());
        Assert.False(st["strava"]!["connected"]!.GetValue<bool>());

        await app.HandleAsync("""{"id":2,"type":"sync.intervals.save","payload":{"athleteId":"perro","apiKey":"k"}}""");
        var r2 = replies.Last(r => r["id"]?.GetValue<int>() == 2);
        Assert.False(r2["ok"]!.GetValue<bool>());
        Assert.Contains("ID de atleta", r2["error"]!.GetValue<string>());

        await app.HandleAsync("""{"id":3,"type":"sync.upload","payload":{"activityId":"20261220-180000","target":"intervals"}}""");
        var r3 = replies.Last(r => r["id"]?.GetValue<int>() == 3);
        Assert.False(r3["ok"]!.GetValue<bool>());
        Assert.Contains("Conecta antes", r3["error"]!.GetValue<string>());

        await app.HandleAsync("""{"id":4,"type":"sync.strava.save","payload":{"clientId":"abc","clientSecret":"x"}}""");
        Assert.False(replies.Last(r => r["id"]?.GetValue<int>() == 4)["ok"]!.GetValue<bool>());
    }
}
