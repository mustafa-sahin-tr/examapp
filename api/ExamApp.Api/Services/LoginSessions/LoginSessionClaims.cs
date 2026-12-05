using System.Security.Claims;

namespace ExamApp.Api.Services.LoginSessions;

/// <summary>Issue #1372: reads the Keycloak login of a request (raw JWT names, or the names .NET maps them to).</summary>
public static class LoginSessionClaims
{
    private const string MappedSid = ClaimTypes.Sid;
    private const string MappedAuthTime = ClaimTypes.AuthenticationInstant;

    public static string? SessionId(ClaimsPrincipal user) => user.FindFirstValue("sid") ?? user.FindFirstValue(MappedSid);

    public static string? UserId(ClaimsPrincipal user) => user.FindFirstValue(ClaimTypes.NameIdentifier) ?? user.FindFirstValue("sub");

    public static DateTime? AuthTime(ClaimsPrincipal user)
    {
        var raw = user.FindFirstValue("auth_time") ?? user.FindFirstValue(MappedAuthTime);
        if (long.TryParse(raw, out var seconds))
            return DateTimeOffset.FromUnixTimeSeconds(seconds).UtcDateTime;
        return DateTime.TryParse(raw, System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out var parsed)
            ? parsed
            : null;
    }

    /// <summary>Only plain student accounts have one login; teachers, admins and parents keep several devices.</summary>
    public static bool AppliesTo(ClaimsPrincipal user) =>
        user.Identity?.IsAuthenticated == true
        && user.IsInRole("Student")
        && !user.IsInRole("Teacher") && !user.IsInRole("Admin") && !user.IsInRole("Parent");

    /// <summary>Short device / browser label from a User-Agent ("iPad · Safari"), never the full string.</summary>
    public static string? DeviceLabel(string? userAgent)
    {
        if (string.IsNullOrWhiteSpace(userAgent))
            return null;
        var ua = userAgent;
        string device = ua.Contains("iPad", StringComparison.Ordinal) ? "iPad"
            : ua.Contains("iPhone", StringComparison.Ordinal) ? "iPhone"
            : ua.Contains("Android", StringComparison.Ordinal) ? (ua.Contains("Mobile", StringComparison.Ordinal) ? "Android phone" : "Android tablet")
            : ua.Contains("Windows", StringComparison.Ordinal) ? "Windows"
            : ua.Contains("Mac OS X", StringComparison.Ordinal) ? "Mac"
            : ua.Contains("CrOS", StringComparison.Ordinal) ? "Chromebook"
            : ua.Contains("Linux", StringComparison.Ordinal) ? "Linux"
            : "";
        string browser = ua.Contains("Edg/", StringComparison.Ordinal) ? "Edge"
            : ua.Contains("Firefox/", StringComparison.Ordinal) ? "Firefox"
            : ua.Contains("Chrome/", StringComparison.Ordinal) || ua.Contains("CriOS/", StringComparison.Ordinal) ? "Chrome"
            : ua.Contains("Safari/", StringComparison.Ordinal) ? "Safari"
            : "";
        var label = string.Join(" · ", new[] { device, browser }.Where(s => s.Length > 0));
        return label.Length == 0 ? null : label;
    }
}
