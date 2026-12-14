using ExamApp.Api.Data;
using ExamApp.Api.Services.Streaks;
using ExamApp.Api.Tests.Support;

namespace ExamApp.Api.Tests.Services;

/// <summary>Issue #1450: çalışma niyeti — yazma, güncelleme, kırpma, boşla silme.</summary>
public sealed class StudyIntentionServiceTests : IDisposable
{
    private readonly TestDb _db = TestDb.Create();
    private readonly int _studentId;

    public StudyIntentionServiceTests()
    {
        using var ctx = _db.NewContext();
        var grade = new Grade { Name = "5" };
        ctx.Add(grade);
        ctx.SaveChanges();
        var student = new Student { UserId = 14501, StudentNumber = "S", SchoolName = "s", GradeId = grade.Id };
        ctx.Add(student);
        ctx.SaveChanges();
        _studentId = student.Id;
    }

    public void Dispose() => _db.Dispose();

    private async Task<T> UseAsync<T>(Func<StudyIntentionService, Task<T>> work)
    {
        await using var ctx = _db.NewContext();
        return await work(new StudyIntentionService(ctx));
    }

    [Fact]
    public async Task Saves_updates_and_trims()
    {
        (await UseAsync(s => s.GetAsync(_studentId))).ShouldBeNull();

        await UseAsync(s => s.SaveAsync(_studentId, new StudyIntentionDto { When = "  17:30 ", Where = "Odam", Obstacle = "Telefon", Then = "ilk 5 soruyu bitiririm" }));
        var saved = await UseAsync(s => s.SaveAsync(_studentId, new StudyIntentionDto { When = "18:00", Where = "Odam", Obstacle = new string('x', 500), Then = "x" }));

        saved!.When.ShouldBe("18:00");
        saved.Obstacle!.Length.ShouldBe(StudentStudyIntention.ObstacleMax);
        await using var ctx = _db.NewContext();
        ctx.StudentStudyIntentions.Count(i => i.StudentId == _studentId).ShouldBe(1);
    }

    [Fact]
    public async Task All_blank_removes_the_row()
    {
        await UseAsync(s => s.SaveAsync(_studentId, new StudyIntentionDto { When = "17:30" }));

        (await UseAsync(s => s.SaveAsync(_studentId, new StudyIntentionDto { When = " ", Where = null }))).ShouldBeNull();

        (await UseAsync(s => s.GetAsync(_studentId))).ShouldBeNull();
    }
}
