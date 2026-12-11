using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ExamApp.Api.Helpers;
using ExamApp.Api.Services.Labeling;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using SkiaSharp;

namespace ExamApp.Api.Services.BookImport;

/// <summary>Bir PDF sayfasının görseli (#1020'de üretilen WebP).</summary>
public sealed record BookPageImage(int FilePage, byte[] Image);

/// <summary>
/// Kurulumda harcanan tahmini Claude maliyeti; başarısız (ama yanıt almış) çağrılar da eklenir. İşte çalışırken (#1024) her çağrı
/// öncesi <see cref="EnsureAsync"/> bütçeyi denetler ve her çağrı işin maliyet satırlarına (<see cref="BookImportBudget"/>) yazılır.
/// </summary>
public sealed class BookSetupCost
{
    internal BookImportBudget? Budget { get; init; }

    /// <summary>#1417: işin kurulum modeli (<see cref="Data.BookImportJob.SetupModel"/>); boşken yapılandırılan modeller.</summary>
    public string? Model { get; init; }

    public decimal Usd { get; private set; }
    public long InputTokens { get; private set; }
    public long OutputTokens { get; private set; }

    public void Add(LabelingAiModelOption model, LabelingAiUsage usage)
    {
        InputTokens += usage.Input;
        OutputTokens += usage.Output;
        Usd += LabelingAiQuota.Cost(model, usage.Input, usage.Output);
        Budget?.Record(model, usage);
    }

    /// <summary>Canlı çağrıdan önce: bütçe ya da işin tavanı doluysa <see cref="BookImportPause"/>.</summary>
    public Task EnsureAsync(CancellationToken ct) => Budget?.EnsureAsync(ct) ?? Task.CompletedTask;
}

public sealed record SurveyResult(IReadOnlyList<SurveyedPage> Pages, IReadOnlyList<SurveyedTocRow> Toc);

/// <summary>#1431: one sample page's printed-mark check (watermark across the page, correct options painted / boxed).</summary>
public sealed record PrintedMarksPage(int FilePage, bool Watermark, bool AnswerMarks);

/// <summary>Ünite eşlemesi için konu adayı.</summary>
public sealed record TopicCandidate(int Id, string Name);

/// <summary>"AI ile eşle": anahtarı olmayan test (onay tablosundaki sıra, başlık, dosya sayfaları, görülen soru sayısı).</summary>
public sealed record KeyMatchTest(int Order, int Unit, int TestNo, string? Title, int? FileFrom, int? FileTo, int? ExpectedQuestions);

/// <summary>"AI ile eşle": testi bulunamayan anahtar satırı (etiket, cevap sayısı, okunduğu sayfa).</summary>
public sealed record KeyMatchRow(string Label, int Answers, int? KeyPage);

/// <summary>
/// Issue #1021: kitap kurulumunun Claude çağrıları. Kurulum kuralları <see cref="BookSetupPlanner"/>'da (saf); bu arayüz
/// yalnız görseli okur, testler sahtesini verir.
/// </summary>
public interface IBookSetupAi
{
    bool IsConfigured { get; }

    /// <summary>Sayfa toplu taraması (ucuz model): tür, basılı sayfa, test başlığı, içindekiler satırları.</summary>
    Task<SurveyResult> SurveyAsync(IReadOnlyList<BookPageImage> pages, BookSetupCost cost, CancellationToken ct);

    /// <summary>
    /// Cevap anahtarı sayfasını okur. <paramref name="tiled"/>: sayfa iki örtüşen yarıya bölünür (ikinci, bağımsız okuma — ayrıntı
    /// daha büyük görünür). <paramref name="strong"/>: iki ucuz okuma çelişince hakem okuması güçlü modelle (#1122).
    /// </summary>
    Task<IReadOnlyList<AnswerKeyRow>> ReadAnswerKeyAsync(BookPageImage page, bool tiled, bool strong, BookSetupCost cost, CancellationToken ct);

    /// <summary>Ünite başlıklarını dersin konularıyla eşler (ucuz model, görselsiz); eşleşmeyen ünite null.</summary>
    Task<IReadOnlyDictionary<int, int?>> MapUnitsAsync(
        IReadOnlyList<PlannedUnit> units, IReadOnlyList<TopicCandidate> topics, BookSetupCost cost, CancellationToken ct);

    /// <summary>
    /// "AI ile eşle" (öğretmen ister): anahtarsız testlere sahipsiz anahtar satırlarını önerir (ucuz model, görselsiz). Test sırası →
    /// satır etiketi; denetim (tek kullanım, cevap sayısı) <see cref="BookKeyMatchService"/>'te.
    /// </summary>
    Task<IReadOnlyDictionary<int, string>> MatchKeysAsync(
        IReadOnlyList<KeyMatchTest> tests, IReadOnlyList<KeyMatchRow> rows, BookSetupCost cost, CancellationToken ct);

    /// <summary>
    /// "AI ile bul", sahipsiz satır yoksa ya da eşleşmediyse: anahtar sayfalarında bu testin satırını arar ve cevaplarını okur. Anahtar
    /// okumasının düzeni: ucuz model iki kez (sayfanın tamamı, <paramref name="tiled"/> üst ve alt yarısı), uyuşmazsa
    /// <paramref name="strong"/>. Bulamazsa null; cevap A–E, okunamayan "?".
    /// </summary>
    Task<string?> FindKeyAsync(IReadOnlyList<BookPageImage> keyPages, KeyMatchTest test, IReadOnlyList<KeyMatchTest> neighbours,
        bool tiled, bool strong, BookSetupCost cost, CancellationToken ct);

    /// <summary>
    /// #1421: proposes the corrected test list of an inconsistent setup plan (strong model; <paramref name="brief"/> from
    /// <see cref="BookSetupRepair.Brief"/>, <paramref name="pages"/> the doubtful pages). Empty when the model has no proposal;
    /// <see cref="BookSetupRepair.Apply"/> checks it.
    /// </summary>
    Task<IReadOnlyList<RepairedTest>> RepairSetupAsync(string brief, IReadOnlyList<BookPageImage> pages, BookSetupCost cost,
        CancellationToken ct);

    /// <summary>
    /// #1431: does the book carry a watermark or printed answer marks (the correct option painted / boxed in colour)? Cheap model,
    /// a few sample test pages; the answer only tells whether page cleaning (#1234) is needed, it reads no answers.
    /// </summary>
    Task<IReadOnlyList<PrintedMarksPage>> DetectPrintedMarksAsync(IReadOnlyList<BookPageImage> pages, BookSetupCost cost,
        CancellationToken ct);
}

/// <summary>
/// <see cref="IBookSetupAi"/>'nin Claude uygulaması. Modeller <c>BookImport:SurveyModel</c> (varsayılan Haiku),
/// <c>BookImport:AnswerKeyModel</c> (anahtarın iki okuması, varsayılan Haiku) ve <c>BookImport:AnswerKeyTieBreakModel</c> (okumalar
/// çelişince hakem, varsayılan Sonnet; #1122 öncesi iki okuma da Sonnet'ti); hepsi <c>Anthropic:Models</c> listesinde olmalı (fiyat oradan).
/// Sistem mesajı, şemalar ya da görsel boyutları değişince <see cref="SchemaRevision"/> artırılır (kurulum özetine yazılır).
/// </summary>
public sealed class ClaudeBookSetupAi : IBookSetupAi, IDisposable
{
    /// <summary>1: ilk sürüm (#1021). 2: test başlığı olmayan bölümlü kitaplar ve test numarasız anahtarlar (#1122). 5: "AI ile eşle" (sahipsiz anahtar satırı → anahtarsız test). 7: etkinlik sayfası türü (#1134). 8: ünite sayfa altından da okunur, şıklı soru olan sayfa test, etkinlik sayfasında test no, deneme sınavları (exam). 9: kurulum onarımı (#1421).</summary>
    public const int SchemaRevision = 10; // #1431: printed-mark check

    public const string DefaultSurveyModel = "claude-haiku-5-5";
    public const string DefaultAnswerKeyModel = "claude-haiku-5-5";
    public const string DefaultAnswerKeyTieBreakModel = "claude-sonnet-5-5";

    // Tarama görseli küçük tutulur: başlık, sayfa no ve soru numaraları okunur; ayrıntı gerekmez.
    private const int SurveyImageEdge = 1000;
    private const int KeyImageEdge = 1568;
    // Döşemeler sayfanın üst ve alt %55'i: ortadaki satır iki döşemede de görünür (planlayıcı birleştirir).
    private const double TileShare = 0.55;
    private const int SurveyOutputTokensPerPage = 400;
    // #1196: uzun içindekiler sayfası (yüzlerce satır) sayfa başı bütçeyi aşar; kesik tarama bu sınırla bir kez yeniden sorulur.
    internal const int SurveyRetryMaxOutputTokens = 16000;
    private const int KeyMaxOutputTokens = 16000;
    private const int MapMaxOutputTokens = 2000;

    private const string SurveySystemPrompt =
        "You catalogue the pages of scanned Turkish school question banks (soru bankası) so that the book can be imported. " +
        "Report only what is printed on each page; never guess values that are not visible.";

    private const string SurveyInstruction =
        "Each image above is one page; the text before it gives its file page number. For every page return: " +
        "kind (cover, toc, test, activity, answerKey, selfAssessment or other); printedPage, the page number printed on the page " +
        "(null if none); for test and activity pages the test header if this page shows one: unit (the section number such as " +
        "\"1. Bölüm\" or \"1. Ünite\", in the header or in the page footer), testNo (\"Test 01\" → 1), title (the topic name next to the test number) and " +
        "minutes (\"16 dk.\" → 16); maxQuestionNumber, the highest question number printed on the page. Some books name " +
        "each test by a section label and a number instead of \"Test 01\" (\"Kavramları Kavra 01\", \"Öğrendiğini Kanıtla 02\", " +
        "\"Becerini Sergile 01\"): then series is that label, testNo the number, unit null and title the topic line of the header; " +
        "series is null for \"Test 01\" headers. A page whose exercises are not multiple choice but are completed on the page " +
        "(matching, fill in the blanks, true/false or tick tables, sorting into groups, marking words in a text, puzzles) is kind " +
        "activity, but a page with at least one multiple choice question (lettered choices A–D, even under a puzzle or table) is " +
        "kind test; a page with only free-writing questions (no lettered choices A–D) is kind other, even under such a label. " +
        "Exam sections are headed by an exam name instead of a test number (\"1. Sınav\", \"Ara Deneme Sınavı\", \"Deneme 2\"): " +
        "their question pages are kind test with exam the exam number, testNo and series null and title the exam name; exam is " +
        "null on every other page. " +
        "A test page " +
        "without its own header still has kind test. Some books (e.g. LGS workbooks) have no test headers at all: the question " +
        "pages of a unit or of an exam section are kind test with unit and testNo null, and the title page of a unit or " +
        "section (\"1. Ünite\", an exam year cover) is kind cover. answerKey is the answer key table (\"Cevap Anahtarı\"); " +
        "selfAssessment is a scoring or self-evaluation page; toc is the table of contents (\"İçindekiler\"). For toc " +
        "pages also list the rows in tocRows: unit number, title and printed start page.";

    // #1431: image edge for the printed-mark check; a faint watermark and a small coloured answer box need more pixels than the
    // survey.
    private const int MarksImageEdge = 1400;
    private const int MarksOutputTokensPerPage = 80;

    private const string MarksSystemPrompt =
        "You inspect pages of scanned Turkish school question banks before import. Report only what is visible.";

    private const string MarksInstruction =
        "Each image above is one page; the text before it gives its file page number. For every page answer two questions. " +
        "watermark: is a watermark printed over the page content — a large faint logo, stamp or text (publisher name, " +
        "\"örnektir\", \"deneme\", a web address) repeated or spread across the page, usually light grey or pale colour, " +
        "behind the questions? A logo or name only in the header, footer or margin is not a watermark. " +
        "answerMarks: is the correct answer of the questions printed on the page — an option letter painted, boxed or circled " +
        "in colour (often pink, red, green or blue) in at least one question, unlike the other options? Plain option letters, " +
        "coloured option letters used for every option alike, and a separate answer key table are not answer marks.";

    private const string KeySystemPrompt =
        "You transcribe answer key tables (Cevap Anahtarı) of Turkish school question banks exactly as printed. " +
        "Every answer is one letter A, B, C, D or E. Never infer or complete an answer that is not printed; " +
        "use \"?\" for a cell you cannot read.";

    private const string KeyInstruction =
        "Transcribe every row of the answer key table(s). A row belongs to one test (\"Test 01\" → testNo 1) inside a " +
        "section heading such as \"1. Bölüm\" or \"1. Ünite\" (unit 1). Use unit 0 when no section heading is printed above the " +
        "row in this image (the key has no sections, or the section continues from the previous page or from above the image); " +
        "never guess the section. " +
        "Cells look like \"3. B\": number 3, answer B. Skip empty cells. Rows cut off at the image edge are skipped. " +
        "Keys without test numbers: a block per unit (\"1. Ünite\" beside it) is one row with that unit and testNo 1; " +
        "a single numbered list is one row with unit 0 and testNo 1. A row labelled as an exam instead of a test (\"1. Sınav\", \"Deneme 2\") has exam the exam number and testNo 0. Keys grouped under section labels (\"Kavramları Kavra\", " +
        "\"Öğrendiğini Kanıtla\") with numbered blocks (01, 02): each block is one row with series the label, testNo the block " +
        "number and unit 1; series is null otherwise. Skip blocks whose answers are not letters (open-ended answers such as " +
        "\"40 cm\").";

    private const string MapSystemPrompt =
        "You match the units of a Turkish school question bank to curriculum topics. Answer only with ids from the list.";

    private const string MatchSystemPrompt =
        "You match the answer key rows of a Turkish school question bank to its tests. The key labels a row by unit and test " +
        "number (or section label and number) as printed in the key; the test pages may number tests differently (through the " +
        "whole book, or per unit). Use the order of the tests, their numbers, titles and question counts. Answer only with " +
        "labels from the list; leave a test unmatched (null) when no row clearly belongs to it. Use every label at most once.";
    private const int MatchMaxOutputTokens = 4000;

    private const string FindSystemPrompt =
        "You find one test's row in the answer key (Cevap Anahtarı) pages of a Turkish school question bank and transcribe it " +
        "exactly as printed. Every answer is one letter A, B, C, D or E; use \"?\" for a cell you cannot read. Never infer an " +
        "answer that is not printed. If you are not sure which row belongs to the test, answer found=false.";

    private const string RepairSystemPrompt =
        "You repair the import plan of a scanned Turkish school question bank. The plan was built from a quick per-page survey " +
        "and an answer key read separately; it has problems: tests without a key, a key whose answer count differs from the " +
        "questions seen on the test's pages, or key rows that matched no test. Typical causes: a test's last page surveyed as a " +
        "separate test, test pages surveyed as answer key pages, or tests numbered differently from the key. A test's questions " +
        "are numbered from 1 and continue across its pages; a key row fits a test when its answer count equals the test's " +
        "highest question number. Use only the given facts and images; when unsure keep the current test unchanged.";

    private const string RepairInstruction =
        "Give the corrected list of all tests (not the activity sections) in book order. For each: fileFrom, fileTo, unit, " +
        "testNo, title, exam (true for exam / deneme sections), key (a key label from the plan or the unmatched rows, or null) " +
        "and questions (the test's question count). Keep tests without problems exactly as they are (same pages and key label). " +
        "Every page of a current test must stay in some test; never use a key label twice.";

    private const int RepairMaxOutputTokens = 16000;

    private readonly IChatClient? _chat;
    private readonly LabelingAiOptions _options;
    private readonly ILogger<ClaudeBookSetupAi> _logger;
    private readonly string _surveyModelId;
    private readonly string _keyModelId;
    private readonly string _tieBreakModelId;

    public ClaudeBookSetupAi(IOptions<LabelingAiOptions> options, IConfiguration configuration, ILoggerFactory loggerFactory)
        : this(null, options, configuration, loggerFactory)
    {
    }

    /// <summary>Test dikişi: ağa çıkmayan sahte <see cref="IChatClient"/> ile (DI yalnız public kurucuyu görür).</summary>
    internal ClaudeBookSetupAi(IChatClient? chat, IOptions<LabelingAiOptions> options, IConfiguration configuration,
        ILoggerFactory loggerFactory)
    {
        _options = options.Value;
        _logger = loggerFactory.CreateLogger<ClaudeBookSetupAi>();
        _chat = chat ?? LabelingClaude.CreateClient(_options, loggerFactory);
        _surveyModelId = configuration["BookImport:SurveyModel"] is { Length: > 0 } survey ? survey : DefaultSurveyModel;
        _keyModelId = configuration["BookImport:AnswerKeyModel"] is { Length: > 0 } key ? key : DefaultAnswerKeyModel;
        _tieBreakModelId = configuration["BookImport:AnswerKeyTieBreakModel"] is { Length: > 0 } tie ? tie : DefaultAnswerKeyTieBreakModel;
    }

    public bool IsConfigured => _chat is not null;

    public async Task<SurveyResult> SurveyAsync(IReadOnlyList<BookPageImage> pages, BookSetupCost cost, CancellationToken ct)
    {
        var batch = await SurveyBatchAsync(pages, cost, ct);

        var asked = pages.Select(p => p.FilePage).ToHashSet();
        var surveyed = (batch.Pages ?? [])
            .Where(p => p is not null && asked.Contains(p.FilePage))
            .GroupBy(p => p.FilePage)
            .Select(g => g.First())
            .Select(p => new SurveyedPage(p.FilePage, ParseKind(p.Kind), Positive(p.PrintedPage), Positive(p.Unit), Positive(p.TestNo),
                p.Title, Positive(p.Minutes), Positive(p.MaxQuestionNumber), Series(p.Series), Positive(p.Exam)))
            .ToList();
        var toc = (batch.TocRows ?? [])
            .Where(r => r is not null && !string.IsNullOrWhiteSpace(r.Title))
            .Select(r => new SurveyedTocRow(Positive(r.Unit), r.Title.Trim(), Positive(r.PrintedPage)))
            .ToList();
        return new SurveyResult(surveyed, toc);
    }

    /// <summary>
    /// One survey call; a truncated answer is asked again with <see cref="SurveyRetryMaxOutputTokens"/>. Issue #1354: when that
    /// is cut too (a dense page set), the pages are surveyed in two halves and merged; a single page still cut fails the job.
    /// </summary>
    private async Task<SurveyBatch> SurveyBatchAsync(IReadOnlyList<BookPageImage> pages, BookSetupCost cost, CancellationToken ct)
    {
        var content = new List<AIContent>();
        foreach (var page in pages)
        {
            content.Add(new TextContent($"File page {page.FilePage}:"));
            content.Add(new DataContent(Encode(page.Image, SurveyImageEdge, null), "image/jpeg"));
        }

        content.Add(new TextContent(SurveyInstruction));
        var model = Model(cost.Model ?? _surveyModelId);
        try
        {
            return await AskAsync<SurveyBatch>(model, SurveyOutputTokensPerPage * pages.Count + 1000, SurveySystemPrompt, content,
                cost, ct, retryTruncated: true);
        }
        catch (LabelingAiException ex) when (ex.Truncated)
        {
            _logger.LogInformation("[BookSetup] Survey of {Count} pages was truncated; retrying with {Tokens} output tokens",
                pages.Count, SurveyRetryMaxOutputTokens);
        }

        try
        {
            return await AskAsync<SurveyBatch>(model, SurveyRetryMaxOutputTokens, SurveySystemPrompt, content, cost, ct,
                retryTruncated: pages.Count > 1);
        }
        catch (LabelingAiException ex) when (ex.Truncated && pages.Count > 1)
        {
            var half = pages.Count / 2;
            _logger.LogInformation("[BookSetup] Survey of {Count} pages was truncated again; surveying {First} + {Second} pages",
                pages.Count, half, pages.Count - half);
            var first = await SurveyBatchAsync(pages.Take(half).ToList(), cost, ct);
            var second = await SurveyBatchAsync(pages.Skip(half).ToList(), cost, ct);
            return new SurveyBatch([.. first.Pages ?? [], .. second.Pages ?? []], [.. first.TocRows ?? [], .. second.TocRows ?? []]);
        }
    }

    public async Task<IReadOnlyList<AnswerKeyRow>> ReadAnswerKeyAsync(BookPageImage page, bool tiled, bool strong, BookSetupCost cost,
        CancellationToken ct)
    {
        var model = Model(cost.Model ?? (strong ? _tieBreakModelId : _keyModelId));
        var regions = tiled ? new[] { (Top: 0d, Share: TileShare), (Top: 1 - TileShare, Share: TileShare) } : [(0d, 1d)];
        var rows = new List<AnswerKeyRow>();
        foreach (var (top, share) in regions)
        {
            var content = new List<AIContent>
            {
                new DataContent(Encode(page.Image, KeyImageEdge, (top, share)), "image/jpeg"),
                new TextContent(KeyInstruction),
            };
            // #1354: a cut answer key read leaves this read empty (the other read / the strong model / review covers it)
            // instead of failing the whole setup.
            KeyTable table;
            try
            {
                table = await AskAsync<KeyTable>(model, KeyMaxOutputTokens, KeySystemPrompt, content, cost, ct, retryTruncated: true);
            }
            catch (LabelingAiException ex) when (ex.Truncated)
            {
                _logger.LogWarning("[BookSetup] Answer key read of file page {Page} was truncated; read left empty", page.FilePage);
                continue;
            }
            rows.AddRange((table.Rows ?? []).Where(r => r is not null).Select(ToRow));
        }

        return rows;
    }

    public async Task<IReadOnlyDictionary<int, int?>> MapUnitsAsync(
        IReadOnlyList<PlannedUnit> units, IReadOnlyList<TopicCandidate> topics, BookSetupCost cost, CancellationToken ct)
    {
        var result = units.ToDictionary(u => u.Unit, _ => (int?)null);
        if (units.Count == 0 || topics.Count == 0 || units.All(u => u.Title is null))
            return result;

        var instruction =
            "Topics (id: name):\n" + string.Join("\n", topics.Select(t => $"{t.Id}: {t.Name}")) +
            "\n\nUnits (number: title):\n" + string.Join("\n", units.Where(u => u.Title is not null).Select(u => $"{u.Unit}: {u.Title}")) +
            "\n\nFor every unit give the id of the topic it mostly covers, or null when no topic fits.";
        var model = Model(cost.Model ?? _surveyModelId);
        UnitTopics mapping;
        try
        {
            (mapping, _) = await Call(() => LabelingClaude.AskTextAsync<UnitTopics>(
                _chat!, _options, _logger, model, MapMaxOutputTokens, MapSystemPrompt, instruction, ct), model, cost, ct, retryTruncated: true);
        }
        catch (LabelingAiException ex) when (ex.Truncated)
        {
            // #1354: units stay without a topic (set in review) rather than failing the setup.
            _logger.LogWarning("[BookSetup] Unit to topic mapping of {Count} units was truncated; units left without a topic", units.Count);
            return result;
        }

        var known = topics.Select(t => t.Id).ToHashSet();
        foreach (var match in mapping.Units ?? [])
        {
            if (match is not null && result.ContainsKey(match.Unit) && match.TopicId is { } id && known.Contains(id))
                result[match.Unit] = id;
        }

        return result;
    }

    public async Task<IReadOnlyDictionary<int, string>> MatchKeysAsync(
        IReadOnlyList<KeyMatchTest> tests, IReadOnlyList<KeyMatchRow> rows, BookSetupCost cost, CancellationToken ct)
    {
        if (tests.Count == 0 || rows.Count == 0)
            return new Dictionary<int, string>();

        var instruction =
            "Tests without an answer key (order: unit-test, title, file pages, questions seen):\n" +
            string.Join("\n", tests.Select(t =>
                $"{t.Order}: {t.Unit}-{t.TestNo:D2}, {t.Title ?? "-"}, pages {t.FileFrom}-{t.FileTo}, {t.ExpectedQuestions?.ToString() ?? "?"} questions")) +
            "\n\nAnswer key rows that matched no test (label: answers, key page):\n" +
            string.Join("\n", rows.Select(r => $"{r.Label}: {r.Answers} answers, page {r.KeyPage?.ToString() ?? "?"}")) +
            "\n\nFor every test give the label of its key row, or null.";
        var model = Model(cost.Model ?? _surveyModelId);
        KeyMatches matches;
        try
        {
            (matches, _) = await Call(() => LabelingClaude.AskTextAsync<KeyMatches>(
                _chat!, _options, _logger, model, MatchMaxOutputTokens, MatchSystemPrompt, instruction, ct), model, cost, ct, retryTruncated: true);
        }
        catch (LabelingAiException ex) when (ex.Truncated)
        {
            _logger.LogWarning("[BookSetup] Key matching of {Tests} tests was truncated; no matches", tests.Count);
            return new Dictionary<int, string>();
        }

        var orders = tests.Select(t => t.Order).ToHashSet();
        var labels = rows.Select(r => r.Label).ToHashSet();
        var result = new Dictionary<int, string>();
        foreach (var match in matches.Matches ?? [])
        {
            if (match is { Label: { } label } && orders.Contains(match.Order) && labels.Contains(label))
                result.TryAdd(match.Order, label);
        }

        return result;
    }

    public async Task<string?> FindKeyAsync(IReadOnlyList<BookPageImage> keyPages, KeyMatchTest test,
        IReadOnlyList<KeyMatchTest> neighbours, bool tiled, bool strong, BookSetupCost cost, CancellationToken ct)
    {
        if (keyPages.Count == 0)
            return null;

        var content = new List<AIContent>();
        foreach (var page in keyPages)
        {
            if (!tiled)
            {
                content.Add(new TextContent($"Answer key, file page {page.FilePage}:"));
                content.Add(new DataContent(Encode(page.Image, KeyImageEdge, null), "image/jpeg"));
                continue;
            }

            content.Add(new TextContent($"Answer key, file page {page.FilePage}, top part:"));
            content.Add(new DataContent(Encode(page.Image, KeyImageEdge, (0d, TileShare)), "image/jpeg"));
            content.Add(new TextContent($"Answer key, file page {page.FilePage}, bottom part (overlaps the top part):"));
            content.Add(new DataContent(Encode(page.Image, KeyImageEdge, (1 - TileShare, TileShare)), "image/jpeg"));
        }

        static string Describe(KeyMatchTest t) =>
            $"#{t.Order} \"Test {t.TestNo}\" ({t.Title ?? "no title"}), pages {t.FileFrom}-{t.FileTo}, {t.ExpectedQuestions?.ToString() ?? "unknown"} questions";
        content.Add(new TextContent(
            "The book's tests in order (the test pages may number them through the whole book while the key groups them by unit " +
            "or section):\n" + string.Join("\n", neighbours.Select(Describe)) +
            $"\n\nFind the key row of test {Describe(test)} and give its answers in question order."));
        var model = Model(cost.Model ?? (strong ? _tieBreakModelId : _keyModelId));
        FoundKey found;
        try
        {
            found = await AskAsync<FoundKey>(model, KeyMaxOutputTokens, FindSystemPrompt, content, cost, ct, retryTruncated: true);
        }
        catch (LabelingAiException ex) when (ex.Truncated)
        {
            _logger.LogWarning("[BookSetup] Finding the key of test #{Order} was truncated; not found", test.Order);
            return null;
        }
        return found is { Found: true, Answers: { Length: > 0 } answers } ? answers.Trim().ToUpperInvariant() : null;
    }

    public async Task<IReadOnlyList<RepairedTest>> RepairSetupAsync(string brief, IReadOnlyList<BookPageImage> pages,
        BookSetupCost cost, CancellationToken ct)
    {
        var content = new List<AIContent> { new TextContent(brief) };
        foreach (var page in pages)
        {
            content.Add(new TextContent($"File page {page.FilePage}:"));
            content.Add(new DataContent(Encode(page.Image, SurveyImageEdge, null), "image/jpeg"));
        }

        content.Add(new TextContent(RepairInstruction));
        var model = Model(cost.Model ?? _tieBreakModelId);
        RepairPlan plan;
        try
        {
            plan = await AskAsync<RepairPlan>(model, RepairMaxOutputTokens, RepairSystemPrompt, content, cost, ct, retryTruncated: true);
        }
        catch (LabelingAiException ex) when (ex.Truncated)
        {
            _logger.LogWarning("[BookSetup] Setup repair was truncated; no proposal");
            return [];
        }

        return (plan.Tests ?? [])
            .Where(t => t is not null)
            .Select(t => new RepairedTest(t.FileFrom, t.FileTo, t.Unit, t.TestNo, t.Title, t.Exam, string.IsNullOrWhiteSpace(t.Key) ? null : t.Key.Trim(),
                Positive(t.Questions)))
            .ToList();
    }

    public async Task<IReadOnlyList<PrintedMarksPage>> DetectPrintedMarksAsync(IReadOnlyList<BookPageImage> pages,
        BookSetupCost cost, CancellationToken ct)
    {
        if (pages.Count == 0)
            return [];
        var content = new List<AIContent>();
        foreach (var page in pages)
        {
            content.Add(new TextContent($"File page {page.FilePage}:"));
            content.Add(new DataContent(Encode(page.Image, MarksImageEdge, null), "image/jpeg"));
        }

        content.Add(new TextContent(MarksInstruction));
        var model = Model(_surveyModelId);
        var batch = await AskAsync<MarksBatch>(model, MarksOutputTokensPerPage * pages.Count + 500, MarksSystemPrompt, content, cost,
            ct, retryTruncated: true);
        var asked = pages.Select(p => p.FilePage).ToHashSet();
        return (batch.Pages ?? [])
            .Where(p => p is not null && asked.Contains(p.FilePage))
            .GroupBy(p => p.FilePage)
            .Select(g => new PrintedMarksPage(g.Key, g.First().Watermark, g.First().AnswerMarks))
            .OrderBy(p => p.FilePage)
            .ToList();
    }

    public void Dispose() => _chat?.Dispose();

    private async Task<T> AskAsync<T>(LabelingAiModelOption model, int maxOutputTokens, string system, List<AIContent> content,
        BookSetupCost cost, CancellationToken ct, bool retryTruncated = false)
    {
        var (result, _) = await Call(() => LabelingClaude.AskContentAsync<T>(
            _chat!, _options, _logger, model, maxOutputTokens, system, content, ct), model, cost, ct, retryTruncated);
        return result;
    }

    private async Task<(T Result, LabelingAiUsage Usage)> Call<T>(
        Func<Task<(T, LabelingAiUsage)>> call, LabelingAiModelOption model, BookSetupCost cost, CancellationToken ct,
        bool retryTruncated = false)
    {
        if (_chat is null)
            throw new BookImportFailure("Claude is not configured (Anthropic:ApiKey is empty).");
        await cost.EnsureAsync(ct);
        try
        {
            var (result, usage) = await call();
            cost.Add(model, usage);
            return (result, usage);
        }
        catch (LabelingAiException ex)
        {
            if (ex.Usage is { } usage)
                cost.Add(model, usage);
            // Kesik yanıtı çağıran geniş sınırla yeniden sorar; ödenen token yukarıda sayıldı.
            if (retryTruncated && ex.Truncated)
                throw;
            // Hız sınırı / aşırı yük: kurulum başarısız sayılmaz, iş bekleyip kaldığı yerden sürer.
            if (ClaudeTransient.Is(ex))
                throw new BookImportPause(BookImportPauseReason.RateLimit, ClaudeTransient.RetryAfter);
            throw new BookImportFailure($"Book setup failed: {ex.Message}");
        }
    }

    private LabelingAiModelOption Model(string id) =>
        _options.Models.FirstOrDefault(m => m.Id == id)
        ?? throw new BookImportFailure($"Model {id} is not listed in Anthropic:Models.");

    /// <summary>WebP sayfa → JPEG; isteğe bağlı dikey dilim (üstten oran, yükseklik oranı). Uzun kenar <paramref name="maxEdge"/>.</summary>
    internal static byte[] Encode(byte[] image, int maxEdge, (double Top, double Share)? slice)
    {
        using var bitmap = SkiaImaging.DecodeOriented(image, out _);
        var top = slice is { } s ? (int)Math.Round(bitmap.Height * s.Top) : 0;
        var height = slice is { } t ? Math.Min(bitmap.Height - top, (int)Math.Round(bitmap.Height * t.Share)) : bitmap.Height;
        var rect = SKRectI.Create(0, top, bitmap.Width, height);
        var scale = Math.Max(rect.Width, rect.Height) > maxEdge ? (double)Math.Max(rect.Width, rect.Height) / maxEdge : 1d;
        using var resized = SkiaImaging.CropResize(bitmap, rect,
            Math.Max(1, (int)Math.Round(rect.Width / scale)), Math.Max(1, (int)Math.Round(rect.Height / scale)));
        return SkiaImaging.Encode(resized, SKEncodedImageFormat.Jpeg, 85);
    }

    internal static BookPageKind ParseKind(string? kind) => kind?.Trim().ToLowerInvariant() switch
    {
        "cover" => BookPageKind.Cover,
        "toc" => BookPageKind.Toc,
        "test" => BookPageKind.Test,
        "activity" => BookPageKind.Activity,
        "answerkey" => BookPageKind.AnswerKey,
        "selfassessment" => BookPageKind.SelfAssessment,
        _ => BookPageKind.Other,
    };

    private static AnswerKeyRow ToRow(KeyTableRow row)
    {
        var answers = new Dictionary<int, char>();
        foreach (var cell in row.Answers ?? [])
        {
            if (cell is null || cell.Number is < 1 or > BookSetupPlanner.MaxQuestionsPerTest)
                continue;
            var letter = cell.Answer?.Trim().ToUpperInvariant() is { Length: 1 } s && s[0] is >= 'A' and <= 'E' ? s[0] : '?';
            answers.TryAdd(cell.Number, letter);
        }

        // #1167: ünite 0 = görüntüde üstünde ünite başlığı yok; kurulum önceki satırın ünitesinden devam ettirir.
        // Deneme satırı ("1. Sınav") test değildir: ünite / test no taşımaz, planlayıcı deneme numarasıyla eşler.
        if (Positive(row.Exam) is { } exam)
            return new AnswerKeyRow(0, 0, answers, ExamNo: exam);
        return new AnswerKeyRow(row.Unit is > 0 ? row.Unit : 0, row.TestNo, answers, Series: Series(row.Series));
    }

    private static int? Positive(int? value) => value is > 0 ? value : null;

    private static string? Series(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    internal sealed record SurveyBatch(
        [property: Description("One entry per page image, in the given order.")] List<SurveyPage> Pages,
        [property: Description("Table of contents rows from toc pages; empty when no toc page was given.")] List<TocRow> TocRows);

    internal sealed record SurveyPage(
        [property: Description("The file page number written before the image.")] int FilePage,
        [property: Description("One of: cover, toc, test, activity, answerKey, selfAssessment, other.")] string Kind,
        [property: Description("Page number printed on the page; null when none is printed.")] int? PrintedPage,
        [property: Description("Unit/section number from the test header on this page; null when the page has no test header.")] int? Unit,
        [property: Description("Test number from the test header on this page; null when the page has no test header.")] int? TestNo,
        [property: Description("Test title from the header; null when none.")] string? Title,
        [property: Description("Suggested minutes from the header; null when none.")] int? Minutes,
        [property: Description("Highest question number printed on this page; null when the page has no questions.")] int? MaxQuestionNumber,
        [property: Description("Section label naming the test instead of \"Test\" (\"Kavramları Kavra\"); null when none.")] string? Series,
        [property: Description("Exam number from an exam header (\"1. Sınav\" → 1); null when the page is not an exam page.")] int? Exam = null);

    internal sealed record TocRow(
        [property: Description("Unit/section number; null when the row has none.")] int? Unit,
        string Title,
        [property: Description("Printed start page; null when none.")] int? PrintedPage);

    internal sealed record MarksBatch([property: Description("One entry per page image, in the given order.")] List<MarksPage> Pages);

    internal sealed record MarksPage(
        [property: Description("The file page number written before the image.")] int FilePage,
        [property: Description("True when a watermark is printed over the page content.")] bool Watermark,
        [property: Description("True when the correct option of a question is painted, boxed or circled in colour.")] bool AnswerMarks);

    internal sealed record KeyTable(List<KeyTableRow> Rows);

    internal sealed record KeyTableRow(
        [property: Description("Section number from the heading above the row in this image; 0 when none is printed above it.")] int Unit,
        int TestNo, List<KeyCell> Answers,
        [property: Description("Section label the row is listed under (\"Kavramları Kavra\"); null when none.")] string? Series,
        [property: Description("Exam number when the row is labelled as an exam (\"1. Sınav\" → 1); null for test rows.")] int? Exam = null);

    internal sealed record KeyCell(int Number, [property: Description("A, B, C, D, E or ? when unreadable.")] string Answer);

    internal sealed record UnitTopics(List<UnitTopic> Units);

    internal sealed record KeyMatches(List<KeyMatch> Matches);

    internal sealed record RepairPlan([property: Description("All tests except activity sections, in book order.")] List<RepairTestRow> Tests);

    internal sealed record RepairTestRow(
        int FileFrom, int FileTo, int Unit, int TestNo, string? Title,
        [property: Description("True for an exam (deneme) section.")] bool Exam,
        [property: Description("Key label from the plan (\"K12\") or the unmatched rows (\"1-09\", \"S03\"); null when none fits.")] string? Key,
        [property: Description("The test's question count.")] int? Questions);

    internal sealed record FoundKey(
        bool Found,
        [property: Description("Answers in question order, one letter per question (A-E, ? unreadable), e.g. \"ABDC\".")] string? Answers);

    internal sealed record KeyMatch(int Order, [property: Description("Key row label from the list, or null.")] string? Label);

    internal sealed record UnitTopic(int Unit, [property: Description("Topic id from the list, or null.")] int? TopicId);
}
