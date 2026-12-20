using System.Buffers.Binary;

namespace Clinic.Api.Services.Speech;

/// <summary>
/// The only audio format the server accepts: WAV, 16-bit PCM, mono, 16 kHz (what the speech model needs). The browser
/// converts its recording first, so the server never decodes compressed media from a client.
/// </summary>
public static class WavAudio
{
    public const int SampleRate = 16_000;
    /// <summary>Upload limit for a recording of this length (header included).</summary>
    public static long MaxBytes(int seconds) => 4096 + (long)seconds * SampleRate * 2;

    /// <summary>Reads the samples (−1…1). Returns an error message for anything else than the accepted format.</summary>
    public static (float[]? Samples, string? Error) Read(ReadOnlySpan<byte> file)
    {
        const string wrong = "The recording must be a WAV file (16-bit PCM, mono, 16 kHz).";
        if (file.Length < 44 || !file[..4].SequenceEqual("RIFF"u8) || !file[8..12].SequenceEqual("WAVE"u8)) return (null, wrong);
        var at = 12;
        var formatOk = false;
        while (at + 8 <= file.Length)
        {
            var id = file.Slice(at, 4);
            long size = BinaryPrimitives.ReadUInt32LittleEndian(file.Slice(at + 4, 4));
            var body = at + 8;
            if (id.SequenceEqual("fmt "u8))
            {
                if (size < 16 || body + 16 > file.Length) return (null, wrong);
                var f = file.Slice(body, 16);
                formatOk = BinaryPrimitives.ReadUInt16LittleEndian(f) == 1 && BinaryPrimitives.ReadUInt16LittleEndian(f[2..]) == 1
                    && BinaryPrimitives.ReadUInt32LittleEndian(f[4..]) == SampleRate && BinaryPrimitives.ReadUInt16LittleEndian(f[14..]) == 16;
                if (!formatOk) return (null, wrong);
            }
            else if (id.SequenceEqual("data"u8))
            {
                if (!formatOk) return (null, wrong);
                if (body + size > file.Length) return (null, "The recording arrived incomplete. Try again.");
                var samples = new float[size / 2];
                for (var i = 0; i < samples.Length; i++) samples[i] = BinaryPrimitives.ReadInt16LittleEndian(file.Slice(body + i * 2, 2)) / 32768f;
                return (samples, null);
            }
            var next = body + size + (size & 1);
            if (next > file.Length) break;
            at = (int)next;
        }
        return (null, wrong);
    }

    public static double Seconds(float[] samples) => samples.Length / (double)SampleRate;

    /// <summary>
    /// True when some part of the recording is loud enough to be speech. The speech model invents sentences for silence,
    /// so a silent recording is refused before it runs.
    /// </summary>
    public static bool HasSound(float[] samples)
    {
        const int frame = SampleRate / 50; // 20 ms
        var loud = 0;
        for (var i = 0; i + frame <= samples.Length; i += frame)
        {
            double sum = 0;
            for (var j = i; j < i + frame; j++) sum += samples[j] * samples[j];
            if (Math.Sqrt(sum / frame) > 0.004 && ++loud >= 8) return true; // at least 160 ms above about −48 dBFS
        }
        return false;
    }

    /// <summary>Writes samples as the accepted format (tests and tools).</summary>
    public static byte[] Write(float[] samples)
    {
        var bytes = new byte[44 + samples.Length * 2];
        var s = bytes.AsSpan();
        "RIFF"u8.CopyTo(s); BinaryPrimitives.WriteInt32LittleEndian(s[4..], bytes.Length - 8); "WAVEfmt "u8.CopyTo(s[8..]);
        BinaryPrimitives.WriteInt32LittleEndian(s[16..], 16); BinaryPrimitives.WriteInt16LittleEndian(s[20..], 1); BinaryPrimitives.WriteInt16LittleEndian(s[22..], 1);
        BinaryPrimitives.WriteInt32LittleEndian(s[24..], SampleRate); BinaryPrimitives.WriteInt32LittleEndian(s[28..], SampleRate * 2);
        BinaryPrimitives.WriteInt16LittleEndian(s[32..], 2); BinaryPrimitives.WriteInt16LittleEndian(s[34..], 16);
        "data"u8.CopyTo(s[36..]); BinaryPrimitives.WriteInt32LittleEndian(s[40..], samples.Length * 2);
        for (var i = 0; i < samples.Length; i++) BinaryPrimitives.WriteInt16LittleEndian(s[(44 + i * 2)..], (short)Math.Clamp(samples[i] * 32767f, short.MinValue, short.MaxValue));
        return bytes;
    }
}
