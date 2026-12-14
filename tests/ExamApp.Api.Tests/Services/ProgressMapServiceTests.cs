using ExamApp.Api.Data;
using ExamApp.Api.Models.Dtos;
using ExamApp.Api.Services.TopicPerformance;
using ExamApp.Api.Tests.Support;

namespace ExamApp.Api.Tests.Services;

/// <summary>Issue #1447: gelişim haritası — seviye kuralı, geçen haftaya göre değişim ve sıradaki adım kartları.</summary>
public sealed class ProgressMapServiceTests : IDisposable
{
    private readonly TestDb _db = TestDb.Create();
    private readonly DateTime _now = DateTime.UtcNow;
    private int _studentId;
    private int _gradeId;
    private int _otherGradeId;
    private readonly Dictionary<string, int> _topics = [];

    public ProgressMapServiceTests()
    {
        using var ctx = _db.NewContext();
        var grade = new Grade { Name = "5. Sınıf" };
        var otherGrade = new Grade { Name = "6. Sınıf" };
        var math = new Subject { Name = "Matematik" };
        var science = new Subject { Name = "Fen" };
        ctx.AddRange(grade, otherGrade, math, science);
        ctx.SaveChanges();
        var topics = new[]
        {
            new Topic { Name = "Kesirler", SubjectId = math.Id, GradeId = grade.Id },
            new Topic { Name = "Açılar", SubjectId = math.Id, GradeId = grade.Id },
            new Topic { Name = "Çokgenler", SubjectId = math.Id, GradeId = grade.Id },
            new Topic { Name = "Işık", SubjectId = science.Id, GradeId = grade.Id },
            new Topic { Name = "Oran", SubjectId = math.Id, GradeId = otherGrade.Id },
        };
        ctx.AddRange(topics);
        var student = new Student { UserId = 701, StudentNumber = "S1", SchoolName = "s", GradeId = grade.Id };
        ctx.Add(student);
        ctx.SaveChanges();
        foreach (var t in topics)
            _topics[t.Name] = t.Id;
        (_studentId, _gradeId, _otherGradeId) = (student.Id, grade.Id, otherGrade.Id);
    }

    public void Dispose() => _db.Dispose();

    private async Task<ProgressMapDto> GetAsync()
    {
        await using var ctx = _db.NewContext();
        return await new ProgressMapService(ctx).GetAsync(_studentId, _gradeId, _now);
    }

    /// <summary>Konuda <paramref name="correct"/> doğru, <paramref name="wrong"/> yanlış pratik cevabı, <paramref name="daysAgo"/> gün önce.</summary>
    private async Task AnswerAsync(string topic, int correct, int wrong, int daysAgo = 1, int difficulty = 3)
    {
        await using var ctx = _db.NewContext();
        var moment = _now.AddDays(-daysAgo);
        var session = new PracticeSession { StudentId = _studentId, GradeId = _gradeId, StartTime = moment };
        for (var i = 0; i < correct + wrong; i++)
        {
            var question = new Question { Text = "Soru", Point = 5, DifficultyLevel = difficulty, InteractionType = "mcq", TopicId = _topics[topic] };
            ctx.Questions.Add(question);
            await ctx.SaveChangesAsync();
            var right = new Answer { QuestionId = question.Id, Text = "doğru", Order = 1 };
            ctx.Answers.Add(right);
            await ctx.SaveChangesAsync();
            question.CorrectAnswerId = right.Id;
            session.Questions.Add(new PracticeSessionQuestion
            {
                QuestionId = question.Id,
                ShownAt = moment.AddSeconds(-i),
                AnsweredAt = moment.AddSeconds(-i),
                IsCorrect = i < correct,
                TimeTaken = 10,
            });
        }
        ctx.PracticeSessions.Add(session);
        await ctx.SaveChangesAsync();
    }

    [Fact]
    public async Task Lists_every_topic_of_the_grade_with_not_started_by_default()
    {
        var map = await GetAsync();

        map.Topics.Select(t => t.TopicName).ShouldBe(["Kesirler", "Açılar", "Çokgenler", "Işık"], ignoreOrder: true);
        map.Topics.ShouldAllBe(t => t.Level == ProgressLevel.NotStarted && t.PreviousLevel == null);
        map.Subjects.Select(s => s.Name).ShouldBe(["Fen", "Matematik"]);
        map.Next.Focus.ShouldBeNull();
    }

    [Theory]
    [InlineData(1, 1, ProgressLevel.Attempted)]   // 3'ten az soru
    [InlineData(4, 6, ProgressLevel.Attempted)]   // %40
    [InlineData(6, 4, ProgressLevel.Familiar)]    // %60
    [InlineData(8, 2, ProgressLevel.Proficient)]  // %80
    [InlineData(9, 0, ProgressLevel.Proficient)]  // %100 ama 10 sorudan az
    [InlineData(9, 1, ProgressLevel.Mastered)]    // %90, 10 soru
    public async Task Level_follows_the_accuracy_of_the_last_answers(int correct, int wrong, ProgressLevel expected)
    {
        await AnswerAsync("Kesirler", correct, wrong);

        (await GetAsync()).Topics.Single(t => t.TopicName == "Kesirler").Level.ShouldBe(expected);
    }

    [Fact]
    public async Task Only_the_last_twenty_answers_count_and_last_week_gives_the_trend()
    {
        await AnswerAsync("Kesirler", 2, 8, daysAgo: 20); // eski: %20
        await AnswerAsync("Kesirler", 17, 3, daysAgo: 2); // son 20: %85 → Yetkin

        var topic = (await GetAsync()).Topics.Single(t => t.TopicName == "Kesirler");
        topic.Level.ShouldBe(ProgressLevel.Proficient);
        topic.Answered.ShouldBe(20);
        topic.PreviousLevel.ShouldBe(ProgressLevel.Attempted);
    }

    [Fact]
    public async Task Topics_of_another_grade_are_not_listed()
    {
        await using (var ctx = _db.NewContext())
            (await new ProgressMapService(ctx).GetAsync(_studentId, null, _now)).Topics.ShouldBeEmpty();

        (await GetAsync()).Topics.ShouldNotContain(t => t.TopicId == _topics["Oran"]);
    }

    [Fact]
    public async Task Next_steps_pick_focus_stretch_and_keep_from_different_topics()
    {
        await AnswerAsync("Kesirler", 3, 5, daysAgo: 2);  // Denedi, 5 yanlış → Odak
        await AnswerAsync("Açılar", 8, 2, daysAgo: 3);    // Yetkin → İleri git
        await AnswerAsync("Çokgenler", 6, 4, daysAgo: 15); // Tanıdık, 15 gündür yok → Pekiştir
        await AnswerAsync("Işık", 1, 0, daysAgo: 1);      // Denedi ama yanlışı yok → Odak'ta ikinci sırada

        var next = (await GetAsync()).Next;

        next.Focus!.TopicName.ShouldBe("Kesirler");
        next.Focus.RecentWrong.ShouldBe(5);
        next.Stretch!.TopicName.ShouldBe("Açılar");
        next.Keep!.TopicName.ShouldBe("Çokgenler");
        next.Keep.DaysSinceLast.ShouldBe(15);
    }

    [Fact]
    public async Task Blank_answers_do_not_count()
    {
        await using (var ctx = _db.NewContext())
        {
            var question = new Question { Text = "Soru", Point = 5, DifficultyLevel = 1, InteractionType = "mcq", TopicId = _topics["Kesirler"] };
            ctx.Questions.Add(question);
            await ctx.SaveChangesAsync();
            var session = new PracticeSession { StudentId = _studentId, GradeId = _gradeId, StartTime = _now.AddDays(-1) };
            session.Questions.Add(new PracticeSessionQuestion { QuestionId = question.Id, ShownAt = _now.AddDays(-1), IsSkipped = true });
            ctx.PracticeSessions.Add(session);
            await ctx.SaveChangesAsync();
        }

        (await GetAsync()).Topics.Single(t => t.TopicName == "Kesirler").Level.ShouldBe(ProgressLevel.NotStarted);
    }
}
