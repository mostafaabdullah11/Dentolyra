namespace Clinic.Domain;

/// <summary>
/// A dentist's decision to show an image to the patient in the portal (Phase 4d): the image, optionally a second one to
/// compare it with (before and after), optionally the measurement version saved at that moment, and a note written for
/// the patient. Never deleted or edited: only the withdrawal (once) and the first time the patient opened it (once) are
/// filled in later, and the database enforces that. Sharing again after a withdrawal is a new record.
/// </summary>
public sealed class ImageShare
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PatientId { get; set; }
    public Guid ImageId { get; set; }
    /// <summary>An earlier image of the same teeth shown with it as "before" (null: the image alone).</summary>
    public Guid? CompareImageId { get; set; }
    /// <summary>The saved measurement version shown over the image, frozen at sharing (null: none).</summary>
    public int? AnnotationNumber { get; set; }
    public string Note { get; set; } = "";
    public Guid SharedBy { get; set; }
    public DateTimeOffset SharedAt { get; set; }
    public DateTimeOffset? WithdrawnAt { get; set; }
    public Guid? WithdrawnBy { get; set; }
    public string? WithdrawnReason { get; set; }
    /// <summary>When the patient (or a linked account) first opened the shared image.</summary>
    public DateTimeOffset? FirstViewedAt { get; set; }
}

public static class ImageShares
{
    public const int NoteMin = 10;
    public const int NoteMax = 600;
    public const int ReasonMin = 5;
    public const int ReasonMax = 300;

    /// <summary>Radiographs and photos the browser can draw can be shared; documents and undrawable files cannot.</summary>
    public static bool Shareable(PatientImage image) =>
        image.RemovedAt is null && image.Viewable && image.Format != "pdf" && (Imaging.Radiographs.Contains(image.Kind) || image.Kind is "intraoral-photo" or "extraoral-photo");

    /// <summary>Two images can be shown as before and after when both are radiographs or both are photos.</summary>
    public static bool SameGroup(PatientImage a, PatientImage b) => Imaging.Radiographs.Contains(a.Kind) == Imaging.Radiographs.Contains(b.Kind);
}
