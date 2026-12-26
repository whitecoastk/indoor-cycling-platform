using System.Collections.Concurrent;
using System.Net;
using System.Net.WebSockets;
using System.Text;

namespace ICP.Host;

/// <summary>
/// Servidor local de desarrollo: sirve la interfaz compilada (ui\dist) y expone el mismo
/// puente que WebView2 por WebSocket en /bridge. Permite probar la interfaz en un navegador
/// contra el núcleo real. Solo escucha en localhost.
/// </summary>
public sealed class DevServer(AppService service, string staticDir, int port)
{
    private readonly HttpListener _listener = new();
    private readonly ConcurrentDictionary<WebSocket, SemaphoreSlim> _clients = new();

    public string Url => $"http://localhost:{port}/";

    public async Task RunAsync(CancellationToken ct)
    {
        _listener.Prefixes.Add(Url);
        _listener.Start();
        service.Send += Broadcast;
        using var reg = ct.Register(_listener.Stop);
        while (!ct.IsCancellationRequested)
        {
            HttpListenerContext ctx;
            try { ctx = await _listener.GetContextAsync(); }
            catch (Exception) when (ct.IsCancellationRequested) { break; }
            _ = Task.Run(() => HandleAsync(ctx, ct), ct);
        }
    }

    private async Task HandleAsync(HttpListenerContext ctx, CancellationToken ct)
    {
        if (ctx.Request.Url?.AbsolutePath == "/bridge" && ctx.Request.IsWebSocketRequest)
        {
            // El navegador deja que cualquier web abra un WebSocket a localhost: solo se acepta el de una página local.
            if (ctx.Request.Headers["Origin"] is { } origin && !(Uri.TryCreate(origin, UriKind.Absolute, out var from) && from.IsLoopback))
            {
                ctx.Response.StatusCode = 403;
                ctx.Response.Close();
                return;
            }
            var wsCtx = await ctx.AcceptWebSocketAsync(null);
            await ClientLoopAsync(wsCtx.WebSocket, ct);
            return;
        }
        ServeStatic(ctx);
    }

    private async Task ClientLoopAsync(WebSocket ws, CancellationToken ct)
    {
        _clients[ws] = new SemaphoreSlim(1, 1);
        var buffer = new byte[64 * 1024];
        try
        {
            while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested)
            {
                using var ms = new MemoryStream();
                WebSocketReceiveResult r;
                do
                {
                    r = await ws.ReceiveAsync(buffer, ct);
                    if (r.MessageType == WebSocketMessageType.Close) return;
                    ms.Write(buffer, 0, r.Count);
                } while (!r.EndOfMessage);
                await service.HandleAsync(Encoding.UTF8.GetString(ms.ToArray()));
            }
        }
        catch (Exception ex) when (ex is WebSocketException or OperationCanceledException) { }
        finally { _clients.TryRemove(ws, out _); ws.Dispose(); }
    }

    private void Broadcast(string json)
    {
        var bytes = Encoding.UTF8.GetBytes(json);
        foreach (var (ws, gate) in _clients)
        {
            _ = Task.Run(async () =>
            {
                await gate.WaitAsync();
                try { if (ws.State == WebSocketState.Open) await ws.SendAsync(bytes, WebSocketMessageType.Text, true, default); }
                catch (WebSocketException) { }
                finally { gate.Release(); }
            });
        }
    }

    private void ServeStatic(HttpListenerContext ctx)
    {
        string rel = Uri.UnescapeDataString(ctx.Request.Url?.AbsolutePath ?? "/").TrimStart('/');
        if (rel.Length == 0) rel = "index.html";
        string root = Path.GetFullPath(staticDir);
        string path = Path.GetFullPath(Path.Combine(root, rel));
        if (!path.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) || !File.Exists(path))
            path = Path.Combine(root, "index.html");
        var res = ctx.Response;
        try
        {
            if (!File.Exists(path)) { res.StatusCode = 404; return; }
            res.ContentType = Path.GetExtension(path).ToLowerInvariant() switch
            {
                ".html" => "text/html; charset=utf-8",
                ".js" => "text/javascript",
                ".css" => "text/css",
                ".svg" => "image/svg+xml",
                ".woff2" => "font/woff2",
                ".woff" => "font/woff",
                ".png" => "image/png",
                ".webp" => "image/webp",
                ".ico" => "image/x-icon",
                _ => "application/octet-stream",
            };
            res.Headers["Cache-Control"] = "no-store";
            var bytes = File.ReadAllBytes(path);
            res.ContentLength64 = bytes.Length;
            res.OutputStream.Write(bytes);
        }
        finally { res.Close(); }
    }

    /// <summary>Busca ui\dist junto al ejecutable (publicado) o en el repositorio (desarrollo).</summary>
    public static string FindUiDir()
    {
        string local = Path.Combine(AppContext.BaseDirectory, "ui");
        if (File.Exists(Path.Combine(local, "index.html"))) return local;
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
            if (File.Exists(Path.Combine(dir.FullName, "ICP.slnx"))) return Path.Combine(dir.FullName, "ui", "dist");
        return local;
    }
}
