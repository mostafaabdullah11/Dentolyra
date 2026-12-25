using System.Security.Cryptography;
using System.Text;

namespace Clinic.Infrastructure;

/// <summary>PBKDF2-SHA256 password hashing (built into .NET; no extra dependency).</summary>
public static class Passwords
{
    private const int Iterations = 210_000;
    private const int SaltBytes = 16;
    private const int HashBytes = 32;

    public static string Hash(string password)
    {
        var salt = RandomNumberGenerator.GetBytes(SaltBytes);
        var hash = Rfc2898DeriveBytes.Pbkdf2(password, salt, Iterations, HashAlgorithmName.SHA256, HashBytes);
        return $"pbkdf2-sha256${Iterations}${Convert.ToBase64String(salt)}${Convert.ToBase64String(hash)}";
    }

    public static bool Verify(string password, string stored)
    {
        var parts = stored.Split('$');
        if (parts.Length != 4 || parts[0] != "pbkdf2-sha256" || !int.TryParse(parts[1], out var iterations)) return false;
        var salt = Convert.FromBase64String(parts[2]);
        var expected = Convert.FromBase64String(parts[3]);
        var actual = Rfc2898DeriveBytes.Pbkdf2(password, salt, iterations, HashAlgorithmName.SHA256, expected.Length);
        return CryptographicOperations.FixedTimeEquals(actual, expected);
    }

    /// <summary>Minimum policy for staff passwords.</summary>
    public static string? Validate(string password) =>
        password.Length < 10 ? "Use at least 10 characters." :
        !password.Any(char.IsLetter) || !password.Any(char.IsDigit) ? "Use letters and at least one number." : null;
}

/// <summary>Authenticator-app codes (TOTP, RFC 6238: SHA-1, 30 seconds, 6 digits). What every common app supports.</summary>
public static class Totp
{
    public const int StepSeconds = 30;
    private const string Base32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

    public static byte[] NewSecret() => RandomNumberGenerator.GetBytes(20);

    public static long Step(DateTimeOffset at) => at.ToUnixTimeSeconds() / StepSeconds;

    public static string Code(byte[] secret, long step)
    {
        Span<byte> counter = stackalloc byte[8];
        System.Buffers.Binary.BinaryPrimitives.WriteInt64BigEndian(counter, step);
        Span<byte> mac = stackalloc byte[20];
        HMACSHA1.HashData(secret, counter, mac);
        var o = mac[19] & 0xf;
        var n = ((mac[o] & 0x7f) << 24) | (mac[o + 1] << 16) | (mac[o + 2] << 8) | mac[o + 3];
        return (n % 1_000_000).ToString("D6");
    }

    /// <summary>The time step this code belongs to (one step of clock difference allowed), or null. Steps up to <paramref name="lastStep"/> were already used.</summary>
    public static long? Verify(byte[] secret, string code, DateTimeOffset now, long lastStep)
    {
        var given = Encoding.ASCII.GetBytes(new string([.. code.Where(char.IsAsciiDigit)]));
        long? found = null;
        for (var step = Step(now) - 1; step <= Step(now) + 1; step++)
            if (CryptographicOperations.FixedTimeEquals(given, Encoding.ASCII.GetBytes(Code(secret, step))) && step > lastStep) found = step;
        return found;
    }

    public static string ToBase32(byte[] data)
    {
        var sb = new StringBuilder();
        int buffer = 0, bits = 0;
        foreach (var b in data)
        {
            buffer = (buffer << 8) | b;
            for (bits += 8; bits >= 5; bits -= 5) sb.Append(Base32[(buffer >> (bits - 5)) & 31]);
            buffer &= (1 << bits) - 1;
        }
        if (bits > 0) sb.Append(Base32[(buffer << (5 - bits)) & 31]);
        return sb.ToString();
    }

    /// <summary>What an authenticator app reads from the QR code.</summary>
    public static string Uri(byte[] secret, string account) =>
        $"otpauth://totp/Dental%20Clinic:{System.Uri.EscapeDataString(account)}?secret={ToBase32(secret)}&issuer=Dental%20Clinic";
}

public static class Codes
{
    /// <summary>Recovery code, e.g. K7QM-2XPD-9HTR (60 random bits).</summary>
    public static string Recovery() => string.Join('-', Enumerable.Range(0, 3).Select(_ => new string(RandomNumberGenerator.GetItems<char>(Alphabet, 4))));

    /// <summary>Recovery codes are random and long enough that a plain hash bound to the person is safe to store.</summary>
    public static string HashRecovery(Guid staffId, string code) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes($"{staffId:N}:{new string([.. code.ToUpperInvariant().Where(char.IsLetterOrDigit)])}")));

    private const string Alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I

    public static string AppointmentReference() =>
        "A-" + string.Create(6, 0, (span, _) =>
        {
            for (var i = 0; i < span.Length; i++) span[i] = Alphabet[RandomNumberGenerator.GetInt32(Alphabet.Length)];
        });

    /// <summary>Six-digit numeric one-time code from a CSPRNG.</summary>
    public static string OtpCode() => RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("D6");

    /// <summary>Keyed hash binding the code to its challenge, so a leaked table cannot be brute-forced offline cheaply.</summary>
    public static string HashOtp(byte[] key, Guid challengeId, string code)
    {
        var mac = HMACSHA256.HashData(key, Encoding.UTF8.GetBytes($"{challengeId:N}:{code}"));
        return Convert.ToHexString(mac);
    }

    public static bool OtpMatches(byte[] key, Guid challengeId, string code, string storedHash) =>
        CryptographicOperations.FixedTimeEquals(
            Encoding.ASCII.GetBytes(HashOtp(key, challengeId, code)),
            Encoding.ASCII.GetBytes(storedHash));

    public static string NormalizeEmail(string email) => email.Trim().ToLowerInvariant();

    public static string NormalizePhone(string phone) => new(phone.Where(char.IsDigit).ToArray());

    public static string NormalizeName(string name) => string.Join(' ', name.Split(' ', StringSplitOptions.RemoveEmptyEntries));
}
