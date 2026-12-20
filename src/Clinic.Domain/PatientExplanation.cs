namespace Clinic.Domain;

/// <summary>
/// An explanation for the patient in everyday words, written from documented entries the dentist selected and approved by
/// that dentist (Phase 5f). Drafts are never stored. The text and its sources never change; the dentist may then show it
/// in the patient portal and later withdraw it, once each.
/// </summary>
public sealed class PatientExplanation
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PatientId { get; set; }
    /// <summary>"en" or "ar" (Egyptian Arabic).</summary>
    public string Language { get; set; } = "en";
    public string Text { get; set; } = "";
    /// <summary>The record entries it explains, as they were (JSON: text, source, link).</summary>
    public string SourcesJson { get; set; } = "[]";
    /// <summary>The model that worded the draft; null when the clinic's standard wording was used.</summary>
    public string? Model { get; set; }
    public bool EditedByDoctor { get; set; }
    public Guid ApprovedBy { get; set; }
    public DateTimeOffset ApprovedAt { get; set; }
    public DateTimeOffset? SharedAt { get; set; }
    public Guid? SharedBy { get; set; }
    public DateTimeOffset? WithdrawnAt { get; set; }
    public Guid? WithdrawnBy { get; set; }
    public DateTimeOffset? FirstViewedAt { get; set; }
}

public static class PatientExplanations
{
    public const int MaxItems = 8;
    public const int TextMin = 30;
    public const int TextMax = 6000;
}
