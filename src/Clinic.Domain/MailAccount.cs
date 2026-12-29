namespace Clinic.Domain;

/// <summary>The clinic's own mailbox (Gmail), connected in the app by the clinical lead. At most one row.</summary>
public sealed class MailAccount
{
    public static readonly Guid SingleId = Guid.Parse("b0000000-0000-4000-8000-0000000000e1");
    public Guid Id { get; set; } = SingleId;
    public string Address { get; set; } = "";
    /// <summary>The app password, sealed with the vault's master key. It is never sent to a browser and never logged.</summary>
    public string SealedPassword { get; set; } = "";
    public DateTimeOffset ConnectedAt { get; set; }
    /// <summary>A plain id on purpose: the mailbox outlives the account of the person who connected it.</summary>
    public Guid ConnectedBy { get; set; }
}
