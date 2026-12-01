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

public static class Codes
{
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
