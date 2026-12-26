using System.Collections.Concurrent;
using System.ComponentModel;
using System.Text.Json;
using System.Text.Json.Nodes;
using ICP.Fit;
using ICP.Host;

namespace ICP.Tests;

/// <summary>Que una actividad no se pierda: copia de seguridad, reintento al guardar y cierre a media actividad.</summary>
public class RideSafetyTests : IDisposable
{
    private readonly DataStore _store = new(Path.Combine(Path.GetTempPath(), "icp-ride-" + Guid.NewGuid().ToString("N")));
    private string Backup => Path.Combine(_store.Root, "ride-in-progress.json");

    public void Dispose() => Directory.Delete(_store.Root, true);

    private static async Task Until(Func<bool> cond, int ms = 10000)
    {
        for (var end = DateTime.UtcNow.AddMilliseconds(ms); !cond(); await Task.Delay(10))
            if (DateTime.UtcNow > end) throw new TimeoutException();
    }

    private RideRunner StartRide()
    {
        var profile = new Profile();
        var ride = new RideRunner(profile, _store, null, null, RideSources.Simulated(profile), timeScale: 60);
        ride.Start();
        return ride;
    }

    [Fact]
    public async Task AppMuerta_SeRecuperaLaCopia_YTerminarNoLaDuplica()
    {
        await using var ride = StartRide();
        await Until(() => File.Exists(Backup));

        new DataStore(_store.Root).RecoverRide(); // como si la app hubiera muerto y se volviera a abrir
        var saved = Assert.Single(_store.LoadHistory());
        Assert.True(saved.DurationSeconds >= 60);
        Assert.True(FitValidator.Check(saved.FitPath).IsValid);
        Assert.False(File.Exists(Backup));

        await Until(() => ride.Last!.Elapsed > saved.DurationSeconds + 5);
        var done = await ride.FinishAsync();
        Assert.Equal(done.Entry, Assert.Single(_store.LoadHistory()));
        Assert.True(done.Entry.FitValid);
        Assert.False(File.Exists(Backup));
    }

    [Fact]
    public async Task Descartar_NoDejaNada()
    {
        await using var ride = StartRide();
        await Until(() => File.Exists(Backup));
        await ride.DiscardAsync();
        Assert.Empty(Directory.EnumerateFiles(_store.ActivitiesDir));
        Assert.False(File.Exists(Backup));
    }

    [Fact]
    public async Task SiGuardarFalla_SePuedeReintentar()
    {
        await using var ride = StartRide();
        await Until(() => ride.Last is { Elapsed: > 5 });
        string index = Path.Combine(_store.ActivitiesDir, "index.json");
        Directory.CreateDirectory(index); // el historial no se puede escribir
        await Assert.ThrowsAnyAsync<Exception>(ride.FinishAsync);
        Directory.Delete(index);
        var done = await ride.FinishAsync();
        Assert.Equal(done.Entry, Assert.Single(_store.LoadHistory()));
    }

    [Fact]
    public async Task CerrarLaApp_GuardaLaActividadEnCurso()
    {
        var app = new AppService(_store);
        var sent = new ConcurrentQueue<string>();
        app.Send += sent.Enqueue;
        await app.HandleAsync("""{"id":1,"type":"ride.start","payload":{"simulated":true,"timeScale":60}}""");
        await Until(() => sent.Count(m => m.Contains("ride.tick")) > 5);
        await app.DisposeAsync();
        Assert.True(Assert.Single(_store.LoadHistory()).FitValid);
    }

    [Fact]
    public async Task UnErrorInesperado_SeRespondeALaInterfaz()
    {
        await using var app = new AppService(_store) { HostCommand = (_, _) => throw new Win32Exception("Sin navegador.") };
        var sent = new ConcurrentQueue<string>();
        app.Send += sent.Enqueue;
        await app.HandleAsync("""{"id":7,"type":"app.algo"}""");
        var reply = sent.Select(m => JsonNode.Parse(m)!).Single(m => m["id"] is not null);
        Assert.False(reply["ok"]!.GetValue<bool>());
        Assert.Equal("Sin navegador.", reply["error"]!.GetValue<string>());
    }

    [Fact]
    public void EntrenamientoDañado_SaleEnErrores_YLosDemasSiguen()
    {
        File.WriteAllText(Path.Combine(_store.WorkoutsDir, "malo.json"), """{"name":"x"}""");
        File.WriteAllText(Path.Combine(_store.WorkoutsDir, "sin_nombre.json"),
            JsonSerializer.Serialize(new { items = new object[] { new { item = "step", kind = "freeRide", durationSeconds = 600 } } }));
        var lib = new WorkoutLibrary(_store);
        lib.Reload();
        Assert.StartsWith("malo.json:", Assert.Single(lib.Errors));
        Assert.Contains(lib.List(200), w => w.Name == "sin nombre · 10 min");
    }

    [Fact]
    public void ArchivoDañado_SeAparta_NoSeSobrescribe()
    {
        string index = Path.Combine(_store.ActivitiesDir, "index.json");
        File.WriteAllText(index, "[{ a medias");
        Assert.Empty(_store.LoadHistory());
        Assert.Equal("[{ a medias", File.ReadAllText(Assert.Single(Directory.GetFiles(_store.ActivitiesDir, "index.json.dañado-*"))));
    }
}
