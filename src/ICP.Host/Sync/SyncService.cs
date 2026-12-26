using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Channels;

namespace ICP.Host.Sync;

/// <summary>Conexiones guardadas (sin secretos: esos van cifrados en <see cref="ISecretStore"/>).</summary>
public sealed record SyncSettings(
    string? IntervalsAthleteId = null, string? IntervalsAthlete = null, bool IntervalsAuto = true,
    string? StravaClientId = null, bool StravaAuto = true,
    bool UploadSimulated = false);

/// <summary>Estado de la subida de una actividad a un servicio.</summary>
public sealed record UploadRecord(UploadState State, string? RemoteId, string? Url, string? Error, DateTimeOffset At, int Attempts);

/// <summary>
/// Sube los FIT a Intervals.icu y Strava. Al guardar una actividad la encola (si el servicio está
/// conectado y en automático, y no es simulada); reintenta en segundo plano los fallos de red con
/// espera creciente y retoma lo pendiente al abrir la app. Nunca bloquea el final del entrenamiento.
/// </summary>
public sealed class SyncService : IAsyncDisposable
{
    public const string Intervals = "intervals", Strava = "strava";
    private const string IntervalsKey = "intervals-api-key", StravaSecret = "strava-client-secret", StravaTokensKey = "strava-tokens";
    private const int MaxAttempts = 8;

    private readonly DataStore _store;
    private readonly ISecretStore _secrets;
    private readonly IntervalsClient _intervals;
    private readonly StravaClient _strava;
    private readonly Channel<(string Id, string Target)> _queue = Channel.CreateUnbounded<(string, string)>();
    private readonly CancellationTokenSource _life = new();
    private readonly object _lock = new();
    private readonly Task _worker;
    private SyncSettings _settings;
    private Dictionary<string, Dictionary<string, UploadRecord>> _log;

    public SyncService(DataStore store, ISecretStore? secrets = null, HttpMessageHandler? handler = null)
    {
        _store = store;
        _secrets = secrets ?? new DpapiSecretStore(Path.Combine(store.Root, "secrets"));
        var http = handler is null ? new HttpClient() : new HttpClient(handler);
        http.Timeout = TimeSpan.FromSeconds(60);
        http.DefaultRequestHeaders.UserAgent.ParseAdd("IndoorCyclingPlatform/1.0");
        _intervals = new IntervalsClient(http);
        _strava = new StravaClient(http);
        _settings = store.ReadJson<SyncSettings>(SettingsFile) ?? new SyncSettings();
        _log = store.ReadJson<Dictionary<string, Dictionary<string, UploadRecord>>>(LogFile) ?? new();
        _worker = Task.Run(WorkAsync);
    }

    private const string SettingsFile = "sync.json", LogFile = "uploads.json";

    /// <summary>Se dispara cuando cambia algo que la interfaz muestra.</summary>
    public event Action? Changed;

    /// <summary>Abre una URL en el navegador del sistema (se sustituye en las pruebas).</summary>
    public Action<string> OpenUrl { get; set; } = url => Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });

    /// <summary>Enseña un archivo: en Windows, seleccionado en el Explorador; en el teléfono, con «Compartir».</summary>
    public Action<string> RevealFile { get; set; } = path => Process.Start("explorer.exe", $"/select,\"{path}\"");

    public StravaClient StravaApi => _strava;
    public SyncSettings Settings { get { lock (_lock) return _settings; } }

    public bool IntervalsReady => Settings.IntervalsAthleteId is not null && _secrets.Get(IntervalsKey) is not null;
    public bool StravaConfigured => Settings.StravaClientId is not null && _secrets.Get(StravaSecret) is not null;
    public bool StravaReady => StravaConfigured && LoadTokens() is not null;

    public object Status(IEnumerable<string>? activityIds = null)
    {
        var s = Settings;
        var tokens = LoadTokens();
        Dictionary<string, Dictionary<string, UploadRecord>> uploads;
        lock (_lock)
            uploads = (activityIds ?? _log.Keys).Where(_log.ContainsKey).ToDictionary(id => id, id => new Dictionary<string, UploadRecord>(_log[id]));
        return new
        {
            intervals = new { connected = IntervalsReady, athleteId = s.IntervalsAthleteId, athlete = s.IntervalsAthlete, auto = s.IntervalsAuto },
            strava = new { configured = StravaConfigured, connected = tokens is not null && StravaConfigured, clientId = s.StravaClientId, athlete = tokens?.Athlete, auto = s.StravaAuto },
            uploadSimulated = s.UploadSimulated,
            uploads,
        };
    }

    // ---------- Conexiones ----------

    /// <summary>Guarda la conexión con Intervals.icu tras comprobar la clave (si se da una nueva).</summary>
    public async Task<string> SaveIntervalsAsync(string athleteId, string? apiKey, bool auto, CancellationToken ct = default)
    {
        athleteId = athleteId.Trim();
        if (!IntervalsClient.IsAthleteId(athleteId)) throw new ArgumentException("El ID de atleta es como «i12345» (lo ves en Intervals.icu → Settings → Developer Settings).");
        string key = string.IsNullOrWhiteSpace(apiKey) ? _secrets.Get(IntervalsKey) ?? throw new ArgumentException("Falta la clave de API de Intervals.icu.") : apiKey.Trim();
        string name;
        try { name = await _intervals.TestAsync(athleteId, key, ct); }
        catch (SyncException ex) { throw new InvalidOperationException(ex.Message); }
        _secrets.Set(IntervalsKey, key);
        Update(s => s with { IntervalsAthleteId = athleteId, IntervalsAthlete = name, IntervalsAuto = auto });
        return name;
    }

    public void RemoveIntervals()
    {
        _secrets.Set(IntervalsKey, null);
        Update(s => s with { IntervalsAthleteId = null, IntervalsAthlete = null });
    }

    public void SetOptions(bool? intervalsAuto, bool? stravaAuto, bool? uploadSimulated) =>
        Update(s => s with
        {
            IntervalsAuto = intervalsAuto ?? s.IntervalsAuto,
            StravaAuto = stravaAuto ?? s.StravaAuto,
            UploadSimulated = uploadSimulated ?? s.UploadSimulated,
        });

    /// <summary>Guarda los datos de la aplicación de Strava del usuario (Client ID y Secret).</summary>
    public void SaveStravaApp(string clientId, string? secret, bool auto)
    {
        clientId = clientId.Trim();
        if (clientId.Length is 0 or > 20 || !clientId.All(char.IsAsciiDigit)) throw new ArgumentException("El Client ID de Strava es un número (lo ves en strava.com/settings/api).");
        if (!string.IsNullOrWhiteSpace(secret))
        {
            secret = secret.Trim();
            if (secret.Length is < 20 or > 80 || !secret.All(char.IsAsciiLetterOrDigit)) throw new ArgumentException("El Client Secret de Strava no tiene el formato esperado.");
            if (_secrets.Get(StravaSecret) != secret) _secrets.Set(StravaTokensKey, null); // otra aplicación: hay que volver a autorizar
            _secrets.Set(StravaSecret, secret);
        }
        else if (_secrets.Get(StravaSecret) is null) throw new ArgumentException("Falta el Client Secret de Strava.");
        if (Settings.StravaClientId is { } old && old != clientId) _secrets.Set(StravaTokensKey, null);
        Update(s => s with { StravaClientId = clientId, StravaAuto = auto });
    }

    /// <summary>
    /// Autoriza la app en Strava: abre el navegador en la página de Strava y espera la vuelta en
    /// http://127.0.0.1:&lt;puerto&gt;/strava (un servidor mínimo que solo vive durante el proceso).
    /// </summary>
    public async Task<string> ConnectStravaAsync(TimeSpan? timeout = null, CancellationToken ct = default)
    {
        string clientId = Settings.StravaClientId ?? throw new InvalidOperationException("Primero guarda el Client ID y el Client Secret.");
        string secret = _secrets.Get(StravaSecret) ?? throw new InvalidOperationException("Primero guarda el Client Secret.");
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        try
        {
            int port = ((IPEndPoint)listener.LocalEndpoint).Port;
            string state = Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
            string redirect = $"http://127.0.0.1:{port}/strava";
            OpenUrl(StravaClient.AuthorizeUrl(clientId, redirect, state));
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct, _life.Token);
            cts.CancelAfter(timeout ?? TimeSpan.FromMinutes(5));
            string code;
            try { code = await LoopbackAuth.WaitForCodeAsync(listener, state, cts.Token); }
            catch (OperationCanceledException) { throw new InvalidOperationException("No llegó la autorización de Strava a tiempo. Inténtalo de nuevo."); }
            StravaTokens tokens;
            try { tokens = await _strava.ExchangeAsync(clientId, secret, code, ct); }
            catch (SyncException ex) { throw new InvalidOperationException(ex.Message); }
            SaveTokens(tokens);
            Changed?.Invoke();
            return tokens.Athlete ?? "tu cuenta";
        }
        finally { listener.Stop(); }
    }

    public async Task DisconnectStravaAsync()
    {
        if (LoadTokens() is { } t) await _strava.DeauthorizeAsync(t.Access);
        _secrets.Set(StravaTokensKey, null);
        Changed?.Invoke();
    }

    public async Task RemoveStravaAsync()
    {
        await DisconnectStravaAsync();
        _secrets.Set(StravaSecret, null);
        Update(s => s with { StravaClientId = null });
    }

    /// <summary>Sin API: abre la página de subida de Strava y enseña el FIT en el Explorador.</summary>
    public void OpenStravaManual(HistoryEntry e)
    {
        Reveal(e);
        OpenUrl($"{StravaClient.Web}/upload/select");
    }

    public void Reveal(HistoryEntry e)
    {
        if (!File.Exists(e.FitPath)) throw new InvalidOperationException("No se encuentra el archivo FIT de esa actividad.");
        RevealFile(e.FitPath);
    }

    // ---------- Subidas ----------

    /// <summary>Al guardar una actividad: encola las subidas automáticas que toquen.</summary>
    public void OnActivitySaved(HistoryEntry e)
    {
        var s = Settings;
        if (e.Simulated && !s.UploadSimulated) return;
        if (!e.FitValid) return;
        if (IntervalsReady && s.IntervalsAuto) Enqueue(e.Id, Intervals);
        if (StravaReady && s.StravaAuto) Enqueue(e.Id, Strava);
    }

    /// <summary>Subida a mano desde el historial (también reintenta las fallidas).</summary>
    public void Upload(string activityId, string target)
    {
        if (target is not (Intervals or Strava)) throw new ArgumentException("Servicio desconocido.");
        if (_store.LoadHistory().FirstOrDefault(h => h.Id == activityId) is null) throw new ArgumentException("No existe esa actividad.");
        if (target == Intervals && !IntervalsReady) throw new InvalidOperationException("Conecta antes Intervals.icu en Conexiones.");
        if (target == Strava && !StravaReady) throw new InvalidOperationException("Conecta antes Strava en Conexiones.");
        lock (_lock)
            if (Record(activityId, target) is { State: UploadState.Done or UploadState.Duplicate or UploadState.Uploading }) return;
        Enqueue(activityId, target);
    }

    /// <summary>Al abrir la app: vuelve a encolar lo que quedó pendiente (p. ej. sin internet).</summary>
    public void ResumePending()
    {
        List<(string, string)> todo;
        lock (_lock)
            todo = _log.SelectMany(a => a.Value.Where(t => t.Value.State is UploadState.Pending or UploadState.Uploading).Select(t => (a.Key, t.Key))).ToList();
        foreach (var (id, target) in todo) _queue.Writer.TryWrite((id, target));
    }

    private void Enqueue(string id, string target)
    {
        lock (_lock)
        {
            var prev = Record(id, target);
            SetRecord(id, target, new UploadRecord(UploadState.Pending, prev?.RemoteId, prev?.Url, null, DateTimeOffset.Now, 0));
        }
        Changed?.Invoke();
        _queue.Writer.TryWrite((id, target));
    }

    /// <summary>Espera a que la cola quede vacía (para pruebas).</summary>
    public async Task<bool> WaitIdleAsync(TimeSpan timeout)
    {
        var until = DateTime.UtcNow + timeout;
        while (DateTime.UtcNow < until)
        {
            lock (_lock)
                if (_busy == 0 && _queue.Reader.Count == 0 && !_log.Values.Any(a => a.Values.Any(r => r.State is UploadState.Uploading))) return true;
            await Task.Delay(20);
        }
        return false;
    }

    private int _busy;

    /// <summary>Espera antes de reintentar (se acorta en las pruebas).</summary>
    public Func<int, TimeSpan> Backoff { get; set; } = attempt => TimeSpan.FromSeconds(Math.Min(1800, 30 * Math.Pow(2, attempt - 1)));

    private async Task WorkAsync()
    {
        try
        {
            await foreach (var (id, target) in _queue.Reader.ReadAllAsync(_life.Token))
            {
                Interlocked.Increment(ref _busy);
                try { await ProcessAsync(id, target); }
                catch (Exception) when (!_life.IsCancellationRequested) { } // p. ej. disco lleno al apuntar el estado: sigue con la próxima
                finally { Interlocked.Decrement(ref _busy); }
            }
        }
        catch (Exception) when (_life.IsCancellationRequested) { }
    }

    private async Task ProcessAsync(string id, string target)
    {
        UploadRecord? prev;
        lock (_lock)
        {
            prev = Record(id, target);
            if (prev is null || prev.State is UploadState.Done or UploadState.Duplicate or UploadState.Failed) return;
            SetRecord(id, target, prev with { State = UploadState.Uploading, At = DateTimeOffset.Now });
        }
        Changed?.Invoke();
        int attempts = prev.Attempts + 1;
        UploadRecord result;
        try
        {
            var e = _store.LoadHistory().FirstOrDefault(h => h.Id == id) ?? throw new SyncException("La actividad ya no está en el historial.", false);
            if (!File.Exists(e.FitPath)) throw new SyncException("No se encuentra el archivo FIT.", false);
            var outcome = target == Intervals ? await UploadIntervalsAsync(e) : await UploadStravaAsync(e);
            result = new UploadRecord(outcome.State, outcome.RemoteId, outcome.Url, outcome.Error, DateTimeOffset.Now, attempts);
        }
        catch (SyncException ex)
        {
            bool retry = ex.Retry && attempts < MaxAttempts;
            result = new UploadRecord(retry ? UploadState.Pending : UploadState.Failed, null, null, ex.Message, DateTimeOffset.Now, attempts);
            if (retry) _ = RetryLaterAsync(id, target, Backoff(attempts));
        }
        catch (Exception ex) when (!_life.IsCancellationRequested)
        {
            result = new UploadRecord(UploadState.Failed, null, null, $"Error inesperado: {ex.Message}", DateTimeOffset.Now, attempts);
        }
        lock (_lock) SetRecord(id, target, result);
        Changed?.Invoke();
    }

    private async Task RetryLaterAsync(string id, string target, TimeSpan wait)
    {
        try { await Task.Delay(wait, _life.Token); _queue.Writer.TryWrite((id, target)); }
        catch (OperationCanceledException) { }
    }

    private static string ExternalId(HistoryEntry e) => "icp-" + e.Id;

    private Task<UploadOutcome> UploadIntervalsAsync(HistoryEntry e)
    {
        var s = Settings;
        string key = _secrets.Get(IntervalsKey) ?? throw new SyncException("Intervals.icu no está conectado.", false);
        return _intervals.UploadAsync(s.IntervalsAthleteId!, key, e.FitPath, e.Name, ExternalId(e), _life.Token);
    }

    private async Task<UploadOutcome> UploadStravaAsync(HistoryEntry e)
    {
        string clientId = Settings.StravaClientId ?? throw new SyncException("Strava no está configurado.", false);
        string secret = _secrets.Get(StravaSecret) ?? throw new SyncException("Strava no está configurado.", false);
        var t = LoadTokens() ?? throw new SyncException("Strava no está conectado.", false);
        if (t.ExpiresAt < DateTimeOffset.UtcNow.ToUnixTimeSeconds() + 120)
        {
            t = await _strava.RefreshAsync(clientId, secret, t, _life.Token);
            SaveTokens(t);
        }
        return await _strava.UploadAsync(t.Access, e.FitPath, e.Name, ExternalId(e), _life.Token);
    }

    // ---------- Almacenamiento ----------

    private StravaTokens? LoadTokens()
    {
        string? raw = _secrets.Get(StravaTokensKey);
        if (raw is null) return null;
        try { return JsonSerializer.Deserialize<StravaTokens>(raw, DataStore.Json); } catch (JsonException) { return null; }
    }

    private void SaveTokens(StravaTokens t) => _secrets.Set(StravaTokensKey, JsonSerializer.Serialize(t, DataStore.Json));

    private UploadRecord? Record(string id, string target) =>
        _log.TryGetValue(id, out var m) && m.TryGetValue(target, out var r) ? r : null;

    private void SetRecord(string id, string target, UploadRecord r)
    {
        if (!_log.TryGetValue(id, out var m)) _log[id] = m = new();
        m[target] = r;
        _store.WriteJson(LogFile, _log);
    }

    private void Update(Func<SyncSettings, SyncSettings> f)
    {
        lock (_lock)
        {
            _settings = f(_settings);
            _store.WriteJson(SettingsFile, _settings);
        }
        Changed?.Invoke();
    }

    public async ValueTask DisposeAsync()
    {
        _life.Cancel();
        _queue.Writer.TryComplete();
        await _worker;
    }
}

/// <summary>Servidor HTTP mínimo en 127.0.0.1 que recoge el «code» de la vuelta de OAuth.</summary>
public static class LoopbackAuth
{
    public static async Task<string> WaitForCodeAsync(TcpListener listener, string state, CancellationToken ct)
    {
        while (true)
        {
            using var client = await listener.AcceptTcpClientAsync(ct);
            using var stream = client.GetStream();
            var buf = new byte[8192];
            int n = await stream.ReadAsync(buf, ct);
            string first = Encoding.ASCII.GetString(buf, 0, n).Split("\r\n")[0];   // GET /strava?state=…&code=… HTTP/1.1
            var parts = first.Split(' ');
            if (parts.Length < 2 || !parts[1].StartsWith("/strava", StringComparison.Ordinal))
            {
                await Respond(stream, 404, "No encontrado", ct);
                continue; // p. ej. /favicon.ico
            }
            var q = ParseQuery(parts[1]);
            if (q.GetValueOrDefault("state") != state)
            {
                await Respond(stream, 400, "La respuesta no corresponde a esta conexión. Vuelve a la app e inténtalo otra vez.", ct);
                continue;
            }
            if (q.TryGetValue("error", out var err))
            {
                await Respond(stream, 200, "Has cancelado la conexión con Strava. Ya puedes cerrar esta pestaña.", ct);
                throw new InvalidOperationException(err == "access_denied" ? "Has cancelado la autorización en Strava." : $"Strava devolvió un error: {err}");
            }
            if (!q.TryGetValue("code", out var code) || code.Length == 0)
            {
                await Respond(stream, 400, "Falta el código de autorización.", ct);
                continue;
            }
            if (!q.GetValueOrDefault("scope", "").Contains("activity:write"))
            {
                await Respond(stream, 200, "Para subir actividades hay que dejar marcada la casilla de subir actividades. Vuelve a la app y conecta otra vez.", ct);
                throw new InvalidOperationException("No se concedió el permiso para subir actividades (activity:write). Conecta otra vez y deja la casilla marcada.");
            }
            await Respond(stream, 200, "Strava conectado. Ya puedes cerrar esta pestaña y volver a Indoor Cycling Platform.", ct);
            return code;
        }
    }

    internal static Dictionary<string, string> ParseQuery(string target)
    {
        int i = target.IndexOf('?');
        var d = new Dictionary<string, string>();
        if (i < 0) return d;
        foreach (var kv in target[(i + 1)..].Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            int eq = kv.IndexOf('=');
            string k = Uri.UnescapeDataString(eq < 0 ? kv : kv[..eq]);
            string v = eq < 0 ? "" : Uri.UnescapeDataString(kv[(eq + 1)..].Replace('+', ' '));
            d[k] = v;
        }
        return d;
    }

    private static async Task Respond(NetworkStream s, int code, string message, CancellationToken ct)
    {
        string html = $"<!doctype html><meta charset=\"utf-8\"><title>Indoor Cycling Platform</title>"
            + $"<body style=\"font-family:system-ui;background:#0f141d;color:#e8ecf4;display:grid;place-items:center;height:90vh\"><p style=\"font-size:20px\">{WebUtility.HtmlEncode(message)}</p></body>";
        byte[] body = Encoding.UTF8.GetBytes(html);
        string head = $"HTTP/1.1 {code} {(code == 200 ? "OK" : "Error")}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {body.Length}\r\nConnection: close\r\n\r\n";
        await s.WriteAsync(Encoding.ASCII.GetBytes(head), ct);
        await s.WriteAsync(body, ct);
    }
}
