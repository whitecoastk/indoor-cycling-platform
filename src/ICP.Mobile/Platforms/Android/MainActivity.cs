using Android.App;
using Android.Content;
using Android.Content.PM;
using Android.Webkit;
using AndroidX.Core.View;

namespace ICP.Mobile;

// Los cambios de esta lista no destruyen la ventana: girar el aparato o conectar un teclado no corta la actividad.
[Activity(Theme = "@style/Maui.SplashTheme", MainLauncher = true, LaunchMode = LaunchMode.SingleTop,
    ConfigurationChanges = ConfigChanges.ScreenSize | ConfigChanges.Orientation | ConfigChanges.UiMode | ConfigChanges.ScreenLayout
        | ConfigChanges.SmallestScreenSize | ConfigChanges.Density | ConfigChanges.Keyboard | ConfigChanges.KeyboardHidden)]
public class MainActivity : MauiAppCompatActivity
{
    private const int PickFileRequest = 7001;
    private IValueCallback? _picked;
    private bool _fullscreen;

    /// <summary>Oculta o vuelve a mostrar las barras del sistema. Con ellas ocultas, asoman al deslizar desde el borde.</summary>
    public bool SetFullscreen(bool? on)
    {
        _fullscreen = on ?? !_fullscreen;
        var bars = WindowCompat.GetInsetsController(Window!, Window!.DecorView)!;
        bars.SystemBarsBehavior = WindowInsetsControllerCompat.BehaviorShowTransientBarsBySwipe;
        if (_fullscreen) bars.Hide(WindowInsetsCompat.Type.SystemBars());
        else bars.Show(WindowInsetsCompat.Type.SystemBars());
        return _fullscreen;
    }

    public void PickFile(IValueCallback? picked)
    {
        _picked?.OnReceiveValue(null); // la ventana web espera respuesta de cada petición
        _picked = picked;
        // Cualquier archivo: Android no conoce los tipos .gpx y .fit y los dejaría en gris. Los valida el núcleo.
        StartActivityForResult(new Intent(Intent.ActionGetContent).AddCategory(Intent.CategoryOpenable)!.SetType("*/*"), PickFileRequest);
    }

    protected override void OnActivityResult(int requestCode, Result resultCode, Intent? data)
    {
        base.OnActivityResult(requestCode, resultCode, data);
        if (requestCode != PickFileRequest) return;
        _picked?.OnReceiveValue(WebChromeClient.FileChooserParams.ParseResult((int)resultCode, data));
        _picked = null;
    }
}

/// <summary>Lo que la ventana web de MAUI no atiende en Android: elegir archivos y las preguntas de confirmación.</summary>
internal sealed class WebDialogs : WebChromeClient
{
    public override bool OnShowFileChooser(Android.Webkit.WebView? view, IValueCallback? picked, FileChooserParams? options)
    {
        ((MainActivity)Platform.CurrentActivity!).PickFile(picked);
        return true;
    }

    public override bool OnJsConfirm(Android.Webkit.WebView? view, string? url, string? message, JsResult? result)
    {
        new AlertDialog.Builder(Platform.CurrentActivity!)
            .SetMessage(message)!
            .SetPositiveButton(Android.Resource.String.Ok, (_, _) => result!.Confirm())!
            .SetNegativeButton(Android.Resource.String.Cancel, (_, _) => result!.Cancel())!
            .SetCancelable(false)!
            .Show();
        return true;
    }
}
