using System.Buffers.Binary;
using System.Security.Cryptography;
using Clinic.Domain;
using Microsoft.EntityFrameworkCore;

namespace Clinic.Infrastructure;

/// <summary>Master keys for the file vault: <c>Storage:Keys:{id}</c> = base64 of 32 random bytes, <c>Storage:CurrentKey</c> = the id used for new files.</summary>
public sealed class FileVaultOptions
{
    public Dictionary<string, string> Keys { get; set; } = [];
    public string CurrentKey { get; set; } = "";
}

public sealed class VaultIntegrityException(string message) : Exception(message);

/// <summary>
/// Encrypted file storage in PostgreSQL (envelope encryption, Phase 4).
/// <list type="bullet">
/// <item>Each file gets a random 256-bit data key; content is split into 1 MiB chunks, each sealed with AES-256-GCM.
/// The nonce is the chunk index (unique per data key); the associated data binds file id, chunk index and a last-chunk
/// flag, so chunks cannot be swapped between files, reordered or cut off without detection.</item>
/// <item>The data key is wrapped (AES-256-GCM) by a master key that is configured outside the database and named by
/// id, so a database copy alone reveals nothing and keys can be rotated (old ids stay readable).</item>
/// </list>
/// Stored rows are append-only (database triggers). The vault is a singleton; callers pass their DbContext.
/// </summary>
public sealed class FileVault
{
    public const int ChunkSize = 1 << 20;
    const int TagSize = 16;
    readonly Dictionary<string, byte[]> _keys = [];
    readonly string _current;

    public FileVault(FileVaultOptions options)
    {
        foreach (var (id, b64) in options.Keys)
        {
            // A blank value is an unused slot (e.g. the second key of a rotation pair in a compose file), not a key.
            if (string.IsNullOrWhiteSpace(b64)) continue;
            byte[] key;
            try { key = Convert.FromBase64String(b64 ?? ""); }
            catch (FormatException) { throw new InvalidOperationException($"Storage key '{id}' is not valid base64."); }
            if (key.Length != 32) throw new InvalidOperationException($"Storage key '{id}' must be 32 bytes (base64 of 32 random bytes).");
            _keys[id] = key;
        }
        _current = options.CurrentKey ?? "";
        if (_keys.Count > 0 && !_keys.ContainsKey(_current))
            throw new InvalidOperationException($"Storage:CurrentKey '{_current}' is not one of the configured Storage:Keys.");
    }

    /// <summary>False when no master key is configured: uploads are refused with a clear message instead of storing plaintext.</summary>
    public bool Configured => _keys.Count > 0;
    public string CurrentKeyId => _current;

    /// <summary>Encrypts a seekable stream into the vault (file row plus chunks, saved in batches). Returns the saved file row.</summary>
    public async Task<StoredFile> StoreAsync(ClinicDbContext db, Stream content, DateTimeOffset now, CancellationToken ct = default)
    {
        if (!Configured) throw new InvalidOperationException("The file vault has no master key (Storage:Keys).");
        content.Position = 0;
        var sha = Convert.ToHexStringLower(await SHA256.HashDataAsync(content, ct));
        var length = content.Length;
        var file = NewFile(length, sha, now, out var dataKey);
        db.StoredFiles.Add(file);
        await db.SaveChangesAsync(ct);
        db.Entry(file).State = EntityState.Detached;

        content.Position = 0;
        using var aes = new AesGcm(dataKey, TagSize);
        var buffer = new byte[ChunkSize];
        var pending = new List<StoredFileChunk>();
        for (var i = 0; i < file.ChunkCount; i++)
        {
            var n = (int)Math.Min(ChunkSize, length - (long)i * ChunkSize);
            await content.ReadExactlyAsync(buffer.AsMemory(0, n), ct);
            pending.Add(new StoredFileChunk { FileId = file.Id, Index = i, Data = Seal(aes, file.Id, i, i == file.ChunkCount - 1, buffer.AsSpan(0, n)) });
            if (pending.Count == 8 || i == file.ChunkCount - 1)
            {
                db.StoredFileChunks.AddRange(pending);
                await db.SaveChangesAsync(ct);
                foreach (var c in pending) db.Entry(c).State = EntityState.Detached;
                pending.Clear();
            }
        }
        CryptographicOperations.ZeroMemory(dataKey);
        return file;
    }

    /// <summary>Builds the rows for small in-memory content (thumbnails, seed data) without saving; the caller adds them.</summary>
    public (StoredFile File, List<StoredFileChunk> Chunks) Prepare(ReadOnlySpan<byte> content, DateTimeOffset now)
    {
        if (!Configured) throw new InvalidOperationException("The file vault has no master key (Storage:Keys).");
        var file = NewFile(content.Length, Convert.ToHexStringLower(SHA256.HashData(content)), now, out var dataKey);
        using var aes = new AesGcm(dataKey, TagSize);
        var chunks = new List<StoredFileChunk>();
        for (var i = 0; i < file.ChunkCount; i++)
        {
            var slice = content.Slice(i * ChunkSize, Math.Min(ChunkSize, content.Length - i * ChunkSize));
            chunks.Add(new StoredFileChunk { FileId = file.Id, Index = i, Data = Seal(aes, file.Id, i, i == file.ChunkCount - 1, slice) });
        }
        CryptographicOperations.ZeroMemory(dataKey);
        return (file, chunks);
    }

    /// <summary>Decrypts a file chunk by chunk into <paramref name="output"/>. Any tampering raises <see cref="VaultIntegrityException"/>.</summary>
    public async Task CopyToAsync(ClinicDbContext db, Guid fileId, Stream output, CancellationToken ct = default)
    {
        var file = await db.StoredFiles.AsNoTracking().FirstOrDefaultAsync(f => f.Id == fileId, ct)
            ?? throw new VaultIntegrityException($"Stored file {fileId} is missing.");
        var dataKey = Unwrap(file);
        try
        {
            using var aes = new AesGcm(dataKey, TagSize);
            var plain = new byte[ChunkSize];
            long written = 0;
            for (var i = 0; i < file.ChunkCount; i++)
            {
                var index = i;
                var data = await db.StoredFileChunks.AsNoTracking().Where(c => c.FileId == fileId && c.Index == index).Select(c => c.Data).FirstOrDefaultAsync(ct)
                    ?? throw new VaultIntegrityException($"Stored file {fileId} is missing part {i + 1} of {file.ChunkCount}.");
                var n = data.Length - TagSize;
                if (n < 0 || n > ChunkSize) throw new VaultIntegrityException($"Stored file {fileId} has a damaged part {i + 1}.");
                Open(aes, file.Id, i, i == file.ChunkCount - 1, data, plain.AsSpan(0, n));
                await output.WriteAsync(plain.AsMemory(0, n), ct);
                written += n;
            }
            if (written != file.Length) throw new VaultIntegrityException($"Stored file {fileId} has the wrong length.");
        }
        finally
        {
            CryptographicOperations.ZeroMemory(dataKey);
        }
    }

    public async Task<byte[]> ReadAllAsync(ClinicDbContext db, Guid fileId, CancellationToken ct = default)
    {
        using var ms = new MemoryStream();
        await CopyToAsync(db, fileId, ms, ct);
        return ms.ToArray();
    }

    /// <summary>
    /// Seals a small secret (for example an authenticator key) for one owner: "keyId.nonce.data". The master key is not in the
    /// database, so a copy of the database does not reveal it, and it cannot be moved to another owner.
    /// </summary>
    public string SealSecret(Guid owner, ReadOnlySpan<byte> secret)
    {
        if (!Configured) throw new InvalidOperationException("The file vault has no master key (Storage:Keys).");
        var nonce = RandomNumberGenerator.GetBytes(12);
        var data = new byte[secret.Length + TagSize];
        using var aes = new AesGcm(_keys[_current], TagSize);
        aes.Encrypt(nonce, secret, data.AsSpan(0, secret.Length), data.AsSpan(secret.Length), SecretAad(owner));
        return $"{_current}|{Convert.ToBase64String(nonce)}|{Convert.ToBase64String(data)}";
    }

    public byte[] OpenSecret(Guid owner, string sealedSecret)
    {
        var parts = sealedSecret.Split('|');
        if (parts.Length != 3 || !_keys.TryGetValue(parts[0], out var key)) throw new VaultIntegrityException("A sealed secret cannot be opened with the configured keys.");
        var data = Convert.FromBase64String(parts[2]);
        var plain = new byte[data.Length - TagSize];
        try
        {
            using var aes = new AesGcm(key, TagSize);
            aes.Decrypt(Convert.FromBase64String(parts[1]), data.AsSpan(0, plain.Length), data.AsSpan(plain.Length), plain, SecretAad(owner));
        }
        catch (AuthenticationTagMismatchException) { throw new VaultIntegrityException("A sealed secret failed its integrity check."); }
        return plain;
    }

    static byte[] SecretAad(Guid owner) => [.. "secret:"u8, .. owner.ToByteArray()];

    StoredFile NewFile(long length, string sha, DateTimeOffset now, out byte[] dataKey)
    {
        var file = new StoredFile
        {
            KeyId = _current,
            Length = length,
            ChunkCount = (int)Math.Max(1, (length + ChunkSize - 1) / ChunkSize),
            Sha256 = sha,
            CreatedAt = now,
        };
        dataKey = RandomNumberGenerator.GetBytes(32);
        file.WrapNonce = RandomNumberGenerator.GetBytes(12);
        var wrapped = new byte[32 + TagSize];
        using var kek = new AesGcm(_keys[_current], TagSize);
        kek.Encrypt(file.WrapNonce, dataKey, wrapped.AsSpan(0, 32), wrapped.AsSpan(32), file.Id.ToByteArray());
        file.WrappedKey = wrapped;
        return file;
    }

    byte[] Unwrap(StoredFile file)
    {
        if (!_keys.TryGetValue(file.KeyId, out var kekBytes))
            throw new VaultIntegrityException($"Stored file {file.Id} was encrypted with master key '{file.KeyId}', which is not configured.");
        if (file.WrappedKey.Length != 32 + TagSize) throw new VaultIntegrityException($"Stored file {file.Id} has a damaged key.");
        var dataKey = new byte[32];
        try
        {
            using var kek = new AesGcm(kekBytes, TagSize);
            kek.Decrypt(file.WrapNonce, file.WrappedKey.AsSpan(0, 32), file.WrappedKey.AsSpan(32), dataKey, file.Id.ToByteArray());
        }
        catch (AuthenticationTagMismatchException)
        {
            throw new VaultIntegrityException($"Stored file {file.Id}: its key does not open with master key '{file.KeyId}' (wrong key or tampered).");
        }
        return dataKey;
    }

    static byte[] Nonce(int index)
    {
        var nonce = new byte[12];
        BinaryPrimitives.WriteInt64BigEndian(nonce.AsSpan(4), index);
        return nonce;
    }

    static byte[] Aad(Guid fileId, int index, bool last)
    {
        var aad = new byte[21];
        fileId.ToByteArray().CopyTo(aad, 0);
        BinaryPrimitives.WriteInt32BigEndian(aad.AsSpan(16), index);
        aad[20] = last ? (byte)1 : (byte)0;
        return aad;
    }

    static byte[] Seal(AesGcm aes, Guid fileId, int index, bool last, ReadOnlySpan<byte> plain)
    {
        var data = new byte[plain.Length + TagSize];
        aes.Encrypt(Nonce(index), plain, data.AsSpan(0, plain.Length), data.AsSpan(plain.Length), Aad(fileId, index, last));
        return data;
    }

    static void Open(AesGcm aes, Guid fileId, int index, bool last, byte[] data, Span<byte> plain)
    {
        try
        {
            aes.Decrypt(Nonce(index), data.AsSpan(0, plain.Length), data.AsSpan(plain.Length), plain, Aad(fileId, index, last));
        }
        catch (AuthenticationTagMismatchException)
        {
            throw new VaultIntegrityException($"Stored file {fileId}: part {index + 1} failed its integrity check (tampered, swapped or truncated).");
        }
    }
}
