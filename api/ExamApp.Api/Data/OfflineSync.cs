namespace ExamApp.Api.Data;

/// <summary>
/// Issue #1378: one sync of an offline session, keyed by the client's sync id. The row is claimed before the answers are
/// written (unique (WorksheetInstanceId, SyncId)) and keeps the response, so a retried sync (lost response, app killed)
/// returns the first result and writes nothing twice.
/// </summary>
public class OfflineSync
{
    public long Id { get; set; }
    public int WorksheetInstanceId { get; set; }
    public Guid SyncId { get; set; }
    public int UserId { get; set; }

    /// <summary>When processing started (UTC); a claim without <see cref="Response"/> older than the stale window is retaken.</summary>
    public DateTime ClaimedAt { get; set; }

    /// <summary>The JSON response once processed; null while the sync runs.</summary>
    public string? Response { get; set; }
    public DateTime? CompletedAt { get; set; }
}
