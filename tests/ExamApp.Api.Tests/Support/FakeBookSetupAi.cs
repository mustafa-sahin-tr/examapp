using ExamApp.Api.Services.BookImport;
using ExamApp.Api.Services.Labeling;

namespace ExamApp.Api.Tests.Support;

/// <summary>
/// Issue #1021: ağa çıkmayan kurulum yapay zekâsı. Varsayılan: her sayfa tek bir testin (1-01) sayfası, anahtar yok. Testler
/// <see cref="Pages"/> / <see cref="Keys"/> ile kitabı tarif eder; her çağrı önce bütçeyi denetler (#1024), sonra sabit bir maliyet ekler.
/// </summary>
public sealed class FakeBookSetupAi : IBookSetupAi
{
    public static readonly LabelingAiModelOption Model = new() { Id = "fake", DisplayName = "Fake", InputUsdPerMTok = 1m, OutputUsdPerMTok = 1m };

    /// <summary>Dosya sayfası → tarama sonucu; tanımsız sayfa için <see cref="DefaultPage"/>.</summary>
    public Dictionary<int, SurveyedPage> Pages { get; } = new();

    public List<SurveyedTocRow> Toc { get; } = new();

    /// <summary>Anahtar sayfası → (tam sayfa okuması, döşemeli okuma).</summary>
    public Dictionary<int, (IReadOnlyList<AnswerKeyRow> First, IReadOnlyList<AnswerKeyRow> Second)> Keys { get; } = new();

    public Dictionary<int, int?> UnitTopics { get; } = new();

    public bool IsConfigured { get; set; } = true;

    /// <summary>Doluysa tarama bu hatayla düşer (maliyet yine eklenir).</summary>
    public string? SurveyFailure { get; set; }

    public List<IReadOnlyList<int>> SurveyBatches { get; } = new();
    public List<(int Page, bool Tiled)> KeyReads { get; } = new();

    /// <summary>#1417: tarama çağrılarının modeli (<see cref="BookSetupCost.Model"/>; boş: varsayılan).</summary>
    public List<string?> SurveyModels { get; } = new();

    /// <summary>#1122: hakem (güçlü model) okumaları; anahtar sayfası → sonuç (tanımsızsa tam sayfa okuması döner).</summary>
    public Dictionary<int, IReadOnlyList<AnswerKeyRow>> StrongKeys { get; } = new();
    public List<int> StrongReads { get; } = new();

    /// <summary>#1421: the repair step's proposal (empty: none) and the briefs / pages it was asked with.</summary>
    public List<RepairedTest> Repair { get; } = new();
    public List<(string Brief, IReadOnlyList<int> Pages)> RepairCalls { get; } = new();

    public async Task<IReadOnlyList<RepairedTest>> RepairSetupAsync(string brief, IReadOnlyList<BookPageImage> pages, BookSetupCost cost,
        CancellationToken ct)
    {
        await cost.EnsureAsync(ct);
        cost.Add(Model, new LabelingAiUsage(3000, 300));
        RepairCalls.Add((brief, pages.Select(p => p.FilePage).ToList()));
        return Repair.ToList();
    }

    /// <summary>#1431: pages whose printed-mark check reports a watermark / answer marks; the pages each check was asked with.</summary>
    public HashSet<int> WatermarkPages { get; } = new();
    public HashSet<int> AnswerMarkPages { get; } = new();
    public List<IReadOnlyList<int>> MarkChecks { get; } = new();

    public async Task<IReadOnlyList<PrintedMarksPage>> DetectPrintedMarksAsync(IReadOnlyList<BookPageImage> pages, BookSetupCost cost,
        CancellationToken ct)
    {
        await cost.EnsureAsync(ct);
        cost.Add(Model, new LabelingAiUsage(500 * pages.Count, 30 * pages.Count));
        MarkChecks.Add(pages.Select(p => p.FilePage).ToList());
        return pages.Select(p => new PrintedMarksPage(p.FilePage, WatermarkPages.Contains(p.FilePage), AnswerMarkPages.Contains(p.FilePage)))
            .ToList();
    }

    public static SurveyedPage DefaultPage(int filePage) =>
        new(filePage, BookPageKind.Test, filePage, filePage == 1 ? 1 : null, filePage == 1 ? 1 : null, filePage == 1 ? "Test" : null);

    public static AnswerKeyRow Row(int unit, int testNo, string answers) =>
        new(unit, testNo, answers.Select((c, i) => (Number: i + 1, Answer: c)).Where(x => x.Answer != ' ')
            .ToDictionary(x => x.Number, x => x.Answer));

    public async Task<SurveyResult> SurveyAsync(IReadOnlyList<BookPageImage> pages, BookSetupCost cost, CancellationToken ct)
    {
        await cost.EnsureAsync(ct);
        SurveyBatches.Add(pages.Select(p => p.FilePage).ToList());
        SurveyModels.Add(cost.Model);
        cost.Add(Model, new LabelingAiUsage(1000, 100));
        if (SurveyFailure is { } failure)
            throw new BookImportFailure(failure);
        var surveyed = pages.Select(p => Pages.GetValueOrDefault(p.FilePage) ?? DefaultPage(p.FilePage)).ToList();
        return new SurveyResult(surveyed, SurveyBatches.Count == 1 ? Toc : []);
    }

    public async Task<IReadOnlyList<AnswerKeyRow>> ReadAnswerKeyAsync(BookPageImage page, bool tiled, bool strong, BookSetupCost cost,
        CancellationToken ct)
    {
        await cost.EnsureAsync(ct);
        cost.Add(Model, new LabelingAiUsage(2000, 500));
        var reads = Keys.GetValueOrDefault(page.FilePage);
        if (strong)
        {
            StrongReads.Add(page.FilePage);
            return StrongKeys.GetValueOrDefault(page.FilePage) ?? reads.First ?? [];
        }

        KeyReads.Add((page.FilePage, tiled));
        return tiled ? reads.Second ?? [] : reads.First ?? [];
    }

    public async Task<IReadOnlyDictionary<int, int?>> MapUnitsAsync(
        IReadOnlyList<PlannedUnit> units, IReadOnlyList<TopicCandidate> topics, BookSetupCost cost, CancellationToken ct)
    {
        await cost.EnsureAsync(ct);
        cost.Add(Model, new LabelingAiUsage(100, 10));
        return units.ToDictionary(u => u.Unit, u => UnitTopics.GetValueOrDefault(u.Unit));
    }

    /// <summary>"AI ile eşle" yanıtı: test sırası → satır etiketi.</summary>
    public Dictionary<int, string> KeyMatches { get; } = new();

    public async Task<IReadOnlyDictionary<int, string>> MatchKeysAsync(
        IReadOnlyList<KeyMatchTest> tests, IReadOnlyList<KeyMatchRow> rows, BookSetupCost cost, CancellationToken ct)
    {
        await cost.EnsureAsync(ct);
        cost.Add(Model, new LabelingAiUsage(100, 10));
        return KeyMatches;
    }

    /// <summary>"AI ile bul" görsel araması: test sırası → okunan cevaplar (tam sayfa, yarılar, güçlü model).</summary>
    public Dictionary<int, (string? Whole, string? Halves, string? Strong)> FoundKeys { get; } = new();

    public List<int> FindKeyPages { get; } = new();

    /// <summary>Arama çağrıları: (tiled, strong).</summary>
    public List<(bool Tiled, bool Strong)> FindKeyCalls { get; } = new();

    public async Task<string?> FindKeyAsync(IReadOnlyList<BookPageImage> keyPages, KeyMatchTest test,
        IReadOnlyList<KeyMatchTest> neighbours, bool tiled, bool strong, BookSetupCost cost, CancellationToken ct)
    {
        await cost.EnsureAsync(ct);
        cost.Add(Model, new LabelingAiUsage(1000, 50));
        FindKeyPages.AddRange(keyPages.Select(p => p.FilePage));
        FindKeyCalls.Add((tiled, strong));
        var found = FoundKeys.GetValueOrDefault(test.Order);
        return strong ? found.Strong : tiled ? found.Halves : found.Whole;
    }
}
