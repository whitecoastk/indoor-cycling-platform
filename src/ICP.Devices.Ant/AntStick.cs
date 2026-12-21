using System.Collections.Concurrent;
using ICP.Protocols.Ant;

namespace ICP.Devices.Ant;

/// <summary>Identidad de un dispositivo ANT+ (llega en los mensajes extendidos).</summary>
public readonly record struct AntDeviceId(ushort Number, byte DeviceType, byte TransmissionType);

/// <summary>Mensajes del protocolo serie ANT (documento «ANT Message Protocol and Usage»).</summary>
public static class AntMsg
{
    public const byte ChannelResponse = 0x40, UnassignChannel = 0x41, AssignChannel = 0x42, ChannelPeriod = 0x43,
        SearchTimeout = 0x44, RfFrequency = 0x45, SetNetworkKey = 0x46, ResetSystem = 0x4A, OpenChannel = 0x4B,
        CloseChannel = 0x4C, RequestMessage = 0x4D, BroadcastData = 0x4E, AcknowledgedData = 0x4F, ChannelId = 0x51,
        EnableExtRx = 0x66, LibConfig = 0x6E, LowPrioritySearchTimeout = 0x63, AddChannelIdToList = 0x59, ConfigIdList = 0x5A, StartupMessage = 0x6F, Capabilities = 0x54, Version = 0x3E;

    // Eventos de canal (respuesta con id de mensaje 1)
    public const byte EvSearchTimeout = 0x01, EvRxFail = 0x02, EvTransferTxCompleted = 0x05, EvTransferTxFailed = 0x06,
        EvChannelClosed = 0x07, EvRxFailGoToSearch = 0x08;

    public const byte ResponseNoError = 0x00;
}

/// <summary>
/// La llave ANT: lee en un hilo propio, separa las tramas, contesta a las órdenes de configuración
/// y reparte los datos por canal. No sabe nada de perfiles (FE-C, potencia, pulso).
/// </summary>
public sealed class AntStick : IDisposable
{
    private readonly IAntUsb _usb;
    private readonly ConcurrentDictionary<(byte Ch, byte Msg), TaskCompletionSource<byte>> _responses = new();
    private readonly ConcurrentDictionary<byte, TaskCompletionSource<byte>> _transfers = new();
    private readonly ConcurrentDictionary<byte, TaskCompletionSource<byte[]>> _replies = new();
    private readonly SemaphoreSlim[] _channelGates = Enumerable.Range(0, 16).Select(_ => new SemaphoreSlim(1, 1)).ToArray();
    private TaskCompletionSource _startup = NewTcs();
    private CancellationTokenSource? _cts;
    private Thread? _reader;

    public AntStick(IAntUsb usb) => _usb = usb;

    public int MaxChannels { get; private set; } = 8;
    public string? Version { get; private set; }
    public TimeSpan ResponseTimeout { get; init; } = TimeSpan.FromSeconds(1);

    /// <summary>Página recibida: canal, 8 bytes de datos, identidad del emisor y RSSI (si la llave los da).</summary>
    public event Action<byte, byte[], AntDeviceId?, sbyte?>? Data;
    public event Action<byte, byte>? ChannelEvent;

    /// <summary>La llave dejó de responder o se desenchufó.</summary>
    public event Action<string>? Lost;

    /// <summary>Abre la llave, la reinicia y lee sus capacidades. Con clave, configura la red ANT+ y los mensajes extendidos.</summary>
    public async Task OpenAsync(byte[]? networkKey, CancellationToken ct)
    {
        _usb.Open();
        _cts = new CancellationTokenSource();
        var token = _cts.Token;
        _reader = new Thread(() => ReadLoop(token)) { IsBackground = true, Name = "ANT USB" };
        _reader.Start();

        _startup = NewTcs();
        Send(AntMsg.ResetSystem, [0]);
        try { await _startup.Task.WaitAsync(TimeSpan.FromSeconds(2), ct); }
        catch (TimeoutException) { /* algunas llaves no envían el mensaje de arranque: seguimos */ }
        await Task.Delay(100, ct);

        if (await RequestAsync(AntMsg.Capabilities, ct) is { Length: >= 2 } caps) MaxChannels = caps[0];
        if (await RequestAsync(AntMsg.Version, ct) is { } v) Version = System.Text.Encoding.ASCII.GetString(v).TrimEnd('\0');

        if (networkKey is not null)
        {
            if (networkKey.Length != 8) throw new ArgumentException("La clave de red ANT+ ocupa 8 bytes.");
            await CommandAsync(0, AntMsg.SetNetworkKey, [0, .. networkKey], ct);
            // Identidad del emisor y RSSI en cada mensaje; las llaves antiguas solo dan la identidad.
            try { await CommandAsync(0, AntMsg.LibConfig, [0, 0xC0], ct); }
            catch (AntCommandException) { await CommandAsync(0, AntMsg.EnableExtRx, [0, 1], ct); }
        }
    }

    /// <summary>Abre un canal esclavo hacia un dispositivo (número 0 = el primero que encuentre).</summary>
    /// <remarks>
    /// La búsqueda es de baja prioridad y sin fin, así no estorba a los canales ya abiertos. Si la
    /// llave no la admite, se busca 10 s y el canal se cierra: quien lo abrió lo vuelve a abrir.
    /// <paramref name="exclude"/> son dispositivos que la búsqueda debe saltarse (hasta 4).
    /// </remarks>
    public async Task OpenChannelAsync(byte ch, byte deviceType, ushort deviceNumber, ushort period, CancellationToken ct,
        IReadOnlyList<ushort>? exclude = null)
    {
        await CommandAsync(ch, AntMsg.AssignChannel, [ch, 0x00, 0], ct); // esclavo bidireccional, red 0 (ANT+)
        await CommandAsync(ch, AntMsg.ChannelId, [ch, (byte)deviceNumber, (byte)(deviceNumber >> 8), deviceType, 0], ct);
        await CommandAsync(ch, AntMsg.ChannelPeriod, [ch, (byte)period, (byte)(period >> 8)], ct);
        await CommandAsync(ch, AntMsg.RfFrequency, [ch, AntFecProfile.RfFrequency], ct);
        try { await CommandAsync(ch, AntMsg.LowPrioritySearchTimeout, [ch, 0xFF], ct); }
        catch (AntCommandException) { }
        await CommandAsync(ch, AntMsg.SearchTimeout, [ch, 4], ct);
        if (exclude is { Count: > 0 })
        {
            try
            {
                var list = exclude.Take(4).ToList();
                for (int i = 0; i < list.Count; i++)
                    await CommandAsync(ch, AntMsg.AddChannelIdToList, [ch, (byte)list[i], (byte)(list[i] >> 8), deviceType, 0, (byte)i], ct);
                await CommandAsync(ch, AntMsg.ConfigIdList, [ch, (byte)list.Count, 1], ct);
            }
            catch (AntCommandException) { /* sin lista de exclusión: la búsqueda puede repetir dispositivo */ }
        }
        await CommandAsync(ch, AntMsg.OpenChannel, [ch], ct);
    }

    /// <summary>Cierra y libera un canal. Tolera que ya estuviera cerrado.</summary>
    public async Task CloseChannelAsync(byte ch, CancellationToken ct)
    {
        try { await CommandAsync(ch, AntMsg.CloseChannel, [ch], ct); } catch (AntCommandException) { }
        await Task.Delay(50, ct);
        try { await CommandAsync(ch, AntMsg.UnassignChannel, [ch], ct); } catch (AntCommandException) { }
    }

    public Task UnassignAsync(byte ch) => CommandAsync(ch, AntMsg.UnassignChannel, [ch], CancellationToken.None);

    /// <summary>Envía una página con confirmación. Devuelve false si el dispositivo no la confirmó.</summary>
    public async Task<bool> SendAcknowledgedAsync(byte ch, byte[] page, CancellationToken ct)
    {
        var gate = _channelGates[ch];
        await gate.WaitAsync(ct);
        try
        {
            var tcs = new TaskCompletionSource<byte>(TaskCreationOptions.RunContinuationsAsynchronously);
            _transfers[ch] = tcs;
            Send(AntMsg.AcknowledgedData, [ch, .. page]);
            try
            {
                // Un mensaje confirmado tarda como mucho unos pocos periodos de canal (~0,25 s cada uno).
                return await tcs.Task.WaitAsync(TimeSpan.FromSeconds(2), ct) == AntMsg.EvTransferTxCompleted;
            }
            catch (TimeoutException) { return false; }
            finally { _transfers.TryRemove(ch, out _); }
        }
        finally { gate.Release(); }
    }

    private async Task CommandAsync(byte ch, byte msg, byte[] data, CancellationToken ct)
    {
        var tcs = new TaskCompletionSource<byte>(TaskCreationOptions.RunContinuationsAsynchronously);
        _responses[(ch, msg)] = tcs;
        Send(msg, data);
        byte code;
        try { code = await tcs.Task.WaitAsync(ResponseTimeout, ct); }
        catch (TimeoutException) { throw new AntCommandException($"La llave no respondió a la orden 0x{msg:X2}."); }
        finally { _responses.TryRemove((ch, msg), out _); }
        if (code != AntMsg.ResponseNoError) throw new AntCommandException($"La llave rechazó la orden 0x{msg:X2} (código 0x{code:X2}).");
    }

    private async Task<byte[]?> RequestAsync(byte msg, CancellationToken ct)
    {
        var tcs = new TaskCompletionSource<byte[]>(TaskCreationOptions.RunContinuationsAsynchronously);
        _replies[msg] = tcs;
        Send(AntMsg.RequestMessage, [0, msg]);
        try { return await tcs.Task.WaitAsync(ResponseTimeout, ct); }
        catch (TimeoutException) { return null; }
        finally { _replies.TryRemove(msg, out _); }
    }

    private void Send(byte msg, byte[] data) => _usb.Write(new AntFrame(msg, data).ToBytes());

    private void ReadLoop(CancellationToken ct)
    {
        var chunk = new byte[64];
        var buf = new List<byte>(256);
        while (!ct.IsCancellationRequested)
        {
            int n;
            try { n = _usb.Read(chunk, 200); }
            catch (Exception ex)
            {
                if (!ct.IsCancellationRequested) Lost?.Invoke(ex is AntUsbException ? ex.Message : "Se perdió la llave ANT.");
                return;
            }
            if (n <= 0) continue;
            buf.AddRange(chunk.AsSpan(0, n));
            while (true)
            {
                int sync = buf.IndexOf(AntFrame.Sync);
                if (sync < 0) { buf.Clear(); break; }
                if (sync > 0) buf.RemoveRange(0, sync);
                var span = System.Runtime.InteropServices.CollectionsMarshal.AsSpan(buf);
                if (AntFrame.TryParse(span, out var frame, out int used))
                {
                    buf.RemoveRange(0, used);
                    try { Dispatch(frame); } catch (Exception) { /* una trama rara no debe parar la lectura */ }
                }
                else if (span.Length >= 4 && span.Length >= span[1] + 4) buf.RemoveAt(0); // checksum malo: saltar
                else break;
            }
        }
    }

    internal void Dispatch(AntFrame f)
    {
        var p = f.Payload;
        switch (f.MessageId)
        {
            case AntMsg.StartupMessage:
                _startup.TrySetResult();
                break;
            case AntMsg.ChannelResponse when p.Length >= 3:
                if (p[1] == 1) // evento de radio
                {
                    if (p[2] is AntMsg.EvTransferTxCompleted or AntMsg.EvTransferTxFailed && _transfers.TryGetValue(p[0], out var t))
                        t.TrySetResult(p[2]);
                    ChannelEvent?.Invoke(p[0], p[2]);
                }
                else if (_responses.TryGetValue((p[0], p[1]), out var r)) r.TrySetResult(p[2]);
                else if (_responses.TryGetValue((0, p[1]), out var r0)) r0.TrySetResult(p[2]); // órdenes globales
                break;
            case AntMsg.BroadcastData or AntMsg.AcknowledgedData or 0x50 when p.Length >= 9:
                AntDeviceId? id = null;
                sbyte? rssi = null;
                if (p.Length >= 10)
                {
                    int flags = p[9], at = 10;
                    if ((flags & 0x80) != 0 && p.Length >= at + 4) { id = new AntDeviceId((ushort)(p[at] | p[at + 1] << 8), p[at + 2], p[at + 3]); at += 4; }
                    if ((flags & 0x40) != 0 && p.Length >= at + 3) rssi = (sbyte)p[at + 1];
                }
                Data?.Invoke(p[0], p[1..9], id, rssi);
                break;
            default:
                if (_replies.TryGetValue(f.MessageId, out var reply)) reply.TrySetResult(p);
                break;
        }
    }

    public void Dispose()
    {
        _cts?.Cancel();
        try
        {
            for (byte ch = 0; ch < MaxChannels; ch++) Send(AntMsg.CloseChannel, [ch]);
            Send(AntMsg.ResetSystem, [0]);
        }
        catch (Exception) { /* la llave pudo desaparecer */ }
        _reader?.Join(500);
        _usb.Dispose();
    }

    private static TaskCompletionSource NewTcs() => new(TaskCreationOptions.RunContinuationsAsynchronously);
}

public sealed class AntCommandException(string message) : Exception(message);
