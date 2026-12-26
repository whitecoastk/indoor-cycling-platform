using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ICP.Host.Sync;

public enum UploadState { Pending, Uploading, Done, Duplicate, Failed }

/// <summary>Resultado de una subida. <see cref="RemoteId"/> y <see cref="Url"/> apuntan a la actividad en el servicio.</summary>
public sealed record UploadOutcome(UploadState State, string? RemoteId = null, string? Url = null, string? Error = null);

/// <summary>Fallo al hablar con un servicio. <see cref="Retry"/>: merece la pena reintentar más tarde (red, 429, 5xx).</summary>
public sealed class SyncException(string message, bool retry) : Exception(message)
{
    public bool Retry { get; } = retry;

    internal static SyncException FromStatus(string service, HttpStatusCode code, string body) => (int)code switch
    {
        401 => new($"{service}: la clave o el permiso no son válidos (401). Vuelve a conectar la cuenta.", false),
        403 => new($"{service}: acceso denegado (403). {Short(body)}", false),
        404 => new($"{service}: no se encontró el atleta (404). Revisa el ID de atleta.", false),
        429 => new($"{service}: demasiadas peticiones (429); se reintentará más tarde.", true),
        >= 500 => new($"{service}: el servicio falló ({(int)code}); se reintentará más tarde.", true),
        _ => new($"{service}: respuesta inesperada ({(int)code}). {Short(body)}", false),
    };

    private static string Short(string s) => s.Length > 200 ? s[..200] + "…" : s;
}

/// <summary>
/// Cliente de Intervals.icu (API pública, documentada en https://intervals.icu/api/v1/docs).
/// Autenticación básica con usuario «API_KEY» y la clave de Ajustes → Developer Settings.
/// La subida es <c>POST /api/v1/athlete/{id}/activities</c> con el FIT en el campo «file»;
/// Intervals deduplica por hash del archivo: 201 = creada, 200 = ya estaba.
/// </summary>
public sealed class IntervalsClient(HttpClient http)
{
    public const string Base = "https://intervals.icu";

    /// <summary>ID de atleta: «i12345», «12345» o «0» (el dueño de la clave).</summary>
    public static bool IsAthleteId(string? s) => s is { Length: > 0 and <= 20 } && Regex.IsMatch(s, "^i?[0-9]+$");

    private static HttpRequestMessage Req(HttpMethod m, string url, string apiKey)
    {
        var r = new HttpRequestMessage(m, url);
        r.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes("API_KEY:" + apiKey)));
        return r;
    }

    /// <summary>Comprueba la clave y devuelve el nombre del atleta.</summary>
    public async Task<string> TestAsync(string athleteId, string apiKey, CancellationToken ct = default)
    {
        using var res = await Send(Req(HttpMethod.Get, $"{Base}/api/v1/athlete/{Uri.EscapeDataString(athleteId)}", apiKey), ct);
        string body = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode) throw SyncException.FromStatus("Intervals.icu", res.StatusCode, body);
        var j = JsonNode.Parse(body);
        return j?["name"]?.GetValue<string>() ?? j?["id"]?.ToString() ?? athleteId;
    }

    public async Task<UploadOutcome> UploadAsync(string athleteId, string apiKey, string fitPath, string name, string externalId, CancellationToken ct = default)
    {
        string url = $"{Base}/api/v1/athlete/{Uri.EscapeDataString(athleteId)}/activities"
            + $"?name={Uri.EscapeDataString(name)}&external_id={Uri.EscapeDataString(externalId)}"
            + $"&device_name={Uri.EscapeDataString("Indoor Cycling Platform")}";
        var req = Req(HttpMethod.Post, url, apiKey);
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(await File.ReadAllBytesAsync(fitPath, ct));
        file.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        form.Add(file, "file", Path.GetFileName(fitPath));
        req.Content = form;
        using var res = await Send(req, ct);
        string body = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode) throw SyncException.FromStatus("Intervals.icu", res.StatusCode, body);
        var j = JsonNode.Parse(body);
        string? id = j?["activities"]?.AsArray().FirstOrDefault()?["id"]?.ToString() ?? j?["id"]?.ToString();
        string? link = id is null ? null : $"{Base}/activities/{id}";
        return new UploadOutcome(res.StatusCode == HttpStatusCode.Created ? UploadState.Done : UploadState.Duplicate, id, link);
    }

    private async Task<HttpResponseMessage> Send(HttpRequestMessage r, CancellationToken ct)
    {
        try { return await http.SendAsync(r, ct); }
        catch (HttpRequestException ex) { throw new SyncException($"Intervals.icu: sin conexión ({ex.Message}); se reintentará.", true); }
        catch (TaskCanceledException) when (!ct.IsCancellationRequested) { throw new SyncException("Intervals.icu: no respondió a tiempo; se reintentará.", true); }
    }
}

/// <summary>Tokens OAuth de Strava (el de acceso caduca a las 6 h; se renueva con el de refresco).</summary>
public sealed record StravaTokens(string Access, string Refresh, long ExpiresAt, string? Athlete);

/// <summary>
/// Cliente de la API de Strava v3. Necesita una «API Application» propia creada en
/// strava.com/settings/api (desde junio de 2026 Strava exige suscripción para tenerla) con
/// «Authorization Callback Domain» = 127.0.0.1. Permiso pedido: <c>activity:write</c>.
/// </summary>
public sealed class StravaClient(HttpClient http)
{
    public const string Web = "https://www.strava.com";
    public Func<TimeSpan, CancellationToken, Task> Delay { get; set; } = Task.Delay;

    public static string AuthorizeUrl(string clientId, string redirectUri, string state) =>
        $"{Web}/oauth/authorize?client_id={Uri.EscapeDataString(clientId)}&response_type=code"
        + $"&redirect_uri={Uri.EscapeDataString(redirectUri)}&approval_prompt=auto&scope=activity:write&state={Uri.EscapeDataString(state)}";

    public Task<StravaTokens> ExchangeAsync(string clientId, string secret, string code, CancellationToken ct = default) =>
        TokenAsync(new() { ["client_id"] = clientId, ["client_secret"] = secret, ["code"] = code, ["grant_type"] = "authorization_code" }, null, ct);

    public Task<StravaTokens> RefreshAsync(string clientId, string secret, StravaTokens t, CancellationToken ct = default) =>
        TokenAsync(new() { ["client_id"] = clientId, ["client_secret"] = secret, ["refresh_token"] = t.Refresh, ["grant_type"] = "refresh_token" }, t.Athlete, ct);

    private async Task<StravaTokens> TokenAsync(Dictionary<string, string> form, string? athlete, CancellationToken ct)
    {
        using var res = await Send(new HttpRequestMessage(HttpMethod.Post, $"{Web}/oauth/token") { Content = new FormUrlEncodedContent(form) }, ct);
        string body = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode)
            throw res.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.Unauthorized
                ? new SyncException("Strava rechazó la autorización: revisa el Client ID y el Client Secret de tu aplicación.", false)
                : SyncException.FromStatus("Strava", res.StatusCode, body);
        var j = JsonNode.Parse(body)!;
        var a = j["athlete"];
        string? who = a is null ? athlete : $"{a["firstname"]} {a["lastname"]}".Trim();
        return new StravaTokens(j["access_token"]!.GetValue<string>(), j["refresh_token"]!.GetValue<string>(), j["expires_at"]!.GetValue<long>(), who);
    }

    /// <summary>Sube el FIT y espera (hasta ~1 min) a que Strava lo procese.</summary>
    public async Task<UploadOutcome> UploadAsync(string access, string fitPath, string name, string externalId, CancellationToken ct = default)
    {
        var form = new MultipartFormDataContent
        {
            { new StringContent("fit"), "data_type" },
            { new StringContent(name), "name" },
            { new StringContent("Subido desde Indoor Cycling Platform"), "description" },
            { new StringContent("1"), "trainer" },
            { new StringContent(externalId), "external_id" },
        };
        var file = new ByteArrayContent(await File.ReadAllBytesAsync(fitPath, ct));
        file.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        form.Add(file, "file", Path.GetFileName(fitPath));
        var req = new HttpRequestMessage(HttpMethod.Post, $"{Web}/api/v3/uploads") { Content = form };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", access);
        using var res = await Send(req, ct);
        string body = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode) throw Rejected(res.StatusCode, body);
        var up = JsonNode.Parse(body)!;
        string uploadId = up["id"]!.ToString();
        for (int i = 0; i < 30; i++)
        {
            if (Interpret(up) is { } done) return done;
            await Delay(TimeSpan.FromSeconds(2), ct);
            var poll = new HttpRequestMessage(HttpMethod.Get, $"{Web}/api/v3/uploads/{uploadId}");
            poll.Headers.Authorization = new AuthenticationHeaderValue("Bearer", access);
            using var pr = await Send(poll, ct);
            string pb = await pr.Content.ReadAsStringAsync(ct);
            if (!pr.IsSuccessStatusCode) throw Rejected(pr.StatusCode, pb);
            up = JsonNode.Parse(pb)!;
        }
        throw new SyncException("Strava sigue procesando el archivo; se comprobará más tarde.", true);
    }

    private static UploadOutcome? Interpret(JsonNode up)
    {
        string? error = up["error"]?.GetValue<string>();
        if (!string.IsNullOrEmpty(error))
        {
            var dup = Regex.Match(error, @"duplicate of.*?activities/(\d+)", RegexOptions.IgnoreCase);
            if (dup.Success || error.Contains("duplicate", StringComparison.OrdinalIgnoreCase))
            {
                string? id = dup.Success ? dup.Groups[1].Value : null;
                return new UploadOutcome(UploadState.Duplicate, id, id is null ? null : $"{Web}/activities/{id}");
            }
            return new UploadOutcome(UploadState.Failed, Error: $"Strava no aceptó el archivo: {error}");
        }
        if (up["activity_id"] is { } aid && aid.GetValueKind() == System.Text.Json.JsonValueKind.Number)
            return new UploadOutcome(UploadState.Done, aid.ToString(), $"{Web}/activities/{aid}");
        return null;
    }

    private static SyncException Rejected(HttpStatusCode code, string body) => code switch
    {
        HttpStatusCode.Forbidden => new SyncException(
            "Strava rechazó la subida (403): la aplicación necesita una cuenta con suscripción y el permiso activity:write. Vuelve a conectar.", false),
        _ => SyncException.FromStatus("Strava", code, body),
    };

    public async Task DeauthorizeAsync(string access, CancellationToken ct = default)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, $"{Web}/oauth/deauthorize");
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", access);
        try { using var _ = await http.SendAsync(req, ct); } catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException) { } // sin conexión: se olvida aquí igual
    }

    private async Task<HttpResponseMessage> Send(HttpRequestMessage r, CancellationToken ct)
    {
        try { return await http.SendAsync(r, ct); }
        catch (HttpRequestException ex) { throw new SyncException($"Strava: sin conexión ({ex.Message}); se reintentará.", true); }
        catch (TaskCanceledException) when (!ct.IsCancellationRequested) { throw new SyncException("Strava: no respondió a tiempo; se reintentará.", true); }
    }
}
