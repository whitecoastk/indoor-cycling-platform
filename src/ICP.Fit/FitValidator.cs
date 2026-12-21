using Dynastream.Fit;

namespace ICP.Fit;

public sealed record FitCheck(
    bool IsFit, bool IntegrityOk, IReadOnlyDictionary<string, int> MessageCounts,
    int RecordsWithPower, int RecordsWithHeartRate, int RecordsWithCadence, int RecordsWithTargetPower,
    double? SessionDistance, ushort? SessionAvgPower, ushort? SessionNormalizedPower, float? SessionTimerTime,
    IReadOnlyList<string> Problems)
{
    public bool IsValid => IsFit && IntegrityOk && Problems.Count == 0;
}

/// <summary>
/// Valida un FIT con el decodificador oficial de Garmin: cabecera, CRC e integridad,
/// mensajes obligatorios de una actividad y coherencia básica (tiempos crecientes,
/// número de vueltas). Es el primero de los tres niveles de validación (el segundo es
/// fitdecode en Python y el tercero, la subida a las plataformas).
/// </summary>
public static class FitValidator
{
    private static readonly string[] Required = ["FileId", "Record", "Lap", "Session", "Activity"];

    public static FitCheck Check(string path)
    {
        using var fs = System.IO.File.OpenRead(path);
        return Check(fs);
    }

    public static FitCheck Check(Stream s)
    {
        var problems = new List<string>();
        var dec = new Decode();
        s.Position = 0;
        bool isFit = dec.IsFIT(s);
        s.Position = 0;
        bool integrity = isFit && dec.CheckIntegrity(s);
        if (!isFit) problems.Add("No es un archivo FIT.");
        else if (!integrity) problems.Add("Falla la comprobación de integridad (CRC o tamaño).");

        var counts = new Dictionary<string, int>();
        int withPower = 0, withHr = 0, withCad = 0, withTarget = 0;
        SessionMesg? session = null;
        uint lastRecordTs = 0;
        bool timeBackwards = false;

        dec.MesgEvent += (_, e) =>
        {
            var m = e.mesg;
            counts[m.Name] = counts.GetValueOrDefault(m.Name) + 1;
            switch (m.Num)
            {
                case MesgNum.Record:
                    var r = new RecordMesg(m);
                    if (r.GetPower() is not null) withPower++;
                    if (r.GetHeartRate() is not null) withHr++;
                    if (r.GetCadence() is not null) withCad++;
                    if (m.DeveloperFields.Any(f => f.Name == "target_power")) withTarget++;
                    uint ts = r.GetTimestamp().GetTimeStamp();
                    if (ts < lastRecordTs) timeBackwards = true;
                    lastRecordTs = ts;
                    break;
                case MesgNum.Session:
                    session = new SessionMesg(m);
                    break;
            }
        };
        if (integrity)
        {
            s.Position = 0;
            try { dec.Read(s); }
            catch (FitException ex) { problems.Add($"Error al decodificar: {ex.Message}"); }
        }

        foreach (var req in Required)
            if (!counts.ContainsKey(req)) problems.Add($"Falta el mensaje obligatorio «{req}».");
        if (timeBackwards) problems.Add("Las marcas de tiempo de los registros no son crecientes.");
        if (session is not null && counts.TryGetValue("Lap", out int laps) && session.GetNumLaps() != laps)
            problems.Add($"La sesión declara {session.GetNumLaps()} vueltas y hay {laps}.");

        return new FitCheck(isFit, integrity, counts, withPower, withHr, withCad, withTarget,
            session?.GetTotalDistance(), session?.GetAvgPower(), session?.GetNormalizedPower(), session?.GetTotalTimerTime(),
            problems);
    }
}
