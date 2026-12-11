using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ExamApp.Api.Data;
using Microsoft.Extensions.Logging;

namespace ExamApp.Api.Services.BookImport;

/// <summary>#1431: the result of the printed-mark check (setup summary, <see cref="BookSetupSummary.PrintedMarks"/>).</summary>
public sealed class BookSetupPrintedMarks
{
    /// <summary>The sample pages Claude looked at.</summary>
    public List<int> CheckedPages { get; set; } = new();
    public List<int> WatermarkPages { get; set; } = new();
    public List<int> AnswerMarkPages { get; set; } = new();
    public DateTimeOffset CheckedAt { get; set; }

    /// <summary>A watermark is reported on enough sample pages (one stray answer is not trusted).</summary>
    public bool Watermark => BookPrintedMarks.Enough(WatermarkPages.Count, CheckedPages.Count);

    /// <summary>Correct options are painted / boxed on enough sample pages.</summary>
    public bool AnswerMarks => BookPrintedMarks.Enough(AnswerMarkPages.Count, CheckedPages.Count);

    public bool NeedsCleaning => Watermark || AnswerMarks;
}

/// <summary>
/// #1431: page cleaning (#1234) runs in question-detector and is skipped when that service is down, so a book whose answers are
/// printed on the page (and whose watermark stays) was imported without a key and with the answer visible. Claude looks at a
/// few sample test pages in setup and tells whether the book needs cleaning; while it does and the cleaning has not finished,
/// the job waits at setup confirmation (<see cref="BookImportJob.CleaningRequired"/>).
/// </summary>
public static class BookPrintedMarks
{
    public const int SamplePages = 6;

    internal static bool Enough(int found, int checkedPages) => found >= (checkedPages <= 2 ? 1 : 2);

    /// <summary>Up to <see cref="SamplePages"/> pages spread evenly over the given (test) pages.</summary>
    public static IReadOnlyList<int> Sample(IEnumerable<int> pages, int count = SamplePages)
    {
        var all = pages.Distinct().Order().ToList();
        if (all.Count <= count)
            return all;
        return Enumerable.Range(0, count).Select(i => all[(int)Math.Round(i * (all.Count - 1) / (double)(count - 1))]).Distinct().ToList();
    }

    /// <summary>Whether the job still has to be cleaned: the book needs it and the cleaning has not completed.</summary>
    public static bool StillNeeded(BookSetupPrintedMarks? marks, string? cleanJson) =>
        marks is { NeedsCleaning: true }
        && BookPageCleaning.Parse(cleanJson)?.Status is not (BookPageCleaning.Done or BookPageCleaning.NothingFound);

    /// <summary>
    /// Asks Claude about the sample pages. A failed call is logged and returns null: the check must never fail the import (the
    /// job then goes on as before).
    /// </summary>
    public static async Task<BookSetupPrintedMarks?> CheckAsync(IBookSetupAi ai, IMinIoService minio,
        IReadOnlyList<(int FilePage, string ImageUrl)> pages, BookSetupCost cost, ILogger logger, Guid jobId, CancellationToken ct)
    {
        if (pages.Count == 0 || !ai.IsConfigured)
            return null;
        try
        {
            var images = new List<BookPageImage>(pages.Count);
            foreach (var (filePage, url) in pages)
            {
                await using var stream = await minio.GetFileStreamAsync(url);
                if (stream is null)
                    continue;
                using var buffer = new MemoryStream();
                await stream.CopyToAsync(buffer, ct);
                images.Add(new BookPageImage(filePage, buffer.ToArray()));
            }

            var result = await ai.DetectPrintedMarksAsync(images, cost, ct);
            var marks = new BookSetupPrintedMarks
            {
                CheckedPages = result.Select(p => p.FilePage).ToList(),
                WatermarkPages = result.Where(p => p.Watermark).Select(p => p.FilePage).ToList(),
                AnswerMarkPages = result.Where(p => p.AnswerMarks).Select(p => p.FilePage).ToList(),
                CheckedAt = DateTimeOffset.UtcNow,
            };
            logger.LogInformation("Book import job {JobId}: printed-mark check of pages {Pages}: watermark {Watermark}, answer marks {Marks}",
                jobId, string.Join(",", marks.CheckedPages), string.Join(",", marks.WatermarkPages), string.Join(",", marks.AnswerMarkPages));
            return marks;
        }
        catch (Exception e) when (e is not (OperationCanceledException or BookImportPause or BookImportCancelled))
        {
            logger.LogWarning("Book import job {JobId}: printed-mark check failed: {Message}", jobId, e.Message);
            return null;
        }
    }
}
