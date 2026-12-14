using ExamApp.Api.Services.Streaks;

namespace ExamApp.Api.Tests.Services;

/// <summary>Issue #1450: haftalık seri — hedef gün, dondurma hakkı, bu hafta.</summary>
public class WeeklyStreakRulesTests
{
    // 14 Aralık 2026 Pazartesi.
    private static readonly DateOnly ThisMonday = new(2026, 12, 14);

    /// <summary><paramref name="weeksAgo"/> hafta önceki Pazartesi'den başlayarak <paramref name="days"/> gün.</summary>
    private static IEnumerable<DateOnly> Week(int weeksAgo, int days) =>
        Enumerable.Range(0, days).Select(i => ThisMonday.AddDays(-7 * weeksAgo + i));

    private static WeeklyStreakDto Compute(DateOnly today, params IEnumerable<DateOnly>[] weeks) =>
        WeeklyStreakRules.Compute(weeks.SelectMany(w => w).ToHashSet(), today, ThisMonday.AddDays(-7 * 20));

    [Fact]
    public void Consecutive_met_weeks_count_and_this_week_counts_once_met()
    {
        var wednesday = ThisMonday.AddDays(2);
        var dto = Compute(wednesday, Week(3, 4), Week(2, 5), Week(1, 4), Week(0, 2));

        dto.StreakWeeks.ShouldBe(3);
        dto.ThisWeek.StudiedDays.ShouldBe(2);
        dto.ThisWeek.Met.ShouldBeFalse();
        dto.ThisWeek.Days.Count.ShouldBe(7);
        dto.ThisWeek.Days.Single(d => d.IsToday).Day.ShouldBe(wednesday);
        dto.ThisWeek.Days.Count(d => d.IsFuture).ShouldBe(4);

        var met = Compute(ThisMonday.AddDays(4), Week(1, 4), Week(0, 4));
        met.StreakWeeks.ShouldBe(2);
        met.ThisWeek.Met.ShouldBeTrue();
    }

    [Fact]
    public void Four_met_weeks_earn_a_freeze_that_saves_a_short_week()
    {
        var dto = Compute(ThisMonday, Week(6, 4), Week(5, 4), Week(4, 4), Week(3, 4), Week(2, 1), Week(1, 4));

        dto.StreakWeeks.ShouldBe(5); // 4 + korunan hafta + 1
        dto.FreezesAvailable.ShouldBe(0);
        dto.LastWeekFrozen.ShouldBeFalse();
        dto.BestWeeks.ShouldBe(5);
    }

    [Fact]
    public void Short_week_without_a_freeze_resets_and_best_is_kept()
    {
        var dto = Compute(ThisMonday, Week(5, 4), Week(4, 4), Week(3, 4), Week(2, 0), Week(1, 4));

        dto.StreakWeeks.ShouldBe(1);
        dto.BestWeeks.ShouldBe(3);
    }

    [Fact]
    public void Freezes_are_capped_and_last_week_frozen_is_reported()
    {
        var weeks = Enumerable.Range(2, 12).Select(i => Week(i, 4)).Append(Week(1, 0)).ToArray();
        var dto = Compute(ThisMonday, weeks);

        dto.StreakWeeks.ShouldBe(12);
        dto.FreezesAvailable.ShouldBe(WeeklyStreakRules.MaxFreezes - 1); // 3 hak kazanılırdı, 2'de durur; biri harcandı
        dto.LastWeekFrozen.ShouldBeTrue();
    }

    [Fact]
    public void Week_starts_on_monday()
    {
        WeeklyStreakRules.WeekStart(new DateOnly(2026, 12, 20)).ShouldBe(ThisMonday); // Pazar
        WeeklyStreakRules.WeekStart(ThisMonday).ShouldBe(ThisMonday);
    }
}
