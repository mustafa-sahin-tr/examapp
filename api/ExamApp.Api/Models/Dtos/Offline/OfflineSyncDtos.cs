using System.ComponentModel.DataAnnotations;
using ExamApp.Api.Data;

namespace ExamApp.Api.Models.Dtos.Offline;

/// <summary>
/// Issue #1378 (slice 2): everything the tablet app collected offline for one session. The client makes a new
/// <see cref="SyncId"/> per batch and resends the same id on retry: a repeated id returns the first result.
/// </summary>
public sealed class OfflineSyncRequestDto
{
    [Required]
    public Guid SyncId { get; set; }

    /// <summary>Latest answer per item (an item may appear once). Answers already on the server are overwritten.</summary>
    [MaxLength(OfflineSyncLimits.MaxAnswers)]
    public List<OfflineAnswerDto> Answers { get; set; } = new();

    /// <summary>Drawings per item (#1310), saved before <see cref="Finish"/>.</summary>
    [MaxLength(OfflineSyncLimits.MaxAnswers)]
    public List<SessionDrawingItemDto>? Drawings { get; set; }

    /// <summary>Finish the session after the answers (the student tapped Finish offline).</summary>
    public bool Finish { get; set; }

    /// <summary>Activity active time for the finish (#572); ignored for tests.</summary>
    public int? ActiveSeconds { get; set; }
}

public sealed class OfflineAnswerDto
{
    /// <summary>The session item id (<c>testInstanceQuestions[].id</c> in the package).</summary>
    public int InstanceQuestionId { get; set; }
    public int? SelectedAnswerId { get; set; }
    public string? AnswerPayload { get; set; }

    [Range(0, 86_400)]
    public int TimeTaken { get; set; }
}

public sealed class OfflineSyncResultDto
{
    public Guid SyncId { get; set; }
    public int SavedAnswers { get; set; }

    /// <summary>Answers the server could not take (unknown item, invalid payload); the rest are saved.</summary>
    public List<OfflineRejectedAnswerDto> RejectedAnswers { get; set; } = new();

    public bool DrawingsSaved { get; set; }
    public WorksheetInstanceStatus Status { get; set; }
}

public sealed record OfflineRejectedAnswerDto(int InstanceQuestionId, string ErrorCode);

public static class OfflineSyncLimits
{
    public const int MaxAnswers = 500;

    /// <summary>A claim older than this without a response is from a crashed request and is taken over by a retry.</summary>
    public static readonly TimeSpan StaleClaim = TimeSpan.FromMinutes(2);
}
