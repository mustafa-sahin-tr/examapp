using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ExamApp.Api.Data;
using ExamApp.Api.IntegrationTests.Infrastructure;
using ExamApp.Api.Models.Dtos;
using ExamApp.Api.Models.Dtos.Offline;
using ExamApp.Api.Services.Entitlements;
using ExamApp.Api.Services.Worksheets;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace ExamApp.Api.IntegrationTests;

/// <summary>
/// Issue #1378 (slice 1) — offline package on real PostgreSQL: download goes through the start flow and moves the time
/// limit to the device, the package never carries the answer key, the expiry sweep leaves offline sessions alone, and
/// cancel removes an unanswered download and gives its plan use back.
/// </summary>
public class OfflineSessionsPostgresTests(IntegrationApiFactory factory) : IntegrationTestBase(factory)
{
    private const int Limit = 600;

    private static int NewUserId() => 1_000_000 + Random.Shared.Next(0, 900_000_000);

    private sealed record Seed(int UserId, int StudentId, int WorksheetId, int QuestionId, int CorrectAnswerId, int WrongAnswerId, int GradeId);

    private Task<Seed> SeedAsync(int? limit = Limit) => WithDbAsync(async db =>
    {
        var userId = NewUserId();
        var grade = new Grade { Name = "5" };
        db.Grades.Add(grade);
        await db.SaveChangesAsync();

        var question = new Question { Text = "1+1?", Point = 10, DifficultyLevel = 1, PracticeCorrectAnswer = "2" };
        var worksheet = new Worksheet { Name = "Çevrimdışı", Description = "", GradeId = grade.Id, MaxDurationSeconds = limit ?? 0 };
        var student = new Student { UserId = userId, StudentNumber = $"S{userId}", SchoolName = "Okul", GradeId = grade.Id };
        db.AddRange(question, worksheet, student);
        await db.SaveChangesAsync();

        var correct = new Answer { QuestionId = question.Id, Text = "2", Tag = "A" };
        var wrong = new Answer { QuestionId = question.Id, Text = "3", Tag = "B" };
        db.Answers.AddRange(correct, wrong);
        await db.SaveChangesAsync();
        question.CorrectAnswerId = correct.Id;
        db.TestQuestions.Add(new WorksheetQuestion { TestId = worksheet.Id, QuestionId = question.Id, Order = 1 });
        await db.SaveChangesAsync();
        return new Seed(userId, student.Id, worksheet.Id, question.Id, correct.Id, wrong.Id, grade.Id);
    });

    private Task<HttpClient> StudentAsync(Seed seed) => ClientAsAsync(seed.UserId, "Student", $"kc-{seed.UserId}", "Student");

    private Task<WorksheetInstance> InstanceAsync(int id) =>
        WithDbAsync(db => db.TestInstances.AsNoTracking().IgnoreQueryFilters().FirstAsync(i => i.Id == id));

    private static async Task<string?> ErrorCodeAsync(HttpResponseMessage response) =>
        (await response.Content.ReadFromJsonAsync<JsonElement>(Json)).GetProperty("errorCode").GetString();

    [Fact]
    public async Task Download_marks_the_session_offline_and_the_package_has_no_answer_key()
    {
        var seed = await SeedAsync();
        var client = await StudentAsync(seed);

        var response = await client.PostAsync($"/api/offline/worksheets/{seed.WorksheetId}", null);

        response.StatusCode.ShouldBe(HttpStatusCode.OK);
        var raw = await response.Content.ReadAsStringAsync();
        var package = JsonSerializer.Deserialize<OfflinePackageDto>(raw, Json)!;
        package.FormatVersion.ShouldBe(OfflinePackageDto.CurrentFormatVersion);
        package.WorksheetId.ShouldBe(seed.WorksheetId);
        package.TimeLimitSeconds.ShouldBe(Limit);
        package.SolveSettings.ShouldNotBeNull();

        var question = package.Session.TestInstanceQuestions.ShouldHaveSingleItem().Question;
        question.Answers.Select(a => a.Id).ShouldBe([seed.CorrectAnswerId, seed.WrongAnswerId], ignoreOrder: true);
        question.CorrectAnswerId.ShouldBeNull();
        question.CorrectAnswer.ShouldBeNull();
        question.PracticeCorrectAnswer.ShouldBeNull();
        question.Answers.ShouldAllBe(a => !a.IsCorrect);
        raw.ShouldNotContain($"\"correctAnswerId\":{seed.CorrectAnswerId}");

        var instance = await InstanceAsync(package.InstanceId);
        instance.IsOffline.ShouldBeTrue();
        instance.Status.ShouldBe(WorksheetInstanceStatus.Started);
        instance.MaxDurationSeconds.ShouldBeNull();
        instance.OfflineTimeLimitSeconds.ShouldBe(Limit);
        instance.OfflineDownloadedAt.ShouldNotBeNull();

        // Download again (e.g. the app lost its files): same session, still offline, limit kept.
        var again = await client.PostAsync($"/api/offline/worksheets/{seed.WorksheetId}", null);
        again.StatusCode.ShouldBe(HttpStatusCode.OK);
        var second = (await again.Content.ReadFromJsonAsync<OfflinePackageDto>(Json))!;
        second.InstanceId.ShouldBe(package.InstanceId);
        second.TimeLimitSeconds.ShouldBe(Limit);

        var get = await client.GetAsync($"/api/offline/sessions/{package.InstanceId}/package");
        get.StatusCode.ShouldBe(HttpStatusCode.OK);
        (await get.Content.ReadAsStringAsync()).ShouldNotContain($"\"correctAnswerId\":{seed.CorrectAnswerId}");
    }

    [Fact]
    public async Task Expiry_sweep_leaves_an_old_offline_session_open()
    {
        var seed = await SeedAsync();
        var client = await StudentAsync(seed);
        var package = (await (await client.PostAsync($"/api/offline/worksheets/{seed.WorksheetId}", null))
            .Content.ReadFromJsonAsync<OfflinePackageDto>(Json))!;
        await WithDbAsync(db => db.TestInstances.Where(i => i.Id == package.InstanceId)
            .ExecuteUpdateAsync(s => s.SetProperty(i => i.StartTime, DateTime.UtcNow.AddDays(-2))));

        using (var scope = Factory.Services.CreateScope())
            await scope.ServiceProvider.GetRequiredService<IExpiredTestInstanceSweepJob>().SweepAsync();

        (await InstanceAsync(package.InstanceId)).Status.ShouldBe(WorksheetInstanceStatus.Started);
    }

    [Fact]
    public async Task Timed_session_answered_online_cannot_go_offline()
    {
        var seed = await SeedAsync();
        var client = await StudentAsync(seed);
        var start = (await (await client.PostAsync($"/api/worksheet/start-test/{seed.WorksheetId}", null))
            .Content.ReadFromJsonAsync<TestStartResultDto>(Json))!;
        var tiqId = await WithDbAsync(db => db.TestInstanceQuestions.Where(q => q.WorksheetInstanceId == start.InstanceId).Select(q => q.Id).FirstAsync());
        (await client.PostAsJsonAsync("/api/worksheet/save-answer", new SaveAnswerDto
        {
            TestInstanceId = start.InstanceId, TestQuestionId = tiqId, SelectedAnswerId = seed.WrongAnswerId, TimeTaken = 3
        })).StatusCode.ShouldBe(HttpStatusCode.OK);

        var response = await client.PostAsync($"/api/offline/worksheets/{seed.WorksheetId}", null);

        response.StatusCode.ShouldBe(HttpStatusCode.Conflict);
        (await ErrorCodeAsync(response)).ShouldBe(OfflineErrorCodes.TimedSessionInProgress);
        var instance = await InstanceAsync(start.InstanceId);
        instance.IsOffline.ShouldBeFalse();
        instance.MaxDurationSeconds.ShouldBe(Limit);
    }

    [Fact]
    public async Task Untimed_session_answered_online_can_go_offline()
    {
        var seed = await SeedAsync(limit: null);
        var client = await StudentAsync(seed);
        var start = (await (await client.PostAsync($"/api/worksheet/start-test/{seed.WorksheetId}", null))
            .Content.ReadFromJsonAsync<TestStartResultDto>(Json))!;

        var response = await client.PostAsync($"/api/offline/worksheets/{seed.WorksheetId}", null);

        response.StatusCode.ShouldBe(HttpStatusCode.OK);
        var package = (await response.Content.ReadFromJsonAsync<OfflinePackageDto>(Json))!;
        package.InstanceId.ShouldBe(start.InstanceId);
        package.TimeLimitSeconds.ShouldBeNull();
    }

    [Fact]
    public async Task Cancel_removes_an_unanswered_download_and_gives_back_the_plan_use()
    {
        var seed = await SeedAsync();
        var client = await StudentAsync(seed);
        var package = (await (await client.PostAsync($"/api/offline/worksheets/{seed.WorksheetId}", null))
            .Content.ReadFromJsonAsync<OfflinePackageDto>(Json))!;
        var key = $"{EntitlementFeatures.Practice}:worksheet:{seed.WorksheetId}:{seed.UserId}";
        // The start flow records the use only when a plan is required; make sure a row exists either way.
        await WithDbAsync(async db =>
        {
            if (!await db.EntitlementUsages.AnyAsync(u => u.ReferenceKey == key))
            {
                db.EntitlementUsages.Add(new EntitlementUsage
                {
                    UserId = seed.UserId, FeatureKey = EntitlementFeatures.Practice, ReferenceKey = key, UsedAtUtc = DateTime.UtcNow
                });
                await db.SaveChangesAsync();
            }
        });

        var response = await client.DeleteAsync($"/api/offline/sessions/{package.InstanceId}");

        response.StatusCode.ShouldBe(HttpStatusCode.NoContent);
        (await InstanceAsync(package.InstanceId)).IsDeleted.ShouldBeTrue();
        (await WithDbAsync(db => db.EntitlementUsages.AnyAsync(u => u.ReferenceKey == key))).ShouldBeFalse();
        (await client.GetAsync($"/api/offline/sessions/{package.InstanceId}/package")).StatusCode.ShouldBe(HttpStatusCode.NotFound);

        // A new download opens a new session.
        var again = (await (await client.PostAsync($"/api/offline/worksheets/{seed.WorksheetId}", null))
            .Content.ReadFromJsonAsync<OfflinePackageDto>(Json))!;
        again.InstanceId.ShouldNotBe(package.InstanceId);
    }

    [Fact]
    public async Task Cancel_is_refused_once_the_session_has_an_answer()
    {
        var seed = await SeedAsync(limit: null);
        var client = await StudentAsync(seed);
        var package = (await (await client.PostAsync($"/api/offline/worksheets/{seed.WorksheetId}", null))
            .Content.ReadFromJsonAsync<OfflinePackageDto>(Json))!;
        (await client.PostAsJsonAsync("/api/worksheet/save-answer", new SaveAnswerDto
        {
            TestInstanceId = package.InstanceId,
            TestQuestionId = package.Session.TestInstanceQuestions[0].Id,
            SelectedAnswerId = seed.CorrectAnswerId,
            TimeTaken = 3,
        })).StatusCode.ShouldBe(HttpStatusCode.OK);

        var response = await client.DeleteAsync($"/api/offline/sessions/{package.InstanceId}");

        response.StatusCode.ShouldBe(HttpStatusCode.Conflict);
        (await ErrorCodeAsync(response)).ShouldBe(OfflineErrorCodes.AlreadyAnswered);
        (await InstanceAsync(package.InstanceId)).IsDeleted.ShouldBeFalse();
    }

    [Fact]
    public async Task Another_students_session_is_not_found_and_online_sessions_have_no_package()
    {
        var owner = await SeedAsync(limit: null);
        var other = await SeedAsync(limit: null);
        var ownerClient = await StudentAsync(owner);
        var package = (await (await ownerClient.PostAsync($"/api/offline/worksheets/{owner.WorksheetId}", null))
            .Content.ReadFromJsonAsync<OfflinePackageDto>(Json))!;
        var otherClient = await StudentAsync(other);

        (await otherClient.GetAsync($"/api/offline/sessions/{package.InstanceId}/package")).StatusCode.ShouldBe(HttpStatusCode.NotFound);
        (await otherClient.DeleteAsync($"/api/offline/sessions/{package.InstanceId}")).StatusCode.ShouldBe(HttpStatusCode.NotFound);

        var online = (await (await otherClient.PostAsync($"/api/worksheet/start-test/{other.WorksheetId}", null))
            .Content.ReadFromJsonAsync<TestStartResultDto>(Json))!;
        var response = await otherClient.GetAsync($"/api/offline/sessions/{online.InstanceId}/package");
        response.StatusCode.ShouldBe(HttpStatusCode.Conflict);
        (await ErrorCodeAsync(response)).ShouldBe(OfflineErrorCodes.NotOffline);
    }
}
