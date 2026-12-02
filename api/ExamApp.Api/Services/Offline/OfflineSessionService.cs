using ExamApp.Api.Data;
using ExamApp.Api.Models.Dtos;
using ExamApp.Api.Models.Dtos.Offline;
using ExamApp.Api.Services.Entitlements;
using ExamApp.Api.Services.Worksheets;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace ExamApp.Api.Services.Offline;

public enum OfflineOutcome { Ok, NotFound, Conflict }

public sealed record OfflineResult(OfflineOutcome Outcome, OfflinePackageDto? Package = null, string? ErrorCode = null)
{
    public static OfflineResult Found(OfflinePackageDto package) => new(OfflineOutcome.Ok, package);
    public static readonly OfflineResult Done = new(OfflineOutcome.Ok);
    public static readonly OfflineResult Missing = new(OfflineOutcome.NotFound);
    public static OfflineResult Refused(string code) => new(OfflineOutcome.Conflict, ErrorCode: code);
}

public interface IOfflineSessionService
{
    /// <summary>
    /// Starts (or resumes) the session through the normal start flow — access, plan scope and plan limit apply and may
    /// throw the same exceptions as start-test — marks it offline and returns its package.
    /// </summary>
    Task<OfflineResult> DownloadAsync(int worksheetId, StudentProfileDto student, int userId, CancellationToken ct = default);

    /// <summary>The package of an offline session the user owns (download again, e.g. after the app lost its files).</summary>
    Task<OfflineResult> GetPackageAsync(int instanceId, int userId, CancellationToken ct = default);

    /// <summary>Removes a downloaded session that has no answer yet and gives back the plan use it took.</summary>
    Task<OfflineResult> CancelAsync(int instanceId, int userId, CancellationToken ct = default);
}

/// <summary>
/// Issue #1378 (slice 1): offline sessions for the tablet app. Answers are synced later (slice 2); until then an offline
/// session is a normal Started session without a server-side time limit.
/// </summary>
public sealed class OfflineSessionService(
    AppDbContext context,
    ITestSessionService sessions,
    IOptions<TestSolveOptions> solveOptions,
    TimeProvider? clock = null) : IOfflineSessionService
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<OfflineResult> DownloadAsync(int worksheetId, StudentProfileDto student, int userId, CancellationToken ct = default)
    {
        if (await context.MockExamSessions.AsNoTracking().AnyAsync(s => s.WorksheetId == worksheetId, ct))
            return OfflineResult.Refused(OfflineErrorCodes.MockExamNotOffline);

        var hadSession = await context.TestInstances.AsNoTracking()
            .AnyAsync(ti => ti.StudentId == student.Id && ti.WorksheetId == worksheetId, ct);

        var start = await sessions.StartTestAsync(worksheetId, student);
        if (start is null)
            return OfflineResult.Missing;
        if (!start.Success)
            return OfflineResult.Refused(OfflineErrorCodes.NotInProgress);

        var instance = await context.TestInstances.AsNoTracking()
            .Where(ti => ti.Id == start.InstanceId)
            .Select(ti => new
            {
                ti.IsOffline,
                ti.MaxDurationSeconds,
                Answered = ti.WorksheetInstanceQuestions.Any(q => q.SelectedAnswerId != null || q.AnswerPayload != null),
            })
            .FirstAsync(ct);

        // A timed session the student already worked on online keeps its server timer: taking it offline would restart
        // the clock. A fresh session (or an untouched one) can go offline; its limit moves to the device timer.
        if (!instance.IsOffline && hadSession && instance.MaxDurationSeconds > 0 && instance.Answered)
            return OfflineResult.Refused(OfflineErrorCodes.TimedSessionInProgress);

        var now = _clock.GetUtcNow().UtcDateTime;
        // Conditional on Started: the expiry sweep or an end-test may have closed it since the start call.
        var updated = instance.IsOffline
            ? await context.TestInstances
                .Where(ti => ti.Id == start.InstanceId && ti.Status == WorksheetInstanceStatus.Started)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(ti => ti.OfflineDownloadedAt, (DateTime?)now)
                    .SetProperty(ti => ti.UpdateTime, (DateTime?)now)
                    .SetProperty(ti => ti.UpdateUserId, (int?)userId), ct)
            : await context.TestInstances
                .Where(ti => ti.Id == start.InstanceId && ti.Status == WorksheetInstanceStatus.Started)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(ti => ti.IsOffline, true)
                    .SetProperty(ti => ti.OfflineTimeLimitSeconds, ti => ti.MaxDurationSeconds > 0 ? ti.MaxDurationSeconds : null)
                    .SetProperty(ti => ti.MaxDurationSeconds, (int?)null)
                    .SetProperty(ti => ti.OfflineDownloadedAt, (DateTime?)now)
                    .SetProperty(ti => ti.UpdateTime, (DateTime?)now)
                    .SetProperty(ti => ti.UpdateUserId, (int?)userId), ct);
        if (updated == 0)
            return OfflineResult.Refused(OfflineErrorCodes.NotInProgress);

        return await GetPackageAsync(start.InstanceId, userId, ct);
    }

    public async Task<OfflineResult> GetPackageAsync(int instanceId, int userId, CancellationToken ct = default)
    {
        var row = await context.TestInstances.AsNoTracking()
            .Where(ti => ti.Id == instanceId && ti.Student.UserId == userId)
            .Select(ti => new { ti.IsOffline, ti.Status, ti.OfflineTimeLimitSeconds, ti.OfflineDownloadedAt })
            .FirstOrDefaultAsync(ct);
        if (row is null)
            return OfflineResult.Missing;
        if (!row.IsOffline)
            return OfflineResult.Refused(OfflineErrorCodes.NotOffline);
        if (row.Status != WorksheetInstanceStatus.Started)
            return OfflineResult.Refused(OfflineErrorCodes.NotInProgress);

        var session = await sessions.GetCanvasTestResultAsync(instanceId, userId, includeCorrectAnswer: false, ct: ct);
        if (session is null)
            return OfflineResult.Missing;

        StripAnswerKey(session);
        var settings = solveOptions.Value;
        return OfflineResult.Found(new OfflinePackageDto
        {
            InstanceId = instanceId,
            WorksheetId = session.WorksheetId,
            DownloadedAt = row.OfflineDownloadedAt ?? _clock.GetUtcNow().UtcDateTime,
            TimeLimitSeconds = row.OfflineTimeLimitSeconds,
            SolveSettings = new TestSolveSettingsDto(settings.ChoiceDisplay, settings.AllowStudentSwitch),
            Session = session,
            Images = CollectImages(session).Select(url => new OfflineImageDto { Url = url }).ToList(),
        });
    }

    public async Task<OfflineResult> CancelAsync(int instanceId, int userId, CancellationToken ct = default)
    {
        var row = await context.TestInstances.AsNoTracking()
            .Where(ti => ti.Id == instanceId && ti.Student.UserId == userId)
            .Select(ti => new
            {
                ti.IsOffline,
                ti.Status,
                ti.WorksheetId,
                ti.Worksheet.Kind,
                Answered = ti.CheckCount > 0
                    || ti.WorksheetInstanceQuestions.Any(q => q.SelectedAnswerId != null || q.AnswerPayload != null),
            })
            .FirstOrDefaultAsync(ct);
        if (row is null)
            return OfflineResult.Missing;
        if (!row.IsOffline)
            return OfflineResult.Refused(OfflineErrorCodes.NotOffline);
        if (row.Status != WorksheetInstanceStatus.Started)
            return OfflineResult.Refused(OfflineErrorCodes.NotInProgress);
        if (row.Answered)
            return OfflineResult.Refused(OfflineErrorCodes.AlreadyAnswered);

        var now = _clock.GetUtcNow().UtcDateTime;
        var strategy = context.Database.CreateExecutionStrategy();
        var removed = await strategy.ExecuteAsync(async () =>
        {
            await using var tx = await context.Database.BeginTransactionAsync(ct);
            // Same row lock as SaveAnswer (#367): an answer that commits first makes this a no-op, one that comes later
            // finds the session gone.
            var count = await context.TestInstances
                .Where(ti => ti.Id == instanceId && ti.IsOffline && ti.Status == WorksheetInstanceStatus.Started
                    && ti.CheckCount == 0
                    && !ti.WorksheetInstanceQuestions.Any(q => q.SelectedAnswerId != null || q.AnswerPayload != null))
                .ExecuteUpdateAsync(s => s
                    .SetProperty(ti => ti.IsDeleted, true)
                    .SetProperty(ti => ti.DeleteTime, (DateTime?)now)
                    .SetProperty(ti => ti.DeleteUserId, (int?)userId), ct);
            if (count == 0)
            {
                await tx.RollbackAsync(ct);
                return false;
            }

            await context.TestInstanceQuestions
                .Where(q => q.WorksheetInstanceId == instanceId)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(q => q.IsDeleted, true)
                    .SetProperty(q => q.DeleteTime, (DateTime?)now)
                    .SetProperty(q => q.DeleteUserId, (int?)userId), ct);

            // Give back the plan use the download took (self-study key of TestSessionService; assigned work had none).
            var feature = row.Kind == WorksheetKind.Activity ? EntitlementFeatures.SelfActivity : EntitlementFeatures.Practice;
            var referenceKey = $"{feature}:worksheet:{row.WorksheetId}:{userId}";
            await context.EntitlementUsages
                .Where(u => u.UserId == userId && u.FeatureKey == feature && u.ReferenceKey == referenceKey)
                .ExecuteDeleteAsync(ct);

            await tx.CommitAsync(ct);
            return true;
        });

        return removed ? OfflineResult.Done : OfflineResult.Refused(OfflineErrorCodes.AlreadyAnswered);
    }

    /// <summary>
    /// Removes the answer key and solutions from every non-example question. Example questions keep theirs: the solver
    /// shows them anyway (same rule as the online session).
    /// </summary>
    internal static void StripAnswerKey(WorksheetInstanceResultDto session)
    {
        foreach (var item in session.TestInstanceQuestions)
        {
            var q = item.Question;
            if (q is null || q.IsExample)
                continue;
            q.CorrectAnswerId = null;
            q.CorrectAnswer = null;
            q.InteractionSolution = null;
            q.PracticeCorrectAnswer = null;
            foreach (var a in q.Answers)
                a.IsCorrect = false;
        }
    }

    internal static IEnumerable<string> CollectImages(WorksheetInstanceResultDto session) =>
        session.TestInstanceQuestions
            .Select(i => i.Question)
            .Where(q => q is not null)
            .SelectMany(q => new[] { q.ImageUrl, q.ImageUrlV2, q.Passage?.ImageUrl }.Concat(q.Answers.Select(a => a.ImageUrl)))
            .Where(url => !string.IsNullOrWhiteSpace(url))
            .Select(url => url!)
            .Distinct(StringComparer.Ordinal);
}
