using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;

namespace Clinic.Ops;

/// <summary>Raised when an archive cannot be decrypted: wrong passphrase, tampering, truncation or not an archive.</summary>
public sealed class ArchiveException(string message) : Exception(message);

/// <summary>
/// Streaming AES-256-GCM archive format for clinic backups (".dcbak").
///
/// Header (authenticated, not secret): magic "DCBAK" + version 1, PBKDF2 salt (16), iteration count (int32),
/// nonce prefix (4), chunk size (int32). Each chunk: plaintext length (int32), ciphertext, 16-byte tag.
/// Chunk nonce = prefix ‖ chunk index (uint64 BE). Each chunk's associated data binds the full header,
/// the chunk index and a final-chunk flag, so reordering, truncation, header edits and splicing between
/// archives are all detected. The key is derived from a passphrase with PBKDF2-HMAC-SHA256.
/// </summary>
public static class EncryptedArchive
{
    static readonly byte[] Magic = "DCBAK\u0001"u8.ToArray();
    const int SaltSize = 16, PrefixSize = 4, TagSize = 16, HeaderSize = 6 + 16 + 4 + 4 + 4;
    public const int DefaultIterations = 600_000;
    public const int DefaultChunkSize = 1 << 20;
    public const int MinPassphraseLength = 16;

    public static string? PassphraseProblem(string? passphrase) =>
        string.IsNullOrEmpty(passphrase) ? "A backup passphrase is required (environment variable DENTAL_BACKUP_PASSPHRASE)."
        : passphrase.Length < MinPassphraseLength ? $"The backup passphrase must be at least {MinPassphraseLength} characters."
        : null;

    static byte[] DeriveKey(string passphrase, byte[] salt, int iterations) =>
        Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(passphrase), salt, iterations, HashAlgorithmName.SHA256, 32);

    /// <summary>Returns a write-only stream; everything written is encrypted into <paramref name="output"/>. Dispose to finish.</summary>
    public static Stream Encrypt(Stream output, string passphrase, int iterations = DefaultIterations, int chunkSize = DefaultChunkSize)
    {
        if (PassphraseProblem(passphrase) is { } problem) throw new ArgumentException(problem);
        var header = new byte[HeaderSize];
        Magic.CopyTo(header, 0);
        var salt = RandomNumberGenerator.GetBytes(SaltSize);
        salt.CopyTo(header, 6);
        BinaryPrimitives.WriteInt32LittleEndian(header.AsSpan(22), iterations);
        RandomNumberGenerator.Fill(header.AsSpan(26, PrefixSize));
        BinaryPrimitives.WriteInt32LittleEndian(header.AsSpan(30), chunkSize);
        output.Write(header);
        return new EncryptingStream(output, header, DeriveKey(passphrase, salt, iterations), chunkSize);
    }

    /// <summary>Returns a read-only stream of the verified plaintext. Throws <see cref="ArchiveException"/> on any integrity failure.</summary>
    public static Stream Decrypt(Stream input, string passphrase)
    {
        var header = new byte[HeaderSize];
        if (!TryReadExactly(input, header) || !header.AsSpan(0, 6).SequenceEqual(Magic))
            throw new ArchiveException("This file is not a Dental Clinic backup archive (or it is from an unsupported version).");
        var iterations = BinaryPrimitives.ReadInt32LittleEndian(header.AsSpan(22));
        var chunkSize = BinaryPrimitives.ReadInt32LittleEndian(header.AsSpan(30));
        if (iterations is < 100_000 or > 10_000_000 || chunkSize is < 1024 or > 64 << 20)
            throw new ArchiveException("The backup header is damaged.");
        var key = DeriveKey(passphrase, header.AsSpan(6, SaltSize).ToArray(), iterations);
        return new DecryptingStream(input, header, key, chunkSize);
    }

    static byte[] Nonce(byte[] header, ulong index)
    {
        var nonce = new byte[12];
        header.AsSpan(26, PrefixSize).CopyTo(nonce);
        BinaryPrimitives.WriteUInt64BigEndian(nonce.AsSpan(4), index);
        return nonce;
    }

    static byte[] Aad(byte[] header, ulong index, bool final)
    {
        var aad = new byte[HeaderSize + 9];
        header.CopyTo(aad, 0);
        BinaryPrimitives.WriteUInt64BigEndian(aad.AsSpan(HeaderSize), index);
        aad[^1] = final ? (byte)1 : (byte)0;
        return aad;
    }

    static bool TryReadExactly(Stream s, Span<byte> buffer)
    {
        var read = 0;
        while (read < buffer.Length)
        {
            var n = s.Read(buffer[read..]);
            if (n == 0) return false;
            read += n;
        }
        return true;
    }

    sealed class EncryptingStream(Stream output, byte[] header, byte[] key, int chunkSize) : Stream
    {
        readonly AesGcm _aes = new(key, TagSize);
        readonly byte[] _buffer = new byte[chunkSize];
        int _filled;
        ulong _index;
        bool _finished;

        public override void Write(byte[] buffer, int offset, int count) => Write(buffer.AsSpan(offset, count));

        public override void Write(ReadOnlySpan<byte> data)
        {
            ObjectDisposedException.ThrowIf(_finished, this);
            while (!data.IsEmpty)
            {
                // A full buffer is only flushed once more data arrives, so the last chunk is always the "final" one.
                if (_filled == _buffer.Length) EmitChunk(final: false);
                var take = Math.Min(data.Length, _buffer.Length - _filled);
                data[..take].CopyTo(_buffer.AsSpan(_filled));
                _filled += take;
                data = data[take..];
            }
        }

        void EmitChunk(bool final)
        {
            var cipher = new byte[_filled];
            var tag = new byte[TagSize];
            _aes.Encrypt(Nonce(header, _index), _buffer.AsSpan(0, _filled), cipher, tag, Aad(header, _index, final));
            Span<byte> len = stackalloc byte[4];
            BinaryPrimitives.WriteInt32LittleEndian(len, _filled);
            output.Write(len);
            output.Write(cipher);
            output.Write(tag);
            _index++;
            _filled = 0;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && !_finished)
            {
                EmitChunk(final: true);
                _finished = true;
                output.Flush();
                _aes.Dispose();
                CryptographicOperations.ZeroMemory(_buffer);
            }
            base.Dispose(disposing);
        }

        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => !_finished;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
    }

    sealed class DecryptingStream(Stream input, byte[] header, byte[] key, int chunkSize) : Stream
    {
        readonly AesGcm _aes = new(key, TagSize);
        byte[] _plain = [];
        int _pos;
        ulong _index;
        bool _sawFinal;

        public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));

        public override int Read(Span<byte> destination)
        {
            while (_pos == _plain.Length)
            {
                if (_sawFinal) return 0;
                NextChunk();
            }
            var n = Math.Min(destination.Length, _plain.Length - _pos);
            _plain.AsSpan(_pos, n).CopyTo(destination);
            _pos += n;
            return n;
        }

        void NextChunk()
        {
            Span<byte> len = stackalloc byte[4];
            if (!TryReadExactly(input, len)) throw new ArchiveException("The backup is truncated: its final block is missing.");
            var length = BinaryPrimitives.ReadInt32LittleEndian(len);
            if (length < 0 || length > chunkSize) throw new ArchiveException("The backup is damaged (invalid block length).");
            var cipher = new byte[length];
            var tag = new byte[TagSize];
            if (!TryReadExactly(input, cipher) || !TryReadExactly(input, tag))
                throw new ArchiveException("The backup is truncated.");
            var plain = new byte[length];
            // The final flag is not stored: try "not final" first, then "final". Only one can authenticate.
            if (TryDecrypt(cipher, tag, plain, final: false)) { }
            else if (TryDecrypt(cipher, tag, plain, final: true))
            {
                _sawFinal = true;
                if (input.ReadByte() != -1) throw new ArchiveException("The backup has unexpected data after its final block.");
            }
            else throw new ArchiveException(_index == 0
                ? "The backup could not be decrypted: wrong passphrase, or the file was modified."
                : "The backup failed its integrity check (the file was modified or damaged).");
            _plain = plain;
            _pos = 0;
            _index++;
        }

        bool TryDecrypt(byte[] cipher, byte[] tag, byte[] plain, bool final)
        {
            try { _aes.Decrypt(Nonce(header, _index), cipher, tag, plain, Aad(header, _index, final)); return true; }
            catch (AuthenticationTagMismatchException) { return false; }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) _aes.Dispose();
            base.Dispose(disposing);
        }

        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
