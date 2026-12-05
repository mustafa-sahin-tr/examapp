using ExamApp.Api.Data;
using ExamApp.Api.Services.LoginSessions;
using ExamApp.Api.Tests.Support;
using ExamApp.Foundation.Contracts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Shouldly;
using Xunit;

namespace ExamApp.Api.Tests.Services.LoginSessions;

/// <summary>Issue #1372: one login per student — newest login wins unless the active one is solving a test.</summary>
public sealed class StudentLoginSessionGuardTests : IDisposable
{
    private const string Kc = "kc-student-1";
    private static readonly DateTime T0 = new(2026, 12, 5, 10, 0, 0, DateTimeKind.Utc);

    private readonly TestDb _db = TestDb.Create();
    private readonly FixedTimeProvider _clock = new(new DateTimeOffset(T0.AddMinutes(30)));

    public void Dispose() => _db.Dispose();

    private StudentLoginSessionGuard Guard(AppDbContext ctx) =>
        new(ctx, new MemoryCache(new MemoryCacheOptions()), Options.Create(new LoginSessionOptions()), _clock,
            NullLogger<StudentLoginSessionGuard>.Instance);

    private async Task<LoginSessionCheck> CheckAsync(string sid, DateTime authTime, string? device = null)
    {
        await using var ctx = _db.NewContext();
        return await Guard(ctx).CheckAsync(Kc, sid, authTime, device);
    }

    private async Task<(int studentId, int instanceId)> SeedOpenTestAsync(int? maxDurationSeconds = null, bool offline = false)
    {
        await using var ctx = _db.NewContext();
        var grade = new Grade { Name = "G" };
        ctx.Grades.Add(grade);
        await ctx.SaveChangesAsync();
        var student = new Student { UserId = 7, StudentNumber = "S7", SchoolName = "School" };
        var worksheet = new Worksheet { Name = "Kesirler testi", Description = "", GradeId = grade.Id };
        ctx.Students.Add(student);
        ctx.Worksheets.Add(worksheet);
        await ctx.SaveChangesAsync();
        var instance = new WorksheetInstance
        {
            StudentId = student.Id,
            WorksheetId = worksheet.Id,
            StartTime = _clock.Now.UtcDateTime.AddMinutes(-5),
            Status = WorksheetInstanceStatus.Started,
            MaxDurationSeconds = maxDurationSeconds,
            IsOffline = offline,
        };
        ctx.TestInstances.Add(instance);
        await ctx.SaveChangesAsync();
        return (student.Id, instance.Id);
    }

    private async Task<bool> HeartbeatAsync(string sid, int studentId, int instanceId)
    {
        await using var ctx = _db.NewContext();
        return await Guard(ctx).HeartbeatAsync(Kc, sid, studentId, instanceId);
    }

    private async Task<List<StudentLoginReplacedEvent>> ReplacedEventsAsync()
    {
        await using var ctx = _db.NewContext();
        var rows = await ctx.OutboxMessages.Where(m => m.Type == OutboxEventRegistry.NameFor<StudentLoginReplacedEvent>()).ToListAsync();
        return rows.Select(r => System.Text.Json.JsonSerializer.Deserialize<StudentLoginReplacedEvent>(r.Content)!).ToList();
    }

    [Fact]
    public async Task FirstLogin_IsAllowed_AndBecomesActive()
    {
        (await CheckAsync("a", T0, "iPad · Safari")).Decision.ShouldBe(LoginSessionDecision.Allowed);
        (await CheckAsync("a", T0)).Decision.ShouldBe(LoginSessionDecision.Allowed);

        await using var ctx = _db.NewContext();
        var row = await ctx.StudentLoginSessions.SingleAsync();
        row.SessionId.ShouldBe("a");
        row.DeviceLabel.ShouldBe("iPad · Safari");
    }

    [Fact]
    public async Task NewerLogin_NotSolving_TakesOver_OldLoginIsReplaced_AndAuthApiIsTold()
    {
        await CheckAsync("a", T0);

        (await CheckAsync("b", T0.AddMinutes(10))).Decision.ShouldBe(LoginSessionDecision.Allowed);
        (await CheckAsync("a", T0)).Decision.ShouldBe(LoginSessionDecision.Replaced);

        var events = await ReplacedEventsAsync();
        events.Count.ShouldBe(1);
        events[0].KeycloakUserId.ShouldBe(Kc);
        events[0].OldSessionId.ShouldBe("a");
    }

    [Fact]
    public async Task NewerLogin_WhileActiveLoginSolvesATest_IsBlocked_AndActiveLoginKeepsWorking()
    {
        await CheckAsync("a", T0, "Windows · Chrome");
        var (studentId, instanceId) = await SeedOpenTestAsync();
        (await HeartbeatAsync("a", studentId, instanceId)).ShouldBeTrue();

        var check = await CheckAsync("b", T0.AddMinutes(10));

        check.Decision.ShouldBe(LoginSessionDecision.Blocked);
        check.TestName.ShouldBe("Kesirler testi");
        check.DeviceLabel.ShouldBe("Windows · Chrome");
        (await CheckAsync("a", T0)).Decision.ShouldBe(LoginSessionDecision.Allowed);
        (await ReplacedEventsAsync()).ShouldBeEmpty();
    }

    [Fact]
    public async Task OpenTestWithoutRecentHeartbeat_DoesNotBlock()
    {
        // Opened and forgotten: the solve page stopped reporting (device asleep, login gone), so the test is not going on.
        await CheckAsync("a", T0);
        var (studentId, instanceId) = await SeedOpenTestAsync();
        await HeartbeatAsync("a", studentId, instanceId);
        _clock.Now = _clock.Now.AddSeconds(new LoginSessionOptions().SolveWindowSeconds + 1);

        (await CheckAsync("b", T0.AddMinutes(10))).Decision.ShouldBe(LoginSessionDecision.Allowed);
    }

    [Fact]
    public async Task FinishedOrTimedOutOrOfflineTest_DoesNotBlock()
    {
        await CheckAsync("a", T0);
        var (studentId, instanceId) = await SeedOpenTestAsync(maxDurationSeconds: 60); // started 5 min ago: time is up
        await HeartbeatAsync("a", studentId, instanceId);

        (await CheckAsync("b", T0.AddMinutes(10))).Decision.ShouldBe(LoginSessionDecision.Allowed);
    }

    [Fact]
    public async Task OfflineSession_IsNotReportedAsSolving()
    {
        await CheckAsync("a", T0);
        var (studentId, instanceId) = await SeedOpenTestAsync(offline: true);

        (await HeartbeatAsync("a", studentId, instanceId)).ShouldBeFalse();
        (await CheckAsync("b", T0.AddMinutes(10))).Decision.ShouldBe(LoginSessionDecision.Allowed);
    }

    [Fact]
    public async Task Heartbeat_FromAReplacedLogin_OrForSomeoneElsesTest_IsIgnored()
    {
        await CheckAsync("a", T0);
        var (studentId, instanceId) = await SeedOpenTestAsync();
        await CheckAsync("b", T0.AddMinutes(10));

        (await HeartbeatAsync("a", studentId, instanceId)).ShouldBeFalse();
        (await HeartbeatAsync("b", studentId + 1, instanceId)).ShouldBeFalse();
        (await HeartbeatAsync("b", studentId, instanceId)).ShouldBeTrue();
    }

    [Fact]
    public async Task LoginInTheSameSecond_CountsAsOlder_SoTwoDevicesDoNotTakeTurns()
    {
        await CheckAsync("a", T0);

        (await CheckAsync("b", T0)).Decision.ShouldBe(LoginSessionDecision.Replaced);
        (await CheckAsync("a", T0)).Decision.ShouldBe(LoginSessionDecision.Allowed);
    }

    [Theory]
    [InlineData("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", "iPad · Safari")]
    [InlineData("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", "Windows · Chrome")]
    [InlineData("Mozilla/5.0 (Linux; Android 15; TB330FU) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", "Android tablet · Chrome")]
    [InlineData("", null)]
    public void DeviceLabel_IsShort(string userAgent, string? expected) =>
        LoginSessionClaims.DeviceLabel(userAgent).ShouldBe(expected);
}
