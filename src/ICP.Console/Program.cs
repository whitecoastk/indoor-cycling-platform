using System.Text.Json;
using ICP.Core.Devices;
using ICP.Core.Sessions;
using ICP.Core.Workouts;
using ICP.Devices.Simulated;
using ICP.Fit;

// Consola de pruebas de ICP. Los comandos con hardware real (ANT/BLE) llegan en la siguiente entrega.
//
//   icp simulate [--workout archivo.zwo|archivo.json] [--ftp 250] [--out data\sim.fit] [--realtime]
//   icp validate archivo.fit

Console.OutputEncoding = System.Text.Encoding.UTF8;
var argv = args.ToList();
string Opt(string name, string fallback) { int i = argv.IndexOf(name); return i >= 0 && i + 1 < argv.Count ? argv[i + 1] : fallback; }

switch (argv.FirstOrDefault())
{
    case "simulate":
        return await Simulate();
    case "validate":
        return Validate(argv.ElementAtOrDefault(1) ?? throw new ArgumentException("Falta la ruta del FIT."));
    case "ui":
    {
        // Servidor de desarrollo: la interfaz en el navegador, conectada al núcleo real por WebSocket.
        int port = int.Parse(Opt("--port", "5199"));
        var store = new ICP.Host.DataStore();
        await using var service = ICP.Host.AppService.ForThisPc(store, new ICP.Devices.Ble.WinRt.WinRtRadio());
        await service.StartAsync();
        var server = new ICP.Host.DevServer(service, ICP.Host.DevServer.FindUiDir(), port);
        using var cts = new CancellationTokenSource();
        Console.CancelKeyPress += (_, e) => { e.Cancel = true; cts.Cancel(); };
        Console.WriteLine($"Interfaz en {server.Url} · datos en {store.Root} · Ctrl+C para salir");
        await server.RunAsync(cts.Token);
        return 0;
    }
    default:
        Console.WriteLine("Uso: icp simulate [--workout f.zwo|f.json] [--ftp 250] [--out data\\sim.fit] [--realtime]");
        Console.WriteLine("     icp validate archivo.fit");
        return 1;
}

async Task<int> Simulate()
{
    double ftp = double.Parse(Opt("--ftp", "250"), System.Globalization.CultureInfo.InvariantCulture);
    string outPath = Opt("--out", Path.Combine("data", "sim.fit"));
    bool realtime = argv.Contains("--realtime");
    var workout = LoadWorkout(Opt("--workout", ""));

    Console.WriteLine("⚠ MODO SIMULADO: ningún dato procede de sensores reales.");
    Console.WriteLine($"Entrenamiento: {workout.Name} · {TimeSpan.FromSeconds(workout.TotalSeconds):hh\\:mm\\:ss} · FTP {ftp} W");

    var rig = new SimulatedRig();
    var roles = new DeviceRoles();
    roles.Assign(Role.Power, rig.PowerMeter.Id);
    roles.Assign(Role.Cadence, rig.PowerMeter.Id);
    roles.Assign(Role.HeartRate, rig.HeartRate.Id);
    roles.Assign(Role.ControllableTrainer, rig.Trainer.Id);
    var session = new ActivitySession(ftp);
    var ride = new RideController(roles, session, rig.Trainer, workout);
    foreach (ISensor s in new ISensor[] { rig.Trainer, rig.PowerMeter, rig.HeartRate })
    {
        await s.ConnectAsync(default);
        ride.Attach(s);
        session.AddDevice(new DeviceDescriptor(s.Id, s.Name, s.Kind, s.Transport));
    }

    var start = realtime ? DateTimeOffset.Now : DateTimeOffset.Now.AddSeconds(-workout.TotalSeconds - 1);
    session.Start(start);
    int t = 0, lastStep = -1;
    while (!ride.WorkoutFinished)
    {
        t++;
        var now = start.AddSeconds(t);
        rig.Advance(now);
        var st = await ride.TickAsync(now);
        if (st.Workout is { } pos && pos.StepIndex != lastStep)
        {
            lastStep = pos.StepIndex;
            Console.WriteLine($"[{TimeSpan.FromSeconds(t):hh\\:mm\\:ss}] Paso {pos.StepIndex + 1}: {pos.Step.Label ?? pos.Step.Kind.ToString()} → objetivo {pos.TargetWatts:0} W, enviado {st.CommandedWatts:0} W");
        }
        if (st.Notice is { } n) Console.WriteLine($"   · {n}");
        if (realtime) await Task.Delay(1000);
    }
    var activity = session.Finish(start.AddSeconds(t + 1));
    var m = activity.Summary;
    Console.WriteLine();
    Console.WriteLine($"Duración {TimeSpan.FromSeconds(activity.TimerSeconds):hh\\:mm\\:ss} · {m.DistanceM / 1000:0.00} km · media {m.AvgPower:0} W · NP {m.NormalizedPower:0} W · IF {m.IntensityFactor:0.00} · TSS {m.Tss:0} · FC media {m.AvgHeartRate:0} · {m.Kcal:0} kcal");
    Console.WriteLine($"Corrección final del power match: {ride.Erg.Correction:+0.0%;-0.0%}");

    FitActivityWriter.WriteFile(activity, outPath);
    Console.WriteLine($"FIT: {Path.GetFullPath(outPath)}");
    return Validate(outPath);
}

int Validate(string path)
{
    var c = FitValidator.Check(path);
    Console.WriteLine($"Validación (decodificador oficial de Garmin): {(c.IsValid ? "VÁLIDO" : "NO VÁLIDO")}");
    Console.WriteLine("  Mensajes: " + string.Join(", ", c.MessageCounts.Select(kv => $"{kv.Key}={kv.Value}")));
    Console.WriteLine($"  Registros con potencia {c.RecordsWithPower}, FC {c.RecordsWithHeartRate}, cadencia {c.RecordsWithCadence}, objetivo {c.RecordsWithTargetPower}");
    foreach (var p in c.Problems) Console.WriteLine($"  ✗ {p}");
    return c.IsValid ? 0 : 2;
}

Workout LoadWorkout(string path)
{
    if (string.IsNullOrEmpty(path))
        return new Workout("Intervalos 2×5 (ejemplo)", null,
        [
            new WorkoutStep(StepKind.Warmup, 600, new Watts(120), Label: "Calentamiento"),
            new RepeatBlock(2,
            [
                new WorkoutStep(StepKind.Interval, 300, new Watts(250), Label: "Intervalo"),
                new WorkoutStep(StepKind.Recovery, 180, new Watts(120), Label: "Recuperación"),
            ]),
            new WorkoutStep(StepKind.Cooldown, 600, new Watts(100), Label: "Enfriamiento"),
        ]);
    string text = File.ReadAllText(path);
    return path.EndsWith(".zwo", StringComparison.OrdinalIgnoreCase)
        ? ZwoImporter.Parse(text)
        : JsonSerializer.Deserialize<Workout>(text) ?? throw new FormatException("JSON de entrenamiento vacío.");
}
