using ExamApp.Api.Data;
using ExamApp.Api.Models.Dtos;
using ExamApp.Api.Services.Dashboard;
using ExamApp.Api.Services.Streaks;
using ExamApp.Api.Tests.Support;

namespace ExamApp.Api.Tests.Services;

/// <summary>Issue #1451: geçen haftanın özeti — sayılar, en çok gelişen konu, seviye atlayan konular.</summary>
public sealed class WeekSummaryServiceTests : IDisposable
{
    private readonly TestDb _db = TestDb.Create();
    private readonly LocalDayCalendar _calendar = LocalDayCalendar.Default;
    private readonly DateOnly _lastMonday;
    private int _studentId;
    private int _gradeId;
    private readonly Dictionary<string, int> _topics = [];

    public WeekSummaryServiceTests()
    {
        _lastMonday = WeeklyStreakRules.WeekStart(_calendar.Today).AddDays(-7);
        using var ctx = _db.NewContext();
        var grade = new Grade { Name = "5" };
        var math = new Subject { Name = "Matematik" };
        ctx.AddRange(grade, math);
        ctx.SaveChanges();
        foreach (var name in new[] { "Kesirler", "Açılar" })
        {
            var topic = new Topic { Name = name, SubjectId = math.Id, GradeId = grade.Id };
            ctx.Add(topic);
            ctx.SaveChanges();
            _topics[name] = topic.Id;
        }
        var student = new Student { UserId = 1451, StudentNumber = "S", SchoolName = "s", GradeId = grade.Id };
        ctx.Add(student);
        ctx.SaveChanges();
        (_studentId, _gradeId) = (student.Id, grade.Id);
    }

    public void Dispose() => _db.Dispose();

    /// <summary>Yerel günün öğlesinde pratik cevapları.</summary>
    private async Task AnswerAsync(string topic, DateOnly day, int correct, int wrong)
    {
        await using var ctx = _db.NewContext();
        var moment = _calendar.StartOfDayUtc(day).AddHours(12);
        var session = new PracticeSession { StudentId = _studentId, GradeId = _gradeId, StartTime = moment };
        for (var i = 0; i < correct + wrong; i++)
        {
            var question = new Question { Text = "Soru", Point = 5, DifficultyLevel = 3, InteractionType = "mcq", TopicId = _topics[topic] };
            ctx.Questions.Add(question);
            await ctx.SaveChangesAsync();
            var right = new Answer { QuestionId = question.Id, Text = "A", Order = 1 };
            ctx.Answers.Add(right);
            await ctx.SaveChangesAsync();
            question.CorrectAnswerId = right.Id;
            session.Questions.Add(new PracticeSessionQuestion
            {
                QuestionId = question.Id, ShownAt = moment.AddSeconds(-i), AnsweredAt = moment.AddSeconds(-i), IsCorrect = i < correct, TimeTaken = 10,
            });
        }
        ctx.PracticeSessions.Add(session);
        await ctx.SaveChangesAsync();
    }

    private async Task<WeekSummaryDto> GetAsync()
    {
        await using var ctx = _db.NewContext();
        return await new WeekSummaryService(ctx, _calendar, new WeeklyStreakService(ctx, _calendar)).GetLastWeekAsync(_studentId);
    }

    [Fact]
    public async Task Empty_week_has_zero_counts()
    {
        var summary = await GetAsync();

        summary.WeekStart.ShouldBe(_lastMonday);
        (summary.Answered, summary.StudiedDays, summary.MostImproved, summary.LevelUps.Count).ShouldBe((0, 0, (WeekSummaryTopicDto?)null, 0));
    }

    [Fact]
    public async Task Counts_the_week_and_finds_the_most_improved_topic_and_level_ups()
    {
        await AnswerAsync("Kesirler", _lastMonday.AddDays(-10), 2, 4); // önce: %33, Denedi
        await AnswerAsync("Kesirler", _lastMonday, 4, 1);
        await AnswerAsync("Kesirler", _lastMonday.AddDays(2), 5, 0); // hafta: 9/10 = %90
        await AnswerAsync("Açılar", _lastMonday.AddDays(-9), 4, 1);
        await AnswerAsync("Açılar", _lastMonday.AddDays(3), 4, 1); // değişmedi
        await AnswerAsync("Açılar", _calendar.Today, 3, 0); // bu hafta: sayılmaz

        var summary = await GetAsync();

        summary.Answered.ShouldBe(15);
        summary.Correct.ShouldBe(13);
        summary.StudiedDays.ShouldBe(3);
        summary.MostImproved!.TopicName.ShouldBe("Kesirler");
        (summary.MostImproved.FromPct, summary.MostImproved.ToPct).ShouldBe((33m, 90m));
        summary.LevelUps.ShouldHaveSingleItem().TopicName.ShouldBe("Kesirler");
        summary.LevelUps[0].From.ShouldBe(ProgressLevel.Attempted);
        summary.LevelUps[0].To.ShouldBe(ProgressLevel.Familiar); // son 16 cevap: 11 doğru = %69
    }
}
