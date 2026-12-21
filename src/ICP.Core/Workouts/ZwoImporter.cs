using System.Globalization;
using System.Xml.Linq;

namespace ICP.Core.Workouts;

/// <summary>
/// Importa entrenamientos en formato ZWO (XML), un formato abierto muy extendido.
/// Las potencias del ZWO son fracciones del FTP.
/// </summary>
public static class ZwoImporter
{
    public static Workout Parse(string xml)
    {
        var root = XDocument.Parse(xml).Root ?? throw new FormatException("ZWO vacío.");
        string name = root.Element("name")?.Value.Trim() is { Length: > 0 } n ? n : "Entrenamiento importado";
        string? desc = root.Element("description")?.Value.Trim();
        var body = root.Element("workout") ?? throw new FormatException("Falta el elemento <workout>.");
        var items = new List<WorkoutItem>();
        foreach (var e in body.Elements())
        {
            int dur = Int(e, "Duration");
            switch (e.Name.LocalName)
            {
                case "Warmup":
                    items.Add(new WorkoutStep(StepKind.Warmup, dur, Ftp(e, "PowerLow"), Ftp(e, "PowerHigh")));
                    break;
                case "Cooldown":
                    items.Add(new WorkoutStep(StepKind.Cooldown, dur, Ftp(e, "PowerLow"), Ftp(e, "PowerHigh")));
                    break;
                case "Ramp":
                    items.Add(new WorkoutStep(StepKind.Steady, dur, Ftp(e, "PowerLow"), Ftp(e, "PowerHigh")));
                    break;
                case "SteadyState":
                    items.Add(new WorkoutStep(StepKind.Steady, dur, Ftp(e, "Power")));
                    break;
                case "IntervalsT":
                    items.Add(new RepeatBlock(Int(e, "Repeat", 1),
                    [
                        new WorkoutStep(StepKind.Interval, Int(e, "OnDuration"), Ftp(e, "OnPower")),
                        new WorkoutStep(StepKind.Recovery, Int(e, "OffDuration"), Ftp(e, "OffPower")),
                    ]));
                    break;
                case "FreeRide":
                case "MaxEffort":
                    items.Add(new WorkoutStep(StepKind.FreeRide, dur, null));
                    break;
                default:
                    // Elementos no estructurales (textevent, etc.) se ignoran.
                    break;
            }
        }
        if (items.Count == 0) throw new FormatException("El ZWO no contiene pasos reconocidos.");
        return new Workout(name, desc, items);
    }

    private static int Int(XElement e, string attr, int fallback = 0)
        => e.Attribute(attr) is { } a ? (int)Math.Round(double.Parse(a.Value, CultureInfo.InvariantCulture)) : fallback;

    private static FtpFraction? Ftp(XElement e, string attr)
        => e.Attribute(attr) is { } a ? new FtpFraction(double.Parse(a.Value, CultureInfo.InvariantCulture)) : null;
}
