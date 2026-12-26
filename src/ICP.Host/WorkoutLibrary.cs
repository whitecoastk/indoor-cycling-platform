using System.Text.Json;
using ICP.Core.Workouts;

namespace ICP.Host;

public sealed record StepDto(string Kind, string? Label, int Start, int Duration, double? StartW, double? EndW);

public sealed record WorkoutDto(
    string Id, string Name, string? Description, string Source, int TotalSeconds,
    IReadOnlyList<StepDto> Steps, double? EstimatedTss, double? EstimatedIf);

/// <summary>
/// Biblioteca de entrenamientos: los incluidos en la app y los del usuario
/// (carpeta data\workouts, .zwo o .json). Puede importar los .zwo de Zwift copiándolos.
/// </summary>
public sealed class WorkoutLibrary(DataStore store)
{
    private readonly Dictionary<string, (Workout Workout, string Source)> _items = new();

    public static string ZwiftWorkoutsDir => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zwift", "Workouts");

    public IReadOnlyList<string> Errors => _errors;
    private readonly List<string> _errors = new();

    public void Reload()
    {
        _items.Clear();
        _errors.Clear();
        foreach (var (id, w) in BuiltIn()) _items[id] = (w, "builtin");
        foreach (var file in Directory.EnumerateFiles(store.WorkoutsDir).Order())
        {
            string ext = Path.GetExtension(file).ToLowerInvariant();
            if (ext is not (".zwo" or ".json")) continue;
            try
            {
                string text = File.ReadAllText(file);
                var w = ext == ".zwo" ? ZwoImporter.Parse(text)
                    : JsonSerializer.Deserialize<Workout>(text, DataStore.Json) ?? throw new FormatException("vacío");
                if (string.IsNullOrWhiteSpace(w.Name)) w = w with { Name = "New Workout" };
                if (ext == ".json" && Validate(w) is { } problem) throw new FormatException(problem);
                // Zwift guarda muchos .zwo con el nombre genérico «New Workout»: se añade el archivo y la duración para distinguirlos.
                if (w.Name.Equals("New Workout", StringComparison.OrdinalIgnoreCase))
                    w = w with { Name = $"{Path.GetFileNameWithoutExtension(file).Replace('_', ' ')} · {Math.Round(w.TotalSeconds / 60.0)} min" };
                _items["user:" + Path.GetFileName(file)] = (w, ext == ".zwo" ? "zwo" : "user");
            }
            catch (Exception ex) when (ex is FormatException or JsonException or System.Xml.XmlException or ArgumentException or IOException or UnauthorizedAccessException)
            {
                _errors.Add($"{Path.GetFileName(file)}: {ex.Message}");
            }
        }
    }

    public Workout? Get(string id) => _items.TryGetValue(id, out var v) ? v.Workout : null;

    public string? SourceOf(string id) => _items.TryGetValue(id, out var v) ? v.Source : null;

    /// <summary>Carpeta donde van los entrenamientos borrados (se pueden recuperar a mano).</summary>
    public string TrashDir => Path.Combine(store.WorkoutsDir, "papelera");

    public const int MaxTotalSeconds = 6 * 3600;

    /// <summary>Comprueba que un entrenamiento se puede guardar. Devuelve el problema en español o null.</summary>
    public static string? Validate(Workout w)
    {
        if (string.IsNullOrWhiteSpace(w.Name)) return "Ponle un nombre al entrenamiento.";
        if (w.Name.Length > 80) return "El nombre es demasiado largo (máximo 80 caracteres).";
        if (w.Items is not { Count: > 0 }) return "Añade al menos un bloque.";
        foreach (var item in w.Items)
        {
            if (item is RepeatBlock r)
            {
                if (r.Count is < 1 or > 50) return "Las repeticiones van de 1 a 50.";
                if (r.Steps is not { Count: > 0 }) return "Un bloque de repeticiones está vacío.";
                foreach (var s in r.Steps) if (CheckStep(s) is { } e) return e;
            }
            else if (item is WorkoutStep s && CheckStep(s) is { } e) return e;
        }
        if (w.TotalSeconds > MaxTotalSeconds) return "El entrenamiento no puede durar más de 6 horas.";
        return null;

        static string? CheckStep(WorkoutStep s)
        {
            string name = s.Label is { Length: > 0 } l ? $"«{l}»" : "Un bloque";
            if (s.DurationSeconds is < 5 or > MaxTotalSeconds) return $"{name}: la duración va de 5 s a 6 h.";
            if (s.Kind == StepKind.FreeRide) return s.Start is null ? null : $"{name}: el rodaje libre no lleva objetivo.";
            if (s.Start is null) return $"{name}: falta la potencia objetivo.";
            foreach (var t in new[] { s.Start, s.End })
            {
                if (t is FtpFraction f && f.Fraction is < 0.2 or > 3) return $"{name}: el objetivo va del 20 % al 300 % del FTP.";
                if (t is Watts wt && wt.Value is < 20 or > 2000) return $"{name}: el objetivo va de 20 a 2000 W.";
            }
            return null;
        }
    }

    /// <summary>
    /// Guarda un entrenamiento propio. Si <paramref name="id"/> es uno propio en JSON se sobrescribe;
    /// si es un ZWO importado se convierte (el ZWO va a la papelera); si es incluido o nuevo, se crea otro.
    /// Devuelve el id con el que queda.
    /// </summary>
    public string Save(string? id, Workout w)
    {
        if (Validate(w) is { } err) throw new ArgumentException(err);
        w = w with { Name = w.Name.Trim(), Description = string.IsNullOrWhiteSpace(w.Description) ? null : w.Description.Trim() };
        string? source = id is null ? null : SourceOf(id);
        string path;
        if (source == "user") path = Path.Combine(store.WorkoutsDir, id!["user:".Length..]);
        else
        {
            path = UniquePath(w.Name);
            if (source == "zwo") MoveToTrash(id!);
        }
        File.WriteAllText(path, JsonSerializer.Serialize(w, DataStore.Json));
        Reload();
        return "user:" + Path.GetFileName(path);
    }

    /// <summary>Quita un entrenamiento propio o importado (se mueve a la papelera). Los incluidos no se pueden borrar.</summary>
    public void Delete(string id)
    {
        string? source = SourceOf(id) ?? throw new ArgumentException("Entrenamiento no encontrado.");
        if (source == "builtin") throw new InvalidOperationException("Los entrenamientos incluidos no se pueden borrar.");
        MoveToTrash(id);
        Reload();
    }

    private void MoveToTrash(string id)
    {
        string file = Path.Combine(store.WorkoutsDir, id["user:".Length..]);
        if (!File.Exists(file)) return;
        Directory.CreateDirectory(TrashDir);
        string dst = Path.Combine(TrashDir, Path.GetFileName(file));
        if (File.Exists(dst)) dst = Path.Combine(TrashDir, $"{Path.GetFileNameWithoutExtension(file)}-{DateTime.Now:yyyyMMddHHmmss}{Path.GetExtension(file)}");
        File.Move(file, dst);
    }

    private string UniquePath(string name)
    {
        var slug = new string(name.Normalize(System.Text.NormalizationForm.FormD)
            .Where(c => System.Globalization.CharUnicodeInfo.GetUnicodeCategory(c) != System.Globalization.UnicodeCategory.NonSpacingMark)
            .Select(c => char.IsLetterOrDigit(c) ? char.ToLowerInvariant(c) : '-').ToArray());
        slug = System.Text.RegularExpressions.Regex.Replace(slug, "-+", "-").Trim('-');
        if (slug.Length == 0) slug = "entrenamiento";
        if (slug.Length > 50) slug = slug[..50].TrimEnd('-');
        string path = Path.Combine(store.WorkoutsDir, slug + ".json");
        for (int i = 2; File.Exists(path); i++) path = Path.Combine(store.WorkoutsDir, $"{slug}-{i}.json");
        return path;
    }

    public IReadOnlyList<WorkoutDto> List(double ftp) =>
        _items.Select(kv => ToDto(kv.Key, kv.Value.Workout, kv.Value.Source, ftp)).ToList();

    /// <summary>Copia los .zwo de Zwift que aún no estén en la biblioteca. Devuelve cuántos copió.</summary>
    public int ImportFromZwift()
    {
        if (!Directory.Exists(ZwiftWorkoutsDir)) return 0;
        int n = 0;
        foreach (var src in Directory.EnumerateFiles(ZwiftWorkoutsDir, "*.zwo", SearchOption.AllDirectories))
        {
            string dst = Path.Combine(store.WorkoutsDir, Path.GetFileName(src));
            if (File.Exists(dst)) continue;
            File.Copy(src, dst);
            n++;
        }
        Reload();
        return n;
    }

    public static WorkoutDto ToDto(string id, Workout w, string source, double ftp)
    {
        var steps = new List<StepDto>();
        int t = 0;
        foreach (var s in w.Flatten())
        {
            steps.Add(new StepDto(s.Kind.ToString().ToLowerInvariant(), s.Label, t, s.DurationSeconds,
                s.TargetWatts(0, ftp), s.TargetWatts(s.DurationSeconds, ftp)));
            t += s.DurationSeconds;
        }
        var (tss, iff) = Estimate(w, ftp);
        return new WorkoutDto(id, w.Name, w.Description, source, t, steps, tss, iff);
    }

    /// <summary>TSS e IF previstos si se cumple el objetivo segundo a segundo (los pasos libres cuentan como 50 % FTP).</summary>
    public static (double? Tss, double? If) Estimate(Workout w, double ftp)
    {
        var engine = new WorkoutEngine(w);
        if (engine.TotalSeconds < 30 || ftp <= 0) return (null, null);
        var q = new Queue<double>();
        double sum = 0, np4 = 0;
        int n = 0;
        for (int s = 0; s < engine.TotalSeconds; s++)
        {
            double p = engine.PositionAt(s, ftp).TargetWatts ?? ftp * 0.5;
            q.Enqueue(p); sum += p;
            if (q.Count > 30) sum -= q.Dequeue();
            if (q.Count == 30) { double a = sum / 30; np4 += a * a * a * a; n++; }
        }
        double np = Math.Pow(np4 / n, 0.25), iff = np / ftp;
        return (engine.TotalSeconds * np * iff / (ftp * 3600) * 100, iff);
    }

    private static WorkoutStep Warm(int min = 10) => new(StepKind.Warmup, min * 60, new FtpFraction(0.45), new FtpFraction(0.75), "Calentamiento");
    private static WorkoutStep Cool(int min = 8) => new(StepKind.Cooldown, min * 60, new FtpFraction(0.60), new FtpFraction(0.40), "Vuelta a la calma");

    private static IEnumerable<(string, Workout)> BuiltIn()
    {
        // Plantillas por zona (Coggan): Z1 <55 %, Z2 56-75 %, Z3 76-90 %, Z4 91-105 %, Z5 106-120 %, Z6 >120 % del FTP.
        yield return ("builtin:rodaje-libre", new Workout("Rodaje libre 60 min", "Sin objetivo de potencia: el rodillo no pone ERG y pedaleas a tu ritmo.",
        [
            new WorkoutStep(StepKind.FreeRide, 3600, null, Label: "Libre"),
        ]));
        yield return ("builtin:z1-recuperacion-45", new Workout("Z1 · Recuperación 45 min", "Pedaleo suave para recuperar, por debajo del 55 % del FTP.",
        [
            new WorkoutStep(StepKind.Warmup, 300, new FtpFraction(0.40), new FtpFraction(0.50), "Calentamiento"),
            new WorkoutStep(StepKind.Steady, 2100, new FtpFraction(0.50), Label: "Zona 1"),
            new WorkoutStep(StepKind.Cooldown, 300, new FtpFraction(0.50), new FtpFraction(0.40), "Vuelta a la calma"),
        ]));
        yield return ("builtin:z2-resistencia-90", new Workout("Z2 · Resistencia 90 min", "Base aeróbica larga al 65-70 % del FTP.",
        [
            Warm(),
            new WorkoutStep(StepKind.Steady, 4500, new FtpFraction(0.68), Label: "Zona 2"),
            Cool(5),
        ]));
        yield return ("builtin:z3-tempo-2x20", new Workout("Z3 · Tempo 2×20 min", "Dos bloques de 20 min al 85 % del FTP.",
        [
            Warm(),
            new RepeatBlock(2,
            [
                new WorkoutStep(StepKind.Interval, 1200, new FtpFraction(0.85), Label: "Tempo"),
                new WorkoutStep(StepKind.Recovery, 300, new FtpFraction(0.55), Label: "Recuperación"),
            ]),
            Cool(),
        ]));
        yield return ("builtin:z4-umbral-3x10", new Workout("Z4 · Umbral 3×10 min", "Tres bloques de 10 min al 100 % del FTP.",
        [
            Warm(12),
            new RepeatBlock(3,
            [
                new WorkoutStep(StepKind.Interval, 600, new FtpFraction(1.00), Label: "Umbral"),
                new WorkoutStep(StepKind.Recovery, 300, new FtpFraction(0.50), Label: "Recuperación"),
            ]),
            Cool(),
        ]));
        yield return ("builtin:z6-anaerobico-8x30", new Workout("Z6 · Anaeróbico 8×30 s", "Ocho esfuerzos de 30 s al 150 % con 2 min de recuperación.",
        [
            Warm(15),
            new RepeatBlock(8,
            [
                new WorkoutStep(StepKind.Interval, 30, new FtpFraction(1.50), Label: "Sprint"),
                new WorkoutStep(StepKind.Recovery, 120, new FtpFraction(0.45), Label: "Recuperación"),
            ]),
            Cool(10),
        ]));
        yield return ("builtin:intervalos-2x5", new Workout("Intervalos 2×5 min", "Dos bloques de 5 min al umbral con 3 min de recuperación.",
        [
            new WorkoutStep(StepKind.Warmup, 600, new FtpFraction(0.45), new FtpFraction(0.70), "Calentamiento"),
            new RepeatBlock(2,
            [
                new WorkoutStep(StepKind.Interval, 300, new FtpFraction(1.00), Label: "Umbral"),
                new WorkoutStep(StepKind.Recovery, 180, new FtpFraction(0.50), Label: "Recuperación"),
            ]),
            new WorkoutStep(StepKind.Cooldown, 600, new FtpFraction(0.60), new FtpFraction(0.40), "Vuelta a la calma"),
        ]));
        yield return ("builtin:sweet-spot-3x10", new Workout("Sweet spot 3×10 min", "Tres bloques de 10 min al 90 % del FTP.",
        [
            new WorkoutStep(StepKind.Warmup, 600, new FtpFraction(0.50), new FtpFraction(0.75), "Calentamiento"),
            new RepeatBlock(3,
            [
                new WorkoutStep(StepKind.Interval, 600, new FtpFraction(0.90), Label: "Sweet spot"),
                new WorkoutStep(StepKind.Recovery, 300, new FtpFraction(0.55), Label: "Recuperación"),
            ]),
            new WorkoutStep(StepKind.Cooldown, 300, new FtpFraction(0.55), new FtpFraction(0.40), "Vuelta a la calma"),
        ]));
        yield return ("builtin:vo2-5x3", new Workout("VO2máx 5×3 min", "Cinco esfuerzos de 3 min al 115 % con recuperación igual.",
        [
            new WorkoutStep(StepKind.Warmup, 720, new FtpFraction(0.50), new FtpFraction(0.80), "Calentamiento"),
            new RepeatBlock(5,
            [
                new WorkoutStep(StepKind.Interval, 180, new FtpFraction(1.15), Label: "VO2máx"),
                new WorkoutStep(StepKind.Recovery, 180, new FtpFraction(0.50), Label: "Recuperación"),
            ]),
            new WorkoutStep(StepKind.Cooldown, 480, new FtpFraction(0.55), new FtpFraction(0.40), "Vuelta a la calma"),
        ]));
        yield return ("builtin:resistencia-60", new Workout("Resistencia 60 min", "Una hora continua en zona 2.",
        [
            new WorkoutStep(StepKind.Warmup, 300, new FtpFraction(0.50), new FtpFraction(0.65), "Calentamiento"),
            new WorkoutStep(StepKind.Steady, 3000, new FtpFraction(0.68), Label: "Zona 2"),
            new WorkoutStep(StepKind.Cooldown, 300, new FtpFraction(0.60), new FtpFraction(0.45), "Vuelta a la calma"),
        ]));
    }
}
