using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;

namespace ExamApp.Api.Services.BookImport;

/// <summary>#1421: the model's corrected test (not an activity section), in book order.</summary>
public sealed record RepairedTest(int FileFrom, int FileTo, int Unit, int TestNo, string? Title, bool Exam, string? Key, int? Questions);

/// <summary>#1421: what the repair step did and what its AI call cost; kept in the setup summary for the confirm screen.</summary>
public sealed record BookSetupRepairNote(int Before, int After, bool Applied, string? Reason, long InputTokens = 0, long OutputTokens = 0,
    decimal CostUsd = 0);

/// <summary>
/// Issue #1421: the setup planner flags inconsistencies (orphan key rows, tests without a key, key length ≠ questions on the
/// pages) but cannot resolve them. When a plan has such problems the strong model gets a text brief of the plan (plus images of
/// doubtful pages) and proposes the corrected test list; <see cref="Apply"/> checks the proposal in code and uses it only when it
/// is consistent and has strictly fewer problems. Activity sections are never changed.
/// </summary>
public static class BookSetupRepair
{
    /// <summary>A test changed by the repair step (confirm screen chip).</summary>
    public const string FlagRepaired = "repaired";

    /// <summary>Doubtful pages sent as images (cost cap).</summary>
    public const int MaxImagePages = 12;

    private const string KeyLabelPrefix = "K";

    private static bool IsActivity(PlannedTest t) => t.Flags.Contains(BookSetupPlanner.FlagActivity);

    /// <summary>Problems the repair step tries to remove: tests without a key (when the book has one), key length ≠ questions seen, orphan rows.</summary>
    public static int Problems(BookSetupPlan plan) =>
        plan.Tests.Count(t => !IsActivity(t) &&
                              (t.Flags.Contains(BookSetupPlanner.FlagNoKey) || t.Flags.Contains(BookSetupPlanner.FlagKeyMismatch)))
        + (plan.OrphanRows?.Count ?? 0);

    /// <summary>Only a book with an answer key can be repaired (keys are what the checks compare against).</summary>
    public static bool Needed(BookSetupPlan plan) =>
        plan.AnswerKeyRanges.Count > 0 && plan.Tests.Any(t => !IsActivity(t)) && Problems(plan) > 0;

    /// <summary>
    /// Answer key pages that may be misread test pages: first those that yielded no key row, then those followed later in the
    /// book by test pages (a key in the middle of the book); at most <see cref="MaxImagePages"/>.
    /// </summary>
    public static IReadOnlyList<int> DoubtfulPages(IReadOnlyList<SurveyedPage> pages, IEnumerable<AnswerKeyRow> keyRows)
    {
        var read = keyRows.Select(r => r.KeyPage).ToHashSet();
        var keyPages = pages.Where(p => p.Kind == BookPageKind.AnswerKey).Select(p => p.FilePage).Distinct().Order().ToList();
        var lastTest = pages.Where(p => p.Kind is BookPageKind.Test).Select(p => p.FilePage).DefaultIfEmpty(0).Max();
        return keyPages.Where(p => !read.Contains(p))
            .Concat(keyPages.Where(p => read.Contains(p) && p < lastTest))
            .Take(MaxImagePages)
            .Order()
            .ToList();
    }

    /// <summary>Key label of a planned test's key in the brief ("K12"); orphan rows keep their own label ("1-09", "S03").</summary>
    public static string KeyLabel(PlannedTest test) => $"{KeyLabelPrefix}{test.Order}";

    public static string Brief(BookSetupPlan plan, IReadOnlyList<SurveyedPage> pages, IReadOnlyCollection<int> imaged)
    {
        var text = new StringBuilder();
        var last = pages.Count == 0 ? 0 : pages.Max(p => p.FilePage);
        text.AppendLine($"The book has {last} file pages. Pages (file page: kind, header read on the page, highest question number):");
        foreach (var p in pages.OrderBy(p => p.FilePage))
        {
            text.Append($"{p.FilePage}: {p.Kind.ToString().ToLowerInvariant()}");
            if (p.Unit is { } u) text.Append($" unit {u}");
            if (p.TestNo is { } n) text.Append($" test {n}");
            if (p.ExamNo is { } e) text.Append($" exam {e}");
            if (p.Series is { Length: > 0 } s) text.Append($" series \"{s}\"");
            if (p.TestTitle is { Length: > 0 } title) text.Append($" \"{title}\"");
            if (p.MaxQuestionNumber is { } q) text.Append($", q{q}");
            text.AppendLine();
        }

        text.AppendLine();
        text.AppendLine("Current plan (unit-test, title, file pages, questions seen on the pages, key label with its answer count, problems):");
        foreach (var t in plan.Tests.Where(t => !IsActivity(t)))
        {
            var seen = SeenQuestions(pages, t.FileFrom, t.FileTo);
            var key = t.AnswerKey is { } k ? $"key {KeyLabel(t)} ({k.Length} answers)" : "no key";
            var problems = t.Flags.Where(f => f is BookSetupPlanner.FlagNoKey or BookSetupPlanner.FlagKeyMismatch).ToList();
            text.AppendLine($"{t.Unit}-{t.TestNo:D2}{(t.Flags.Contains(BookSetupPlanner.FlagExam) ? " exam" : "")}, \"{t.Title}\", " +
                            $"pages {t.FileFrom}-{t.FileTo}, {seen?.ToString() ?? "?"} questions seen, {key}" +
                            (problems.Count > 0 ? $", PROBLEM: {string.Join(", ", problems)}" : ""));
        }

        var activities = plan.Tests.Where(IsActivity).ToList();
        if (activities.Count > 0)
            text.AppendLine($"\nActivity sections (fixed; never put a test on these pages): " +
                            string.Join(", ", activities.Select(a => $"{a.FileFrom}-{a.FileTo}")));

        var orphans = plan.OrphanRows ?? [];
        text.AppendLine(orphans.Count == 0
            ? "\nEvery key row is used by a test."
            : "\nKey rows that matched no test (label: answer count, key page):\n" +
              string.Join("\n", orphans.Select(o => $"{o.Label}: {o.AnswerKey.Length} answers, page {o.KeyPage?.ToString() ?? "?"}")));
        if (imaged.Count > 0)
            text.AppendLine($"\nImages of pages {string.Join(", ", imaged.Order())} follow: they were read as answer key pages; check " +
                            "whether they are really test pages.");
        return text.ToString();
    }

    /// <summary>Highest question number read on the pages of a range; null when none was read.</summary>
    internal static int? SeenQuestions(IReadOnlyList<SurveyedPage> pages, int from, int to) =>
        pages.Where(p => p.FilePage >= from && p.FilePage <= to && p.MaxQuestionNumber is > 0 and <= BookSetupPlanner.MaxQuestionsPerTest)
            .Select(p => p.MaxQuestionNumber).Max();

    /// <summary>
    /// Checks the proposal and builds the repaired plan; null (with <paramref name="reason"/>) when it is invalid or not better.
    /// </summary>
    public static BookSetupPlan? Apply(BookSetupPlan plan, IReadOnlyList<SurveyedPage> pages, IReadOnlyList<RepairedTest> proposal,
        IReadOnlyCollection<int> imaged, out string reason)
    {
        var tests = plan.Tests.Where(t => !IsActivity(t)).ToList();
        var activities = plan.Tests.Where(IsActivity).ToList();
        if (proposal.Count == 0)
        {
            reason = "empty proposal";
            return null;
        }

        var last = pages.Count == 0 ? 0 : pages.Max(p => p.FilePage);
        var testPages = pages.Where(p => p.Kind == BookPageKind.Test).Select(p => p.FilePage).ToHashSet();
        var original = tests.SelectMany(t => Enumerable.Range(t.FileFrom, t.FileTo - t.FileFrom + 1)).ToHashSet();
        var activityPages = activities.SelectMany(t => Enumerable.Range(t.FileFrom, t.FileTo - t.FileFrom + 1)).ToHashSet();

        var keys = new Dictionary<string, (string Key, string? Conflicts, int? Page, PlannedTest? Source)>(StringComparer.OrdinalIgnoreCase);
        foreach (var t in tests.Where(t => t.AnswerKey is not null))
            keys[KeyLabel(t)] = (t.AnswerKey!, t.KeyConflicts, t.KeyPage, t);
        foreach (var o in plan.OrphanRows ?? [])
            keys.TryAdd(o.Label, (o.AnswerKey, o.KeyConflicts, o.KeyPage, null));

        var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var covered = new HashSet<int>();
        var built = new List<PlannedTest>();
        foreach (var r in proposal.OrderBy(r => r.FileFrom))
        {
            if (r.FileFrom < 1 || r.FileTo < r.FileFrom || r.FileTo > last)
            {
                reason = $"pages {r.FileFrom}-{r.FileTo} out of range";
                return null;
            }

            foreach (var page in Enumerable.Range(r.FileFrom, r.FileTo - r.FileFrom + 1))
            {
                if (activityPages.Contains(page) || !covered.Add(page))
                {
                    reason = $"page {page} is used twice";
                    return null;
                }

                if (!testPages.Contains(page) && !original.Contains(page) && !imaged.Contains(page))
                {
                    reason = $"page {page} is not a test page";
                    return null;
                }
            }

            (string Key, string? Conflicts, int? Page, PlannedTest? Source)? key = null;
            if (r.Key is { Length: > 0 } label)
            {
                if (!keys.TryGetValue(label.Trim(), out var found) || !used.Add(label.Trim()))
                {
                    reason = $"key {label} is unknown or used twice";
                    return null;
                }

                key = found;
            }

            var unchanged = key?.Source is { } source && source.FileFrom == r.FileFrom && source.FileTo == r.FileTo;
            if (unchanged)
            {
                built.Add(key!.Value.Source!);
                continue;
            }

            if (key is null && tests.FirstOrDefault(t => t.AnswerKey is null && t.FileFrom == r.FileFrom && t.FileTo == r.FileTo) is { } keyless)
            {
                built.Add(keyless);
                continue;
            }

            var seen = SeenQuestions(pages, r.FileFrom, r.FileTo) ?? (r.Questions is > 0 and <= BookSetupPlanner.MaxQuestionsPerTest ? r.Questions : null);
            var flags = new List<string> { FlagRepaired };
            if (key is null)
                flags.Add(BookSetupPlanner.FlagNoKey);
            if (key is { } k && seen is { } s && s != k.Key.Length)
                flags.Add(BookSetupPlanner.FlagKeyMismatch);
            if (key?.Conflicts is { } c && c.Any(ch => ch != '.'))
                flags.Add(BookSetupPlanner.FlagKeyConflicts);
            if (r.Exam)
                flags.Add(BookSetupPlanner.FlagExam);
            var near = tests.FirstOrDefault(t => t.FileFrom == r.FileFrom) ?? key?.Source;
            built.Add(new PlannedTest(0, r.Unit, r.TestNo, string.IsNullOrWhiteSpace(r.Title) ? near?.Title : r.Title.Trim(),
                near?.Minutes, r.FileFrom, r.FileTo, key?.Key.Length ?? seen, key?.Key, key?.Conflicts, flags, key?.Page));
        }

        if (original.FirstOrDefault(p => !covered.Contains(p)) is > 0 and var lost)
        {
            reason = $"page {lost} of a test is no longer covered";
            return null;
        }

        // A planned test's key the model left unused stays available as an orphan row.
        var orphans = (plan.OrphanRows ?? []).Where(o => !used.Contains(o.Label)).ToList();
        var dropped = keys.Where(k => k.Value.Source is not null && !used.Contains(k.Key))
            .Select(k => new OrphanKey($"{k.Value.Source!.Unit}-{k.Value.Source.TestNo:D2}", k.Value.Key, k.Value.Conflicts, k.Value.Page))
            .ToList();
        orphans.AddRange(dropped);
        // Labels without a readable row (sectioned books) stay listed.
        var orphanKeys = plan.OrphanKeys.Where(l => !used.Contains(l)).Concat(dropped.Select(o => o.Label)).ToList();

        var all = built.Concat(activities).OrderBy(t => t.FileFrom)
            .Select((t, i) => t with { Order = i + 1 })
            .ToList();
        var units = plan.Units.Select(u =>
        {
            var mine = all.Where(t => t.Unit == u.Unit && !IsActivity(t) && !t.Flags.Contains(BookSetupPlanner.FlagExam)).ToList();
            return mine.Count == 0 ? u : u with { FileFrom = Math.Min(u.FileFrom, mine.Min(t => t.FileFrom)), FileTo = Math.Max(u.FileTo, mine.Max(t => t.FileTo)) };
        }).ToList();
        var repaired = plan with
        {
            Tests = all,
            Units = units,
            OrphanRows = orphans,
            OrphanKeys = orphanKeys,
        };

        var before = Problems(plan);
        var after = Problems(repaired);
        if (after >= before)
        {
            reason = $"not better ({before} → {after} problems)";
            return null;
        }

        reason = $"{before} → {after} problems";
        return repaired;
    }
}
