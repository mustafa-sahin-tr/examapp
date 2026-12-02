using ExamApp.Api.Services.Storage;
using ExamApp.Api.Services.Worksheets;

namespace ExamApp.Api.Models.Dtos.Offline;

/// <summary>
/// Issue #1378: everything the tablet app needs to solve a session without a connection. Never carries the answer key
/// or solutions (<see cref="Services.Offline.OfflineSessionService.StripAnswerKey"/>): those come after sync, from the
/// normal result endpoint.
/// </summary>
public sealed class OfflinePackageDto
{
    /// <summary>Bumped when the package shape changes in a way an older app cannot read.</summary>
    public const int CurrentFormatVersion = 1;

    public int FormatVersion { get; init; } = CurrentFormatVersion;
    public int InstanceId { get; init; }
    public int WorksheetId { get; init; }
    public DateTime DownloadedAt { get; init; }

    /// <summary>Time limit for the device timer (seconds); null = no limit. The server does not enforce it offline.</summary>
    public int? TimeLimitSeconds { get; init; }

    public TestSolveSettingsDto SolveSettings { get; init; } = default!;

    /// <summary>The session as the solver reads it (same shape as <c>GET worksheet/test-canvas-instance/{id}</c>).</summary>
    public WorksheetInstanceResultDto Session { get; init; } = default!;

    /// <summary>
    /// Every image the session shows (question and its v2 variant, passage, choice), deduplicated. Signed URLs valid for hours: the app
    /// downloads them right after the package, never at solve time.
    /// </summary>
    public List<OfflineImageDto> Images { get; init; } = new();
}

public sealed class OfflineImageDto
{
    [StorageUrl(StorageArea.QuestionImage)]
    public string Url { get; init; } = default!;
}

public static class OfflineErrorCodes
{
    /// <summary>Mock exam sessions are never offline (fixed start, shared timing).</summary>
    public const string MockExamNotOffline = "MockExamNotOffline";

    /// <summary>The session is finished (completed / expired): nothing to download or cancel.</summary>
    public const string NotInProgress = "NotInProgress";

    /// <summary>A timed session already started online with answers: its server-side timer keeps running.</summary>
    public const string TimedSessionInProgress = "TimedSessionInProgress";

    /// <summary>The session was not downloaded for offline use.</summary>
    public const string NotOffline = "NotOffline";

    /// <summary>Cancel refused: the session already has answers.</summary>
    public const string AlreadyAnswered = "AlreadyAnswered";

    /// <summary>Sync: the same item appears twice in one batch.</summary>
    public const string DuplicateItem = "DuplicateItem";

    /// <summary>Sync: another request is processing the same sync id right now; retry shortly.</summary>
    public const string SyncInProgress = "SyncInProgress";

    /// <summary>Sync answer: the item is not in this session.</summary>
    public const string UnknownItem = "UnknownItem";
}
