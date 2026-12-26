using System.IO;
using System.Text.Json.Nodes;
using System.Windows;
using ICP.Host;
using Microsoft.Web.WebView2.Core;

namespace ICP.App;

/// <summary>
/// Ventana principal: aloja la interfaz (ui\dist) en WebView2 y la conecta con
/// <see cref="AppService"/> mediante mensajes JSON (postMessage).
/// </summary>
public partial class MainWindow : Window
{
    private readonly AppService _service = AppService.ForThisPc(NewStore(), new ICP.Devices.Ble.WinRt.WinRtRadio());

    /// <summary>Datos del PC, con la clave ANT+ incluida en el exe si se publicó con ella.</summary>
    private static DataStore NewStore()
    {
        var store = new DataStore();
        using var res = typeof(MainWindow).Assembly.GetManifestResourceStream("ICP.AntNetworkKey");
        if (res is not null) store.BuiltInAntKey = DataStore.ParseAntKey(new StreamReader(res).ReadToEnd());
        return store;
    }
    private WindowState _restoreState;
    private WindowStyle _restoreStyle;

    public MainWindow()
    {
        InitializeComponent();
        Loaded += async (_, _) => await InitAsync();
        Closing += OnClosing;
    }

    private bool _closing, _canClose;

    /// <summary>La ventana espera a que la actividad en curso quede guardada y los sensores se suelten.</summary>
    private async void OnClosing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        if (_canClose) return;
        e.Cancel = true;
        if (_closing) return;
        _closing = true;
        try { await _service.DisposeAsync().AsTask().WaitAsync(TimeSpan.FromSeconds(10)); }
        catch (Exception) { } // se cierra igual: queda la copia de la actividad
        _canClose = true;
        _ = Dispatcher.InvokeAsync(Close);
    }

    private async Task InitAsync()
    {
        string ui = DevServer.FindUiDir();
        if (!File.Exists(Path.Combine(ui, "index.html")))
        {
            ShowFallback($"No se encuentra la interfaz compilada en {ui}. Ejecuta «npm run build» en la carpeta ui.");
            return;
        }
        try
        {
            string userData = Path.Combine(DataStore.ResolveRoot(), "webview2");
            var env = await CoreWebView2Environment.CreateAsync(null, userData);
            await Web.EnsureCoreWebView2Async(env);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            ShowFallback("Falta el componente Microsoft Edge WebView2 Runtime. Instálalo desde https://go.microsoft.com/fwlink/p/?LinkId=2124703 y vuelve a abrir la aplicación.");
            return;
        }

        var core = Web.CoreWebView2;
        core.Settings.AreDevToolsEnabled = true;
        core.Settings.IsZoomControlEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.SetVirtualHostNameToFolderMapping("app.icp", ui, CoreWebView2HostResourceAccessKind.DenyCors);
        // Los enlaces externos (donaciones, actividad en Strava…) se abren en el navegador del sistema.
        core.NewWindowRequested += (_, e) => { e.Handled = true; OpenExternal(e.Uri); };
        core.NavigationStarting += (_, e) =>
        {
            if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) && u.Host != "app.icp") { e.Cancel = true; OpenExternal(e.Uri); }
        };

        _service.Send += json => Dispatcher.InvokeAsync(() => core.PostWebMessageAsString(json));
        _service.HostCommand = HostCommand;
        core.WebMessageReceived += async (_, e) => await _service.HandleAsync(e.TryGetWebMessageAsString());
        await _service.StartAsync();
        // --prueba abre directamente la prueba de rendimiento del mundo 3D (ciclista automático).
        bool bench = Environment.GetCommandLineArgs().Skip(1).Any(a => a is "--prueba" or "--benchmark");
        core.Navigate(bench ? "https://app.icp/index.html#/prueba/auto" : "https://app.icp/index.html");
    }

    /// <summary>Solo direcciones web: nunca archivos ni otros protocolos.</summary>
    private static void OpenExternal(string uri)
    {
        if (!Uri.TryCreate(uri, UriKind.Absolute, out var u) || (u.Scheme != Uri.UriSchemeHttps && u.Scheme != Uri.UriSchemeHttp)) return;
        try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true }); }
        catch (System.ComponentModel.Win32Exception) { }
    }

    private object? HostCommand(string type, JsonNode? payload)
    {
        if (type != "app.fullscreen") return null;
        bool on = payload?["on"]?.GetValue<bool>() ?? WindowStyle != WindowStyle.None;
        Dispatcher.Invoke(() =>
        {
            if (on && WindowStyle != WindowStyle.None)
            {
                _restoreState = WindowState; _restoreStyle = WindowStyle;
                WindowStyle = WindowStyle.None;
                WindowState = WindowState.Normal;
                WindowState = WindowState.Maximized;
            }
            else if (!on && WindowStyle == WindowStyle.None)
            {
                WindowStyle = _restoreStyle;
                WindowState = _restoreState;
            }
        });
        return new { fullscreen = on };
    }

    private void ShowFallback(string text)
    {
        Web.Visibility = Visibility.Collapsed;
        Fallback.Text = text;
        Fallback.Visibility = Visibility.Visible;
    }
}
