using ExamApp.Api.Services.BookImport;
using static ExamApp.Api.Tests.Support.FakeBookSetupAi;

namespace ExamApp.Api.Tests.Services;

/// <summary>Issue #1421: the AI repair step's proposal is checked in code and used only when it removes problems.</summary>
public class BookSetupRepairTests
{
    private static SurveyedPage Test(int file, int? unit = null, int? testNo = null, int? maxQuestion = null) =>
        new(file, BookPageKind.Test, file, unit, testNo, unit is null ? null : $"Konu {unit}-{testNo}", null, maxQuestion);

    private static SurveyedPage Key(int file) => new(file, BookPageKind.AnswerKey, file);

    private static AnswerKeyRow KeyRow(int page, int unit, int testNo, string answers) => Row(unit, testNo, answers) with { KeyPage = page };

    /// <summary>
    /// Paragraf case: the last page of test 2-1 was read as test 2-2's header, so every later test of the unit is shifted by one
    /// (keys do not fit the questions seen, the last test has no key).
    /// </summary>
    private static (BookSetupPlan Plan, List<SurveyedPage> Pages) ShiftedTests()
    {
        List<SurveyedPage> pages =
        [
            Test(1, 1, 1, 4), Test(2, maxQuestion: 8),
            Test(3, 2, 1, 4), Test(4, maxQuestion: 6), Test(5, 2, 2, 9),
            Test(6, 2, 3, 4), Test(7, maxQuestion: 8),
            Key(8),
        ];
        List<AnswerKeyRow> keys = [KeyRow(8, 1, 1, "ABCDABCD"), KeyRow(8, 2, 1, "ABCDABCDA"), KeyRow(8, 2, 2, "DCBADCBA")];
        return (BookSetupPlanner.Plan(pages, [], keys, keys), pages);
    }

    /// <summary>Define case: test 1-2's pages were surveyed as answer key pages, so its key row is an orphan.</summary>
    private static (BookSetupPlan Plan, List<SurveyedPage> Pages, List<AnswerKeyRow> Keys) MissingTest()
    {
        List<SurveyedPage> pages = [Test(1, 1, 1, 2), Test(2, maxQuestion: 5), Key(3), Key(4), Test(5, 1, 3, 4), Key(6)];
        List<AnswerKeyRow> keys = [KeyRow(6, 1, 1, "ABCDA"), KeyRow(6, 1, 2, "BBCCDD"), KeyRow(6, 1, 3, "ABCD")];
        return (BookSetupPlanner.Plan(pages, [], keys, keys), pages, keys);
    }

    [Fact]
    public void Shifted_tests_are_repaired_when_every_key_then_fits_its_questions()
    {
        var (plan, pages) = ShiftedTests();
        BookSetupRepair.Needed(plan).ShouldBeTrue();
        BookSetupRepair.Problems(plan).ShouldBe(3);
        var brief = BookSetupRepair.Brief(plan, pages, []);
        brief.ShouldContain("5: test unit 2 test 2 \"Konu 2-2\", q9");
        brief.ShouldContain("PROBLEM: keyMismatch");

        var repaired = BookSetupRepair.Apply(plan, pages,
            [new(1, 2, 1, 1, null, false, "K1", 8), new(3, 5, 2, 1, null, false, "K2", 9), new(6, 7, 2, 2, "Konu 2-2", false, "K3", 8)],
            [], out var reason);

        reason.ShouldBe("3 → 0 problems");
        repaired.ShouldNotBeNull();
        repaired.Tests.Select(t => (t.Order, t.Unit, t.TestNo, t.FileFrom, t.FileTo, t.AnswerKey))
            .ShouldBe([(1, 1, 1, 1, 2, "ABCDABCD"), (2, 2, 1, 3, 5, "ABCDABCDA"), (3, 2, 2, 6, 7, "DCBADCBA")]);
        repaired.Tests[0].ShouldBe(plan.Tests[0]); // unchanged test kept with its flags
        repaired.Tests[1].Flags.ShouldBe([BookSetupRepair.FlagRepaired]);
        repaired.Tests[1].Title.ShouldBe("Konu 2-1");
        repaired.Tests[1].ExpectedQuestions.ShouldBe(9);
        repaired.OrphanRows.ShouldBeEmpty();
    }

    [Fact]
    public void A_test_surveyed_as_key_pages_is_restored_from_its_orphan_row_when_the_pages_were_shown()
    {
        var (plan, pages, keys) = MissingTest();
        plan.OrphanKeys.ShouldBe(["1-02"]);
        var doubtful = BookSetupRepair.DoubtfulPages(pages, keys);
        doubtful.ShouldBe([3, 4]);
        RepairedTest[] proposal = [new(1, 2, 1, 1, null, false, "K1", 5), new(3, 4, 1, 2, "Geçiş", false, "1-02", 6), new(5, 5, 1, 3, null, false, "K2", 4)];

        // Pages the model did not see cannot become test pages.
        BookSetupRepair.Apply(plan, pages, proposal, [], out var reason).ShouldBeNull();
        reason.ShouldBe("page 3 is not a test page");

        var repaired = BookSetupRepair.Apply(plan, pages, proposal, doubtful, out reason);
        reason.ShouldBe("1 → 0 problems");
        repaired!.Tests.Select(t => (t.Unit, t.TestNo, t.FileFrom, t.FileTo, t.AnswerKey, t.ExpectedQuestions))
            .ShouldBe([(1, 1, 1, 2, "ABCDA", 5), (1, 2, 3, 4, "BBCCDD", 6), (1, 3, 5, 5, "ABCD", 4)]);
        repaired.OrphanKeys.ShouldBeEmpty();
        repaired.Units.Single().ShouldBe(plan.Units.Single() with { FileFrom = 1, FileTo = 5 });
    }

    [Fact]
    public void A_proposal_that_drops_pages_reuses_a_key_or_is_not_better_is_rejected()
    {
        var (plan, pages) = ShiftedTests();

        BookSetupRepair.Apply(plan, pages, [new(1, 2, 1, 1, null, false, "K1", 8), new(3, 5, 2, 1, null, false, "K2", 9)], [], out var reason)
            .ShouldBeNull();
        reason.ShouldBe("page 6 of a test is no longer covered");

        BookSetupRepair.Apply(plan, pages,
            [new(1, 2, 1, 1, null, false, "K1", 8), new(3, 5, 2, 1, null, false, "K2", 9), new(6, 7, 2, 2, null, false, "K2", 8)], [], out reason)
            .ShouldBeNull();
        reason.ShouldBe("key K2 is unknown or used twice");

        BookSetupRepair.Apply(plan, pages,
            [new(1, 2, 1, 1, null, false, "K1", 8), new(3, 4, 2, 1, null, false, "K2", 9), new(4, 7, 2, 2, null, false, "K3", 8)], [], out reason)
            .ShouldBeNull();
        reason.ShouldBe("page 4 is used twice");

        // Same plan given back: nothing gained.
        BookSetupRepair.Apply(plan, pages,
            [new(1, 2, 1, 1, null, false, "K1", 8), new(3, 4, 2, 1, null, false, "K2", 9), new(5, 5, 2, 2, null, false, "K3", 9), new(6, 7, 2, 3, null, false, null, 8)],
            [], out reason).ShouldBeNull();
        reason.ShouldBe("not better (3 → 3 problems)");
    }

    [Fact]
    public void A_key_the_model_leaves_unused_stays_as_an_orphan_row()
    {
        var (plan, pages) = ShiftedTests();

        var repaired = BookSetupRepair.Apply(plan, pages,
            [new(1, 2, 1, 1, null, false, "K1", 8), new(3, 5, 2, 1, null, false, "K2", 9), new(6, 7, 2, 2, null, false, null, 8)], [], out _);

        // 1 keyless test + 1 orphan (K3 → "2-02") = 2 < 3.
        repaired!.OrphanRows!.Select(o => (o.Label, o.AnswerKey)).ShouldBe([("2-02", "DCBADCBA")]);
        repaired.OrphanKeys.ShouldBe(["2-02"]);
    }

    [Fact]
    public void A_clean_plan_or_a_book_without_a_key_needs_no_repair()
    {
        List<SurveyedPage> pages = [Test(1, 1, 1, 4), Key(2)];
        List<AnswerKeyRow> keys = [KeyRow(2, 1, 1, "ABCD")];
        BookSetupRepair.Needed(BookSetupPlanner.Plan(pages, [], keys, keys)).ShouldBeFalse();
        BookSetupRepair.Needed(BookSetupPlanner.Plan([Test(1, 1, 1, 4), Test(2, 1, 2, 3)], [], [], [])).ShouldBeFalse();
    }
}
