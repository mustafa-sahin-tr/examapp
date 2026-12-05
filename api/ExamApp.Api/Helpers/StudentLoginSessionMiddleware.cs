using ExamApp.Api.Services.LoginSessions;
using Microsoft.Extensions.Options;

namespace ExamApp.Api.Helpers;

/// <summary>
/// Issue #1372: one login per student account. Runs after authentication on every student request:
/// <list type="bullet">
/// <item>older login (a newer one took over) → 401 <c>{ "code": "sessionReplaced" }</c>; the app signs out with a note;</item>
/// <item>newer login while the active one is solving a test → 409 <c>{ "code": "loginBlockedByActiveTest", … }</c>; the app
/// tells the student and signs this device out;</item>
/// <item>otherwise the request goes on (a newer login takes over silently).</item>
/// </list>
/// Tokens without <c>sid</c> / <c>auth_time</c> are let through unchanged.
/// </summary>
public sealed class StudentLoginSessionMiddleware
{
    public const string ReplacedCode = "sessionReplaced";
    public const string BlockedCode = "loginBlockedByActiveTest";

    private readonly RequestDelegate _next;

    public StudentLoginSessionMiddleware(RequestDelegate next) => _next = next;

    public async Task InvokeAsync(HttpContext context, IOptions<LoginSessionOptions> options)
    {
        var user = context.User;
        if (!options.Value.Enabled || !LoginSessionClaims.AppliesTo(user))
        {
            await _next(context);
            return;
        }

        var userId = LoginSessionClaims.UserId(user);
        var sessionId = LoginSessionClaims.SessionId(user);
        var authTime = LoginSessionClaims.AuthTime(user);
        if (string.IsNullOrEmpty(userId) || string.IsNullOrEmpty(sessionId) || authTime is null)
        {
            await _next(context);
            return;
        }

        var guard = context.RequestServices.GetRequiredService<IStudentLoginSessionGuard>();
        var check = await guard.CheckAsync(
            userId, sessionId, authTime.Value, LoginSessionClaims.DeviceLabel(context.Request.Headers.UserAgent.ToString()),
            context.RequestAborted);

        switch (check.Decision)
        {
            case LoginSessionDecision.Replaced:
                context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                await context.Response.WriteAsJsonAsync(new { code = ReplacedCode }, context.RequestAborted);
                return;
            case LoginSessionDecision.Blocked:
                context.Response.StatusCode = StatusCodes.Status409Conflict;
                await context.Response.WriteAsJsonAsync(new
                {
                    code = BlockedCode,
                    testName = check.TestName,
                    deviceLabel = check.DeviceLabel,
                    lastActivityAt = check.LastSolveAt,
                }, context.RequestAborted);
                return;
            default:
                await _next(context);
                return;
        }
    }
}
