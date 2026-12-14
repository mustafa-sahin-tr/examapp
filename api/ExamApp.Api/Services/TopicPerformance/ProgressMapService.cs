using ExamApp.Api.Data;
using ExamApp.Api.Models.Dtos;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using ExamApp.Api.Services;

namespace ExamApp.Api.Services.TopicPerformance;

public interface IProgressMapService
{
    /// <summary>Çağıran, öğrenciye erişim hakkını kendi denetler.</summary>
    Task<ProgressMapDto> GetAsync(int studentId, int? gradeId, DateTime now, CancellationToken ct = default);

    /// <summary>Takip edilen dersleri yazar; sınıfın dersleri dışındaki kimlikler atlanır, boş liste varsayılana döndürür.</summary>
    Task SetFollowedAsync(int studentId, int? gradeId, IReadOnlyCollection<int> subjectIds, CancellationToken ct = default);
}

/// <summary>
/// Issue #1447: öğrencinin sınıfındaki her konunun ustalık seviyesi ve geçen haftaya göre değişimi, ayrıca üç "sıradaki adım".
/// Hangi cevabın sayıldığı <see cref="StudentAnswerReader"/> (#497 ile aynı); seviye kuralı <see cref="ProgressLevels"/>, eşikleri
/// kazanım seviyesiyle (#696, <see cref="LearningOutcomeMasteryOptions"/>) aynı. Başka öğrencilerle kıyas yoktur.
/// </summary>
public sealed class ProgressMapService(AppDbContext db, IOptions<LearningOutcomeMasteryOptions>? options = null) : IProgressMapService
{
    private readonly LearningOutcomeMasteryOptions _rules = options?.Value ?? new LearningOutcomeMasteryOptions();

    /// <summary>"Geçen hafta" seviyesi bu kadar gün önceki duruma göre.</summary>
    public const int TrendDays = 7;

    /// <summary>Odak ve İleri git kartları yalnız bu kadar gün içinde çalışılmış konulardan seçilir.</summary>
    public const int ActiveDays = 28;

    /// <summary>Pekiştir kartı: bu kadar gündür çalışılmamış, en az Tanıdık konu.</summary>
    public const int StaleDays = 10;

    public async Task<ProgressMapDto> GetAsync(int studentId, int? gradeId, DateTime now, CancellationToken ct = default)
    {
        if (gradeId is not { } grade)
            return new ProgressMapDto();

        var topics = await db.Topics.AsNoTracking()
            .Where(t => t.GradeId == grade)
            .Select(t => new { t.Id, t.Name, t.SubjectId, SubjectName = t.Subject.Name })
            .ToListAsync(ct);
        if (topics.Count == 0)
            return new ProgressMapDto { GradeId = grade };

        var byTopic = (await new StudentAnswerReader(db).ReadAsync(studentId, now.AddDays(-_rules.LookbackDays), now, ct))
            .Where(a => a.Outcome != StudentAnswerOutcome.Blank && a.Question.EffectiveTopicId is not null)
            .GroupBy(a => a.Question.EffectiveTopicId!.Value)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(a => a.At).ToList());

        var trendCut = now.AddDays(-TrendDays);
        var activeCut = now.AddDays(-ActiveDays);
        var items = topics.Select(t =>
        {
            var answers = byTopic.GetValueOrDefault(t.Id) ?? [];
            var recent = answers.Take(_rules.RecentAnswers).ToList();
            var before = answers.Where(a => a.At < trendCut).Take(_rules.RecentAnswers).ToList();
            var last = answers.FirstOrDefault()?.At;
            return new ProgressMapTopicDto
            {
                TopicId = t.Id,
                TopicName = t.Name,
                SubjectId = t.SubjectId,
                SubjectName = t.SubjectName,
                Level = ProgressLevels.Of(recent, _rules),
                // Geçen hafta hiç cevabı yoksa ve bu hafta başladıysa değişim "yeni" sayılır; ekranda ok yerine sayı gösterilir.
                PreviousLevel = before.Count > 0 ? ProgressLevels.Of(before, _rules) : null,
                Answered = recent.Count,
                AccuracyPct = recent.Count > 0
                    ? Math.Round(recent.Count(a => a.Outcome == StudentAnswerOutcome.Correct) * 100m / recent.Count, 1)
                    : null,
                RecentWrong = answers.Count(a => a.At >= activeCut && a.Outcome == StudentAnswerOutcome.Wrong),
                LastAnsweredAt = last,
                DaysSinceLast = last is { } at ? (int)Math.Floor((now - at).TotalDays) : null,
            };
        }).ToList();

        var codes = await db.Subjects.AsNoTracking()
            .Where(s => items.Select(i => i.SubjectId).Distinct().Contains(s.Id))
            .ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        var chosen = await db.StudentFollowedSubjects.AsNoTracking()
            .Where(f => f.StudentId == studentId)
            .Select(f => f.SubjectId)
            .ToListAsync(ct);
        var turkish = StringComparer.Create(System.Globalization.CultureInfo.GetCultureInfo("tr-TR"), false);
        var subjects = items
            .GroupBy(i => (i.SubjectId, i.SubjectName))
            .Select(g =>
            {
                var isCore = codes.GetValueOrDefault(g.Key.SubjectId) is { } code && ProgramService.CoreSubjectCodes.Contains(code);
                var hasAnswers = g.Any(t => t.Answered > 0);
                return new ProgressMapSubjectDto
                {
                    Id = g.Key.SubjectId, Name = g.Key.SubjectName, IsCore = isCore, HasAnswers = hasAnswers,
                    Followed = chosen.Count > 0 ? chosen.Contains(g.Key.SubjectId) : isCore || hasAnswers,
                };
            })
            .OrderByDescending(s => s.IsCore)
            .ThenBy(s => s.Name, turkish)
            .ToList();
        // Ana ders kodu olmayan sınıfta (eski veri) hiçbir ders takipte görünmesin diye: varsayılan boşsa hepsi.
        if (chosen.Count == 0 && !subjects.Any(s => s.Followed))
            subjects.ForEach(s => s.Followed = true);
        var followed = subjects.Where(s => s.Followed).Select(s => s.Id).ToHashSet();

        return new ProgressMapDto
        {
            GradeId = grade,
            Subjects = subjects,
            FollowCustomized = chosen.Count > 0,
            Topics = items,
            Next = NextSteps(items.Where(i => followed.Contains(i.SubjectId)).ToList()),
        };
    }

    public async Task SetFollowedAsync(int studentId, int? gradeId, IReadOnlyCollection<int> subjectIds, CancellationToken ct = default)
    {
        var valid = gradeId is { } grade
            ? await db.Topics.AsNoTracking().Where(t => t.GradeId == grade && subjectIds.Contains(t.SubjectId)).Select(t => t.SubjectId).Distinct().ToListAsync(ct)
            : [];
        var existing = await db.StudentFollowedSubjects.Where(f => f.StudentId == studentId).ToListAsync(ct);
        db.StudentFollowedSubjects.RemoveRange(existing);
        db.StudentFollowedSubjects.AddRange(valid.Select(id => new StudentFollowedSubject { StudentId = studentId, SubjectId = id }));
        await db.SaveChangesAsync(ct);
    }

    /// <summary>Üç kart, her biri ayrı konu; uygun konu yoksa o kart null.</summary>
    internal static ProgressMapNextDto NextSteps(IReadOnlyList<ProgressMapTopicDto> items)
    {
        var used = new HashSet<int>();
        ProgressMapTopicDto? Pick(IEnumerable<ProgressMapTopicDto> candidates)
        {
            var pick = candidates.FirstOrDefault(c => !used.Contains(c.TopicId));
            if (pick is not null)
                used.Add(pick.TopicId);
            return pick;
        }

        var active = items.Where(i => i.DaysSinceLast is { } d && d < ActiveDays).ToList();
        var focus = Pick(active
            .Where(i => i.Level is ProgressLevel.Attempted or ProgressLevel.Familiar)
            .OrderBy(i => i.Level)
            .ThenByDescending(i => i.RecentWrong)
            .ThenBy(i => i.AccuracyPct));
        var stretch = Pick(active
            .Where(i => i.Level is ProgressLevel.Proficient or ProgressLevel.Mastered)
            // Önce Yetkin: bir üst seviyeye en yakın olan.
            .OrderBy(i => i.Level)
            .ThenByDescending(i => i.AccuracyPct)
            .ThenBy(i => i.DaysSinceLast));
        var keep = Pick(items
            .Where(i => i.Level >= ProgressLevel.Familiar && i.DaysSinceLast is { } d && d >= StaleDays)
            .OrderByDescending(i => i.DaysSinceLast));

        return new ProgressMapNextDto { Focus = focus, Stretch = stretch, Keep = keep };
    }
}

/// <summary>
/// Issue #1447: konunun ustalık seviyesi, öğrencinin o konudaki son <see cref="LearningOutcomeMasteryOptions.RecentAnswers"/> cevaplanmış
/// sorusundan (boşlar sayılmaz). Kazanım seviyesiyle (#696) aynı eşikler; altına "Denedi" eklenir: hiç yok → Başlamadın; 3'ten az soru ya da
/// doğruluk %50 altı → Denedi; <c>ProficientPct</c> altı → Tanıdık; <c>MasteredPct</c> ve <c>MasteredMinAnswers</c> → Usta; yoksa Yetkin.
/// </summary>
public static class ProgressLevels
{
    public const int MinForLevel = 3;
    public const int AttemptedBelowPct = 50;

    public static ProgressLevel Of(IReadOnlyCollection<StudentAnswer> answers, LearningOutcomeMasteryOptions rules)
    {
        if (answers.Count == 0)
            return ProgressLevel.NotStarted;
        var accuracy = answers.Count(a => a.Outcome == StudentAnswerOutcome.Correct) * 100m / answers.Count;
        if (answers.Count < MinForLevel || accuracy < AttemptedBelowPct)
            return ProgressLevel.Attempted;
        if (accuracy < rules.ProficientPct)
            return ProgressLevel.Familiar;
        return accuracy >= rules.MasteredPct && answers.Count >= rules.MasteredMinAnswers ? ProgressLevel.Mastered : ProgressLevel.Proficient;
    }
}
