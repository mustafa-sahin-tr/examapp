namespace ExamApp.Api.Services.LoginSessions;

/// <summary>Result of <see cref="IStudentLoginSessionGuard.CheckAsync"/> for one student request (issue #1372).</summary>
public enum LoginSessionDecision
{
    /// <summary>The request's login is (now) the active one.</summary>
    Allowed,

    /// <summary>A newer login of the account took over; this device must sign in again.</summary>
    Replaced,

    /// <summary>A newer login, refused: the active login is solving a test right now.</summary>
    Blocked,
}

public sealed record LoginSessionCheck(
    LoginSessionDecision Decision,
    string? TestName = null,
    string? DeviceLabel = null,
    DateTime? LastSolveAt = null)
{
    public static readonly LoginSessionCheck Allow = new(LoginSessionDecision.Allowed);
    public static readonly LoginSessionCheck Replace = new(LoginSessionDecision.Replaced);
}

/// <summary>
/// Issue #1372 — one login per student account. Not solving a test on the other device: the newest login wins and the
/// older one is ended. Solving a test there (a solve page reported within <see cref="LoginSessionOptions.SolveWindowSeconds"/>
/// and the test is unfinished): the new login is refused until that test ends or the reports stop.
/// </summary>
public interface IStudentLoginSessionGuard
{
    Task<LoginSessionCheck> CheckAsync(
        string keycloakUserId, string sessionId, DateTime authTime, string? deviceLabel, CancellationToken ct = default);

    /// <summary>
    /// A solve page of the active login reports that test session <paramref name="testInstanceId"/> is open. Ignored
    /// (false) when the login is not the active one or the session is not the student's unfinished online session.
    /// </summary>
    Task<bool> HeartbeatAsync(
        string keycloakUserId, string sessionId, int studentId, int testInstanceId, CancellationToken ct = default);
}

public sealed class LoginSessionOptions
{
    public const string Section = "LoginSession";

    /// <summary>Off: every login works side by side (the behaviour before #1372).</summary>
    public bool Enabled { get; set; } = true;

    /// <summary>How long after the last solve-page report the test still counts as being solved (solve pages report every minute).</summary>
    public int SolveWindowSeconds { get; set; } = 180;
}
