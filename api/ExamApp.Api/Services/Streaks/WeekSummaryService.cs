using ExamApp.Api.Data;
using ExamApp.Api.Models.Dtos;
using ExamApp.Api.Services.Dashboard;
using ExamApp.Api.Services.TopicPerformance;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace ExamApp.Api.Services.Streaks;

public interface IWeekSummaryService
{
    /// <summary>Son tamamlanmış haftanın (geçen Pazartesi–Pazar) özeti.</summary>
    Task<WeekSummaryDto> GetLastWeekAsync(int studentId, CancellationToken ct = default);
}

/// <summary>
/// Issue #1451 "Haftam": geçen haftanın hikâye kartları için özet — cevaplanan soru ve doğru, çalışılan gün, en çok gelişen konu, yeni
/// Usta olunan konular ve haftalık seri. Cevaplar <see cref="StudentAnswerReader"/> (boşlar sayılmaz); seviye kuralı
/// <see cref="ProgressLevels"/>. Başka öğrencilerle kıyas yok.
/// </summary>
public sealed class WeekSummaryService(
    AppDbContext db,
    ILocalDayCalendar calendar,
    IWeeklyStreakService streaks,
    IOptions<LearningOutcomeMasteryOptions>? options = null) : IWeekSummaryService
{
    /// <summary>"En çok gelişen" için hem bu hafta hem önceki 4 haftada konuda gereken en az cevap.</summary>
    public const int MinAnswersForImprovement = 5;

    /// <summary>Gelişimin kıyaslandığı önceki dönem (hafta).</summary>
    public const int BaselineWeeks = 4;

    private readonly LearningOutcomeMasteryOptions _rules = options?.Value ?? new LearningOutcomeMasteryOptions();

    public async Task<WeekSummaryDto> GetLastWeekAsync(int studentId, CancellationToken ct = default)
    {
        var weekStart = WeeklyStreakRules.WeekStart(calendar.Today).AddDays(-7);
        var weekEnd = weekStart.AddDays(7);
        var startUtc = calendar.StartOfDayUtc(weekStart);
        var endUtc = calendar.StartOfDayUtc(weekEnd);
        var baselineUtc = calendar.StartOfDayUtc(weekStart.AddDays(-7 * BaselineWeeks));

        var answers = (await new StudentAnswerReader(db).ReadAsync(studentId, endUtc.AddDays(-_rules.LookbackDays), endUtc, ct))
            .Where(a => a.Outcome != StudentAnswerOutcome.Blank)
            .ToList();
        var week = answers.Where(a => a.At >= startUtc && a.At < endUtc).ToList();

        var summary = new WeekSummaryDto
        {
            WeekStart = weekStart,
            Answered = week.Count,
            Correct = week.Count(a => a.Outcome == StudentAnswerOutcome.Correct),
            StudiedDays = week
                .Select(a => DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(a.At, DateTimeKind.Utc), calendar.TimeZone)))
                .Distinct()
                .Count(),
            StreakWeeks = (await streaks.GetAsync(studentId, ct)).StreakWeeks,
        };
        if (week.Count == 0)
            return summary;

        var weekTopics = week.Where(a => a.Question.EffectiveTopicId is not null).Select(a => a.Question.EffectiveTopicId!.Value).Distinct().ToList();
        var topics = await db.Topics.AsNoTracking().IgnoreQueryFilters()
            .Where(t => weekTopics.Contains(t.Id))
            .Select(t => new { t.Id, t.Name, SubjectName = t.Subject.Name })
            .ToDictionaryAsync(t => t.Id, ct);

        var byTopic = answers.Where(a => a.Question.EffectiveTopicId is { } id && topics.ContainsKey(id))
            .GroupBy(a => a.Question.EffectiveTopicId!.Value)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(a => a.At).ToList());

        foreach (var (topicId, list) in byTopic)
        {
            var topic = topics[topicId];
            var inWeek = list.Where(a => a.At >= startUtc).ToList();
            var baseline = list.Where(a => a.At >= baselineUtc && a.At < startUtc).ToList();
            if (inWeek.Count >= MinAnswersForImprovement && baseline.Count >= MinAnswersForImprovement)
            {
                var from = Accuracy(baseline);
                var to = Accuracy(inWeek);
                if (to > from && (summary.MostImproved is null || to - from > summary.MostImproved.ToPct - summary.MostImproved.FromPct))
                    summary.MostImproved = new WeekSummaryTopicDto
                    {
                        TopicId = topicId, TopicName = topic.Name, SubjectName = topic.SubjectName, FromPct = from, ToPct = to,
                    };
            }

            var before = ProgressLevels.Of(list.Where(a => a.At < startUtc).Take(_rules.RecentAnswers).ToList(), _rules);
            var after = ProgressLevels.Of(list.Take(_rules.RecentAnswers).ToList(), _rules);
            if (after > before)
                summary.LevelUps.Add(new WeekSummaryLevelUpDto
                {
                    TopicId = topicId, TopicName = topic.Name, SubjectName = topic.SubjectName, From = before, To = after,
                });
        }
        summary.LevelUps = summary.LevelUps.OrderByDescending(l => l.To).ThenBy(l => l.TopicName).ToList();
        return summary;
    }

    private static decimal Accuracy(List<StudentAnswer> answers) =>
        Math.Round(answers.Count(a => a.Outcome == StudentAnswerOutcome.Correct) * 100m / answers.Count, 0);
}

public class WeekSummaryDto
{
    /// <summary>Özetlenen haftanın Pazartesi'si.</summary>
    public DateOnly WeekStart { get; set; }
    public int Answered { get; set; }
    public int Correct { get; set; }
    public int StudiedDays { get; set; }
    public int StreakWeeks { get; set; }

    /// <summary>Doğruluğu önceki 4 haftaya göre en çok artan konu (iki dönemde de en az 5 cevap); yoksa null.</summary>
    public WeekSummaryTopicDto? MostImproved { get; set; }

    /// <summary>Hafta içinde seviyesi yükselen konular (en yüksek yeni seviye önce).</summary>
    public List<WeekSummaryLevelUpDto> LevelUps { get; set; } = [];
}

public class WeekSummaryTopicDto
{
    public int TopicId { get; set; }
    public string TopicName { get; set; } = string.Empty;
    public string SubjectName { get; set; } = string.Empty;
    public decimal FromPct { get; set; }
    public decimal ToPct { get; set; }
}

public class WeekSummaryLevelUpDto
{
    public int TopicId { get; set; }
    public string TopicName { get; set; } = string.Empty;
    public string SubjectName { get; set; } = string.Empty;
    public ProgressLevel From { get; set; }
    public ProgressLevel To { get; set; }
}
