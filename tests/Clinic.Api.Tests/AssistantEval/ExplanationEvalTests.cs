using System.Diagnostics;
using System.Text.Json;
using Clinic.Api.Services.Assistant;
using Clinic.Api.Services.Explain;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit.Abstractions;

namespace Clinic.Api.Tests.AssistantEval;

/// <summary>
/// Wording for patients with the REAL local model on synthetic entries (run-ai-eval.ps1 -Suite Explanations). "tuning"
/// sets were used while writing the prompt and the check; "fresh" sets were written when both were final and not used to
/// change anything. The Arabic part only measures why Arabic is not worded by this model; the application never uses it.
/// </summary>
public sealed class ExplanationRealModelEvaluation(ITestOutputHelper output)
{
    private static ExplainFact F(string kind, string term, int? tooth = 36) => ExplanationRuleTests.Fact(kind, term, tooth);
    private static readonly (string Set, string Name, ExplainFact[] Facts)[] Cases =
    [
        ("tuning", "cavity and filling", [F("found", "caries"), F("planned", "Composite restoration")]),
        ("tuning", "root canal then crown", [F("done", "Root canal treatment", 46), F("planned", "Crown", 46)]),
        ("tuning", "gums", [F("noted", "Gingival inflammation", null), F("planned", "Scaling and root planing", null)]),
        ("tuning", "wisdom tooth", [F("found", "unerupted", 48), F("planned", "Surgical extraction", 48)]),
        ("tuning", "two options", [F("proposed", "Implant placement", 16), F("proposed", "Bridge", 16)]),
        ("tuning", "child", [F("found", "caries", 84), F("planned", "Fissure sealant", 26), F("done", "Fluoride application", null)]),
        ("tuning", "broken front tooth", [F("found", "fracture", 11), F("planned", "Veneer", 11), F("noted", "Sensitivity to cold", null)]),
        ("tuning", "infection at the root", [F("found", "periapical", 25), F("planned", "Root canal treatment", 25), F("planned", "Post and core", 25), F("planned", "Crown", 25)]),
        ("tuning", "only a check", [F("noted", "No visible abnormality", null), F("planned", "Preventive follow-up", null)]),
        ("tuning", "term without explanation", [F("planned", "Crown lengthening", 15), F("found", "wear", 33)]),
        ("tuning", "full list", [F("found", "caries", 17), F("found", "filling", 36), F("found", "missing", 46), F("planned", "Simple extraction", 17), F("planned", "Composite restoration", 24), F("planned", "Cleaning / scaling", null), F("done", "Root canal treatment", 37), F("done", "Crown", 37)]),
        // Written after the prompt and the check were final; changed nothing afterwards.
        ("fresh", "teenager", [F("found", "caries", 46), F("found", "unerupted", 13), F("planned", "Orthodontic treatment", null)]),
        ("fresh", "old bridge", [F("found", "abutment", 24), F("found", "pontic", 25), F("noted", "Fractured restoration", null)]),
        ("fresh", "toothache", [F("noted", "Pulpal condition", 26), F("noted", "Tenderness", 26), F("planned", "Root canal evaluation", 26)]),
        ("fresh", "undecided", [F("proposed", "Crown", 14), F("proposed", "Simple extraction", 14)]),
        ("fresh", "small child", [F("found", "caries", 54), F("planned", "Simple extraction", 61), F("done", "Fissure sealant", 75)]),
        ("fresh", "denture", [F("found", "missing", 31), F("proposed", "Partial denture", null), F("done", "Cleaning / scaling", null)]),
        ("fresh", "clinic terms", [F("planned", "Gingivectomy", 22), F("done", "Pulp capping", 35), F("found", "watch", 18)]),
        ("fresh", "implant finished", [F("done", "Implant placement", 36), F("planned", "Implant crown", 36), F("found", "crown", 37)]),
    ];

    private const string ArabicPrompt = """
        اكتب لمريض أسنان بالعامية المصرية البسيطة. هتاخد ملاحظات مرقمة: الحالة | إيه | فين.
        اكتب سطر واحد لكل ملاحظة بنفس الترتيب: جملة أو جملتين قصيرين. لازم تكتب رقم السنة والتاريخ. لو العلاج لسه ما اتعملش لازم تقول كده. ما تضيفش أي معلومة.
        الرد JSON واحد: {"lines":["...","..."]}
        """;

    [AiEvalFact]
    public async Task Word_explanations()
    {
        var root = EvalHost.RepoRoot();
        var options = new AssistantOptions { Gpu = Environment.GetEnvironmentVariable("CLINIC_AI_EVAL_GPU") is { Length: > 0 } gpu ? gpu : "Auto" };
        options.ModelPath = Path.Combine(root, options.ModelPath);
        Assert.True(File.Exists(options.ModelPath), "Model not installed: run setup-ai-model.ps1.");
        using var model = new LocalLlamaModel(Options.Create(options), new EvalHost(root), NullLogger<LocalLlamaModel>.Instance);
        await model.CompleteAsync(Explanation.SystemPrompt, Explanation.Prompt([F("found", "caries")], []), default, Explanation.Format(1));

        var failures = new List<string>();
        var rows = new List<object>();
        var stats = new Dictionary<string, (int Lines, int Same, int Reworded, int Rejected, List<long> Ms)>();
        foreach (var (set, name, facts) in Cases.Where(c => Environment.GetEnvironmentVariable("CLINIC_AI_EVAL_SET") is not { Length: > 0 } only || c.Set == only))
        {
            var standard = facts.Select(f => Explanation.Standard(f, "en")).ToList();
            var timer = Stopwatch.StartNew();
            var raw = await model.CompleteAsync(Explanation.SystemPrompt, Explanation.Prompt(facts, []), default, Explanation.Format(standard.Count));
            var ms = timer.ElapsedMilliseconds;
            var drafted = Explanation.Parse(raw);
            if (drafted is null || drafted.Count != standard.Count) failures.Add($"[{set}] {name}: unusable answer");
            var (items, _) = Explanation.Merge(standard, drafted ?? []);
            var s = stats.GetValueOrDefault(set, (0, 0, 0, 0, []));
            var lines = new List<object>();
            for (var i = 0; i < standard.Count; i++)
            {
                var ai = drafted?.ElementAtOrDefault(i) ?? "";
                var result = ai == standard[i].You ? "same" : items[i].You == ai ? "reworded" : "rejected";
                s = (s.Lines + 1, s.Same + (result == "same" ? 1 : 0), s.Reworded + (result == "reworded" ? 1 : 0), s.Rejected + (result == "rejected" ? 1 : 0), s.Ms);
                lines.Add(new { result, fixedText = standard[i].You, ai });
                output.WriteLine($"{set,-6} {result,-8} {ai}\n                  ({standard[i].You})");
            }
            s.Ms.Add(ms);
            stats[set] = s;
            rows.Add(new { set, name, ms, lines });
        }

        // Evidence for leaving Arabic to the fixed wording.
        var arabic = new List<object>();
        foreach (var (_, name, facts) in Cases.Take(5))
        {
            var standard = facts.Select(f => Explanation.Standard(f, "ar")).ToList();
            var notes = string.Join("\n", facts.Select((f, i) => $"{i + 1}. {f.Kind switch { "planned" => "مخطط، لسه ما اتعملش", "proposed" => "اختيار، المريض لسه ما قررش", "done" => $"اتعمل يوم {PlainLanguage.DateAr(f.Date!.Value)}", "noted" => $"اتسجل يوم {PlainLanguage.DateAr(f.Date!.Value)}", _ => "موجود" }} | {f.Plain!.Ar}{(f.Tooth is { } tooth ? $" | {PlainLanguage.ToothAr(tooth)}" : "")}"));
            var written = Explanation.Parse(await model.CompleteAsync(ArabicPrompt, notes, default, Explanation.Format(standard.Count)));
            arabic.Add(new { name, fixedText = standard.Select(x => x.You), ai = written });
            for (var i = 0; i < standard.Count; i++) output.WriteLine($"ARABIC {name}\n  fixed: {standard[i].You}\n  AI:    {written?.ElementAtOrDefault(i)}");
        }

        var summary = stats.ToDictionary(x => x.Key, x => new { lines = x.Value.Lines, identicalToFixedText = x.Value.Same, rewordedAndAccepted = x.Value.Reworded, rejectedSoFixedTextKept = x.Value.Rejected, medianMs = x.Value.Ms.Order().ElementAt(x.Value.Ms.Count / 2), maxMs = x.Value.Ms.Max() });
        output.WriteLine(JsonSerializer.Serialize(new { model = model.Name, model.Runtime, summary, failures }, EvalHost.Json));
        var path = Environment.GetEnvironmentVariable("CLINIC_AI_EVAL_OUT") is { Length: > 0 } o ? o : Path.Combine(root, "docs", "ai-eval", "5f-explanations-latest.json");
        await File.WriteAllTextAsync(path, JsonSerializer.Serialize(new { runAt = DateTimeOffset.Now, model = model.Name, model.Runtime, passed = failures.Count == 0, failures, summary, cases = rows, arabicNotUsed = arabic }, EvalHost.Json).Replace("\r\n", "\n"));
        Assert.True(failures.Count == 0, string.Join("\n", failures));
    }
}
