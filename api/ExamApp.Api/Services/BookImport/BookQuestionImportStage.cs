using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ExamApp.Api.Data;
using ExamApp.Api.Models.Dtos.Labeling;
using ExamApp.Api.Services.Labeling;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace ExamApp.Api.Services.BookImport;

/// <summary>
/// Issue #1022: testin inceleme işareti. <c>Pages</c> dosya sayfaları; <c>Numbers</c> ilgili soru numaraları (varsa);
/// <c>Found</c> / <c>Expected</c> sayı işaretlerinde.
/// </summary>
/// <remarks>
/// <c>ByPage</c>: sayfa → o sayfadaki numaralar (numarasız işarette boş liste); ekranda uyarılar sayfaya göre gruplanır. Eski
/// kayıtlarda yok (null): ekran <c>Pages</c> / <c>Numbers</c> ile yazar. Sayı uyuşmazlığında yok (testin bütünü).
/// </remarks>
public sealed record BookImportReviewFlag(
    string Code, IReadOnlyList<int> Pages, IReadOnlyList<int>? Numbers = null, int? Found = null, int? Expected = null,
    IReadOnlyDictionary<int, IReadOnlyList<int>>? ByPage = null)
{
    /// <summary>Testte bulunan soru sayısı anahtardakinden farklı.</summary>
    public const string CountMismatch = "countMismatch";

    /// <summary>Sayfada basılı en büyük soru no'ya göre bulunamayan numaralar.</summary>
    public const string MissingNumbers = "missingNumbers";

    /// <summary>Sayfada beklenenden fazla soru kutusu.</summary>
    public const string ExtraQuestions = "extraQuestions";

    /// <summary>Şık sayısı 4 değil.</summary>
    public const string OptionCount = "optionCount";

    /// <summary>#1423: bir şık kenarı yazı satırını kesiyor ve boşluğa taşınamadı (şık görseli yazının bir kısmını kaybediyor).</summary>
    public const string OptionCut = "optionCut";

    /// <summary>Cevapsız kaydedildi (anahtar yok, anahtarda yok ya da okunamadı).</summary>
    public const string NoAnswer = "noAnswer";

    /// <summary>İkiden az şık: soru kaydedilemedi.</summary>
    public const string NotSaved = "notSaved";

    /// <summary>Sayfada tespit başarısız.</summary>
    public const string DetectionFailed = "detectionFailed";

    /// <summary>Sayfanın soruları kaydedilemedi.</summary>
    public const string SaveFailed = "saveFailed";

    /// <summary>#1235: sorunun kutusundaki basılı işaret anahtardaki harften farklı (işaret kullanıldı).</summary>
    public const string MarkMismatch = "markMismatch";

    /// <summary>#1134: etkinlik bloğunun etkileşim tipi belirlenemedi ya da desteklenmiyor; blok aktarılmadı.</summary>
    public const string ActivityUnsupported = "activityUnsupported";

    /// <summary>#1134: etkinlik bloğunun yapısı çıkarılamadı ya da çıkan taslak geçersiz; blok aktarılmadı.</summary>
    public const string ActivityInvalid = "activityInvalid";

    internal static string? Serialize(IReadOnlyCollection<BookImportReviewFlag> flags) =>
        flags.Count == 0 ? null : JsonSerializer.Serialize(flags, BookSetupSummary.Json);

    public static IReadOnlyList<BookImportReviewFlag> Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
            return [];
        try
        {
            return JsonSerializer.Deserialize<List<BookImportReviewFlag>>(json, BookSetupSummary.Json) ?? [];
        }
        catch (JsonException)
        {
            return [];
        }
    }
}

/// <summary>
/// Issue #1022: soru aktarımı — testler sırayla: sayfa başına Claude tespiti (<see cref="ILabelingService.DetectForImportAsync"/>,
/// işaretleme ekranının "Claude ile tespit"iyle aynı servis ve önbellek), okuma sırası, bölünmüş kökün birleştirilmesi,
/// şık hizalama (<see cref="BookQuestionLayout"/>), anahtardan cevap ve taslak kayıt
/// (<see cref="ILabelingBankService.SaveImportedPageAsync"/>, sayfa başına ayrı scope). Bir sayfanın ya da testin hatası diğerlerini durdurmaz; bitmiş
/// testler yeniden çalışmada atlanır, yarıda kalan test baştan alınır (kaydedilmiş sorular kırpma tekrarı olarak sayılır).
/// #1134: kitap aktarımında <c>activity</c> blokları da aktarılır — tipi desteklenen bloğun yapısı #579 çıkarımıyla
/// (<see cref="IActivityStructureService.ExtractForImportAsync"/>, aynı önbellek; maliyet işin bütçesine) çıkarılır ve çözümsüz
/// taslak etkinlik olarak kaydedilir; tipi belirlenemeyen ya da taslağı geçersiz blok aktarılmaz, sayfada işaretlenir.
/// </summary>
internal sealed class BookQuestionImportStage(
    AppDbContext db, IMinIoService minio, ILabelingService labeling, IServiceScopeFactory scopes, BookImportBudget budget,
    string detectModel, ILogger logger, IActivityStructureService? activityStructure = null, string? activityModel = null,
    IReadOnlyList<string>? recheckModels = null)
{
    internal const int ExpectedOptions = 4;

    /// <summary>Bir turda güçlü modele yeniden sorulan en fazla sayfa (maliyet sınırı).</summary>
    internal const int MaxRecheckPages = 10;


    private readonly string _activityModel = string.IsNullOrEmpty(activityModel) ? detectModel : activityModel;

    /// <summary>
    /// Bitmemiş testleri sırayla aktarır. #1346: <paramref name="sliceEnds"/> geçince sıradaki teste başlamadan durur ve false
    /// döner (kalan testler sonraki çalıştırmada); bütün testler bittiyse true.
    /// </summary>
    public async Task<bool> RunAsync(BookImportJob job, DateTime? sliceEnds = null, CancellationToken ct = default)
    {
        // #1052 / #1144: hızlı ekleme ve karışık soruların kitabı yok; kitap aktarımında kurulum onayı kitabı bağlar.
        var bookId = job.BookId;
        if (bookId is null && !job.HasLooseQuestions)
            throw new BookImportFailure("The book record is missing (setup was not confirmed).");
        if (labeling.GetAiModels().All(m => m.Id != detectModel))
            throw new BookImportFailure(labeling.GetAiModels().Count == 0
                ? "Claude is not configured (Anthropic:ApiKey is empty)."
                : $"The detection model {detectModel} is not in the allowed labeling models.");
        if (labeling.GetAiModels().All(m => m.Id != _activityModel))
            throw new BookImportFailure($"The activity model {_activityModel} is not in the allowed labeling models.");
        if (job.CreateUserId is not > 0)
            throw new BookImportFailure("The job has no owner.");

        var tests = await db.BookImportJobTests.AsTracking().Where(t => t.JobId == job.Id).OrderBy(t => t.Order).ToListAsync(ct);
        var pages = await db.BookImportPages.AsNoTracking().Where(p => p.JobId == job.Id)
            .ToDictionaryAsync(p => p.FilePage, ct);
        job.StageTotal = tests.Count;
        job.StageProcessed = tests.Count(IsFinished);
        await db.SaveChangesAsync(ct);

        var started = 0;
        foreach (var test in tests.Where(t => !IsFinished(t)))
        {
            await StopIfCancelledAsync(job, ct);
            // En az bir test ilerler (tek test dilimden uzun sürse de iş ilerlesin).
            if (started > 0 && DateTime.UtcNow >= sliceEnds)
                return false;
            started++;
            test.Status = BookImportTestStatus.Running;
            test.Error = null;
            BookImportEvents.Add(db, job, BookImportEvents.TestStarted, TestValues(test));
            await db.SaveChangesAsync(ct);
            budget.Stage = BookImportStage.Questions;
            budget.TestId = test.Id;
            try
            {
                await ImportTestAsync(job, bookId, test, pages, ct);
            }
            catch (BookImportCancelled)
            {
                // #1025: iptal edildi; yarıda kalan test bekleyen olarak kalır, kaydedilmiş taslaklar yerinde.
                test.Status = BookImportTestStatus.Pending;
                await budget.FlushAsync();
                await db.SaveChangesAsync(CancellationToken.None);
                throw;
            }
            catch (Exception ex) when (ex is not (OperationCanceledException or BookImportPause))
            {
                logger.LogError(ex, "Book import job {JobId}: test {Order} failed", job.Id, test.Order);
                test.Status = BookImportTestStatus.Failed;
                test.Error = Truncate(ex.Message);
            }
            job.StageProcessed++;
            BookImportEvents.Add(db, job, BookImportEvents.TestFinished, new
            {
                order = test.Order,
                title = test.Title,
                status = test.Status.ToString(),
                questions = test.QuestionsSaved,
                error = test.Error,
            });
            await budget.FlushAsync();
            await db.SaveChangesAsync(CancellationToken.None);
        }
        return true;
    }

    private static object TestValues(BookImportJobTest test) =>
        new { order = test.Order, title = test.Title, fileFrom = test.FileFrom, fileTo = test.FileTo };

    /// <summary>Yeniden çalıştırmada atlanan testler; incelemede onaylanan / silinen testler de (#1025 hatalı testi yeniden dene).</summary>
    internal static bool IsFinished(BookImportJobTest test) =>
        test.Status is BookImportTestStatus.Done or BookImportTestStatus.NeedsReview or BookImportTestStatus.Failed
            or BookImportTestStatus.Approved or BookImportTestStatus.Removed;

    /// <summary>Issue #1025: iş iptal edildiyse (<see cref="BookImportService.CancelAsync"/>) çalışma test / sayfa arasında durur.</summary>
    internal static async Task StopIfCancelledAsync(AppDbContext db, Guid jobId, CancellationToken ct)
    {
        if (await db.BookImportJobs.AnyAsync(j => j.Id == jobId && j.Status == BookImportJobStatus.Cancelled, ct))
            throw new BookImportCancelled();
    }

    private Task StopIfCancelledAsync(BookImportJob job, CancellationToken ct) => StopIfCancelledAsync(db, job.Id, ct);

    private async Task ImportTestAsync(
        BookImportJob job, int? bookId, BookImportJobTest test, IReadOnlyDictionary<int, BookImportPage> pages, CancellationToken ct)
    {
        if (test.FileFrom is not { } from || test.FileTo is not { } to || to < from)
            throw new BookImportFailure("The test has no pages.");

        var key = test.AnswerKey;
        var label = SourceLabel(job, test);
        var flags = new FlagSet();
        var questionIds = new List<int>();
        int saved = 0, duplicates = 0, failedPages = 0, pageCount = 0, activityCount = 0;
        // #1134: etkinlik blokları yalnız kitap aktarımında (hızlı ekleme ve karışık görseller çoktan seçmeli soru içindir).
        var importActivities = bookId is not null && !job.HasLooseQuestions;

        // Önce testin bütün sayfaları tespit edilir: numaralama testin toplamına bakar (NumberPages).
        var detected = new List<DetectedPage>();
        for (var filePage = from; filePage <= to; filePage++)
        {
            pageCount++;
            if (!pages.TryGetValue(filePage, out var page))
            {
                detected.Add(new DetectedPage(filePage, null, null, null, [], []));
                continue;
            }
            await StopIfCancelledAsync(job, ct);
            try
            {
                var imageBase64 = await LoadAsync(page);
                detected.Add(await DetectPageAsync(filePage, page, imageBase64, detectModel, importActivities, force: false, ct));
            }
            catch (Exception ex) when (ex is LabelingAiException or LabelingImportDetectException or LabelingValidationException
                                           or LabelingAiUnavailableException or BookImportFailure)
            {
                logger.LogWarning("Book import job {JobId}: detection failed on page {Page}: {Reason}", job.Id, filePage, ex.Message);
                detected.Add(new DetectedPage(filePage, page, null, null, [], []));
            }
        }

        // Sayısı tutmayan sayfalar güçlü modele bir kez daha sorulur (işaretleme ekranındaki "Tekrar AI'a sor"un otomatiği).
        if (bookId is not null && !job.HasLooseQuestions && !BookImportService.IsActivitySection(test))
            await RecheckAsync(job, detected, key?.Length, importActivities, test.RecheckRound, ct);

        var found = detected.Sum(d => d.Questions?.Count ?? 0);
        // #1052: hızlı eklemede anahtar yalnız bulunan sayı tutarsa uygulanır (sırayla eşlenir); tutmazsa sorular cevapsız kalır
        // ve sayı uyuşmazlığı işaretlenir, cevaplar incelemede girilir.
        var answers = job.HasLooseQuestions && key is not null && found != key.Length ? null : key;
        // #1134: etkinlik bölümünde sayfadaki basılı numaralar etkinliklerindir; soru numarası beklenmez ("eksik soru" yok).
        var printedNumbers = !BookImportService.IsActivitySection(test);
        // #1293: test bölümünde çoktan seçmeli sorular anahtardan azsa etkinlik blokları basılı bir soru sanılmıştır (ör. tablolu
        // soru): her biri okuma sırasında bir numara tutar, sonraki soruların numarası ve anahtar cevabı kaymaz. Sayı tutuyorsa
        // etkinlikler sorulardan ayrıdır ("E1", "E2" …).
        var slotActivities = printedNumbers && (key is null || found < key.Length);
        var numbering = NumberPages(
            detected.Select(d => (d.Page is null || !printedNumbers ? null : d.Page.MaxQuestionNumber,
                d.Questions?.Count + (slotActivities ? d.Activities.Count : 0))).ToList(),
            key?.Length);

        for (var p = 0; p < detected.Count; p++)
        {
            var (filePage, page, imageBase64, questions, passages, activityBlocks) = detected[p];
            var (start, pageMax) = numbering[p];
            if (page is null || questions is null || imageBase64 is null)
            {
                flags.Add(BookImportReviewFlag.DetectionFailed, filePage);
                if (pageMax is { } m)
                    flags.Add(BookImportReviewFlag.MissingNumbers, filePage, Enumerable.Range(start, m - start + 1));
                failedPages++;
                continue;
            }
            var (width, height) = (page.Width, page.Height);
            var (questionNumbers, slotted) = slotActivities
                ? SlotNumbers(questions, activityBlocks, start, width)
                : (Enumerable.Range(start, questions.Count).ToArray(), activityBlocks);
            activityBlocks = slotted;
            var slots = questions.Count + (slotActivities ? activityBlocks.Count : 0);

            if (pageMax is { } expectedMax)
            {
                var expected = expectedMax - start + 1;
                if (slots < expected)
                    flags.Add(BookImportReviewFlag.MissingNumbers, filePage, Enumerable.Range(start + slots, expected - slots));
                else if (slots > expected)
                    flags.Add(BookImportReviewFlag.ExtraQuestions, filePage, Enumerable.Range(expectedMax + 1, slots - expected));
            }

            var toSave = new List<LabelingBankQuestionDto>();
            var savedIndexes = new Dictionary<int, int>();
            var marks = BookMarkKeys.Parse(page.MarksJson);
            var pageInk = BookQuestionLayout.PageInkOf(imageBase64, width, height);
            for (var i = 0; i < questions.Count; i++)
            {
                var number = questionNumbers[i];
                var prepared = BookQuestionLayout.Prepare(questions[i], width, height, pageInk?.Rows, pageInk?.Counter);
                if (prepared.Options.Count != ExpectedOptions)
                    flags.Add(BookImportReviewFlag.OptionCount, filePage, [number]);
                if (prepared.OptionCut)
                    flags.Add(BookImportReviewFlag.OptionCut, filePage, [number]);
                if (prepared.Options.Count is < LabelingBankService.MinOptions or > LabelingBankService.MaxOptions)
                {
                    flags.Add(BookImportReviewFlag.NotSaved, filePage, [number]);
                    continue;
                }

                var answer = AnswerIndex(answers, number);
                // #1235: sorunun kutusundaki basılı işaret cevaptır (anahtardaki sıra kaymasını yakalar); anahtarla farkı uyarı.
                if (BookMarkKeys.AnswerIn(marks, questions[i].Box) is var marked and >= 0)
                {
                    if (answer >= 0 && answer != marked)
                        flags.Add(BookImportReviewFlag.MarkMismatch, filePage, [number]);
                    answer = marked;
                }
                if (answer >= prepared.Options.Count)
                    answer = -1;
                if (answer < 0)
                    flags.Add(BookImportReviewFlag.NoAnswer, filePage, [number]);
                savedIndexes[i] = toSave.Count;
                toSave.Add(ToBankQuestion(prepared, answer, label, number));
            }

            // #1134: sayfanın etkinlik blokları (yapısı çıkarılan, taslağı geçerli olanlar) sorularla okuma sırasında kaydedilir.
            var drafts = await ExtractActivitiesAsync(job, filePage, imageBase64, page, activityBlocks, flags, ct);
            var (ordered, activities, order) = Interleave(toSave, drafts, label, activityCount, width);
            activityCount += drafts.Count;

            if (ordered.Count == 0)
                continue;
            // Pasajların soru sıraları kaydedilecek listedeki yeni yerlerine çevrilir.
            var importPassages = ToImportPassages(passages, savedIndexes.ToDictionary(s => s.Key, s => order[s.Value]));
            try
            {
                var result = await SavePageAsync(new LabelingImportPageRequest(
                    imageBase64, bookId, filePage, job.GradeId, QuestionBankSharing.Private, ordered,
                    ResumeDrafts: true, ResumeWorksheetId: test.WorksheetId, Passages: importPassages, Activities: activities),
                    job.CreateUserId!.Value, ct);
                saved += result.Saved + result.Resumed;
                duplicates += result.DuplicateIndexes.Count;
                questionIds.AddRange(result.QuestionIds);
            }
            catch (Exception ex) when (ex is LabelingValidationException or LabelingBankSaveException && activities.Count > 0)
            {
                // Bir etkinlik taslağı toplu kaydı düşürdü: sayfanın soruları etkinliksiz kaydedilir, etkinlikler işaretlenir.
                logger.LogWarning("Book import job {JobId}: saving page {Page} with activities failed: {Reason}", job.Id, filePage, ex.Message);
                flags.Add(BookImportReviewFlag.ActivityInvalid, filePage);
                if (toSave.Count == 0)
                    continue;
                try
                {
                    var result = await SavePageAsync(new LabelingImportPageRequest(
                        imageBase64, bookId, filePage, job.GradeId, QuestionBankSharing.Private, toSave,
                        ResumeDrafts: true, ResumeWorksheetId: test.WorksheetId, Passages: ToImportPassages(passages, savedIndexes)),
                        job.CreateUserId!.Value, ct);
                    saved += result.Saved + result.Resumed;
                    duplicates += result.DuplicateIndexes.Count;
                    questionIds.AddRange(result.QuestionIds);
                }
                catch (Exception retry) when (retry is LabelingValidationException or LabelingBankSaveException)
                {
                    logger.LogWarning("Book import job {JobId}: saving page {Page} failed: {Reason}", job.Id, filePage, retry.Message);
                    flags.Add(BookImportReviewFlag.SaveFailed, filePage, toSave.Select(q => int.Parse(q.ItemLabel!)));
                    failedPages++;
                }
            }
            catch (Exception ex) when (ex is LabelingValidationException or LabelingBankSaveException)
            {
                logger.LogWarning("Book import job {JobId}: saving page {Page} failed: {Reason}", job.Id, filePage, ex.Message);
                flags.Add(BookImportReviewFlag.SaveFailed, filePage, toSave.Select(q => int.Parse(q.ItemLabel!)));
                failedPages++;
            }
        }

        if (key is not null && found != key.Length)
            flags.AddCount(BookImportReviewFlag.CountMismatch, from, to, found, key.Length);

        if (questionIds.Count > 0)
            await CreateDraftTestAsync(job, test, questionIds, ct);

        // Sayaçlar etkinlikleri de sayar; anahtarla karşılaştırma (yukarıda) yalnız çoktan seçmeli sorularla.
        test.QuestionsFound = found + detected.Sum(d => d.Activities.Count);
        test.QuestionsSaved = saved;
        test.DuplicatesSkipped = duplicates;
        test.ReviewFlagsJson = BookImportReviewFlag.Serialize(flags.ToList());
        if (failedPages == pageCount)
        {
            test.Status = BookImportTestStatus.Failed;
            test.Error = "Detection or saving failed on every page of the test.";
        }
        else
        {
            test.Status = flags.IsEmpty ? BookImportTestStatus.Done : BookImportTestStatus.NeedsReview;
        }
        logger.LogInformation("Book import job {JobId}: test {Order} {Status}: {Found} found, {Saved} saved, {Duplicates} duplicates",
            job.Id, test.Order, test.Status, found, saved, duplicates);
    }

    /// <summary>
    /// Issue #1023: testin kaydedilen soruları taslak bir teste sırayla bağlanır (el ile aktarımdaki gibi: kitap adı – test adı,
    /// süre anahtardan, öğretmen paylaşımı Private). Yeniden çalıştırmada var olan taslak test yeniden kullanılır ve sıra bu
    /// çalıştırmanınkine göre yeniden yazılır (#1025); test bağlantısı taslak testle aynı kayıtta yazılır.
    /// </summary>
    private async Task CreateDraftTestAsync(BookImportJob job, BookImportJobTest test, List<int> questionIds, CancellationToken ct)
    {
        var worksheet = test.WorksheetId is { } existingId
            ? await db.Worksheets.WithDrafts().AsTracking().Include(w => w.WorksheetQuestions)
                .FirstOrDefaultAsync(w => w.Id == existingId && w.IsDraft, ct)
            : null;
        if (worksheet is null)
        {
            // #1266: paylaşım aktarım sürerken değişebilir; iş satırı bu çalışmanın başında okundu, güncel değer okunur.
            var sharing = db.Entry(job).Property(j => j.TeacherSharing);
            sharing.CurrentValue = sharing.OriginalValue =
                await db.BookImportJobs.Where(j => j.Id == job.Id).Select(j => j.TeacherSharing).FirstAsync(ct);
            worksheet = NewDraftTest(job, test);
            // Sahip denetim damgasıyla yazılır (iş isteksiz çalışır): taslağın sahibi işin sahibi.
            db.SetCurrentUser(job.CreateUserId!.Value);
            db.Worksheets.Add(worksheet);
        }

        var links = worksheet.WorksheetQuestions.Where(q => !q.IsDeleted).GroupBy(q => q.QuestionId)
            .ToDictionary(g => g.Key, g => g.First());
        var order = 0;
        foreach (var id in questionIds.Distinct())
        {
            if (links.Remove(id, out var link))
                link.Order = ++order;
            else
                worksheet.WorksheetQuestions.Add(new WorksheetQuestion { QuestionId = id, Order = ++order });
        }
        // Bu çalıştırmada görülmeyen eski bağlantılar sona.
        foreach (var link in links.Values.OrderBy(l => l.Order))
            link.Order = ++order;
        test.Worksheet = worksheet;
        await db.SaveChangesAsync(ct);
    }

    /// <summary>Testin taslak testi (yeni; #1023 işaretlemede düzeltme de kullanır).</summary>
    internal static Worksheet NewDraftTest(BookImportJob job, BookImportJobTest test)
    {
        var name = $"{job.BookName} – {BookImportService.BookTestName(job, test)}";
        var activity = BookImportService.IsActivitySection(test);
        return new Worksheet
        {
            Name = name.Length <= DraftTestNameLength ? name : name[..DraftTestNameLength],
            Description = job.Kind == BookImportJobKind.QuickAdd
                ? $"{job.BookName}. Fotoğraftan eklenen sorular."
                : job.Source == BookImportSource.LooseImages
                ? $"{job.BookName}. Görsellerden eklenen sorular."
                : activity ? $"{job.BookName}. Kitabın etkinlik sayfalarından."
                : $"{job.BookName}. Cevaplar kitabın cevap anahtarından.",
            // #1134: etkinlik bölümü puansız etkinlik sayfası olur (cevaplar sonradan elle girilir).
            Kind = activity ? WorksheetKind.Activity : WorksheetKind.Test,
            GradeId = job.GradeId,
            SubjectId = job.SubjectId,
            MaxDurationSeconds = (test.Minutes ?? 0) * 60,
            BookTestId = test.BookTestId,
            TeacherSharing = job.TeacherSharing, // #1259
            IsDraft = true,
        };
    }

    /// <summary>Soruların etkinlik etiketi: testin adı (kaynak etiketi sınırına kırpılır).</summary>
    internal static string SourceLabel(BookImportJob job, BookImportJobTest test)
    {
        var label = BookImportService.BookTestName(job, test);
        return label.Length <= QuestionSource.MaxLabelLength ? label : label[..QuestionSource.MaxLabelLength];
    }

    private const int DraftTestNameLength = 200;

    /// <summary>Testin bir sayfasının tespiti; <c>Questions</c> null → sayfa görseli yok ya da tespit başarısız.</summary>
    private sealed record DetectedPage(int FilePage, BookImportPage? Page, string? ImageBase64, List<LayoutQuestion>? Questions,
        List<LayoutPassage> Passages, List<ActivityBlock> Activities)
    {
        /// <summary>Şık sayısı <see cref="ExpectedOptions"/> olmayan ya da şık kenarı yazıyı kesen (#1423) soru sayısı (yeniden sormanın ölçüsü).</summary>
        public int BadOptions { get; init; }
    }

    /// <summary>
    /// #1134: sayfadaki etkinlik bloğu; <c>InteractionType</c> tespitin bileşenden türettiği tip (yoksa null). <c>Number</c>: #1293
    /// test bölümünde bloğun tuttuğu soru numarası (etkinlik bölümünde null, madde etiketi "E1", "E2" …).
    /// </summary>
    internal sealed record ActivityBlock(LayoutBox Box, string? InteractionType, int? Number = null);

    /// <summary>#1134: yapısı çıkarılmış, taslağı geçerli etkinlik bloğu (<c>Number</c>: bloğunki).</summary>
    internal sealed record ActivityDraft(LayoutBox Box, LabelingImportActivity Activity, int? Number = null);

    /// <summary>
    /// Issue #1293: test bölümünde sayfanın soruları ve etkinlik blokları birlikte okuma sırasına dizilir ve <paramref name="start"/>'tan
    /// sırayla numaralanır; etkinlik de bir numara tutar (anahtarda o sıradaki cevap etkinliğe düşer, sonraki sorular kaymaz).
    /// Sonuç: soruların numaraları (<paramref name="questions"/> sırasıyla) ve numarası atanmış bloklar.
    /// </summary>
    internal static (int[] Questions, List<ActivityBlock> Activities) SlotNumbers(IReadOnlyList<LayoutQuestion> questions,
        IReadOnlyList<ActivityBlock> blocks, int start, int pageWidth)
    {
        if (blocks.Count == 0)
            return (Enumerable.Range(start, questions.Count).ToArray(), []);
        var items = questions.Select((q, i) => (Layout: new LayoutQuestion(q.Box, []), Index: i))
            .Concat(blocks.Select((b, i) => (Layout: new LayoutQuestion(b.Box, []), Index: -1 - i)))
            .ToList();
        var byLayout = items.ToDictionary(i => (object)i.Layout, i => i.Index, ReferenceEqualityComparer.Instance);
        var numbers = new int[questions.Count];
        var activities = blocks.ToList();
        var next = start;
        foreach (var layout in BookQuestionLayout.Order(items.Select(i => i.Layout), pageWidth))
        {
            var index = byLayout[layout];
            if (index >= 0)
                numbers[index] = next++;
            else
                activities[-1 - index] = activities[-1 - index] with { Number = next++ };
        }
        return (numbers, activities);
    }

    /// <summary>Ayrı scope (ayrı DbContext): toplu kaydın geri alınan varlıkları işin izleyicisinde kalmasın.</summary>
    private async Task<LabelingImportPageResult> SavePageAsync(LabelingImportPageRequest request, int userId, CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var bank = scope.ServiceProvider.GetRequiredService<ILabelingBankService>();
        // #1025: yarıda kalmış çalıştırmanın taslakları tekrar sayılmaz, yeniden kullanılır.
        return await bank.SaveImportedPageAsync(request, userId, ct);
    }

    /// <summary>
    /// Issue #1134: sayfanın etkinlik bloklarının yapısı. Tipi #579 çıkarımının desteklemediği (ya da belirlenemeyen) blok
    /// <see cref="BookImportReviewFlag.ActivityUnsupported"/>, çıkarımı başarısız ya da taslağı geçersiz blok
    /// <see cref="BookImportReviewFlag.ActivityInvalid"/> ile işaretlenir (düz görsel soru olmaz). Çağrıdan önce bütçe ve tavan
    /// (<see cref="BookImportBudget.EnsureAsync"/>); ödenen tutar testin maliyetine yazılır, hız sınırında iş bekler.
    /// </summary>
    private async Task<List<ActivityDraft>> ExtractActivitiesAsync(BookImportJob job, int filePage, string imageBase64,
        BookImportPage page, List<ActivityBlock> blocks, FlagSet flags, CancellationToken ct)
    {
        var drafts = new List<ActivityDraft>();
        if (blocks.Count == 0)
            return drafts;
        var supported = blocks.Where(b => activityStructure is not null && ActivityStructureSettings.Canonical(b.InteractionType) is not null)
            .ToList();
        if (supported.Count < blocks.Count)
            flags.Add(BookImportReviewFlag.ActivityUnsupported, filePage);

        foreach (var chunk in supported.Chunk(ActivityStructureRequestDto.MaxBlocks))
        {
            await StopIfCancelledAsync(job, ct);
            await budget.EnsureAsync(ct);
            ActivityImportExtraction extraction;
            try
            {
                extraction = await activityStructure!.ExtractForImportAsync(imageBase64, _activityModel,
                    chunk.Select((b, i) => new ActivityStructureBlockDto
                    {
                        Key = i.ToString(), X = b.Box.X, Y = b.Box.Y, Width = b.Box.Width, Height = b.Box.Height,
                        InteractionType = b.InteractionType,
                    }).ToList(), ct);
            }
            catch (Exception ex) when (ex is LabelingValidationException or LabelingAiUnavailableException)
            {
                logger.LogWarning("Book import job {JobId}: activity extraction failed on page {Page}: {Reason}", job.Id, filePage, ex.Message);
                flags.Add(BookImportReviewFlag.ActivityInvalid, filePage);
                continue;
            }
            budget.Record(_activityModel, extraction.Usage, extraction.CostUsd);
            // Hız sınırı / aşırı yük: sayfa eksik aktarılmaz, iş bekleyip kaldığı testten sürer (çıkan bloklar önbellekte).
            if (extraction.Transient)
                throw new BookImportPause(BookImportPauseReason.RateLimit, ClaudeTransient.RetryAfter);

            for (var i = 0; i < chunk.Length; i++)
            {
                var result = extraction.Results[i];
                if (result.Status != ActivityStructureService.StatusOk || !result.Valid || result.Plan is not { } plan)
                {
                    flags.Add(BookImportReviewFlag.ActivityInvalid, filePage);
                    continue;
                }
                // Plan kutuları sayfaya kırpılmış blok kutusuna göredir (kayıt da aynı kutuyu kırpar).
                drafts.Add(new ActivityDraft(Clip(chunk[i].Box, page.Width, page.Height),
                    new LabelingImportActivity(result.InteractionType, plan.GetRawText()), chunk[i].Number));
            }
        }
        return drafts;
    }

    /// <summary>Çıkarımın kırptığı kutu: tam sayıya yuvarlanır ve sayfaya kırpılır (<c>ActivityStructureService</c> ile aynı).</summary>
    private static LayoutBox Clip(LayoutBox box, int pageWidth, int pageHeight)
    {
        var left = Math.Clamp((int)Math.Round((double)box.X), 0, pageWidth);
        var top = Math.Clamp((int)Math.Round((double)box.Y), 0, pageHeight);
        var right = Math.Clamp((int)Math.Round((double)(box.X + box.Width)), 0, pageWidth);
        var bottom = Math.Clamp((int)Math.Round((double)(box.Y + box.Height)), 0, pageHeight);
        return new LayoutBox(left, top, right - left, bottom - top);
    }

    /// <summary>
    /// Issue #1134: sayfanın kaydedilecek soruları ve etkinlikleri okuma sırasında (<see cref="BookQuestionLayout.Order"/>).
    /// <c>Order</c>: <paramref name="questions"/>'taki sıra → birleşik listedeki sıra. Etkinliğin madde etiketi "E1", "E2" … (test
    /// boyunca; <paramref name="activityOffset"/> önceki sayfalardaki etkinlik sayısı).
    /// </summary>
    internal static (List<LabelingBankQuestionDto> Ordered, Dictionary<int, LabelingImportActivity> Activities, int[] Order) Interleave(
        List<LabelingBankQuestionDto> questions, IReadOnlyList<ActivityDraft> drafts, string label, int activityOffset, int pageWidth)
    {
        var order = Enumerable.Range(0, questions.Count).ToArray();
        var activities = new Dictionary<int, LabelingImportActivity>();
        if (drafts.Count == 0)
            return (questions, activities, order);

        var items = questions.Select((q, i) => (Layout: new LayoutQuestion(new LayoutBox(q.X, q.Y, q.Width, q.Height), []), Question: i, Draft: -1))
            .Concat(drafts.Select((d, i) => (Layout: new LayoutQuestion(d.Box, []), Question: -1, Draft: i)))
            .ToList();
        var byLayout = items.ToDictionary(i => i.Layout, i => i, ReferenceEqualityComparer.Instance);
        var ordered = new List<LabelingBankQuestionDto>(items.Count);
        var activityNo = activityOffset;
        foreach (var layout in BookQuestionLayout.Order(items.Select(i => i.Layout), pageWidth))
        {
            var item = ((LayoutQuestion Layout, int Question, int Draft))byLayout[layout]!;
            if (item.Question >= 0)
            {
                order[item.Question] = ordered.Count;
                ordered.Add(questions[item.Question]);
                continue;
            }
            var draft = drafts[item.Draft];
            activities[ordered.Count] = draft.Activity;
            ordered.Add(new LabelingBankQuestionDto
            {
                X = draft.Box.X, Y = draft.Box.Y, Width = draft.Box.Width, Height = draft.Box.Height,
                Options = [], CorrectOptionIndex = -1, ActivityLabel = label,
                // #1293: test bölümünde etkinlik tuttuğu soru numarasıyla görünür.
                ItemLabel = draft.Number is { } slot ? slot.ToString(CultureInfo.InvariantCulture) : $"E{++activityNo}",
            });
        }
        return (ordered, activities, order);
    }

    /// <summary>
    /// Sayfaların ilk soru no'su ve beklenen en büyük no'su. Numaralama sayfaya dayanır: kurulumda okunan basılı en büyük no
    /// biliniyorsa sayfa önceki sayfanın basılı en büyük no'sundan sonra başlar ve orada biter; tespiti başarısız sayfa numaralarını yine tüketir.
    /// Her sayfa tespit edildi ve bulunan toplam anahtarın uzunluğuna eşitse basılı numaralar yok sayılır, sorular sırayla
    /// numaralanır: kurulumda yanlış okunan bir sayfa no'su sonraki soruları kaydırıp cevapsız bırakmasın.
    /// </summary>
    /// <param name="pages">Sayfa başına basılı en büyük no (bilinmiyorsa null) ve bulunan soru sayısı (tespit başarısızsa null).</param>
    internal static IReadOnlyList<(int Start, int? Max)> NumberPages(
        IReadOnlyList<(int? PrintedMax, int? Found)> pages, int? keyLength)
    {
        var sequential = keyLength is { } n && pages.All(p => p.Found is not null) && pages.Sum(p => p.Found!.Value) == n;
        var result = new List<(int Start, int? Max)>(pages.Count);
        var last = 0;
        int? previousMax = null;
        foreach (var (printedMax, foundOnPage) in pages)
        {
            // Önceki sayfanın basılı no'su ile bu sayfanınki tutarlıysa sayfa oradan başlar: önceki sayfadaki fazla kutu
            // (ör. sorunun ayrı kutu sanılan kural satırı) sonraki sayfaların numaralarını ve cevaplarını kaydırmasın.
            var start = previousMax is { } pm && printedMax is { } pmax && pmax > pm ? pm + 1 : last + 1;
            var max = !sequential && printedMax is { } m && m >= start ? m : (int?)null;
            result.Add((start, max));
            last = foundOnPage is { } count ? Math.Max(max ?? 0, start + count - 1) : max ?? last;
            previousMax = max;
        }
        return result;
    }

    private async Task<DetectedPage> DetectPageAsync(int filePage, BookImportPage page, string imageBase64, string model,
        bool importActivities, bool force, CancellationToken ct)
    {
        var detection = await DetectAsync(imageBase64, model, force, ct);
        var predictions = detection.Response.Result.Predictions;
        var questions = BookQuestionLayout.MergeSplit(BookQuestionLayout.Order(ToLayout(predictions), page.Width), page.Width, page.Height);
        var passages = BookQuestionLayout.AttachPassages(questions, ToStimuli(predictions), page.Width);
        var pageInk = BookQuestionLayout.PageInkOf(imageBase64, page.Width, page.Height);
        // #1423: kenarı yazıyı kesen şıklı soru da hatalı sayılır (yeniden sorma turu o sayfayı da sorar).
        var badOptions = questions.Count(q => BookQuestionLayout.Prepare(q, page.Width, page.Height,
            pageInk?.Rows, pageInk?.Counter) is var prepared
            && (prepared.Options.Count != ExpectedOptions || prepared.OptionCut));
        return new DetectedPage(filePage, page, imageBase64, questions, passages, importActivities ? ToActivities(predictions) : [])
        {
            BadOptions = badOptions,
        };
    }

    /// <summary>
    /// #1411 / #1413: hatalı görünen sayfaları (<see cref="SuspectPages"/>: soru sayısı tutmuyor, tespit başarısız ya da şık sayısı 4
    /// olmayan soru var) <c>BookImport:RecheckModels</c> sırasının ilk <paramref name="rounds"/> modeliyle yeniden tespit eder
    /// (kullanıcının incelemede istediği "bir tur daha"; önceki turların sonuçları önbellekten ücretsiz). Her model bir tur (varsayılan
    /// Sonnet, sonra Opus); hâlâ hatalı görünen sayfalar sonraki tura kalır. Aynı model sırada tekrar
    /// ederse önbelleksiz sorulur. Yeni sonuç testin uyuşmazlığını (<see cref="Mismatch"/>) azaltırsa alınır, yoksa eskisi kalır.
    /// Tespit modeliyle aynı ya da izinli modellerde olmayan model atlanır; yeniden sorma hatası sayfanın sonucunu bozmaz.
    /// </summary>
    private async Task RecheckAsync(BookImportJob job, List<DetectedPage> detected, int? keyLength, bool importActivities,
        int rounds, CancellationToken ct)
    {
        var allowed = labeling.GetAiModels().Select(m => m.Id).ToHashSet();
        // #1413: yalnız kullanıcının istediği tur kadar (ilk aktarımda 0: yeniden sorma yok).
        var models = (recheckModels ?? []).Take(rounds).Where(m => m != detectModel && allowed.Contains(m)).ToList();
        for (var round = 0; round < models.Count; round++)
        {
            var recheckModel = models[round];
            var force = models.Take(round).Contains(recheckModel);
            var suspects = SuspectPages(Counts(detected, keyLength), keyLength).Take(MaxRecheckPages).ToList();
            if (suspects.Count == 0)
                return;
            foreach (var index in suspects)
            {
                var old = detected[index];
                if (old.Page is not { } page)
                    continue;
                await StopIfCancelledAsync(job, ct);
                DetectedPage again;
                try
                {
                    again = await DetectPageAsync(old.FilePage, page, old.ImageBase64 ?? await LoadAsync(page), recheckModel,
                        importActivities, force, ct);
                }
                catch (Exception ex) when (ex is LabelingAiException or LabelingImportDetectException or LabelingValidationException
                                               or LabelingAiUnavailableException or BookImportFailure)
                {
                    logger.LogWarning("Book import job {JobId}: recheck round {Round} failed on page {Page}: {Reason}",
                        job.Id, round + 1, old.FilePage, ex.Message);
                    continue;
                }

                var before = Mismatch(Counts(detected, keyLength), keyLength);
                detected[index] = again;
                var after = Mismatch(Counts(detected, keyLength), keyLength);
                // Eşitlikte güçlü modelin sonucu kalır (yalnız kötüleşirse önceki).
                if (after > before)
                    detected[index] = old;
                logger.LogInformation(
                    "Book import job {JobId}: page {Page} recheck round {Round} with {Model}: {Old} → {New} questions, mismatch {Before} → {After}{Kept}",
                    job.Id, old.FilePage, round + 1, recheckModel, old.Questions?.Count, again.Questions?.Count, before, after,
                    after > before ? " (kept the previous result)" : "");
            }
        }
    }

    /// <summary>
    /// Sayfa başına basılı en büyük no, bulunan soru sayısı ve şık sayısı 4 olmayan soru sayısı; etkinlik blokları numaralamadaki
    /// gibi yalnız sorular anahtardan azsa numara tutar (#1293).
    /// </summary>
    private static List<PageCount> Counts(List<DetectedPage> detected, int? keyLength)
    {
        var slotActivities = keyLength is not { } n || detected.Sum(d => d.Questions?.Count ?? 0) < n;
        return detected.Select(d => new PageCount(d.Page?.MaxQuestionNumber,
            d.Questions is null ? null : d.Questions.Count + (slotActivities ? d.Activities.Count : 0), d.BadOptions)).ToList();
    }

    /// <summary>Yeniden sormanın ölçtüğü sayfa: basılı en büyük no (yoksa null), bulunan (tespit başarısızsa null), şıkları hatalı soru.</summary>
    internal readonly record struct PageCount(int? PrintedMax, int? Found, int BadOptions = 0);

    /// <summary>
    /// Yeniden sorulacak sayfalar: tespiti başarısız, bulunan sayısı basılı numarasından beklenenle tutmayan ya da şıkları hatalı sorusu
    /// olan sayfa. Sayfa bazında işaret yoksa ama toplam anahtarla tutmuyorsa testin en fazla iki sayfası varsa hepsi.
    /// </summary>
    internal static IReadOnlyList<int> SuspectPages(IReadOnlyList<PageCount> pages, int? keyLength)
    {
        var numbering = NumberPages(pages.Select(p => (p.PrintedMax, p.Found)).ToList(), keyLength);
        var suspects = new List<int>();
        for (var i = 0; i < pages.Count; i++)
        {
            var (start, max) = numbering[i];
            if (pages[i].Found is not { } found || max is { } m && found != m - start + 1 || pages[i].BadOptions > 0)
                suspects.Add(i);
        }

        if (suspects.Count == 0 && keyLength is { } n && pages.Count <= 2 && pages.Sum(p => p.Found ?? 0) != n)
            suspects.AddRange(Enumerable.Range(0, pages.Count));
        return suspects;
    }

    /// <summary>
    /// Testin uyuşmazlığı: sayfa başına beklenenden fark + şıkları hatalı soru (başarısız sayfa beklenen kadar); anahtar uzunluğundan
    /// fark yalnız hiçbir sayfanın basılı numarası okunmadıysa — basılı numara varken yanlış okunmuş bir anahtar (#1413: 6 soruluk
    /// teste 18 harf) doğru tespiti cezalandırmasın.
    /// </summary>
    internal static int Mismatch(IReadOnlyList<PageCount> pages, int? keyLength)
    {
        var numbering = NumberPages(pages.Select(p => (p.PrintedMax, p.Found)).ToList(), keyLength);
        var total = 0;
        for (var i = 0; i < pages.Count; i++)
        {
            var (start, max) = numbering[i];
            var expected = max is { } m ? m - start + 1 : (int?)null;
            total += pages[i].Found is { } found
                ? (expected is { } e ? Math.Abs(found - e) : 0) + pages[i].BadOptions
                : expected ?? 1;
        }

        if (keyLength is { } n && pages.All(p => p.PrintedMax is null))
            total += Math.Abs(pages.Sum(p => p.Found ?? 0) - n);
        return total;
    }

    /// <summary>
    /// Issue #1024: önce bütçe ve tavan (doluysa <see cref="BookImportPause"/>; önbellekteki sayfa da bekler, devamda ücretsizdir),
    /// sonra tespit; ödenen tutar testin maliyetine yazılır. <paramref name="force"/>: önbelleği atlayıp yeniden sorar.
    /// </summary>
    private async Task<LabelingImportDetection> DetectAsync(string imageBase64, string model, bool force, CancellationToken ct)
    {
        await budget.EnsureAsync(ct);
        try
        {
            var detection = await labeling.DetectForImportAsync(imageBase64, model, force, ct);
            budget.Record(model, detection.Usage, detection.CostUsd);
            return detection;
        }
        catch (LabelingImportDetectException failed)
        {
            // Kullanılamayan yanıtın token'ı da ödendi.
            budget.Record(model, failed.Usage, failed.CostUsd);
            throw;
        }
        catch (LabelingAiException ex) when (ClaudeTransient.Is(ex))
        {
            // Hız sınırı / aşırı yük: sayfa başarısız sayılmaz, iş bekleyip kaldığı testten sürer (tespit önbelleği ödeneni tutar).
            throw new BookImportPause(BookImportPauseReason.RateLimit, ClaudeTransient.RetryAfter);
        }
    }

    /// <summary>Anahtardaki harfin şık sırası (A → 0); anahtar yok / anahtarda yok / okunamadı → -1.</summary>
    internal static int AnswerIndex(string? key, int number)
    {
        if (key is null || number < 1 || number > key.Length)
            return -1;
        var letter = key[number - 1];
        return letter is >= 'A' and <= 'J' ? letter - 'A' : -1;
    }

    /// <summary>Yalnız çoktan seçmeli soru blokları (<c>kind</c> boş = YOLO / eski kayıt, mcq sayılır).</summary>
    internal static IEnumerable<LayoutQuestion> ToLayout(PredictionListDto predictions) =>
        (predictions.Predictions ?? [])
        .Where(p => (p.Kind ?? LabelingBlocks.McqQuestion) == LabelingBlocks.McqQuestion)
        .Select(p => new LayoutQuestion(Box(p), (p.Subpredictions ?? []).Select(Box).ToList(),
            (p.Subpredictions ?? []).Select(o => OptionLetters.Normalize(o.Label)).ToList()));

    /// <summary>Issue #1134: etkinlik blokları (tespitin güvenlik ağı şıklı bulduğu blok zaten <c>mcq_question</c> olmuştur).</summary>
    internal static List<ActivityBlock> ToActivities(PredictionListDto predictions) =>
        (predictions.Predictions ?? [])
        .Where(p => p.Kind == LabelingBlocks.Activity)
        .Select(p => new ActivityBlock(Box(p), p.InteractionType))
        .ToList();

    /// <summary>Issue #1062: sorudan ayrı çerçevedeki uyaranlar; soruyla örtüşmeyenler pasaj olur.</summary>
    internal static IEnumerable<LayoutStimulus> ToStimuli(PredictionListDto predictions) =>
        (predictions.Predictions ?? [])
        .Where(p => p.Kind == LabelingBlocks.InfoBox)
        .Select(p => new LayoutStimulus(Box(p), p.SharedQuestions ?? 1));

    /// <summary>Pasajların soru sıraları kaydedilecek listeye çevrilir; sorusu kaydedilmeyen pasaj düşer.</summary>
    private static List<LabelingImportPassage> ToImportPassages(List<LayoutPassage> passages, Dictionary<int, int> savedIndexes) =>
        passages.Select(p => new LabelingImportPassage(
                new LabelingBankBoxDto { X = p.Box.X, Y = p.Box.Y, Width = p.Box.Width, Height = p.Box.Height },
                p.QuestionIndexes.Where(savedIndexes.ContainsKey).Select(i => savedIndexes[i]).ToList()))
            .Where(p => p.QuestionIndexes.Count > 0)
            .ToList();

    private static LayoutBox Box(PredictionDto p) => new(p.X, p.Y, p.Width, p.Height);

    private static LabelingBankQuestionDto ToBankQuestion(LayoutQuestion q, int answer, string label, int number) => new()
    {
        X = q.Box.X,
        Y = q.Box.Y,
        Width = q.Box.Width,
        Height = q.Box.Height,
        Options = q.Options.Select(o => new LabelingBankBoxDto { X = o.X, Y = o.Y, Width = o.Width, Height = o.Height }).ToList(),
        CorrectOptionIndex = answer,
        ActivityLabel = label,
        ItemLabel = number.ToString(),
    };

    private async Task<string> LoadAsync(BookImportPage page)
    {
        await using var stream = await minio.GetFileStreamAsync(page.ImageUrl)
                                 ?? throw new BookImportFailure($"Page {page.FilePage} image could not be read from storage.");
        using var buffer = new MemoryStream();
        await stream.CopyToAsync(buffer);
        // Kitap sayfaları WebP, hızlı ekleme fotoğrafları JPEG (#1052).
        var mime = page.ImageUrl.EndsWith(".jpg", StringComparison.OrdinalIgnoreCase) ? "image/jpeg" : "image/webp";
        return $"data:{mime};base64," + Convert.ToBase64String(buffer.GetBuffer(), 0, (int)buffer.Length);
    }

    private static string Truncate(string message) =>
        message.Length <= BookImportJob.MaxMessageLength ? message : message[..BookImportJob.MaxMessageLength];

    /// <summary>Aynı kodlu işaretleri birleştirir: sayfa ve numara listeleri sıralı ve tekil.</summary>
    private sealed class FlagSet
    {
        private readonly Dictionary<string, (SortedSet<int> Pages, SortedSet<int> Numbers, int? Found, int? Expected)> _flags = new();
        private readonly Dictionary<string, SortedDictionary<int, SortedSet<int>>> _byPage = new();
        private readonly List<string> _order = [];

        public bool IsEmpty => _flags.Count == 0;

        public void Add(string code, int page, IEnumerable<int>? numbers = null)
        {
            var flag = Get(code);
            flag.Pages.Add(page);
            var byPage = _byPage.TryGetValue(code, out var existing) ? existing : _byPage[code] = new();
            var onPage = byPage.TryGetValue(page, out var set) ? set : byPage[page] = [];
            if (numbers is not null)
            {
                var list = numbers.ToList();
                flag.Numbers.UnionWith(list);
                onPage.UnionWith(list);
            }
        }

        public void AddCount(string code, int from, int to, int found, int expected)
        {
            var flag = Get(code);
            flag.Pages.UnionWith(Enumerable.Range(from, to - from + 1));
            _flags[code] = flag with { Found = found, Expected = expected };
        }

        private (SortedSet<int> Pages, SortedSet<int> Numbers, int? Found, int? Expected) Get(string code)
        {
            if (_flags.TryGetValue(code, out var flag))
                return flag;
            flag = (new SortedSet<int>(), new SortedSet<int>(), null, null);
            _flags[code] = flag;
            _order.Add(code);
            return flag;
        }

        public List<BookImportReviewFlag> ToList() => _order.Select(code =>
        {
            var f = _flags[code];
            var byPage = _byPage.TryGetValue(code, out var pages)
                ? pages.ToDictionary(p => p.Key, p => (IReadOnlyList<int>)p.Value.ToList())
                : null;
            return new BookImportReviewFlag(code, f.Pages.ToList(), f.Numbers.Count == 0 ? null : f.Numbers.ToList(), f.Found, f.Expected,
                byPage);
        }).ToList();
    }
}
