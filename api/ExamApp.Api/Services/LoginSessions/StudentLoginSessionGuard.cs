using System.Text.Json;
using ExamApp.Api.Data;
using ExamApp.Foundation.Contracts;
using ExamApp.Foundation.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace ExamApp.Api.Services.LoginSessions;

/// <inheritdoc />
public sealed class StudentLoginSessionGuard : IStudentLoginSessionGuard
{
    /// <summary>An allowed (user, sid) pair is remembered briefly so ordinary requests skip the database.</summary>
    private static readonly TimeSpan AllowedCacheTtl = TimeSpan.FromSeconds(20);

    private readonly AppDbContext _db;
    private readonly IMemoryCache _cache;
    private readonly LoginSessionOptions _options;
    private readonly TimeProvider _clock;
    private readonly ILogger<StudentLoginSessionGuard> _logger;

    public StudentLoginSessionGuard(
        AppDbContext db,
        IMemoryCache cache,
        IOptions<LoginSessionOptions> options,
        TimeProvider clock,
        ILogger<StudentLoginSessionGuard> logger)
    {
        _db = db;
        _cache = cache;
        _options = options.Value;
        _clock = clock;
        _logger = logger;
    }

    private static string CacheKey(string keycloakUserId) => $"login-session:{keycloakUserId}";

    public async Task<LoginSessionCheck> CheckAsync(
        string keycloakUserId, string sessionId, DateTime authTime, string? deviceLabel, CancellationToken ct = default)
    {
        if (_cache.TryGetValue(CacheKey(keycloakUserId), out string? activeSid) && activeSid == sessionId)
            return LoginSessionCheck.Allow;

        // Two first requests of two logins can race on the same row: retry once on a conflict.
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                var result = await CheckOnceAsync(keycloakUserId, sessionId, authTime, deviceLabel, ct);
                if (result.Decision == LoginSessionDecision.Allowed)
                    _cache.Set(CacheKey(keycloakUserId), sessionId, AllowedCacheTtl);
                return result;
            }
            catch (DbUpdateException) when (attempt == 0)
            {
                _db.ChangeTracker.Clear();
            }
        }
    }

    private async Task<LoginSessionCheck> CheckOnceAsync(
        string keycloakUserId, string sessionId, DateTime authTime, string? deviceLabel, CancellationToken ct)
    {
        var now = _clock.GetUtcNow().UtcDateTime;
        var row = await _db.StudentLoginSessions.FirstOrDefaultAsync(s => s.KeycloakUserId == keycloakUserId, ct);
        if (row is null)
        {
            _db.StudentLoginSessions.Add(new StudentLoginSession
            {
                KeycloakUserId = keycloakUserId,
                SessionId = sessionId,
                AuthTime = authTime,
                ActivatedAt = now,
                DeviceLabel = deviceLabel,
                Version = Guid.NewGuid(),
            });
            await _db.SaveChangesAsync(ct);
            return LoginSessionCheck.Allow;
        }

        if (row.SessionId == sessionId)
            return LoginSessionCheck.Allow;

        // Same second counts as older: two logins in one second must not take the account from each other in turns.
        if (authTime <= row.AuthTime)
            return LoginSessionCheck.Replace;

        var solving = await SolvingTestNameAsync(row, now, ct);
        if (solving is not null)
            return new LoginSessionCheck(LoginSessionDecision.Blocked, solving, row.DeviceLabel, row.LastSolveAt);

        var oldSessionId = row.SessionId;
        row.SessionId = sessionId;
        row.AuthTime = authTime;
        row.ActivatedAt = now;
        row.SolvingInstanceId = null;
        row.LastSolveAt = null;
        row.DeviceLabel = deviceLabel;
        row.Version = Guid.NewGuid();
        _db.OutboxMessages.Add(new OutboxMessage
        {
            Type = OutboxEventRegistry.NameFor<StudentLoginReplacedEvent>(),
            CreatedAt = now,
            Content = JsonSerializer.Serialize(new StudentLoginReplacedEvent
            {
                EventId = Guid.NewGuid(),
                KeycloakUserId = keycloakUserId,
                OldSessionId = oldSessionId,
                ReplacedAtUtc = now,
            }),
        });
        await _db.SaveChangesAsync(ct);
        _logger.LogInformation("Student login replaced by a newer login (user {KeycloakUserId}).", keycloakUserId);
        return LoginSessionCheck.Allow;
    }

    /// <summary>Name of the test the active login is solving now, or null when it is not solving one.</summary>
    private async Task<string?> SolvingTestNameAsync(StudentLoginSession row, DateTime now, CancellationToken ct)
    {
        if (row.SolvingInstanceId is not { } instanceId || row.LastSolveAt is not { } lastSolve
            || lastSolve < now.AddSeconds(-_options.SolveWindowSeconds))
            return null;

        var instance = await _db.TestInstances
            .AsNoTracking()
            .Where(i => i.Id == instanceId)
            .Select(i => new { i.Status, i.IsOffline, i.StartTime, i.MaxDurationSeconds, i.Worksheet.Name })
            .FirstOrDefaultAsync(ct);
        if (instance is null || instance.Status != WorksheetInstanceStatus.Started || instance.IsOffline)
            return null;
        if (instance.MaxDurationSeconds is > 0 && instance.StartTime.AddSeconds(instance.MaxDurationSeconds.Value) <= now)
            return null; // time is up: the test is over even if nobody pressed "finish"
        return instance.Name ?? string.Empty;
    }

    public async Task<bool> HeartbeatAsync(
        string keycloakUserId, string sessionId, int studentId, int testInstanceId, CancellationToken ct = default)
    {
        var ownsOpenSession = await _db.TestInstances.AnyAsync(
            i => i.Id == testInstanceId && i.StudentId == studentId && i.Status == WorksheetInstanceStatus.Started && !i.IsOffline,
            ct);
        if (!ownsOpenSession)
            return false;

        var now = _clock.GetUtcNow().UtcDateTime;
        var updated = await _db.StudentLoginSessions
            .Where(s => s.KeycloakUserId == keycloakUserId && s.SessionId == sessionId)
            .ExecuteUpdateAsync(u => u
                .SetProperty(s => s.SolvingInstanceId, testInstanceId)
                .SetProperty(s => s.LastSolveAt, now), ct);
        return updated > 0;
    }
}
