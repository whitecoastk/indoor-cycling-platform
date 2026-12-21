using ICP.Core.Devices;
using ICP.Core.Sessions;
using ICP.Core.Workouts;
using ICP.Fit;

namespace ICP.Tests.Fit;

public class FitWriterTests
{
    private static readonly DateTimeOffset T0 = new(2026, 12, 19, 18, 0, 0, TimeSpan.Zero);

    /// <summary>Actividad de 20 min con dos pasos, una pausa manual y tres sensores.</summary>
    public static ActivityData Sample(bool withPause = true)
    {
        var s = new ActivitySession(250) { WorkoutName = "Prueba" };
        s.AddDevice(new DeviceDescriptor("ant:11:10001", "Thinkrider X2 Max", DeviceKind.SmartTrainer, Transport.Ant, "Thinkrider"));
        s.AddDevice(new DeviceDescriptor("ant:0B:20002", "Magene PES P515", DeviceKind.PowerMeter, Transport.Ant, "Magene"));
        s.AddDevice(new DeviceDescriptor("ble:D6:31:CA:B7:47:BD", "Banda Magene", DeviceKind.HeartRateMonitor, Transport.Ble, "Magene"));
        s.Start(T0);
        double dist = 0;
        int sec = 0;
        void Ride(int n, double target, string label, StepKind kind)
        {
            for (int i = 0; i < n; i++)
            {
                sec++;
                dist += 9;
                s.Tick(new SessionTick(T0.AddSeconds(sec), target + (i % 5) - 2, 88, 120 + i % 30, 9, dist,
                    AltitudeM: 100 + Math.Sin(sec / 60.0) * 5, GradePercent: 1.5, TargetPower: target, BalancePercent: 51,
                    LapLabel: label, LapKind: kind));
            }
        }
        Ride(600, 150, "Calentamiento", StepKind.Warmup);
        if (withPause)
        {
            s.Pause(T0.AddSeconds(sec + 1));
            sec += 30;
            s.Resume(T0.AddSeconds(sec));
        }
        Ride(600, 250, "Intervalo", StepKind.Interval);
        return s.Finish(T0.AddSeconds(sec + 1));
    }

    private static FitCheck WriteAndCheck(ActivityData a)
    {
        using var ms = new MemoryStream();
        FitActivityWriter.Write(a, ms);
        return FitValidator.Check(ms);
    }

    [Fact]
    public void ArchivoValido_ConCrcYMensajesObligatorios()
    {
        var c = WriteAndCheck(Sample());
        Assert.True(c.IsValid, string.Join("; ", c.Problems));
        Assert.Equal(1200, c.MessageCounts["Record"]);
        Assert.Equal(2, c.MessageCounts["Lap"]);
        Assert.Equal(1, c.MessageCounts["Session"]);
        Assert.Equal(1, c.MessageCounts["Activity"]);
        Assert.Equal(4, c.MessageCounts["DeviceInfo"]);   // creador + 3 sensores
    }

    [Fact]
    public void Registros_ConPotenciaFcCadenciaYObjetivo()
    {
        var c = WriteAndCheck(Sample());
        Assert.Equal(1200, c.RecordsWithPower);
        Assert.Equal(1200, c.RecordsWithHeartRate);
        Assert.Equal(1200, c.RecordsWithCadence);
        Assert.Equal(1200, c.RecordsWithTargetPower);
    }

    [Fact]
    public void Pausa_GeneraEventosStopYStart()
    {
        var c = WriteAndCheck(Sample(withPause: true));
        Assert.Equal(4, c.MessageCounts["Event"]);           // start, stop, start, stop_all
        Assert.Equal(1200f, c.SessionTimerTime);              // el tiempo en pausa no cuenta
    }

    [Fact]
    public void Resumen_CoincideConLasMetricas()
    {
        var a = Sample();
        var c = WriteAndCheck(a);
        Assert.Equal(a.Summary.DistanceM, c.SessionDistance!.Value, 1);
        Assert.Equal((ushort)Math.Round(a.Summary.AvgPower!.Value), c.SessionAvgPower);
        Assert.Equal((ushort)Math.Round(a.Summary.NormalizedPower!.Value), c.SessionNormalizedPower);
    }

    [Fact]
    public void ArchivoCorrupto_SeDetecta()
    {
        using var ms = new MemoryStream();
        FitActivityWriter.Write(Sample(), ms);
        var bytes = ms.ToArray();
        bytes[bytes.Length / 2] ^= 0x5A;
        var c = FitValidator.Check(new MemoryStream(bytes));
        Assert.False(c.IsValid);
    }

    [Fact]
    public void SinSensores_NiObjetivo_TambienEsValido()
    {
        var s = new ActivitySession(200);
        s.Start(T0);
        for (int i = 1; i <= 60; i++) s.Tick(new SessionTick(T0.AddSeconds(i), 150, 85, null, 8, i * 8));
        var c = WriteAndCheck(s.Finish(T0.AddSeconds(61)));
        Assert.True(c.IsValid, string.Join("; ", c.Problems));
        Assert.Equal(0, c.RecordsWithTargetPower);
        Assert.False(c.MessageCounts.ContainsKey("FieldDescription"));
    }
}
