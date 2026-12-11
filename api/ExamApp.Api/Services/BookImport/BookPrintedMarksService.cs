using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ExamApp.Api.Data;
using ExamApp.Api.Helpers;
using ExamApp.Api.Models.Dtos;
using ExamApp.Api.Services.Interfaces;
using ExamApp.Api.Services.Labeling;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace ExamApp.Api.Services.BookImport;

public enum PrintedMarksCheckError
{
    None,
    NotFound,
    NotConfigured,
    Budget,
}

public sealed record PrintedMarksCheckResult(PrintedMarksCheckError Error, BookImportPrintedMarksDto? Marks = null);

/// <summary>
/// #1431: runs the printed-mark check (<see cref="BookPrintedMarks"/>) on an existing import — to find the books imported while
/// page cleaning was unavailable. Looks at the original page images (before any cleaning) of the job's test pages, writes the
/// result into the setup summary and, while the setup waits for confirmation, sets <see cref="BookImportJob.CleaningRequired"/>.
/// </summary>
public sealed class BookPrintedMarksService(AppDbContext db, IMinIoService minio, IBookSetupAi ai, IFixedWindowCounterStore budgetStore,
    IOptions<LabelingAiOptions> aiOptions, IConfiguration configuration, ILogger<BookPrintedMarksService> logger)
{
    /// <summary>Çağıran işin görünür olduğunu (admin) denetlemiş olmalı.</summary>
    public async Task<PrintedMarksCheckResult> CheckAsync(Guid jobId, CancellationToken ct)
    {
        var job = await db.BookImportJobs.AsTracking().FirstOrDefaultAsync(j => j.Id == jobId, ct);
        if (job is null || job.Kind != BookImportJobKind.Book)
            return new(PrintedMarksCheckError.NotFound);
        if (!ai.IsConfigured)
            return new(PrintedMarksCheckError.NotConfigured);

        var ranges = await db.BookImportJobTests.AsNoTracking()
            .Where(t => t.JobId == jobId && t.FileFrom != null && t.FileTo != null)
            .Select(t => new { From = t.FileFrom!.Value, To = t.FileTo!.Value })
            .ToListAsync(ct);
        var pages = await db.BookImportPages.AsNoTracking()
            .Where(p => p.JobId == jobId)
            .Select(p => new { p.FilePage, Url = p.OriginalImageUrl ?? p.ImageUrl })
            .ToListAsync(ct);
        var testPages = pages.Where(p => ranges.Count == 0 || ranges.Any(r => p.FilePage >= r.From && p.FilePage <= r.To))
            .Select(p => p.FilePage);
        var urls = pages.ToDictionary(p => p.FilePage, p => p.Url);
        var sample = BookPrintedMarks.Sample(testPages).Select(p => (p, urls[p])).ToList();

        var budget = new BookImportBudget(db, budgetStore, aiOptions.Value, job, job.CostCeilingUsd ?? BookImportJobRunner.MaxJobCost(configuration))
        {
            Stage = job.Stage,
        };
        var cost = new BookSetupCost { Budget = budget };
        BookSetupPrintedMarks? marks;
        try
        {
            marks = await BookPrintedMarks.CheckAsync(ai, minio, sample, cost, logger, jobId, ct);
        }
        catch (BookImportPause)
        {
            return new(PrintedMarksCheckError.Budget);
        }
        finally
        {
            await budget.FlushAsync();
        }

        if (marks is not null && BookSetupSummary.Parse(job.SetupJson) is { } summary)
        {
            summary.PrintedMarks = marks;
            job.SetupJson = summary.Serialize();
        }
        if (job.Status == BookImportJobStatus.AwaitingConfirmation)
            job.CleaningRequired = BookPrintedMarks.StillNeeded(marks, job.CleanJson);
        await db.SaveChangesAsync(CancellationToken.None);
        return new(PrintedMarksCheckError.None, ToDto(marks, job));
    }

    internal static BookImportPrintedMarksDto? ToDto(BookSetupPrintedMarks? marks, BookImportJob job) =>
        marks is null
            ? null
            : new BookImportPrintedMarksDto
            {
                Watermark = marks.Watermark,
                AnswerMarks = marks.AnswerMarks,
                CheckedPages = marks.CheckedPages,
                WatermarkPages = marks.WatermarkPages,
                AnswerMarkPages = marks.AnswerMarkPages,
                CleaningStatus = BookPageCleaning.Parse(job.CleanJson)?.Status,
                NeedsCleaning = BookPrintedMarks.StillNeeded(marks, job.CleanJson),
            };
}
