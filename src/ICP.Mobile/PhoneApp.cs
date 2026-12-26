using System.Text.Json.Nodes;
using ICP.Host;
using ICP.Host.Sync;

namespace ICP.Mobile;

public static class MauiProgram
{
    public static MauiApp CreateMauiApp()
    {
        var builder = MauiApp.CreateBuilder().UseMauiApp<PhoneApp>();
#if DEBUG
        builder.Services.AddHybridWebViewDeveloperTools();
#endif
        return builder.Build();
    }
}

/// <summary>
/// La app en el teléfono o la tablet: la misma interfaz (ui\dist) en una ventana web, conectada con
/// <see cref="AppService"/> mediante mensajes JSON. El núcleo vive aquí y no en la página: Android
/// puede destruir la ventana y crear otra a media actividad.
/// </summary>
public sealed class PhoneApp : Application
{
    private readonly AppService _service;
    private HybridWebView? _web;

    public PhoneApp()
    {
        var store = new DataStore(FileSystem.AppDataDirectory);
        var sync = new SyncService(store, new PhoneSecrets())
        {
            OpenUrl = OpenExternal,
            RevealFile = path => _ = Share.Default.RequestAsync(new ShareFileRequest(new ShareFile(path, "application/octet-stream"))),
        };
        ICP.Devices.Ant.IAntRadio? ant = null;
#if ANDROID
        ant = new PhoneAnt();
#endif
        _service = new AppService(store, new PhoneRadio(), ant, sync) { HostCommand = HostCommand };
        _service.Send += json => Dispatcher.Dispatch(() => _web?.SendRawMessage(json));
        _ = _service.StartAsync();
    }

    protected override Window CreateWindow(IActivationState? activationState)
    {
        _web = new HybridWebView();
        // Android entrega los mensajes en otro hilo; el núcleo los espera en el de la ventana, como en Windows.
        _web.RawMessageReceived += (_, e) => Dispatcher.DispatchAsync(async () =>
        {
            await _service.HandleAsync(e.Message ?? "");
            DeviceDisplay.Current.KeepScreenOn = _service.Riding;
        });
        return new Window(new PhonePage(_web));
    }

    private object? HostCommand(string type, JsonNode? payload)
    {
        switch (type)
        {
            case "app.open":
                OpenExternal(payload?["url"]?.GetValue<string>() ?? "");
                return true;
#if ANDROID
            case "app.fullscreen":
                return new { fullscreen = ((MainActivity)Platform.CurrentActivity!).SetFullscreen(payload?["on"]?.GetValue<bool>()) };
#endif
            default: return null;
        }
    }

    /// <summary>Solo direcciones web: nunca archivos ni otros protocolos.</summary>
    private static void OpenExternal(string uri)
    {
        if (Uri.TryCreate(uri, UriKind.Absolute, out var u) && (u.Scheme == Uri.UriSchemeHttps || u.Scheme == Uri.UriSchemeHttp))
            _ = Browser.Default.OpenAsync(u, u.Host == "play.google.com" ? BrowserLaunchMode.External : BrowserLaunchMode.SystemPreferred); // External: abre la app de Google Play
    }
}

internal sealed class PhonePage : ContentPage
{
    private readonly HybridWebView _web;

    public PhonePage(HybridWebView web)
    {
        Content = _web = web;
        BackgroundColor = Color.FromArgb("#0e1320"); // --bg de la interfaz: es lo que se ve tras las barras del sistema
        SafeAreaEdges = SafeAreaEdges.All; // ni las barras ni el teclado tapan la interfaz
#if ANDROID
        _web.HandlerChanged += (_, _) => Native?.SetWebChromeClient(new WebDialogs());
#endif
    }

#if ANDROID
    private Android.Webkit.WebView? Native => _web.Handler?.PlatformView as Android.Webkit.WebView;

    /// <summary>«Atrás» vuelve a la pantalla anterior de la interfaz; en la primera, sale de la app.</summary>
    protected override bool OnBackButtonPressed()
    {
        if (Native is not { } view || !view.CanGoBack()) return base.OnBackButtonPressed();
        view.GoBack();
        return true;
    }
#endif
}

/// <summary>Claves cifradas con el almacén seguro del sistema (Keystore en Android, llavero en iOS).</summary>
internal sealed class PhoneSecrets : ISecretStore
{
    public string? Get(string name)
    {
        try { return Task.Run(() => SecureStorage.Default.GetAsync(name)).GetAwaiter().GetResult(); }
        catch (Exception) { return null; } // el sistema invalidó la clave: hay que volver a conectar el servicio
    }

    public void Set(string name, string? value)
    {
        if (value is null) SecureStorage.Default.Remove(name);
        else Task.Run(() => SecureStorage.Default.SetAsync(name, value)).GetAwaiter().GetResult();
    }
}
