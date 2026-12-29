using System.Text;

namespace Clinic.Infrastructure;

/// <summary>How near two written names are. Used on words that <see cref="DrugReference.Plain"/> has already made plain.</summary>
public static class DrugSpelling
{
    public static bool IsArabic(char c) => c is >= 'ء' and <= 'ي' or 'ڤ' or 'پ' or 'چ' or 'گ';

    /// <summary>
    /// What stays of an Arabic word when the long vowels are left out and letters that sound alike become one. Foreign names
    /// have no fixed Arabic spelling: "بنادول", "بانادول" and "باندول" all give the same.
    /// </summary>
    public static string Consonants(string arabic) => Squeeze(arabic.Select(Letter));

    static char Letter(char c) => c switch
    {
        'ب' or 'پ' => 'b', 'ت' or 'ط' => 't', 'ث' => 'θ', 'س' or 'ص' => 's', 'ج' or 'غ' or 'چ' or 'گ' => 'g', 'ح' or 'ه' => 'h', 'خ' => 'x',
        'د' or 'ض' => 'd', 'ذ' or 'ز' or 'ظ' => 'z', 'ر' => 'r', 'ش' => 'š', 'ع' => 'ʿ', 'ف' or 'ڤ' => 'f', 'ق' or 'ك' => 'k', 'ل' => 'l', 'م' => 'm', 'ن' => 'n', _ => '\0',
    };

    /// <summary>Roughly how a word sounds, in the same signs for both alphabets: "Panadol" and "بنادول" give "bndl". Too rough to decide anything, good enough to ask.</summary>
    public static string Sound(string word)
    {
        var signs = new List<char>(word.Length);
        for (var i = 0; i < word.Length; i++)
        {
            var c = word[i];
            if (IsArabic(c))
            {
                signs.Add(Letter(c) switch { 'θ' or 'z' => 's', 'x' => 'k', 'h' or 'ʿ' => '\0', var x => x });
                continue;
            }
            var next = i + 1 < word.Length ? word[i + 1] : ' ';
            var two = next == 'h' ? c switch { 'c' => 'k', 'p' => 'f', 't' => 's', 's' => 'š', _ => '\0' } : '\0';
            if (two != '\0') i++;
            if (c == 'x') signs.Add('k');
            signs.Add(two != '\0' ? two : c switch
            {
                'c' => next is 'e' or 'i' or 'y' ? 's' : 'k', 'b' or 'p' => 'b', 'g' or 'j' => 'g', 'k' or 'q' => 'k', 'f' or 'v' => 'f', 's' or 'x' or 'z' => 's',
                'd' or 'l' or 'm' or 'n' or 'r' or 't' => c, _ => '\0',
            });
        }
        return Squeeze(signs);
    }

    static string Squeeze(IEnumerable<char> signs)
    {
        var b = new StringBuilder();
        foreach (var c in signs) if (c != '\0' && (b.Length == 0 || b[^1] != c)) b.Append(c);
        return b.ToString();
    }

    /// <summary>Letters added, left out, changed or swapped with their neighbour; anything above the limit is limit + 1.</summary>
    public static int Distance(ReadOnlySpan<char> a, ReadOnlySpan<char> b, int limit)
    {
        if (Math.Abs(a.Length - b.Length) > limit) return limit + 1;
        Span<int> before = stackalloc int[b.Length + 1], last = stackalloc int[b.Length + 1], row = stackalloc int[b.Length + 1];
        for (var j = 0; j <= b.Length; j++) last[j] = j;
        for (var i = 1; i <= a.Length; i++)
        {
            row[0] = i;
            var least = i;
            for (var j = 1; j <= b.Length; j++)
            {
                row[j] = Math.Min(Math.Min(last[j], row[j - 1]) + 1, last[j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1));
                if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1]) row[j] = Math.Min(row[j], before[j - 2] + 1);
                least = Math.Min(least, row[j]);
            }
            if (least > limit) return limit + 1;
            last.CopyTo(before);
            row.CopyTo(last);
        }
        return Math.Min(last[b.Length], limit + 1);
    }
}
