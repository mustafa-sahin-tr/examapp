using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ExamApp.Api.Data;
using ExamApp.Api.Helpers;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using SkiaSharp;

namespace ExamApp.Api.Services.BookImport;

/// <summary>Issue #1423: bir aktarımın kayıtlı sorularında şık kesimi taraması (testlerin özeti).</summary>
public sealed record BookOptionCutReport(int Checked, int Cut, int Fixed, int Flagged, IReadOnlyList<BookOptionCutTest> Tests);

/// <summary>Testin kesik şıklı soruları; <c>Flagged</c>: düzeltilemedi, numaraları.</summary>
public sealed record BookOptionCutTest(int TestId, int Order, string? Title, string Status, int Fixed, IReadOnlyList<BookOptionCutQuestion> Flagged);

public sealed record BookOptionCutQuestion(int QuestionId, int FilePage, string? Number);

/// <summary>
/// Issue #1423: #1423'ten önce aktarılan soruların şık kutuları sayfa görseline göre denetlenir (<see cref="OptionEdges"/>).
/// Kenarı yazıyı kesen şıklar boşluğa taşınabiliyorsa (<paramref name="apply"/>) soru ve şık görselleri kitap sayfasından yeni
/// klasöre yeniden kesilir (#1425, <see cref="QuestionLayoutService"/>; soru kutusu taşan şıkları kapsayacak kadar büyür).
/// Düzeltilemeyen soru: onaylı testte "Düzeltilecek sorular" kuyruğuna sistem bildirimi (#1425), diğer testlerde testin
/// <c>optionCut</c> işareti (bitmiş test incelemeye döner).
/// </summary>
public sealed class BookOptionCutScanner(AppDbContext db, QuestionLayoutService layouts, ImageHelper images, ILogger<BookOptionCutScanner> logger)
{
    public async Task<BookOptionCutReport> ScanAsync(Guid jobId, bool apply, CancellationToken ct)
    {
        var tests = await db.BookImportJobTests.AsTracking()
            .Where(t => t.JobId == jobId && t.WorksheetId != null
                        && (t.Status == BookImportTestStatus.Done || t.Status == BookImportTestStatus.NeedsReview
                            || t.Status == BookImportTestStatus.Approved))
            .OrderBy(t => t.Order)
            .ToListAsync(ct);

        int checkedCount = 0, cutCount = 0, fixedCount = 0, flaggedCount = 0;
        var results = new List<BookOptionCutTest>();
        Page? page = null;
        try
        {
            foreach (var test in tests)
            {
                var flagged = new List<BookOptionCutQuestion>();
                var testFixed = 0;
                foreach (var questionId in await QuestionIdsAsync(test.WorksheetId!.Value, ct))
                {
                    if (await layouts.LoadAsync(questionId, tracking: apply, ct) is not { } target)
                        continue;
                    if (page?.Url != target.PageUrl)
                    {
                        page?.Dispose();
                        page = await LoadPageAsync(target.PageUrl);
                    }
                    if (page is null)
                        continue;
                    checkedCount++;
                    var choices = QuestionLayoutService.ChoiceBoxes(target);
                    if (!OptionEdges.AnyCut(choices, page.Ink.Counter, page.Ink.Width, page.Ink.Height))
                        continue;
                    cutCount++;
                    var (snapped, cut) = OptionEdges.Snap(choices, page.Ink.Counter, page.Ink.Width, page.Ink.Height);
                    var box = Union(target.Box, snapped);
                    if (!cut && QuestionLayoutService.Valid(box, snapped, page.Bitmap.Width, page.Bitmap.Height))
                    {
                        if (apply)
                            await layouts.RecutAsync(target, page.Bitmap, page.Format, box, snapped);
                        testFixed++;
                        continue;
                    }
                    flagged.Add(new BookOptionCutQuestion(questionId, target.Source.FilePage, target.Source.ItemLabel));
                }

                fixedCount += testFixed;
                flaggedCount += flagged.Count;
                if (apply && flagged.Count > 0)
                {
                    if (test.Status == BookImportTestStatus.Approved)
                        await ReportAsync(flagged, ct);
                    else
                        Flag(test, flagged);
                }
                if (testFixed > 0 || flagged.Count > 0)
                    results.Add(new BookOptionCutTest(test.Id, test.Order, test.Title, test.Status.ToString(), testFixed, flagged));
                if (apply)
                    await db.SaveChangesAsync(ct);
            }
        }
        finally
        {
            page?.Dispose();
        }
        logger.LogInformation("Book import job {JobId}: option cut scan (apply {Apply}): {Checked} checked, {Cut} cut, {Fixed} fixed, {Flagged} flagged",
            jobId, apply, checkedCount, cutCount, fixedCount, flaggedCount);
        return new BookOptionCutReport(checkedCount, cutCount, fixedCount, flaggedCount, results);
    }

    private sealed class Page(string url, SKBitmap bitmap, SKEncodedImageFormat format) : IDisposable
    {
        public string Url { get; } = url;
        public SKBitmap Bitmap { get; } = bitmap;
        public SKEncodedImageFormat Format { get; } = format;
        public PageInk Ink { get; } = PageInk.FromBitmap(bitmap);
        public void Dispose() => Bitmap.Dispose();
    }

    private async Task<Page?> LoadPageAsync(string url)
    {
        if (await layouts.ReadAsync(url) is not { } bytes)
            return null;
        try
        {
            var bitmap = images.LoadImage(bytes, out var format);
            return new Page(url, bitmap, format);
        }
        catch (Exception ex) when (ex is ImageDecodeException or ArgumentException or InvalidOperationException)
        {
            logger.LogWarning("Option cut scan: page image {Url} could not be decoded: {Reason}", url, ex.Message);
            return null;
        }
    }

    private Task<List<int>> QuestionIdsAsync(int worksheetId, CancellationToken ct) =>
        db.TestQuestions.Where(wq => wq.TestId == worksheetId && !wq.IsDeleted)
            .OrderBy(wq => wq.Order).ThenBy(wq => wq.Id)
            .Select(wq => wq.QuestionId)
            .Distinct()
            .ToListAsync(ct);

    private static LayoutBox Union(LayoutBox box, IReadOnlyList<LayoutBox> choices)
    {
        int left = Math.Min(box.X, choices.Min(c => c.X)), top = Math.Min(box.Y, choices.Min(c => c.Y));
        int right = Math.Max(box.Right, choices.Max(c => c.Right)), bottom = Math.Max(box.Bottom, choices.Max(c => c.Bottom));
        return new LayoutBox(left, top, right - left, bottom - top);
    }

    /// <summary>#1425: onaylı testin düzeltilemeyen sorusu kuyruğa sistem bildirimi olarak düşer (açık olanı varsa tekrar yok).</summary>
    private async Task ReportAsync(IReadOnlyList<BookOptionCutQuestion> flagged, CancellationToken ct)
    {
        var ids = flagged.Select(f => f.QuestionId).ToList();
        var open = await db.QuestionReports
            .Where(r => ids.Contains(r.QuestionId) && r.ReporterUserId == null && r.Reason == QuestionReportReason.OptionCut
                        && r.Status == QuestionReportStatus.Open)
            .Select(r => r.QuestionId)
            .ToListAsync(ct);
        foreach (var id in ids.Except(open).Distinct())
            db.QuestionReports.Add(new QuestionReport { QuestionId = id, Reason = QuestionReportReason.OptionCut });
    }

    private static void Flag(BookImportJobTest test, IReadOnlyList<BookOptionCutQuestion> flagged)
    {
        var flags = BookImportReviewFlag.Parse(test.ReviewFlagsJson).Where(f => f.Code != BookImportReviewFlag.OptionCut).ToList();
        var byPage = flagged.GroupBy(f => f.FilePage).OrderBy(g => g.Key).ToDictionary(
            g => g.Key,
            g => (IReadOnlyList<int>)g.Select(f => int.TryParse(f.Number, out var n) ? n : (int?)null).OfType<int>().Distinct().Order().ToList());
        flags.Add(new BookImportReviewFlag(BookImportReviewFlag.OptionCut, byPage.Keys.ToList(),
            byPage.Values.SelectMany(n => n).Distinct().Order().ToList(), ByPage: byPage));
        test.ReviewFlagsJson = BookImportReviewFlag.Serialize(flags);
        if (test.Status == BookImportTestStatus.Done)
            test.Status = BookImportTestStatus.NeedsReview;
    }
}
