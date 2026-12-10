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
/// Kenarı yazıyı kesen şıklar boşluğa taşınabiliyor ve sorunun kırpımının içinde kalıyorsa (<paramref name="apply"/>) şık
/// görselleri sorunun <c>question.jpg</c>'sinden yeniden kesilir (yeni anahtar: önbellek eski görseli vermesin), kutular güncellenir
/// ve en üst şık değiştiyse <c>question-v2.jpg</c> yeniden yazılır. Düzeltilemeyen soru testine <c>optionCut</c> işareti alır;
/// bitmiş (Done) test incelemeye döner, onaylı test durumunu korur (soruları artık taslak değil; raporda listelenir).
/// </summary>
public sealed class BookOptionCutScanner(AppDbContext db, IMinIoService minio, ImageHelper images, ILogger<BookOptionCutScanner> logger)
{
    private sealed record Item(int QuestionId, string? QuestionImageUrl, int FilePage, string? Number, LayoutBox Box, List<Answer> Answers);

    public async Task<BookOptionCutReport> ScanAsync(Guid jobId, bool apply, CancellationToken ct)
    {
        var tests = await db.BookImportJobTests.AsTracking()
            .Where(t => t.JobId == jobId && t.WorksheetId != null
                        && (t.Status == BookImportTestStatus.Done || t.Status == BookImportTestStatus.NeedsReview
                            || t.Status == BookImportTestStatus.Approved))
            .OrderBy(t => t.Order)
            .ToListAsync(ct);
        var pages = await db.BookImportPages.Where(p => p.JobId == jobId).ToDictionaryAsync(p => p.FilePage, ct);

        int checkedCount = 0, cutCount = 0, fixedCount = 0, flaggedCount = 0;
        var results = new List<BookOptionCutTest>();
        PageInk? ink = null;
        var inkPage = -1;
        foreach (var test in tests)
        {
            var items = await ItemsAsync(test.WorksheetId!.Value, ct);
            var flagged = new List<BookOptionCutQuestion>();
            var testFixed = 0;
            foreach (var item in items.OrderBy(i => i.FilePage))
            {
                if (!pages.TryGetValue(item.FilePage, out var page))
                    continue;
                if (inkPage != item.FilePage)
                {
                    ink = await LoadInkAsync(page.ImageUrl);
                    inkPage = item.FilePage;
                }
                if (ink is null)
                    continue;
                checkedCount++;
                var boxes = item.Answers.Select(a => new LayoutBox(item.Box.X + (int)a.X, item.Box.Y + (int)a.Y, a.Width ?? 0, a.Height ?? 0)).ToList();
                if (!OptionEdges.AnyCut(boxes, ink.Counter, ink.Width, ink.Height))
                    continue;
                cutCount++;
                var (snapped, cut) = OptionEdges.Snap(boxes, ink.Counter, ink.Width, ink.Height);
                var inside = snapped.All(b => b.X >= item.Box.X && b.Y >= item.Box.Y && b.Right <= item.Box.Right && b.Bottom <= item.Box.Bottom);
                if (!cut && inside)
                {
                    if (apply && !await RecropAsync(item, snapped, ct))
                    {
                        flagged.Add(new BookOptionCutQuestion(item.QuestionId, item.FilePage, item.Number));
                        continue;
                    }
                    testFixed++;
                    continue;
                }
                flagged.Add(new BookOptionCutQuestion(item.QuestionId, item.FilePage, item.Number));
            }

            fixedCount += testFixed;
            flaggedCount += flagged.Count;
            if (apply && flagged.Count > 0)
                Flag(test, flagged);
            if (testFixed > 0 || flagged.Count > 0)
                results.Add(new BookOptionCutTest(test.Id, test.Order, test.Title, test.Status.ToString(), testFixed, flagged));
        }
        if (apply)
            await db.SaveChangesAsync(ct);
        logger.LogInformation("Book import job {JobId}: option cut scan (apply {Apply}): {Checked} checked, {Cut} cut, {Fixed} fixed, {Flagged} flagged",
            jobId, apply, checkedCount, cutCount, fixedCount, flaggedCount);
        return new BookOptionCutReport(checkedCount, cutCount, fixedCount, flaggedCount, results);
    }

    private async Task<List<Item>> ItemsAsync(int worksheetId, CancellationToken ct)
    {
        var rows = await db.Questions.IgnoreQueryFilters([DraftQueryFilter.Key])
            .Where(q => (q.InteractionType == null || q.InteractionType == "mcq")
                        && db.TestQuestions.Any(wq => wq.TestId == worksheetId && wq.QuestionId == q.Id && !wq.IsDeleted))
            .Select(q => new
            {
                q.Id,
                q.ImageUrl,
                Source = db.QuestionSources.Where(s => s.QuestionId == q.Id).OrderByDescending(s => s.Id).FirstOrDefault(),
            })
            .Where(r => r.Source != null && r.Source.BoxX != null && r.Source.BoxY != null && r.Source.BoxWidth != null && r.Source.BoxHeight != null)
            .ToListAsync(ct);
        var ids = rows.Select(r => r.Id).ToList();
        var answers = (await db.Answers.AsTracking()
                .Where(a => ids.Contains(a.QuestionId) && !a.IsDeleted && a.IsCanvasQuestion)
                .ToListAsync(ct))
            .GroupBy(a => a.QuestionId)
            .ToDictionary(g => g.Key, g => g.OrderBy(a => a.Order).ThenBy(a => a.Id).ToList());
        return rows
            .Where(r => answers.TryGetValue(r.Id, out var list) && list.Count >= 2 && list.All(a => a.Width > 0 && a.Height > 0))
            .Select(r => new Item(r.Id, r.ImageUrl, r.Source!.FilePage, r.Source.ItemLabel,
                new LayoutBox(r.Source.BoxX!.Value, r.Source.BoxY!.Value, r.Source.BoxWidth!.Value, r.Source.BoxHeight!.Value), answers[r.Id]))
            .ToList();
    }

    private async Task<PageInk?> LoadInkAsync(string imageUrl)
    {
        var bytes = await ReadAsync(imageUrl);
        if (bytes is null)
            return null;
        try
        {
            using var bitmap = SkiaImaging.DecodeOriented(bytes, out _);
            return PageInk.FromBitmap(bitmap);
        }
        catch (ImageDecodeException ex)
        {
            logger.LogWarning("Option cut scan: page image {Url} could not be decoded: {Reason}", imageUrl, ex.Message);
            return null;
        }
    }

    private async Task<byte[]?> ReadAsync(string url)
    {
        await using var stream = await minio.GetFileStreamAsync(url);
        if (stream is null)
            return null;
        using var buffer = new MemoryStream();
        await stream.CopyToAsync(buffer);
        return buffer.ToArray();
    }

    /// <summary>Şık görsellerini sorunun kırpımından yeniden keser; görsel okunamazsa false (soru işaretlenir).</summary>
    private async Task<bool> RecropAsync(Item item, IReadOnlyList<LayoutBox> snapped, CancellationToken ct)
    {
        if (item.QuestionImageUrl is not { } questionUrl || FolderOf(questionUrl) is not { } folder || await ReadAsync(questionUrl) is not { } bytes)
            return false;
        try
        {
            using var question = images.LoadImage(bytes, out var format);
            var oldTop = item.Answers.Min(a => (int)a.Y);
            var stamp = DateTime.UtcNow.ToString("yyyyMMddHHmmss");
            for (var i = 0; i < item.Answers.Count; i++)
            {
                var answer = item.Answers[i];
                var box = snapped[i];
                int x = box.X - item.Box.X, y = box.Y - item.Box.Y;
                if (x == (int)answer.X && y == (int)answer.Y && box.Width == answer.Width && box.Height == answer.Height)
                    continue;
                using var crop = images.CropBitmap(question, x, y, Math.Min(box.Width, question.Width - x), Math.Min(box.Height, question.Height - y));
                await using var stream = new MemoryStream(images.EncodeImage(crop, format));
                answer.ImageUrl = await minio.UploadFileAsync(stream, $"{folder}/{answer.Id}-{stamp}.jpg");
                answer.X = x;
                answer.Y = y;
                answer.Width = box.Width;
                answer.Height = box.Height;
            }
            // question-v2: kök, en üst şıkkın üstünden kesilir (QuestionService ile aynı kural).
            var newTop = item.Answers.Min(a => (int)a.Y);
            if (newTop != oldTop && newTop > 0 && newTop < question.Height)
            {
                using var stem = images.CropBitmap(question, 0, 0, question.Width, newTop);
                await using var stream = new MemoryStream(images.EncodeImage(stem, format));
                await minio.UploadFileAsync(stream, $"{folder}/question-v2.jpg");
            }
            return true;
        }
        catch (Exception ex) when (ex is ImageDecodeException or ArgumentOutOfRangeException)
        {
            logger.LogWarning("Option cut scan: question {QuestionId} could not be re-cropped: {Reason}", item.QuestionId, ex.Message);
            return false;
        }
    }

    /// <summary><c>…/questions/{guid}/question.jpg</c> → <c>questions/{guid}</c> (yükleme anahtarı).</summary>
    internal static string? FolderOf(string questionUrl)
    {
        // "exam-questions/" kovası da "questions/" içerir: klasör yolun başında ya da bir "/"ten sonra başlar.
        var start = questionUrl.StartsWith("questions/", StringComparison.Ordinal) ? 0 : questionUrl.IndexOf("/questions/", StringComparison.Ordinal) + 1;
        var end = questionUrl.LastIndexOf('/');
        return start <= 0 && !questionUrl.StartsWith("questions/", StringComparison.Ordinal) || end <= start ? null : questionUrl[start..end];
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
