using ExamApp.Api.Data;
using ExamApp.Api.Services.Dashboard;
using ExamApp.Api.Services.TopicPerformance;

namespace ExamApp.Api.Services.Streaks;

public interface IWeeklyStreakService
{
    Task<WeeklyStreakDto> GetAsync(int studentId, CancellationToken ct = default);
}

/// <summary>
/// Issue #1450: haftalık seri. Günlük seri yerine haftada <see cref="WeeklyStreakRules.GoalDays"/> gün çalışmak (en az bir soru cevaplamak,
/// test ya da pratik; <see cref="StudentAnswerReader"/>). Hafta Pazartesi başlar, gün yerel takvimdir (<see cref="ILocalDayCalendar"/>).
/// Ek tablo yok: seri her istekte son <see cref="WeeklyStreakRules.LookbackWeeks"/> haftadan hesaplanır, kural <see cref="WeeklyStreakRules"/>.
/// </summary>
public sealed class WeeklyStreakService(AppDbContext db, ILocalDayCalendar calendar) : IWeeklyStreakService
{
    public async Task<WeeklyStreakDto> GetAsync(int studentId, CancellationToken ct = default)
    {
        var today = calendar.Today;
        var thisWeek = WeeklyStreakRules.WeekStart(today);
        var firstWeek = thisWeek.AddDays(-7 * WeeklyStreakRules.LookbackWeeks);
        var answers = await new StudentAnswerReader(db).ReadAsync(studentId, calendar.StartOfDayUtc(firstWeek), DateTime.UtcNow, ct);
        var days = answers
            .Where(a => a.Outcome != StudentAnswerOutcome.Blank)
            .Select(a => DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(a.At, DateTimeKind.Utc), calendar.TimeZone)))
            .ToHashSet();
        return WeeklyStreakRules.Compute(days, today, firstWeek);
    }
}

/// <summary>Issue #1450: haftalık seri kuralı (saf; test edilir).</summary>
public static class WeeklyStreakRules
{
    /// <summary>Haftanın "tamam" sayılması için çalışılan gün.</summary>
    public const int GoalDays = 4;

    /// <summary>Art arda bu kadar tamam hafta bir dondurma hakkı kazandırır.</summary>
    public const int WeeksPerFreeze = 4;

    /// <summary>Aynı anda tutulabilen en çok hak.</summary>
    public const int MaxFreezes = 2;

    /// <summary>Seriye bakılan geçmiş (tamamlanmış hafta sayısı).</summary>
    public const int LookbackWeeks = 52;

    public static DateOnly WeekStart(DateOnly day) => day.AddDays(-(((int)day.DayOfWeek + 6) % 7));

    /// <summary>
    /// Eskiden yeniye tamamlanmış haftalar: hedef tuttuysa seri +1 (art arda <see cref="WeeksPerFreeze"/> tamam haftada bir hak, en çok
    /// <see cref="MaxFreezes"/>); tutmadıysa ve seri sürüyorsa bir hak harcanır, seri bozulmaz ama artmaz; hak yoksa seri sıfırlanır.
    /// Bu hafta: hedef tuttuysa seriye eklenir; tutmadıysa hafta bitene kadar seri olduğu gibi kalır.
    /// </summary>
    public static WeeklyStreakDto Compute(IReadOnlySet<DateOnly> studiedDays, DateOnly today, DateOnly firstWeek)
    {
        var thisWeek = WeekStart(today);
        int streak = 0, best = 0, freezes = 0, metInRow = 0;
        var lastWeekFrozen = false;
        for (var week = WeekStart(firstWeek); week < thisWeek; week = week.AddDays(7))
        {
            var count = Enumerable.Range(0, 7).Count(i => studiedDays.Contains(week.AddDays(i)));
            lastWeekFrozen = false;
            if (count >= GoalDays)
            {
                streak++;
                metInRow++;
                if (metInRow % WeeksPerFreeze == 0 && freezes < MaxFreezes)
                    freezes++;
            }
            else if (streak > 0 && freezes > 0)
            {
                freezes--;
                metInRow = 0;
                lastWeekFrozen = true;
            }
            else
            {
                streak = 0;
                metInRow = 0;
            }
            best = Math.Max(best, streak);
        }

        var days = Enumerable.Range(0, 7)
            .Select(i => thisWeek.AddDays(i))
            .Select(d => new WeeklyStreakDayDto { Day = d, Studied = studiedDays.Contains(d), IsToday = d == today, IsFuture = d > today })
            .ToList();
        var studied = days.Count(d => d.Studied);
        var met = studied >= GoalDays;
        var current = streak + (met ? 1 : 0);
        return new WeeklyStreakDto
        {
            GoalDays = GoalDays,
            StreakWeeks = current,
            BestWeeks = Math.Max(best, current),
            FreezesAvailable = freezes,
            LastWeekFrozen = lastWeekFrozen,
            ThisWeek = new WeeklyStreakWeekDto { WeekStart = thisWeek, StudiedDays = studied, Met = met, Days = days },
        };
    }
}

public class WeeklyStreakDto
{
    public int GoalDays { get; set; }

    /// <summary>Hedefi tutan art arda hafta (bu hafta tuttuysa dahil).</summary>
    public int StreakWeeks { get; set; }
    public int BestWeeks { get; set; }
    public int FreezesAvailable { get; set; }

    /// <summary>Geçen hafta hedef tutmadı ama bir hak seriyi korudu.</summary>
    public bool LastWeekFrozen { get; set; }
    public WeeklyStreakWeekDto ThisWeek { get; set; } = new();
}

public class WeeklyStreakWeekDto
{
    public DateOnly WeekStart { get; set; }
    public int StudiedDays { get; set; }
    public bool Met { get; set; }
    public List<WeeklyStreakDayDto> Days { get; set; } = [];
}

public class WeeklyStreakDayDto
{
    public DateOnly Day { get; set; }
    public bool Studied { get; set; }
    public bool IsToday { get; set; }
    public bool IsFuture { get; set; }
}
