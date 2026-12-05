using System;

namespace ExamApp.Foundation.Contracts;

/// <summary>
/// Issue #1372 — a student signed in on another device and the older login was replaced (one login per student account).
/// The exam API writes it in the same transaction that makes the new login active; auth-api ends the old Keycloak session
/// so its refresh token stops working. The exam API already refuses the old session's tokens on its own, so this event only
/// makes the old device fall back to the login page sooner and keeps Keycloak's session list honest.
///
/// Security: auth-api checks that <see cref="OldSessionId"/> is one of <see cref="KeycloakUserId"/>'s sessions before
/// ending it; the event never ends a session of another user.
/// </summary>
public class StudentLoginReplacedEvent
{
    /// <summary>Idempotency key.</summary>
    public Guid EventId { get; set; }

    /// <summary>Keycloak user id (<c>sub</c>) of the student.</summary>
    public string KeycloakUserId { get; set; } = string.Empty;

    /// <summary>Keycloak session id (<c>sid</c>) of the login that was replaced.</summary>
    public string OldSessionId { get; set; } = string.Empty;

    /// <summary>When the new login became the active one (UTC).</summary>
    public DateTime ReplacedAtUtc { get; set; }
}
