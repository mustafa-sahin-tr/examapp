using ExamApp.Api.Data;
using ExamApp.Api.Helpers;
using ExamApp.Api.Models.Dtos;
using ExamApp.Api.Services.Worksheets;
using ExamApp.Api.Tests.Support;
using Microsoft.EntityFrameworkCore;

namespace ExamApp.Api.Tests.Services;

/// <summary>Issue #1448: "Eminim / Emin değilim" — yalnız kendi süren oturumunda, cevaplı satırda; cevap değişince sıfırlanır.</summary>
public class TestSessionConfidenceTests : IDisposable
{
    private const int StudentUserId = 1448;
    private const int OtherUserId = 1449;

    private readonly TestDb _db = TestDb.Create();

    public void Dispose() => _db.Dispose();

    private sealed record Seeded(int InstanceId, int RowId, int RightAnswer, int WrongAnswer);

    private async Task<Seeded> SeedAsync(WorksheetInstanceStatus status = WorksheetInstanceStatus.Started)
    {
        await using var ctx = _db.NewContext();
        var grade = new Grade { Name = "5" };
        ctx.Grades.Add(grade);
        await ctx.SaveChangesAsync();

        var student = new Student { UserId = StudentUserId, StudentNumber = "S", SchoolName = "Sch", GradeId = grade.Id };
        var other = new Student { UserId = OtherUserId, StudentNumber = "O", SchoolName = "Sch", GradeId = grade.Id };
        var worksheet = new Worksheet { Name = "Test", Description = "", GradeId = grade.Id, MaxDurationSeconds = 600 };
        var question = new Question { Text = "Soru", Point = 10, InteractionType = "mcq" };
        ctx.AddRange(student, other, worksheet, question);
        await ctx.SaveChangesAsync();
        var right = new Answer { QuestionId = question.Id, Text = "A", Order = 1 };
        var wrong = new Answer { QuestionId = question.Id, Text = "B", Order = 2 };
        ctx.Answers.AddRange(right, wrong);
        await ctx.SaveChangesAsync();
        question.CorrectAnswerId = right.Id;

        var wq = new WorksheetQuestion { TestId = worksheet.Id, QuestionId = question.Id, Order = 1 };
        ctx.TestQuestions.Add(wq);
        await ctx.SaveChangesAsync();

        var instance = new WorksheetInstance
        {
            StudentId = student.Id, WorksheetId = worksheet.Id, Status = status, StartTime = DateTime.UtcNow.AddMinutes(-5),
            MaxDurationSeconds = 600,
            EndTime = WorksheetInstanceStatusRules.IsFinished(status) ? DateTime.UtcNow.AddMinutes(-1) : null,
        };
        ctx.TestInstances.Add(instance);
        await ctx.SaveChangesAsync();
        var row = new WorksheetInstanceQuestion { WorksheetInstanceId = instance.Id, WorksheetQuestionId = wq.Id };
        ctx.TestInstanceQuestions.Add(row);
        await ctx.SaveChangesAsync();
        return new Seeded(instance.Id, row.Id, right.Id, wrong.Id);
    }

    private async Task AnswerAsync(Seeded s, int answerId)
    {
        await using var ctx = _db.NewContext();
        var saved = await new TestSessionService(ctx).SaveAnswer(
            new SaveAnswerDto { TestInstanceId = s.InstanceId, TestQuestionId = s.RowId, SelectedAnswerId = answerId, TimeTaken = 5 },
            new UserProfileDto { Id = StudentUserId, KeycloakId = "kc", Role = "Student" });
        saved.Success.ShouldBeTrue(saved.Message);
    }

    private async Task<ConfidenceWriteResult> SetAsync(Seeded s, bool? confident, int userId = StudentUserId)
    {
        await using var ctx = _db.NewContext();
        return await new TestSessionService(ctx).SetConfidenceAsync(s.InstanceId, s.RowId, confident, userId);
    }

    private async Task<bool?> StoredAsync(Seeded s)
    {
        await using var ctx = _db.NewContext();
        return (await ctx.TestInstanceQuestions.AsNoTracking().SingleAsync(r => r.Id == s.RowId)).IsConfident;
    }

    [Fact]
    public async Task Answered_row_stores_the_choice_and_the_session_returns_it()
    {
        var s = await SeedAsync();
        await AnswerAsync(s, s.WrongAnswer);

        (await SetAsync(s, true)).ShouldBe(ConfidenceWriteResult.Saved);

        (await StoredAsync(s)).ShouldBe(true);
        await using var ctx = _db.NewContext();
        var result = await new TestSessionService(ctx).GetCanvasTestResultAsync(s.InstanceId, StudentUserId);
        result!.TestInstanceQuestions.ShouldHaveSingleItem().IsConfident.ShouldBe(true);
    }

    [Fact]
    public async Task Unanswered_row_is_refused_but_clearing_is_allowed()
    {
        var s = await SeedAsync();

        (await SetAsync(s, false)).ShouldBe(ConfidenceWriteResult.NotAnswered);
        (await SetAsync(s, null)).ShouldBe(ConfidenceWriteResult.Saved);
        (await StoredAsync(s)).ShouldBeNull();
    }

    [Fact]
    public async Task Changing_the_answer_clears_the_choice()
    {
        var s = await SeedAsync();
        await AnswerAsync(s, s.WrongAnswer);
        await SetAsync(s, true);

        await AnswerAsync(s, s.WrongAnswer); // aynı cevap: korunur
        (await StoredAsync(s)).ShouldBe(true);
        await AnswerAsync(s, s.RightAnswer);
        (await StoredAsync(s)).ShouldBeNull();
    }

    [Fact]
    public async Task Finished_session_is_refused()
    {
        var finished = await SeedAsync(WorksheetInstanceStatus.Completed);
        (await SetAsync(finished, true)).ShouldBe(ConfidenceWriteResult.NotInProgress);
    }

    [Fact]
    public async Task Another_students_row_is_refused()
    {
        var s = await SeedAsync();
        await AnswerAsync(s, s.RightAnswer);
        (await SetAsync(s, true, OtherUserId)).ShouldBe(ConfidenceWriteResult.NotFound);
        (await StoredAsync(s)).ShouldBeNull();
    }
}
