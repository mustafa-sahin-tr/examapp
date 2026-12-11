using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ExamApp.Api.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ExamApp.Api.Services.BookImport;

/// <summary>Issue #1021: <see cref="BookImportJob.SetupJson"/> içeriği (test satırları ayrı tabloda).</summary>
public sealed class BookSetupSummary
{
    public int SchemaRevision { get; set; }
    public int? Offset { get; set; }
    public List<BookSetupRange> AnswerKeyRanges { get; set; } = new();
    public List<int> SelfAssessmentPages { get; set; } = new();
    public List<BookSetupUnit> Units { get; set; } = new();

    /// <summary>Anahtarda olup kitapta testi bulunamayan satırlar ("2-07").</summary>
    public List<string> OrphanKeys { get; set; } = new();

    /// <summary>Sahipsiz satırların cevapları ("AI ile eşle" önerisi için); eski kurulumlarda boş.</summary>
    public List<OrphanKey> OrphanRows { get; set; } = new();

    public bool NoAnswerKey { get; set; }

    /// <summary>#1219: QR'ı olan sayfalar ve bağlantıları (sayfa sırasıyla); testin bağlantısı sayfa aralığındaki ilk QR.</summary>
    public List<BookSetupQr> QrLinks { get; set; } = new();

    /// <summary>Testin sayfa aralığındaki ilk QR bağlantısı; yoksa null.</summary>
    public string? QrLinkFor(int? fileFrom, int? fileTo) =>
        fileFrom is { } from && fileTo is { } to
            ? QrLinks.Where(q => q.FilePage >= from && q.FilePage <= to).OrderBy(q => q.FilePage).Select(q => q.Url).FirstOrDefault()
            : null;

    /// <summary>#1219: "QR'dan al" arka plan okuması (son başlatılan); hiç başlatılmadıysa null.</summary>
    public BookSetupQrRun? QrRun { get; set; }

    /// <summary>#1431: Claude's watermark / printed answer mark check; null when not run (older setups, failed call).</summary>
    public BookSetupPrintedMarks? PrintedMarks { get; set; }

    /// <summary>#1421: the AI repair step's result; null when the plan had no problems (or the setup predates it).</summary>
    public BookSetupRepairNote? Repair { get; set; }

    public long InputTokens { get; set; }
    public long OutputTokens { get; set; }

    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public string Serialize() => JsonSerializer.Serialize(this, Json);

    public static BookSetupSummary? Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
            return null;
        try
        {
            return JsonSerializer.Deserialize<BookSetupSummary>(json, Json);
        }
        catch (JsonException)
        {
            return null;
        }
    }
}

public sealed record BookSetupRange(int FileFrom, int FileTo);

public sealed record BookSetupQr(int FilePage, string Url);

/// <summary>#1219: "QR'dan al" okumasının ilerlemesi; <see cref="Orders"/> sırayla okunur, <see cref="Done"/> okunanların sayısı.</summary>
public sealed class BookSetupQrRun
{
    public List<int> Orders { get; set; } = new();
    public int Done { get; set; }

    /// <summary>Çözüm sayfası / ses alınamayan test sayısı.</summary>
    public int Failed { get; set; }

    public bool Finished { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

public sealed record BookSetupUnit(int Unit, string? Title, int FileFrom, int FileTo, int? TopicId);

/// <summary>
/// Issue #1021: kurulum aşaması — sayfa görsellerini toplu tarar, cevap anahtarı sayfalarını iki kez (tam sayfa + döşemeli)
/// okur, <see cref="BookSetupPlanner"/> ile test listesini çıkarır, üniteleri konulara eşler ve sonucu işe yazar. Kesilirse
/// (bütçe duraklaması dahil, #1024) baştan çalışır (tarama ucuz). Maliyet başarısızlıkta da işe yazılır.
/// </summary>
internal sealed class BookSetupStage(
    AppDbContext db, IMinIoService minio, IBookSetupAi ai, BookImportBudget budget, int surveyBatchSize, ILogger logger)
{
    public async Task RunAsync(BookImportJob job, CancellationToken ct = default)
    {
        if (!ai.IsConfigured)
            throw new BookImportFailure("Claude is not configured (Anthropic:ApiKey is empty).");

        var pages = await db.BookImportPages.AsNoTracking().Where(p => p.JobId == job.Id).OrderBy(p => p.FilePage)
            .Select(p => new { p.FilePage, p.ImageUrl }).ToListAsync(ct);
        if (pages.Count == 0)
            throw new BookImportFailure("The book has no page images.");

        budget.Stage = BookImportStage.Setup;
        budget.TestId = null;
        var cost = new BookSetupCost { Budget = budget, Model = job.SetupModel };
        try
        {
            var batches = pages.Chunk(surveyBatchSize).ToList();
            job.StageTotal = batches.Count;
            job.StageProcessed = 0;
            await db.SaveChangesAsync(ct);

            var surveyed = new List<SurveyedPage>();
            var toc = new List<SurveyedTocRow>();
            var qrLinks = new List<BookSetupQr>();
            foreach (var batch in batches)
            {
                var images = new List<BookPageImage>(batch.Length);
                foreach (var page in batch)
                {
                    var image = await LoadAsync(page.FilePage, page.ImageUrl);
                    images.Add(image);
                    // #1219: sayfadaki QR (yayıncının çözüm bağlantısı); yapay zekâ yok, maliyeti yok.
                    if (PageQrReader.Read(image.Image) is { } link)
                        qrLinks.Add(new BookSetupQr(page.FilePage, link));
                }
                var result = await ai.SurveyAsync(images, cost, ct);
                surveyed.AddRange(result.Pages);
                toc.AddRange(result.Toc);
                job.StageProcessed++;
                await db.SaveChangesAsync(ct);
            }

            var keyPages = surveyed.Where(p => p.Kind == BookPageKind.AnswerKey).Select(p => p.FilePage).Order().ToList();
            job.StageTotal += keyPages.Count * 2;
            await db.SaveChangesAsync(ct);

            var firstRead = new List<AnswerKeyRow>();
            var secondRead = new List<AnswerKeyRow>();
            var carry = 1;
            var previousPage = 0;
            foreach (var filePage in keyPages)
            {
                // #1167: başlıksız satır (sayfa ünitenin devamıyla başlıyor) önceki satırın ünitesidir; yeni anahtar aralığında 1.
                if (filePage != previousPage + 1)
                    carry = 1;
                previousPage = filePage;
                var start = carry;
                var image = await LoadAsync(filePage, pages.First(p => p.FilePage == filePage).ImageUrl);
                var whole = Tag(await ai.ReadAnswerKeyAsync(image, tiled: false, strong: false, cost, ct), filePage, start);
                carry = whole.Count > 0 ? whole[^1].Unit : start;
                job.StageProcessed++;
                await db.SaveChangesAsync(ct);
                var tiles = Tag(await ai.ReadAnswerKeyAsync(image, tiled: true, strong: false, cost, ct), filePage, start);
                job.StageProcessed++;
                await db.SaveChangesAsync(ct);

                // #1122: iki ucuz okuma uyuşursa yeter; çelişen sayfayı güçlü model okur, ucuz okuma karşılaştırma olarak kalır
                // (kalan farklar incelemede işaretlenir).
                if (SameAnswers(whole, tiles))
                {
                    firstRead.AddRange(whole);
                    secondRead.AddRange(tiles);
                    continue;
                }

                job.StageTotal++;
                var strong = Tag(await ai.ReadAnswerKeyAsync(image, tiled: false, strong: true, cost, ct), filePage, start);
                carry = strong.Count > 0 ? strong[^1].Unit : carry;
                firstRead.AddRange(strong);
                secondRead.AddRange(whole);
                job.StageProcessed++;
                await db.SaveChangesAsync(ct);
            }

            await SavePageNumbersAsync(job, surveyed, ct);
            var plan = BookSetupPlanner.Plan(surveyed, toc, firstRead, secondRead);
            // Tarama sonucu başka yerde saklanmıyor; "test yok" gibi kurulum sonuçlarının sebebi logdan okunur.
            logger.LogInformation("Book import job {JobId}: survey {Pages}; key rows {Keys}", job.Id, DescribePages(surveyed),
                DescribeKeys(firstRead));
            if (plan.Tests.Count == 0)
                throw new BookImportFailure("No tests or activity pages were found in the book.");

            BookSetupRepairNote? repair = null;
            if (BookSetupRepair.Needed(plan))
                (plan, repair) = await RepairAsync(job, plan, surveyed, firstRead.Concat(secondRead).ToList(),
                    pages.ToDictionary(p => p.FilePage, p => p.ImageUrl), cost, ct);

            var topics = await MapUnitsAsync(job, plan, cost, ct);
            // #1431: does the book need page cleaning (watermark, answers printed on the page)? Sample test pages.
            var testPages = surveyed.Where(p => p.Kind == BookPageKind.Test).Select(p => p.FilePage);
            var urls = pages.ToDictionary(p => p.FilePage, p => p.ImageUrl);
            var printedMarks = await BookPrintedMarks.CheckAsync(ai, minio,
                BookPrintedMarks.Sample(testPages).Select(p => (p, urls[p])).ToList(), cost, logger, job.Id, ct);
            await SaveAsync(job, plan, topics, qrLinks, repair, printedMarks, cost, ct);
            logger.LogInformation(
                "Book import job {JobId}: setup found {Tests} tests, {KeyPages} key pages; cost ${Cost:F4} ({Input} in / {Output} out tokens)",
                job.Id, plan.Tests.Count, keyPages.Count, cost.Usd, cost.InputTokens, cost.OutputTokens);
        }
        finally
        {
            // Maliyet çağrı başına işe yazıldı (BookImportBudget.Record); kalan satırlar ve bütçe sayaçları yazılır.
            await budget.FlushAsync();
            await db.SaveChangesAsync(CancellationToken.None);
        }
    }

    /// <summary>
    /// #1421: the strong model proposes a corrected test list for a plan with problems; the proposal is used only when
    /// <see cref="BookSetupRepair.Apply"/> accepts it. A failed call (other than a pause) keeps the plan.
    /// </summary>
    private async Task<(BookSetupPlan Plan, BookSetupRepairNote Note)> RepairAsync(BookImportJob job, BookSetupPlan plan,
        IReadOnlyList<SurveyedPage> surveyed, IReadOnlyList<AnswerKeyRow> keyRows, IReadOnlyDictionary<int, string> images,
        BookSetupCost cost, CancellationToken ct)
    {
        var before = BookSetupRepair.Problems(plan);
        var (usd, input, output) = (cost.Usd, cost.InputTokens, cost.OutputTokens);
        BookSetupRepairNote Note(int after, bool applied, string? reason) =>
            new(before, after, applied, reason, cost.InputTokens - input, cost.OutputTokens - output, cost.Usd - usd);
        job.StageTotal++;
        await db.SaveChangesAsync(ct);
        var doubtful = BookSetupRepair.DoubtfulPages(surveyed, keyRows).Where(images.ContainsKey).ToList();
        var pageImages = new List<BookPageImage>(doubtful.Count);
        foreach (var filePage in doubtful)
            pageImages.Add(await LoadAsync(filePage, images[filePage]));

        IReadOnlyList<RepairedTest> proposal;
        try
        {
            proposal = await ai.RepairSetupAsync(BookSetupRepair.Brief(plan, surveyed, doubtful), pageImages, cost, ct);
        }
        catch (BookImportFailure ex)
        {
            logger.LogWarning("Book import job {JobId}: setup repair failed, plan kept: {Error}", job.Id, ex.Message);
            return (plan, Note(before, false, "repair call failed"));
        }
        finally
        {
            job.StageProcessed++;
            await db.SaveChangesAsync(ct);
        }

        var repaired = BookSetupRepair.Apply(plan, surveyed, proposal, doubtful, out var reason);
        var note = repaired is null ? Note(before, false, reason) : Note(BookSetupRepair.Problems(repaired), true, null);
        logger.LogInformation("Book import job {JobId}: setup repair {Result} ({Reason}); pages shown {Pages}; cost ${Cost:F4} ({Input} in / {Output} out tokens)",
            job.Id, repaired is null ? "rejected" : "applied", reason, string.Join(',', doubtful), note.CostUsd, note.InputTokens, note.OutputTokens);
        return (repaired ?? plan, note);
    }

    /// <summary>
    /// Taramanın kısa dökümü, sayfa sırasıyla ("10:test u1 t1 s="Kavrama" 11:test 12:other"); boş alanlar yazılmaz.
    /// </summary>
    internal static string DescribePages(IEnumerable<SurveyedPage> pages) =>
        string.Join(' ', pages.OrderBy(p => p.FilePage).Select(p =>
            $"{p.FilePage}:{p.Kind.ToString().ToLowerInvariant()}" +
            (p.Unit is { } unit ? $" u{unit}" : "") +
            (p.TestNo is { } testNo ? $" t{testNo}" : "") +
            (p.Series is { Length: > 0 } series ? $" s=\"{series}\"" : "")));

    /// <summary>Anahtar satırlarının kısa dökümü ("p223 u5 t36 s="Prova" n=7").</summary>
    internal static string DescribeKeys(IEnumerable<AnswerKeyRow> rows) =>
        string.Join(' ', rows.Select(r =>
            $"p{r.KeyPage} u{r.Unit} t{r.TestNo}" + (r.Series is { Length: > 0 } series ? $" s=\"{series}\"" : "") + $" n={r.Answers.Count}"));

    /// <summary>Satırlara okunduğu sayfayı yazar; ünitesiz satır (0) önceki satırın ünitesini alır (ilk satır için <paramref name="unit"/>).</summary>
    private static List<AnswerKeyRow> Tag(IReadOnlyList<AnswerKeyRow> rows, int filePage, int unit)
    {
        var tagged = new List<AnswerKeyRow>(rows.Count);
        foreach (var row in rows)
        {
            if (row.Unit > 0)
                unit = row.Unit;
            tagged.Add(row with { KeyPage = filePage, Unit = unit });
        }

        return tagged;
    }

    /// <summary>İki okuma aynı (bölüm adı, ünite, test, soru) hücrelerinde aynı harfi mi verdi (döşemelerde iki kez okunan satır bir sayılır).</summary>
    private static bool SameAnswers(IReadOnlyList<AnswerKeyRow> a, IReadOnlyList<AnswerKeyRow> b)
    {
        static Dictionary<(string, int, int, int), char> Cells(IReadOnlyList<AnswerKeyRow> rows)
        {
            var cells = new Dictionary<(string, int, int, int), char>();
            foreach (var row in rows)
                foreach (var (n, answer) in row.Answers)
                    cells.TryAdd((BookSetupPlanner.Fold(row.Series), row.Unit, row.TestNo, n), answer);
            return cells;
        }

        var x = Cells(a);
        var y = Cells(b);
        return x.Count > 0 && x.Count == y.Count && x.All(c => y.TryGetValue(c.Key, out var other) && other == c.Value);
    }

    /// <summary>Issue #1022: sayfadaki en büyük soru no, soru aktarımının sayfa bazlı numaralaması için.</summary>
    private async Task SavePageNumbersAsync(BookImportJob job, IReadOnlyList<SurveyedPage> surveyed, CancellationToken ct)
    {
        var numbers = surveyed.GroupBy(p => p.FilePage).ToDictionary(g => g.Key, g => g.First().MaxQuestionNumber);
        var rows = await db.BookImportPages.AsTracking().Where(p => p.JobId == job.Id).ToListAsync(ct);
        foreach (var row in rows)
            row.MaxQuestionNumber = numbers.GetValueOrDefault(row.FilePage) is > 0 and <= BookSetupPlanner.MaxQuestionsPerTest and var n
                ? n
                : null;
        await db.SaveChangesAsync(ct);
    }

    private async Task<IReadOnlyDictionary<int, int?>> MapUnitsAsync(BookImportJob job, BookSetupPlan plan, BookSetupCost cost, CancellationToken ct)
    {
        if (job.SubjectId is not { } subjectId)
            return new Dictionary<int, int?>();
        var topics = await db.Topics.AsNoTracking()
            .Where(t => t.SubjectId == subjectId && t.GradeId == job.GradeId)
            .OrderBy(t => t.Id)
            .Select(t => new TopicCandidate(t.Id, t.Name))
            .ToListAsync(ct);
        return await ai.MapUnitsAsync(plan.Units, topics, cost, ct);
    }

    private async Task SaveAsync(BookImportJob job, BookSetupPlan plan, IReadOnlyDictionary<int, int?> topics,
        IReadOnlyList<BookSetupQr> qrLinks, BookSetupRepairNote? repair, BookSetupPrintedMarks? printedMarks, BookSetupCost cost,
        CancellationToken ct)
    {
        // Başlıkta süre yoksa sınıf ve derse göre varsayılan süre (etkinlik bölümü süresiz kalır).
        var gradeCode = await db.Grades.AsNoTracking().Where(g => g.Id == job.GradeId).Select(g => g.Code).FirstOrDefaultAsync(ct);
        var subjectCode = job.SubjectId is { } subjectId
            ? await db.Subjects.AsNoTracking().Where(s => s.Id == subjectId).Select(s => s.Code).FirstOrDefaultAsync(ct)
            : null;

        // Yeniden çalışmada önceki kurulumun test satırları silinir (henüz soru aktarılmadı: aşama onaydan önce).
        await db.BookImportJobTests.Where(t => t.JobId == job.Id).ExecuteDeleteAsync(ct);
        db.BookImportJobTests.AddRange(plan.Tests.Select(t => new BookImportJobTest
        {
            JobId = job.Id,
            Order = t.Order,
            Unit = t.Unit,
            TestNo = t.TestNo,
            Title = t.Title,
            FileFrom = t.FileFrom,
            FileTo = t.FileTo,
            Minutes = t.Minutes ?? (t.Flags.Contains(BookSetupPlanner.FlagActivity)
                ? null
                : BookTestDurations.DefaultMinutes(gradeCode, subjectCode, t.ExpectedQuestions ?? 0)),
            ExpectedQuestions = t.ExpectedQuestions,
            AnswerKey = t.AnswerKey,
            KeyConflicts = t.KeyConflicts,
            KeyFilePage = t.KeyPage,
            KeySource = t.AnswerKey is null ? null : BookKeySources.Book,
            KeyAnswers = t.AnswerKey?.Count(c => c != '?') ?? 0,
            FlagsJson = t.Flags.Count == 0 ? null : JsonSerializer.Serialize(t.Flags),
        }));

        job.SetupJson = new BookSetupSummary
        {
            SchemaRevision = ClaudeBookSetupAi.SchemaRevision,
            Offset = plan.Offset,
            AnswerKeyRanges = plan.AnswerKeyRanges.Select(r => new BookSetupRange(r.From, r.To)).ToList(),
            SelfAssessmentPages = plan.SelfAssessmentPages.ToList(),
            Units = plan.Units.Select(u => new BookSetupUnit(u.Unit, u.Title, u.FileFrom, u.FileTo, topics.GetValueOrDefault(u.Unit))).ToList(),
            OrphanKeys = plan.OrphanKeys.ToList(),
            OrphanRows = (plan.OrphanRows ?? []).ToList(),
            NoAnswerKey = plan.NoAnswerKey,
            QrLinks = qrLinks.ToList(),
            Repair = repair,
            PrintedMarks = printedMarks,
            InputTokens = cost.InputTokens,
            OutputTokens = cost.OutputTokens,
        }.Serialize();
        job.CleaningRequired = BookPrintedMarks.StillNeeded(printedMarks, job.CleanJson);
        await db.SaveChangesAsync(ct);
    }

    private async Task<BookPageImage> LoadAsync(int filePage, string url)
    {
        await using var stream = await minio.GetFileStreamAsync(url)
                                 ?? throw new BookImportFailure($"Page {filePage} image could not be read from storage.");
        using var buffer = new MemoryStream();
        await stream.CopyToAsync(buffer);
        return new BookPageImage(filePage, buffer.ToArray());
    }
}
