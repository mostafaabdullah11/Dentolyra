using Clinic.Domain;

namespace Clinic.Infrastructure;

/// <summary>
/// SYNTHETIC periodontal charts for the demo patient (Phase 3c), generated deterministically so every fresh database
/// looks the same. Two full-mouth charts tell a small, clinically coherent story:
/// <list type="bullet">
/// <item>September (baseline): healthy sulcus depths, the margin 1–2 mm above the CEJ, little bleeding, mild recession
/// on the lower incisors' buccal side.</item>
/// <item>November: marginal inflammation, worst around the lower molars and lingual to the lower incisors. Readings are
/// up to 2 mm deeper, but the swollen margin moved coronally by the same amount, so attachment (CAL) is unchanged:
/// the classic picture of "pseudo-pockets" that the comparison view is designed to make visible.</item>
/// </list>
/// </summary>
public static class SeedPerio
{
    /// <summary>A deterministic number 0–99 for a tooth, site and salt.</summary>
    static int R(int tooth, int site, int salt)
    {
        unchecked
        {
            var h = (uint)(tooth * 7919 + site * 104729 + salt * 1299709);
            h ^= h >> 13;
            h *= 0x5bd1e995;
            h ^= h >> 15;
            return (int)(h % 100);
        }
    }

    static bool Interdental(int site) => Perio.Interdental.Contains(site);
    static bool Lower(int tooth) => tooth / 10 is 3 or 4;
    static bool LowerIncisorBuccal(int tooth, int site) => tooth is 31 or 32 or 41 or 42 && site == 1;

    /// <summary>
    /// Sites inflamed in November: around the lower molars, lingual to the lower anterior teeth and palatal-interdental
    /// on the upper molars (typical plaque-retentive areas).
    /// </summary>
    static bool Inflamed(int tooth, int site)
    {
        var position = tooth % 10;
        if (Lower(tooth) && position >= 6) return true;
        if (Lower(tooth) && position <= 3 && site >= 3) return true;
        return !Lower(tooth) && position >= 6 && site is 3 or 5;
    }

    public static PerioChart Baseline(IEnumerable<int> teeth) => new()
    {
        Teeth = [.. teeth.Select(tooth =>
        {
            var t = Empty(tooth);
            for (var s = 0; s < 6; s++)
            {
                var pd = Interdental(s) ? (R(tooth, s, 1) < 35 ? 3 : 2) : (R(tooth, s, 1) < 70 ? 2 : 1);
                var recession = R(tooth, s, 2) < 40 ? -2 : -1;
                if (LowerIncisorBuccal(tooth, s)) { pd = 1; recession = 1; }
                t.Pd[s] = pd;
                t.Recession[s] = recession;
                t.Bleeding[s] = R(tooth, s, 3) < 8;
                t.Plaque[s] = R(tooth, s, 4) < (Lower(tooth) && s >= 3 ? 45 : 15);
            }
            return t;
        })],
    };

    public static PerioChart Inflammation(IEnumerable<int> teeth) => new()
    {
        Note = "Swollen, bleeding margins around the lower molars and lingual to the lower incisors. The deeper readings come "
            + "with a margin that has moved coronally, so attachment is unchanged. Scaling and oral hygiene instruction given; "
            + "chart again at review.",
        Teeth = [.. Baseline(teeth).Teeth.Select(b =>
        {
            var t = Empty(b.Tooth);
            for (var s = 0; s < 6; s++)
            {
                var inflamed = Inflamed(b.Tooth, s);
                var swelling = inflamed ? (R(b.Tooth, s, 5) < 45 ? 2 : 1) : 0;
                t.Pd[s] = b.Pd[s] + swelling;
                t.Recession[s] = b.Recession[s] - swelling;
                t.Bleeding[s] = R(b.Tooth, s, 6) < (inflamed ? 80 : 22);
                t.Plaque[s] = R(b.Tooth, s, 7) < (inflamed ? 75 : 30);
            }
            return t;
        })],
    };

    static PerioTooth Empty(int tooth) => new()
    {
        Tooth = tooth,
        Mobility = 0,
        // Furcations were assessed on every tooth that has them, with nothing found.
        Furcation = [.. Perio.FurcationSites(tooth).Select(_ => (int?)0)],
    };
}
