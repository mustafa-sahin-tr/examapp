using ExamApp.Api.Data;
using ExamApp.Api.Services.LoginSessions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace ExamApp.Api.Controllers;

public sealed class LoginSessionHeartbeatDto
{
    public int TestInstanceId { get; set; }
}

/// <summary>
/// Issue #1372: solve pages report every minute that a test is open on this login, so a login on another device is refused
/// while the test goes on. Gateway: <c>/api/exam/login-session</c>.
/// </summary>
[ApiController]
[Route("api/login-session")]
[Authorize(Roles = "Student")]
public class LoginSessionController : BaseController
{
    private readonly IStudentLoginSessionGuard _guard;
    private readonly AppDbContext _db;

    public LoginSessionController(IStudentLoginSessionGuard guard, AppDbContext db)
    {
        _guard = guard;
        _db = db;
    }

    /// <summary>204 always (a report that does not apply is ignored): the page must not show errors for it.</summary>
    [HttpPost("heartbeat")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> Heartbeat([FromBody] LoginSessionHeartbeatDto request, CancellationToken ct)
    {
        var keycloakUserId = LoginSessionClaims.UserId(User);
        var sessionId = LoginSessionClaims.SessionId(User);
        if (request.TestInstanceId <= 0 || string.IsNullOrEmpty(keycloakUserId) || string.IsNullOrEmpty(sessionId)
            || !LoginSessionClaims.AppliesTo(User))
            return NoContent();

        var user = await GetAuthenticatedUserAsync(ct);
        if (!IsResolvedUser(user))
            return NoContent();
        var studentId = await _db.Students.Where(s => s.UserId == user.Id).Select(s => (int?)s.Id).FirstOrDefaultAsync(ct);
        if (studentId is null)
            return NoContent();

        await _guard.HeartbeatAsync(keycloakUserId, sessionId, studentId.Value, request.TestInstanceId, ct);
        return NoContent();
    }
}
