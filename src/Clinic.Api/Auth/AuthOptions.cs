namespace Clinic.Api.Auth;

public sealed class AuthOptions
{
    public const string Section = "Auth";
    public const int MinimumKeyLength = 32;

    public string Issuer { get; set; } = "dental-clinic";
    public string Audience { get; set; } = "dental-clinic-web";

    /// <summary>HMAC signing key. Must come from environment/secret store outside Development.</summary>
    public string JwtSigningKey { get; set; } = "";

    public int TokenLifetimeMinutes { get; set; } = 60;

    /// <summary>
    /// Enables the synthetic-user sign-in used during Phase 0/1 scaffolding.
    /// Only honoured when the host environment is Development.
    /// Replaced by real staff login + patient email OTP in Phase 2.
    /// </summary>
    public bool EnableDevLogin { get; set; }
}
