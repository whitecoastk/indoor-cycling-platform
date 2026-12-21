namespace ICP.Protocols.Ant;

/// <summary>
/// Trama del protocolo serie ANT: [A4, longitud, id, datos…, checksum XOR].
/// La usan tanto la llave USB ANT como el servicio FE-C sobre BLE del rodillo.
/// </summary>
public readonly record struct AntFrame(byte MessageId, byte[] Payload)
{
    public const byte Sync = 0xA4;

    public const byte BroadcastData = 0x4E;
    public const byte AcknowledgedData = 0x4F;
    public const byte ChannelEvent = 0x40;

    /// <summary>Canal que usa el servicio FE-C sobre BLE (Tacx/Thinkrider).</summary>
    public const byte BleFecChannel = 0x05;

    public byte[] ToBytes()
    {
        var bytes = new byte[Payload.Length + 4];
        bytes[0] = Sync;
        bytes[1] = (byte)Payload.Length;
        bytes[2] = MessageId;
        Payload.CopyTo(bytes, 3);
        bytes[^1] = Checksum(bytes.AsSpan(0, bytes.Length - 1));
        return bytes;
    }

    public static byte Checksum(ReadOnlySpan<byte> data)
    {
        byte c = 0;
        foreach (var b in data) c ^= b;
        return c;
    }

    /// <summary>Mensaje de datos (8 bytes de página) dirigido a un canal.</summary>
    public static AntFrame Data(byte messageId, byte channel, ReadOnlySpan<byte> page)
    {
        if (page.Length != 8) throw new ArgumentException("Una página ANT ocupa 8 bytes.", nameof(page));
        var payload = new byte[9];
        payload[0] = channel;
        page.CopyTo(payload.AsSpan(1));
        return new AntFrame(messageId, payload);
    }

    /// <summary>Intenta leer una trama completa y válida al inicio de <paramref name="data"/>.</summary>
    public static bool TryParse(ReadOnlySpan<byte> data, out AntFrame frame, out int consumed)
    {
        frame = default;
        consumed = 0;
        if (data.Length < 4 || data[0] != Sync) return false;
        int len = data[1];
        if (data.Length < len + 4) return false;
        var whole = data[..(len + 4)];
        if (Checksum(whole[..^1]) != whole[^1]) return false;
        frame = new AntFrame(whole[2], whole.Slice(3, len).ToArray());
        consumed = len + 4;
        return true;
    }

    /// <summary>Canal y página de 8 bytes de un mensaje de datos (broadcast, ack o burst).</summary>
    public bool TryGetPage(out byte channel, out ReadOnlySpan<byte> page)
    {
        channel = 0;
        page = default;
        if (MessageId is not (BroadcastData or AcknowledgedData or 0x50) || Payload.Length < 9) return false;
        channel = Payload[0];
        page = Payload.AsSpan(1, 8);
        return true;
    }
}
