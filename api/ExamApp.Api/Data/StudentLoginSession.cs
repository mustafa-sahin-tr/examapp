using System;
using System.ComponentModel.DataAnnotations;

namespace ExamApp.Api.Data;

/// <summary>
/// Issue #1372: the one active login of a student account (one row per student, keyed by the Keycloak user id).
/// The exam API compares every student request's Keycloak session (<c>sid</c>, <c>auth_time</c>) with this row: an older
/// login is refused (replaced), a newer login takes over unless the active one is solving a test right now.
/// "Solving" comes from the solve pages' heartbeat (<see cref="SolvingInstanceId"/>, <see cref="LastSolveAt"/>).
/// </summary>
public class StudentLoginSession
{
    [Key]
    [MaxLength(64)]
    public string KeycloakUserId { get; set; } = string.Empty;

    /// <summary>Keycloak session id (<c>sid</c>) of the active login.</summary>
    [MaxLength(64)]
    public string SessionId { get; set; } = string.Empty;

    /// <summary>When that login was made (Keycloak <c>auth_time</c>, UTC). A request whose login is older is refused.</summary>
    public DateTime AuthTime { get; set; }

    /// <summary>When this login became the active one (UTC).</summary>
    public DateTime ActivatedAt { get; set; }

    /// <summary>Test session the active login last reported from a solve page; null when none.</summary>
    public int? SolvingInstanceId { get; set; }

    /// <summary>Time of that report (UTC). A newer login is refused only while this is recent and the test is unfinished.</summary>
    public DateTime? LastSolveAt { get; set; }

    /// <summary>Short device / browser label of the active login (from the User-Agent), shown in the refusal.</summary>
    [MaxLength(80)]
    public string? DeviceLabel { get; set; }

    /// <summary>Optimistic concurrency: two first requests of two logins race on the same row.</summary>
    [ConcurrencyCheck]
    public Guid Version { get; set; }
}
