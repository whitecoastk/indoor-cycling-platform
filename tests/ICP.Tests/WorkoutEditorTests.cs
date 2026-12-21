using System.Text.Json;
using System.Text.Json.Nodes;
using ICP.Core.Workouts;
using ICP.Host;

namespace ICP.Tests;

public class WorkoutEditorTests
{
    private static (DataStore Store, WorkoutLibrary Lib) NewLibrary()
    {
        var store = new DataStore(Path.Combine(Path.GetTempPath(), "icp-wk-" + Guid.NewGuid().ToString("N")));
        var lib = new WorkoutLibrary(store);
        lib.Reload();
        return (store, lib);
    }

    private static Workout Sample(string name = "Umbral 4×8") => new(name, "Prueba",
    [
        new WorkoutStep(StepKind.Warmup, 600, new FtpFraction(0.45), new FtpFraction(0.75), "Calentamiento"),
        new RepeatBlock(4,
        [
            new WorkoutStep(StepKind.Interval, 480, new Watts(260), Label: "Umbral"),
            new WorkoutStep(StepKind.Recovery, 120, new FtpFraction(0.5), Label: "Rec"),
        ]),
        new WorkoutStep(StepKind.FreeRide, 300, null, Label: "Libre"),
    ]);

    [Fact]
    public void Guardar_Nuevo_CreaJsonPropioQueSeReleeIgual()
    {
        var (store, lib) = NewLibrary();
        string id = lib.Save(null, Sample());
        Assert.Equal("user:umbral-4-8.json", id);
        Assert.Equal("user", lib.SourceOf(id));
        var back = lib.Get(id)!;
        Assert.Equal(Sample().TotalSeconds, back.TotalSeconds);
        var rep = Assert.IsType<RepeatBlock>(back.Items[1]);
        Assert.Equal(new Watts(260), rep.Steps[0].Start);
        Assert.Null(Assert.IsType<WorkoutStep>(back.Items[2]).Start);

        // Con el mismo nombre no pisa el anterior.
        Assert.Equal("user:umbral-4-8-2.json", lib.Save(null, Sample()));
        Assert.True(File.Exists(Path.Combine(store.WorkoutsDir, "umbral-4-8.json")));
    }

    [Fact]
    public void Guardar_Propio_LoSobrescribe()
    {
        var (_, lib) = NewLibrary();
        string id = lib.Save(null, Sample());
        string again = lib.Save(id, Sample() with { Name = "Cambiado" });
        Assert.Equal(id, again);
        Assert.Equal("Cambiado", lib.Get(id)!.Name);
    }

    [Fact]
    public void Guardar_DesdeUnIncluido_CreaCopiaYElIncluidoSigue()
    {
        var (_, lib) = NewLibrary();
        var original = lib.Get("builtin:z4-umbral-3x10")!;
        string id = lib.Save("builtin:z4-umbral-3x10", original with { Name = "Mi umbral" });
        Assert.StartsWith("user:", id);
        Assert.NotNull(lib.Get("builtin:z4-umbral-3x10"));
    }

    [Fact]
    public void Guardar_UnZwo_LoConvierteYMandaElZwoALaPapelera()
    {
        var (store, lib) = NewLibrary();
        File.WriteAllText(Path.Combine(store.WorkoutsDir, "viejo.zwo"),
            """<workout_file><name>Viejo</name><workout><SteadyState Duration="600" Power="0.7"/></workout></workout_file>""");
        lib.Reload();
        var zwo = lib.Get("user:viejo.zwo")!;
        string id = lib.Save("user:viejo.zwo", zwo with { Name = "Viejo editado" });
        Assert.Equal("user", lib.SourceOf(id));
        Assert.Null(lib.Get("user:viejo.zwo"));
        Assert.True(File.Exists(Path.Combine(lib.TrashDir, "viejo.zwo")));
    }

    [Fact]
    public void Borrar_MueveALaPapelera_YLosIncluidosNoSeBorran()
    {
        var (_, lib) = NewLibrary();
        string id = lib.Save(null, Sample());
        lib.Delete(id);
        Assert.Null(lib.Get(id));
        Assert.True(File.Exists(Path.Combine(lib.TrashDir, "umbral-4-8.json")));
        lib.Reload(); // la papelera no vuelve a la biblioteca
        Assert.Null(lib.Get(id));
        Assert.Throws<InvalidOperationException>(() => lib.Delete("builtin:z2-resistencia-90"));
    }

    [Theory]
    [InlineData("", "nombre")]
    [InlineData("vacío", "al menos un bloque")]
    [InlineData("corto", "duración")]
    [InlineData("alto", "300 %")]
    [InlineData("libre-con-objetivo", "no lleva objetivo")]
    [InlineData("reps", "repeticiones")]
    [InlineData("largo", "6 horas")]
    public void Validar_ExplicaElProblema(string caso, string esperado)
    {
        Workout w = caso switch
        {
            "" => Sample(" "),
            "vacío" => new Workout("X", null, []),
            "corto" => new Workout("X", null, [new WorkoutStep(StepKind.Steady, 2, new FtpFraction(0.6))]),
            "alto" => new Workout("X", null, [new WorkoutStep(StepKind.Steady, 60, new FtpFraction(3.5))]),
            "libre-con-objetivo" => new Workout("X", null, [new WorkoutStep(StepKind.FreeRide, 60, new FtpFraction(0.6))]),
            "reps" => new Workout("X", null, [new RepeatBlock(0, [new WorkoutStep(StepKind.Steady, 60, new FtpFraction(0.6))])]),
            _ => new Workout("X", null, [new RepeatBlock(10, [new WorkoutStep(StepKind.Steady, 3600, new FtpFraction(0.6))])]),
        };
        Assert.Contains(esperado, WorkoutLibrary.Validate(w));
        var (_, lib) = NewLibrary();
        Assert.Throws<ArgumentException>(() => lib.Save(null, w));
    }

    [Fact]
    public void Plantillas_PorZonaYRodajeLibre_SonValidas()
    {
        var (_, lib) = NewLibrary();
        foreach (var id in new[] { "builtin:rodaje-libre", "builtin:z1-recuperacion-45", "builtin:z2-resistencia-90",
                     "builtin:z3-tempo-2x20", "builtin:z4-umbral-3x10", "builtin:vo2-5x3", "builtin:z6-anaerobico-8x30" })
            Assert.Null(WorkoutLibrary.Validate(lib.Get(id) ?? throw new Xunit.Sdk.XunitException(id)));
        Assert.All(lib.Get("builtin:rodaje-libre")!.Flatten(), s => Assert.Null(s.Start));
    }

    [Fact]
    public async Task Bridge_ElEditorGuardaConElFormatoDeLaInterfaz()
    {
        var store = new DataStore(Path.Combine(Path.GetTempPath(), "icp-wk-" + Guid.NewGuid().ToString("N")));
        await using var app = new AppService(store);
        var replies = new List<JsonNode>();
        app.Send += m => replies.Add(JsonNode.Parse(m)!);

        // Así lo manda editor.ts: el discriminador no siempre va primero y el libre lleva start: null.
        const string workout = """
        {"name":"Mío","description":null,"items":[
          {"kind":"warmup","item":"step","durationSeconds":600,"start":{"fraction":0.45,"type":"ftp"},"end":{"type":"ftp","fraction":0.75},"label":"Calentamiento"},
          {"item":"repeat","count":3,"steps":[{"item":"step","kind":"interval","durationSeconds":300,"start":{"type":"watts","value":250},"end":null,"label":"Duro"}]},
          {"item":"step","kind":"freeRide","durationSeconds":300,"start":null,"label":"Libre"}]}
        """;
        await app.HandleAsync($$$"""{"id":1,"type":"workouts.preview","payload":{"workout":{{{workout}}}}}""");
        var preview = replies[^1];
        Assert.True(preview["ok"]!.GetValue<bool>(), preview.ToJsonString());
        Assert.Null(preview["data"]!["error"]);
        Assert.Equal(1800, preview["data"]!["info"]!["totalSeconds"]!.GetValue<int>());

        await app.HandleAsync($$$"""{"id":2,"type":"workouts.save","payload":{"id":null,"workout":{{{workout}}}}}""");
        var saved = replies[^1];
        Assert.True(saved["ok"]!.GetValue<bool>(), saved.ToJsonString());
        string id = saved["data"]!["id"]!.GetValue<string>();

        await app.HandleAsync($$$"""{"id":3,"type":"workouts.get","payload":{"id":"{{{id}}}"}}""");
        var got = replies[^1]["data"]!["workout"]!;
        Assert.Equal("Mío", got["name"]!.GetValue<string>());
        Assert.Equal("freeRide", got["items"]![2]!["kind"]!.GetValue<string>());

        await app.HandleAsync($$$"""{"id":4,"type":"workouts.delete","payload":{"id":"{{{id}}}"}}""");
        Assert.True(replies[^1]["ok"]!.GetValue<bool>());
    }
}
