using Dynastream.Fit;
using ICP.Core.Devices;
using ICP.Core.Sessions;
using ICP.Core.Workouts;
using FitDateTime = Dynastream.Fit.DateTime;

namespace ICP.Fit;

/// <summary>
/// Genera un archivo FIT de actividad auténtico con el SDK oficial de Garmin.
///
/// Estructura (validada contra la de los FIT que Strava y Garmin Connect aceptan):
/// file_id · device_info (creador + un mensaje por sensor) · event timer start ·
/// record a 1 Hz intercalado con los eventos de pausa · lap por paso · session · activity.
/// </summary>
public static class FitActivityWriter
{
    public const ushort ProductId = 1;
    public const string ProductName = "Indoor Cycling Platform";

    public static void Write(ActivityData a, Stream output, uint serialNumber = 1, double softwareVersion = 0.1)
    {
        var enc = new Encode(ProtocolVersion.V20);
        enc.Open(output);

        var fileId = new FileIdMesg();
        fileId.SetType(Dynastream.Fit.File.Activity);
        fileId.SetManufacturer(Manufacturer.Development);
        fileId.SetProduct(ProductId);
        fileId.SetSerialNumber(serialNumber);
        fileId.SetTimeCreated(Fit(a.StartTime));
        fileId.SetProductName(ProductName);
        enc.Write(fileId);

        var creator = new DeviceInfoMesg();
        creator.SetTimestamp(Fit(a.StartTime));
        creator.SetDeviceIndex(DeviceIndex.Creator);
        creator.SetManufacturer(Manufacturer.Development);
        creator.SetProduct(ProductId);
        creator.SetSerialNumber(serialNumber);
        creator.SetSoftwareVersion((float)softwareVersion);
        creator.SetProductName(ProductName);
        creator.SetSourceType(SourceType.Local);
        enc.Write(creator);

        // Campo de desarrollador «target_power» (W) en cada registro, como hacen otras apps de rodillo.
        (DeveloperDataIdMesg, FieldDescriptionMesg)? targetField = null;
        if (a.Records.Any(r => r.TargetPower is not null))
        {
            var devId = new DeveloperDataIdMesg();
            byte[] appId = new Guid("8d6f3a5e-2c1b-4e7a-9f20-1c7c1e5a0b42").ToByteArray();
            for (int i = 0; i < appId.Length; i++) devId.SetApplicationId(i, appId[i]);
            devId.SetDeveloperDataIndex(0);
            devId.SetApplicationVersion(1);
            var desc = new FieldDescriptionMesg();
            desc.SetDeveloperDataIndex(0);
            desc.SetFieldDefinitionNumber(0);
            desc.SetFitBaseTypeId(FitBaseType.Uint16);
            desc.SetFieldName(0, "target_power");
            desc.SetUnits(0, "watts");
            desc.SetNativeMesgNum(MesgNum.Record);
            enc.Write(devId);
            enc.Write(desc);
            targetField = (devId, desc);
        }

        byte index = 1;
        foreach (var d in a.Devices.Where(d => d.Transport != Transport.Simulated))
            enc.Write(SensorInfo(d, index++, a.StartTime));

        // Registros intercalados con los eventos del temporizador, en orden temporal.
        var timeline = new List<(System.DateTimeOffset t, int order, Mesg m)>();
        for (int i = 0; i < a.TimerEvents.Count; i++)
        {
            var te = a.TimerEvents[i];
            bool isLast = i == a.TimerEvents.Count - 1;
            var ev = new EventMesg();
            ev.SetTimestamp(Fit(te.Time));
            ev.SetEvent(Event.Timer);
            ev.SetEventType(te.IsStart ? EventType.Start : isLast ? EventType.StopAll : EventType.Stop);
            ev.SetTimerTrigger((byte)TimerTrigger.Manual);
            timeline.Add((te.Time, te.IsStart ? 0 : 2, ev));
        }
        foreach (var r in a.Records) timeline.Add((r.Time, 1, Record(r, targetField)));
        foreach (var (_, _, m) in timeline.OrderBy(x => x.t).ThenBy(x => x.order)) enc.Write(m);

        ushort lapIndex = 0;
        foreach (var lap in a.Laps) enc.Write(Lap(a, lap, lapIndex++));

        var s = a.Summary;
        var session = new SessionMesg();
        session.SetMessageIndex(0);
        session.SetTimestamp(Fit(a.EndTime));
        session.SetStartTime(Fit(a.StartTime));
        session.SetEvent(Event.Session);
        session.SetEventType(EventType.Stop);
        session.SetTrigger(SessionTrigger.ActivityEnd);
        session.SetSport(Sport.Cycling);
        session.SetSubSport(SubSport.VirtualActivity);
        session.SetTotalElapsedTime((float)a.ElapsedSeconds);
        session.SetTotalTimerTime((float)a.TimerSeconds);
        session.SetTotalDistance((float)s.DistanceM);
        session.SetTotalCalories((ushort)Math.Round(s.Kcal));
        session.SetTotalWork((uint)Math.Round(s.WorkKj * 1000));
        session.SetAvgSpeed((float)s.AvgSpeedMps);
        session.SetEnhancedAvgSpeed((float)s.AvgSpeedMps);
        session.SetMaxSpeed((float)s.MaxSpeedMps);
        session.SetEnhancedMaxSpeed((float)s.MaxSpeedMps);
        if (s.AvgPower is { } ap) session.SetAvgPower((ushort)Math.Round(ap));
        if (s.MaxPower is { } mp) session.SetMaxPower((ushort)Math.Round(mp));
        if (s.NormalizedPower is { } np) session.SetNormalizedPower((ushort)Math.Round(np));
        if (s.IntensityFactor is { } ifc) session.SetIntensityFactor((float)ifc);
        if (s.Tss is { } tss) session.SetTrainingStressScore((float)tss);
        if (a.Ftp > 0) session.SetThresholdPower((ushort)Math.Round(a.Ftp));
        if (s.AvgHeartRate is { } ahr) session.SetAvgHeartRate((byte)Math.Round(ahr));
        if (s.MaxHeartRate is { } mhr) session.SetMaxHeartRate((byte)Math.Round(mhr));
        if (s.AvgCadence is { } ac) session.SetAvgCadence((byte)Math.Round(ac));
        var cadences = a.Records.Where(r => r.Cadence is not null).Select(r => r.Cadence!.Value).ToList();
        if (cadences.Count > 0) session.SetMaxCadence((byte)Math.Round(cadences.Max()));
        var (ascent, descent) = AscentDescent(a.Records);
        if (ascent is not null) { session.SetTotalAscent(ascent); session.SetTotalDescent(descent); }
        session.SetFirstLapIndex(0);
        session.SetNumLaps((ushort)a.Laps.Count);
        enc.Write(session);

        var activity = new ActivityMesg();
        activity.SetTimestamp(Fit(a.EndTime));
        activity.SetTotalTimerTime((float)a.TimerSeconds);
        activity.SetNumSessions(1);
        activity.SetType(Activity.Manual);
        activity.SetEvent(Event.Activity);
        activity.SetEventType(EventType.Stop);
        activity.SetLocalTimestamp((uint)(a.EndTime.ToLocalTime().DateTime - new System.DateTime(1989, 12, 31)).TotalSeconds);
        enc.Write(activity);

        enc.Close();
    }

    public static void WriteFile(ActivityData a, string path, uint serialNumber = 1)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
        using var fs = new FileStream(path, FileMode.Create, FileAccess.ReadWrite);
        Write(a, fs, serialNumber);
    }

    private static RecordMesg Record(RecordPoint r, (DeveloperDataIdMesg id, FieldDescriptionMesg desc)? dev)
    {
        var m = new RecordMesg();
        m.SetTimestamp(Fit(r.Time));
        m.SetDistance((float)r.DistanceM);
        m.SetSpeed((float)r.SpeedMps);
        m.SetEnhancedSpeed((float)r.SpeedMps);
        if (r.Power is { } p) m.SetPower((ushort)Math.Clamp(Math.Round(p), 0, 65534));
        if (r.Cadence is { } c) m.SetCadence((byte)Math.Clamp(Math.Round(c), 0, 254));
        if (r.HeartRate is { } hr) m.SetHeartRate((byte)Math.Clamp(Math.Round(hr), 0, 254));
        if (r.AltitudeM is { } alt) { m.SetAltitude((float)alt); m.SetEnhancedAltitude((float)alt); }
        if (r.GradePercent is { } g) m.SetGrade((float)g);
        // Balance: porcentaje de la pierna derecha, con el bit 7 que indica «derecha conocida».
        if (r.BalancePercent is { } b) m.SetLeftRightBalance((byte)(0x80 | Math.Min(b, (byte)100)));
        if (r.TargetPower is { } tp && dev is not null)
        {
            var field = new DeveloperField(dev.Value.desc, dev.Value.id);
            field.SetValue((ushort)Math.Round(tp));
            m.SetDeveloperField(field);
        }
        return m;
    }

    private static LapMesg Lap(ActivityData a, LapInfo lap, ushort index)
    {
        var recs = a.Records.Skip(lap.StartRecord).Take(lap.EndRecordExclusive - lap.StartRecord).ToList();
        var m = new LapMesg();
        m.SetMessageIndex(index);
        m.SetTimestamp(Fit(lap.End));
        m.SetStartTime(Fit(lap.Start));
        m.SetEvent(Event.Lap);
        m.SetEventType(EventType.Stop);
        m.SetLapTrigger(lap.Label is null ? LapTrigger.Manual : LapTrigger.Time);
        m.SetSport(Sport.Cycling);
        m.SetSubSport(SubSport.VirtualActivity);
        m.SetTotalElapsedTime((float)(lap.End - lap.Start).TotalSeconds);
        m.SetTotalTimerTime(recs.Count);
        double startDist = lap.StartRecord > 0 ? a.Records[lap.StartRecord - 1].DistanceM : 0;
        double dist = recs.Count > 0 ? recs[^1].DistanceM - startDist : 0;
        m.SetTotalDistance((float)dist);
        if (recs.Count > 0)
        {
            m.SetAvgSpeed((float)(dist / recs.Count));
            m.SetMaxSpeed((float)recs.Max(r => r.SpeedMps));
        }
        var powers = recs.Where(r => r.Power is not null).Select(r => r.Power!.Value).ToList();
        if (powers.Count > 0)
        {
            m.SetAvgPower((ushort)Math.Round(powers.Average()));
            m.SetMaxPower((ushort)Math.Round(powers.Max()));
            m.SetTotalWork((uint)Math.Round(powers.Sum()));
            m.SetTotalCalories((ushort)Math.Round(powers.Sum() / 1000));
        }
        var hrs = recs.Where(r => r.HeartRate is not null).Select(r => r.HeartRate!.Value).ToList();
        if (hrs.Count > 0) { m.SetAvgHeartRate((byte)Math.Round(hrs.Average())); m.SetMaxHeartRate((byte)Math.Round(hrs.Max())); }
        var cads = recs.Where(r => r.Cadence is > 0).Select(r => r.Cadence!.Value).ToList();
        if (cads.Count > 0) { m.SetAvgCadence((byte)Math.Round(cads.Average())); m.SetMaxCadence((byte)Math.Round(cads.Max())); }
        m.SetIntensity(lap.Kind switch
        {
            StepKind.Warmup => Intensity.Warmup,
            StepKind.Cooldown => Intensity.Cooldown,
            StepKind.Recovery => Intensity.Recovery,
            StepKind.Interval => Intensity.Interval,
            _ => Intensity.Active,
        });
        return m;
    }

    private static DeviceInfoMesg SensorInfo(DeviceDescriptor d, byte index, System.DateTimeOffset t)
    {
        var m = new DeviceInfoMesg();
        m.SetTimestamp(Fit(t));
        m.SetDeviceIndex(index);
        m.SetProductName(d.Name);
        if (d.Manufacturer is { } man)
        {
            ushort? id = man.ToLowerInvariant() switch
            {
                "thinkrider" => Manufacturer.Thinkrider,
                "magene" => Manufacturer.Magene,
                _ => null,
            };
            if (id is not null) m.SetManufacturer(id);
        }
        if (d.Transport == Transport.Ant)
        {
            m.SetSourceType(SourceType.Antplus);
            m.SetAntNetwork(AntNetwork.Antplus);
            m.SetAntplusDeviceType(d.Kind switch
            {
                DeviceKind.SmartTrainer => AntplusDeviceType.FitnessEquipment,
                DeviceKind.PowerMeter => AntplusDeviceType.BikePower,
                DeviceKind.HeartRateMonitor => AntplusDeviceType.HeartRate,
                _ => AntplusDeviceType.BikeSpeedCadence,
            });
            // Id "ant:TT:NNNNN" → número de dispositivo
            var parts = d.Id.Split(':');
            if (parts.Length == 3 && ushort.TryParse(parts[2], out var num)) m.SetAntDeviceNumber(num);
        }
        else
        {
            m.SetSourceType(SourceType.BluetoothLowEnergy);
            m.SetBleDeviceType(d.Kind switch
            {
                DeviceKind.HeartRateMonitor => BleDeviceType.HeartRate,
                DeviceKind.SmartTrainer => BleDeviceType.BikeTrainer,
                DeviceKind.PowerMeter => BleDeviceType.BikePower,
                _ => BleDeviceType.BikeSpeedCadence,
            });
        }
        return m;
    }

    private static (ushort? ascent, ushort? descent) AscentDescent(IReadOnlyList<RecordPoint> recs)
    {
        double up = 0, down = 0;
        double? prev = null;
        bool any = false;
        foreach (var r in recs)
        {
            if (r.AltitudeM is not { } alt) continue;
            any = true;
            if (prev is { } p) { if (alt > p) up += alt - p; else down += p - alt; }
            prev = alt;
        }
        return any ? ((ushort)Math.Round(up), (ushort)Math.Round(down)) : (null, null);
    }

    private static FitDateTime Fit(System.DateTimeOffset t) => new(t.UtcDateTime);
}
