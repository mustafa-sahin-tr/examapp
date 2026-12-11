using ExamApp.Api.Data;
using ExamApp.Api.Helpers;
using ExamApp.Api.Models.Dtos;
using ExamApp.Api.Models.Dtos.Labeling;
using ExamApp.Api.Services.BookImport;
using ExamApp.Api.Services.Entitlements;
using ExamApp.Api.Services.Interfaces;
using ExamApp.Api.Services.Labeling;
using ExamApp.Api.Services.Teachers;
using ExamApp.Api.Tests.Support;
using Hangfire;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using static ExamApp.Api.Tests.Support.FakeBookSetupAi;

namespace ExamApp.Api.Tests.Services;

/// <summary>
/// Issue #1021: kurulum aşaması (tarama → planlama → işe yazma, maliyet) ve kurulum onayı (hak, kitap kaydı, kitap testleri,
/// aynı adlı kitap, iptal).
/// </summary>
public class BookImportSetupTests : IDisposable
{
    private const int OwnerId = 41;

    private readonly TestDb _db = TestDb.Create();
    private readonly IMinIoService _minio = Substitute.For<IMinIoService>();
    private readonly IBackgroundJobClient _jobs = Substitute.For<IBackgroundJobClient>();
    private readonly IEntitlementService _entitlements = Substitute.For<IEntitlementService>();
    private readonly FakeBookSetupAi _ai = new();
    private readonly byte[] _pdf = SamplePdf.Create(6);
    private readonly int _gradeId;
    private readonly int _subjectId;
    private readonly int _topicId;

    public BookImportSetupTests()
    {
        _minio.GetFileStreamAsync(Arg.Any<string>()).Returns(_ => Task.FromResult<Stream?>(new MemoryStream(_pdf)));
        _minio.UploadFileAsync(Arg.Any<Stream>(), Arg.Any<string>(), Arg.Any<string>(), Arg.Any<string>())
            .Returns(ci => Task.FromResult("http://minio/exam-questions/" + ci.ArgAt<string>(1)));
        _entitlements.CheckAsync(Arg.Any<EntitlementSubject>(), Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(new EntitlementCheck(true, 5, 1, null, "pro"));

        using var ctx = _db.NewContext();
        var grade = new Grade { Name = "5. Sınıf", Code = "5-sinif" };
        var subject = new Subject { Name = "Matematik", Code = "matematik" };
        ctx.AddRange(grade, subject);
        ctx.SaveChanges();
        var topic = new Topic { Name = "Doğal Sayılar", SubjectId = subject.Id, GradeId = grade.Id };
        ctx.Topics.Add(topic);
        ctx.SaveChanges();
        (_gradeId, _subjectId, _topicId) = (grade.Id, subject.Id, topic.Id);

        // Kitap: 1 içindekiler, 2–3 Test 1-01, 4 Test 1-02, 5 cevap anahtarı, 6 öz değerlendirme.
        _ai.Pages[1] = new SurveyedPage(1, BookPageKind.Toc);
        _ai.Pages[2] = new SurveyedPage(2, BookPageKind.Test, 2, 1, 1, "Milyonlar - I", 16, 2);
        _ai.Pages[3] = new SurveyedPage(3, BookPageKind.Test, 3, MaxQuestionNumber: 4);
        _ai.Pages[4] = new SurveyedPage(4, BookPageKind.Test, 4, 1, 2, "Milyonlar - II", 12, 3);
        _ai.Pages[5] = new SurveyedPage(5, BookPageKind.AnswerKey, 5);
        _ai.Pages[6] = new SurveyedPage(6, BookPageKind.SelfAssessment, 6);
        _ai.Toc.Add(new SurveyedTocRow(1, "Doğal Sayılar", 2));
        _ai.Keys[5] = ([Row(1, 1, "ABCD"), Row(1, 2, "DDA")], [Row(1, 1, "ABCB"), Row(1, 2, "DDA")]);
        _ai.UnitTopics[1] = _topicId;
    }

    [Fact]
    public async Task A_key_page_starting_without_a_unit_heading_continues_the_previous_pages_unit()
    {
        // Issue #1167 (Define): s.225 5. ünitenin Test 3'ünden başlıyor; başlıksız satırlar 1. üniteye yazılıyordu.
        _ai.Pages[3] = new SurveyedPage(3, BookPageKind.Test, 3, 2, 1, "Kuvvet", null, 2);
        _ai.Pages[4] = new SurveyedPage(4, BookPageKind.Test, 4, 2, 2, "Kuvvet", null, 2);
        _ai.Pages[6] = new SurveyedPage(6, BookPageKind.AnswerKey, 6);
        _ai.Keys[5] = ([Row(1, 1, "ABCD"), Row(2, 1, "DA")], [Row(1, 1, "ABCD"), Row(2, 1, "DA"), Row(2, 1, "DA")]);
        _ai.Keys[6] = ([Row(0, 2, "CB")], [Row(0, 2, "CB")]); // sayfa 2. ünitenin devamıyla başlıyor
        var id = await SeedJobAsync();

        await RunAsync(id, batchSize: 4);

        await using var check = _db.NewContext();
        var tests = await check.BookImportJobTests.OrderBy(t => t.Order).ToListAsync();
        tests.Select(t => (t.Unit, t.TestNo, t.AnswerKey, t.KeyConflicts)).ShouldBe(
            [(1, 1, "ABCD", "...."), (2, 1, "DA", ".."), (2, 2, "CB", "..")]);
        _ai.StrongReads.ShouldBeEmpty();
        var summary = BookSetupSummary.Parse((await check.BookImportJobs.SingleAsync()).SetupJson)!;
        summary.OrphanKeys.ShouldBeEmpty();
    }

    [Fact]
    public async Task Setup_skips_the_tie_break_when_both_cheap_reads_agree()
    {
        _ai.Keys[5] = ([Row(1, 1, "ABCD"), Row(1, 2, "DDA")], [Row(1, 1, "ABCD"), Row(1, 2, "DDA")]);
        var id = await SeedJobAsync();

        await RunAsync(id, batchSize: 4);

        _ai.StrongReads.ShouldBeEmpty();
        await using var check = _db.NewContext();
        var tests = await check.BookImportJobTests.OrderBy(t => t.Order).ToListAsync();
        tests.Select(t => (t.AnswerKey, t.KeyConflicts)).ShouldBe([("ABCD", "...."), ("DDA", "...")]);
    }

    [Fact]
    public async Task Setup_surveys_in_batches_reads_the_key_twice_and_waits_for_confirmation()
    {
        // İki ucuz okuma 1-01'in 4. sorusunda çelişir: hakem (güçlü model) B der (#1122).
        _ai.StrongKeys[5] = [Row(1, 1, "ABCB"), Row(1, 2, "DDA")];
        var id = await SeedJobAsync();

        await RunAsync(id, batchSize: 4);

        _ai.SurveyBatches.ShouldBe([[1, 2, 3, 4], [5, 6]]);
        _ai.KeyReads.ShouldBe([(5, false), (5, true)]);
        _ai.StrongReads.ShouldBe([5]);

        await using var check = _db.NewContext();
        var job = await check.BookImportJobs.SingleAsync();
        job.Status.ShouldBe(BookImportJobStatus.AwaitingConfirmation);
        job.Stage.ShouldBe(BookImportStage.SetupConfirmation);
        job.Error.ShouldBeNull();
        // 2 tarama (1000/100) + 2 anahtar okuması + hakem (2000/500) + ünite eşleme (100/10) + basılı işaret denetimi
        // (#1431, 3 sayfa × 500/30), 1 USD / 1M token.
        job.AiCostUsd.ShouldBe((2 * 1100m + 3 * 2500m + 110m + 3 * 530m) / 1_000_000m);

        var summary = BookSetupSummary.Parse(job.SetupJson)!;
        summary.SchemaRevision.ShouldBe(ClaudeBookSetupAi.SchemaRevision);
        summary.Offset.ShouldBe(0);
        summary.AnswerKeyRanges.ShouldBe([new BookSetupRange(5, 5)]);
        summary.SelfAssessmentPages.ShouldBe([6]);
        summary.Units.ShouldBe([new BookSetupUnit(1, "Doğal Sayılar", 2, 4, _topicId)]);
        summary.NoAnswerKey.ShouldBeFalse();

        var tests = await check.BookImportJobTests.OrderBy(t => t.Order).ToListAsync();
        tests.Select(t => (t.TestNo, t.FileFrom, t.FileTo, t.Minutes, t.AnswerKey, t.KeyConflicts, t.ExpectedQuestions)).ShouldBe(
        [
            // Hakemin okuması alınır; ucuz tam sayfa okuması karşılaştırma olarak kalır.
            (1, (int?)2, (int?)3, (int?)16, "ABCB", "...D", (int?)4),
            (2, 4, 4, 12, "DDA", "...", 3),
        ]);
        tests[0].FlagsJson.ShouldBe("[\"keyConflicts\"]");
        tests[0].KeyAnswers.ShouldBe(4);
        // #1176: düzeltme ekranı anahtar sayfasını gösterir.
        tests.Select(t => t.KeyFilePage).ShouldBe([5, 5]);
    }

    [Fact]
    public async Task A_test_without_minutes_in_its_header_gets_the_default_for_the_grade_and_subject()
    {
        // 1-02'nin başlığında süre yok: 5. sınıf matematik = sayısal, soru başına 2 dk; 3 soru -> 6 dk. 1-01 başlıktaki 16'yı korur.
        _ai.Pages[4] = new SurveyedPage(4, BookPageKind.Test, 4, 1, 2, "Milyonlar - II", null, 3);
        var id = await SeedJobAsync();

        await RunAsync(id, batchSize: 4);

        await using var check = _db.NewContext();
        (await check.BookImportJobTests.OrderBy(t => t.Order).Select(t => t.Minutes).ToListAsync()).ShouldBe([16, 6]);
    }

    [Fact]
    public async Task Setup_calls_are_recorded_as_setup_costs_and_a_full_total_budget_pauses_setup_before_any_call()
    {
        var id = await SeedJobAsync();
        var store = new InMemoryFixedWindowCounterStore();
        await LabelingAiQuota.ChargeBudgetAsync(store, LabelingAiQuota.TotalBudgetKey, new LabelingAiOptions().DailyBudgetUsdTotal);

        await RunAsync(id, budgetStore: store);

        _ai.SurveyBatches.ShouldBeEmpty();
        await using (var check = _db.NewContext())
        {
            var job = await check.BookImportJobs.SingleAsync();
            job.Status.ShouldBe(BookImportJobStatus.AwaitingBudget);
            job.Stage.ShouldBe(BookImportStage.Setup);
            job.ResumeAt.ShouldNotBeNull();
        }

        await RunAsync(id, budgetStore: new InMemoryFixedWindowCounterStore());

        await using var after = _db.NewContext();
        (await after.BookImportJobs.SingleAsync()).Status.ShouldBe(BookImportJobStatus.AwaitingConfirmation);
        var costs = await after.BookImportCosts.ToListAsync();
        // 1 tarama + 2 ucuz anahtar okuması + hakem (okumalar çelişir) + ünite eşleme + basılı işaret denetimi (#1431).
        costs.Count.ShouldBe(6);
        costs.ShouldAllBe(c => c.Stage == BookImportStage.Setup && c.TestId == null && c.ModelId == Model.Id);
        costs.Sum(c => c.CostUsd).ShouldBe((after.BookImportJobs.Single()).AiCostUsd);
    }

    [Fact]
    public async Task A_book_without_an_answer_key_is_set_up_for_answerless_import()
    {
        _ai.Pages[5] = new SurveyedPage(5, BookPageKind.Other, 5);
        var id = await SeedJobAsync();

        await RunAsync(id);

        _ai.KeyReads.ShouldBeEmpty();
        await using var check = _db.NewContext();
        BookSetupSummary.Parse((await check.BookImportJobs.SingleAsync()).SetupJson)!.NoAnswerKey.ShouldBeTrue();
        (await check.BookImportJobTests.ToListAsync()).ShouldAllBe(t => t.AnswerKey == null && t.FlagsJson == null);
    }

    [Theory]
    [InlineData(false, null, "Claude is not configured (Anthropic:ApiKey is empty).")]
    [InlineData(true, "Book setup failed: Claude response was truncated.", "Book setup failed: Claude response was truncated.")]
    public async Task Setup_failures_fail_the_job_with_a_readable_error_and_keep_the_cost(bool configured, string? failure, string expected)
    {
        _ai.IsConfigured = configured;
        _ai.SurveyFailure = failure;
        var id = await SeedJobAsync();

        await RunAsync(id);

        await using var check = _db.NewContext();
        var job = await check.BookImportJobs.SingleAsync();
        job.Status.ShouldBe(BookImportJobStatus.Failed);
        job.Stage.ShouldBe(BookImportStage.Setup);
        job.Error.ShouldBe(expected);
        job.AiCostUsd.ShouldBe(configured ? 1100m / 1_000_000m : 0m);
    }

    [Fact]
    public async Task A_book_without_test_headers_fails_setup()
    {
        foreach (var page in Enumerable.Range(1, 6))
            _ai.Pages[page] = new SurveyedPage(page, BookPageKind.Other);
        var id = await SeedJobAsync();

        await RunAsync(id);

        await using var check = _db.NewContext();
        (await check.BookImportJobs.SingleAsync()).Error.ShouldBe("No tests or activity pages were found in the book.");
    }

    [Fact]
    public async Task Negative_offset_starts_the_registry_range_at_printed_page_one()
    {
        // Canlı deneme (#1022, ikinci yayınevi): basılı = dosya - 1 → dosya 1 (kapak) basılı 0 olurdu, kayıt reddediyordu.
        var id = await SetUpAsync();
        await using (var ctx = _db.NewContext())
        {
            var job = await ctx.BookImportJobs.AsTracking().SingleAsync();
            var summary = BookSetupSummary.Parse(job.SetupJson)!;
            summary.Offset = -1;
            job.SetupJson = summary.Serialize();
            await ctx.SaveChangesAsync();
        }

        (await ConfirmAsync(id, Request(Confirmed(1)))).Error.ShouldBe(ConfirmSetupError.None);

        await using var check = _db.NewContext();
        (await check.BookPageOffsets.SingleAsync()).ShouldSatisfyAllConditions(
            o => o.FileFrom.ShouldBe(2), o => o.FileTo.ShouldBe(6), o => o.Offset.ShouldBe(-1));
    }

    [Fact]
    public async Task Confirm_writes_the_book_registry_and_book_tests_records_usage_and_queues_the_questions()
    {
        var id = await SetUpAsync();

        var result = await ConfirmAsync(id, Request(
            new ConfirmBookImportTestDto { Order = 1, Title = " Milyonlar - I ", Minutes = 16, FileFrom = 2, FileTo = 3, AnswerKey = "ABCB" }));

        result.Error.ShouldBe(ConfirmSetupError.None);
        result.Job!.Stage.ShouldBe("Questions");
        result.Job.Status.ShouldBe("Queued");

        await using var check = _db.NewContext();
        var book = await check.Books.SingleAsync();
        book.Name.ShouldBe("Puan BTS 5 Matematik");
        (await check.BookPageOffsets.SingleAsync()).ShouldSatisfyAllConditions(
            o => o.FileFrom.ShouldBe(1), o => o.FileTo.ShouldBe(6), o => o.Offset.ShouldBe(0));
        (await check.BookAnswerKeyRanges.SingleAsync()).ShouldSatisfyAllConditions(r => r.FileFrom.ShouldBe(5), r => r.FileTo.ShouldBe(5));
        (await check.BookTocEntries.SingleAsync()).ShouldSatisfyAllConditions(
            t => t.FileFrom.ShouldBe(2), t => t.FileTo.ShouldBe(4), t => t.SubjectId.ShouldBe(_subjectId), t => t.TopicId.ShouldBe(_topicId));

        var bookTest = await check.BookTests.SingleAsync();
        bookTest.Name.ShouldBe("1-01 · Milyonlar - I");
        var job = await check.BookImportJobs.SingleAsync();
        job.BookId.ShouldBe(book.Id);
        // Onaylanmayan test (1-02) aktarımdan çıkar; onaylanan anahtar düzeltilmiş haliyle, uyuşmazlık işaretleri temiz.
        var row = await check.BookImportJobTests.SingleAsync();
        (row.Title, row.AnswerKey, row.KeyConflicts, row.KeyAnswers, row.BookTestId, row.FlagsJson)
            .ShouldBe(("Milyonlar - I", "ABCB", (string?)null, 4, (int?)bookTest.Id, (string?)null));

        await _entitlements.Received(1).RecordUsageAsync(OwnerId, EntitlementFeatures.BookImport, id.ToString(), Arg.Any<CancellationToken>());
        _jobs.Received(1).Create(Arg.Is<Hangfire.Common.Job>(j => j.Method.Name == nameof(BookImportJobRunner.RunAsync)),
            Arg.Any<Hangfire.States.IState>());
    }

    [Fact]
    public async Task Rerun_setup_queues_the_setup_stage_again_and_rewrites_the_test_rows()
    {
        var id = await SetUpAsync();
        await using (var edit = _db.NewContext())
        {
            var row = await edit.BookImportJobTests.AsTracking().FirstAsync(t => t.JobId == id);
            row.Title = "Elle düzenlendi";
            await edit.SaveChangesAsync();
        }

        await using (var ctx = _db.NewContext())
            (await NewService(ctx).RerunSetupAsync(BookImportOwner.Create(OwnerId, []), id, default)).ShouldBe(RetryBookImportResult.Queued);

        await using (var check = _db.NewContext())
        {
            var job = await check.BookImportJobs.SingleAsync();
            (job.Stage, job.Status).ShouldBe((BookImportStage.Setup, BookImportJobStatus.Queued));
        }
        _jobs.Received(1).Create(Arg.Is<Hangfire.Common.Job>(j => j.Method.Name == nameof(BookImportJobRunner.RunAsync)),
            Arg.Any<Hangfire.States.IState>());

        await RunAsync(id);
        await using var after = _db.NewContext();
        (await after.BookImportJobs.SingleAsync()).Status.ShouldBe(BookImportJobStatus.AwaitingConfirmation);
        (await after.BookImportJobTests.Where(t => t.JobId == id).Select(t => t.Title).ToListAsync()).ShouldNotContain("Elle düzenlendi");

        // Onay beklemeyen iş yeniden kurulmaz; başkasının işi görünmez.
        await using var ctx2 = _db.NewContext();
        (await NewService(ctx2).RerunSetupAsync(BookImportOwner.Create(OwnerId + 1, []), id, default)).ShouldBe(RetryBookImportResult.NotFound);
    }

    [Fact]
    public async Task Rerun_setup_with_a_stronger_model_keeps_that_model_for_the_job_issue1417()
    {
        var id = await SetUpAsync();
        _ai.SurveyModels.ShouldAllBe(m => m == null);
        var owner = BookImportOwner.Create(OwnerId, []);

        // Yalnız yeniden sorma modelleri seçilebilir.
        await using (var ctx = _db.NewContext())
            (await NewService(ctx).RerunSetupAsync(owner, id, default, "claude-made-up")).ShouldBe(RetryBookImportResult.InvalidState);
        await using (var ctx = _db.NewContext())
            (await NewService(ctx).RerunSetupAsync(owner, id, default, "claude-sonnet-5-5")).ShouldBe(RetryBookImportResult.Queued);

        _ai.SurveyModels.Clear();
        await RunAsync(id);
        _ai.SurveyModels.ShouldNotBeEmpty();
        _ai.SurveyModels.ShouldAllBe(m => m == "claude-sonnet-5-5");
        await using (var ctx = _db.NewContext())
        {
            (await ctx.BookImportJobs.SingleAsync()).SetupModel.ShouldBe("claude-sonnet-5-5");
            (await NewService(ctx).GetSetupAsync(owner, id, default))!.SetupModel.ShouldBe("claude-sonnet-5-5");
        }

        // Model verilmeden yeniden çalıştırma işin modelini korur.
        await using (var ctx = _db.NewContext())
            (await NewService(ctx).RerunSetupAsync(owner, id, default)).ShouldBe(RetryBookImportResult.Queued);
        _ai.SurveyModels.Clear();
        await RunAsync(id);
        _ai.SurveyModels.ShouldAllBe(m => m == "claude-sonnet-5-5");
    }

    [Fact]
    public async Task Setup_with_problems_is_repaired_by_ai_when_the_proposal_checks_out_issue1421()
    {
        // Test 1-02's key row was read as "3-07": the test has no key and the row is an orphan (2 problems).
        _ai.Keys[5] = ([Row(1, 1, "ABCD"), Row(3, 7, "DDA")], [Row(1, 1, "ABCD"), Row(3, 7, "DDA")]);
        _ai.Repair.AddRange([new RepairedTest(2, 3, 1, 1, null, false, "K1", 4), new RepairedTest(4, 4, 1, 2, null, false, "3-07", 3)]);
        var id = await SetUpAsync();

        _ai.RepairCalls.Single().Brief.ShouldContain("3-07: 3 answers");
        await using var check = _db.NewContext();
        var tests = await check.BookImportJobTests.Where(t => t.JobId == id).OrderBy(t => t.Order).ToListAsync();
        tests.Select(t => (t.Unit, t.TestNo, t.AnswerKey)).ShouldBe([(1, 1, "ABCD"), (1, 2, "DDA")]);
        tests[1].FlagsJson.ShouldBe("[\"repaired\"]");
        var summary = BookSetupSummary.Parse((await check.BookImportJobs.SingleAsync()).SetupJson)!;
        summary.OrphanKeys.ShouldBeEmpty();
        summary.Repair.ShouldBe(new BookSetupRepairNote(2, 0, true, null, 3000, 300, 0.0033m)); // the fake repair call's usage
        (await NewService(check).GetSetupAsync(BookImportOwner.Create(OwnerId, []), id, default))!.Repair!.Applied.ShouldBeTrue();
    }

    [Fact]
    public async Task Setup_repair_is_skipped_for_a_clean_plan_issue1421()
    {
        await SetUpAsync();
        _ai.RepairCalls.ShouldBeEmpty();
        await using var check = _db.NewContext();
        BookSetupSummary.Parse((await check.BookImportJobs.SingleAsync()).SetupJson)!.Repair.ShouldBeNull();
    }

    [Fact]
    public async Task Setup_repair_with_a_bad_proposal_keeps_the_plan_issue1421()
    {
        _ai.Keys[5] = ([Row(1, 1, "ABCD"), Row(3, 7, "DDA")], [Row(1, 1, "ABCD"), Row(3, 7, "DDA")]);
        _ai.Repair.Add(new RepairedTest(2, 3, 1, 1, null, false, "K1", 4)); // drops test 1-02's page
        var id = await SetUpAsync();

        _ai.RepairCalls.Count.ShouldBe(1);
        await using var check = _db.NewContext();
        (await check.BookImportJobTests.Where(t => t.JobId == id).OrderBy(t => t.Order).Select(t => t.AnswerKey).ToListAsync())
            .ShouldBe(["ABCD", null]);
        var summary = BookSetupSummary.Parse((await check.BookImportJobs.SingleAsync()).SetupJson)!;
        summary.OrphanKeys.ShouldBe(["3-07"]);
        summary.Repair.ShouldBe(new BookSetupRepairNote(2, 2, false, "page 4 of a test is no longer covered", 3000, 300, 0.0033m));
    }

    [Fact]
    public void Toc_ranges_follow_consecutive_tests_of_a_unit_so_a_misread_unit_does_not_overlap_the_others()
    {
        // 5 Fen: 4. ünite testleri "1" okundu; ünitenin en küçük–en büyük sayfası (1–8) 2. üniteyle çakışırdı.
        BookImportJobTest Test(int order, int unit, int from, int to) =>
            new() { Order = order, Unit = unit, FileFrom = from, FileTo = to };
        var tests = new[] { Test(1, 1, 1, 2), Test(2, 1, 3, 4), Test(3, 2, 5, 6), Test(4, 1, 7, 8), Test(5, 3, 9, 10), Test(6, 3, 11, 12) };

        var runs = BookImportService.UnitRuns(tests,
            [new ConfirmBookImportTestDto { Order = 6, FileFrom = 10, FileTo = 13 }, new ConfirmBookImportTestDto { Order = 5, FileFrom = 9, FileTo = 9 }]);

        runs.ShouldBe([(1, 1, 4), (2, 5, 6), (1, 7, 8), (3, 9, 13)]);
    }

    [Fact]
    public void Toc_range_of_an_exam_has_no_unit_so_its_questions_are_not_bound_to_one_unit_topic()
    {
        BookImportJobTest Test(int order, int unit, int from, int to, string? flags = null) =>
            new() { Order = order, Unit = unit, TestNo = order, FileFrom = from, FileTo = to, FlagsJson = flags };
        var tests = new[] { Test(1, 2, 1, 4), Test(2, 2, 5, 6, "[\"exam\"]"), Test(3, 3, 7, 8) };

        BookImportService.UnitRuns(tests, []).ShouldBe([(2, 1, 4), (0, 5, 6), (3, 7, 8)]);
        BookImportService.BookTestName(tests[1]).ShouldBe("2-S02 · Deneme Sınavı");
    }

    [Fact]
    public async Task An_admin_shares_the_import_with_picked_schools_and_teachers_through_the_book_audience()
    {
        var id = await SetUpAsync();
        int schoolId, teacherId;
        await using (var seed = _db.NewContext())
        {
            var school = new School { Name = "V1259 Okul" };
            var teacher = new Teacher { UserId = 4242 };
            seed.Schools.Add(school);
            seed.Teachers.Add(teacher);
            await seed.SaveChangesAsync();
            (schoolId, teacherId) = (school.Id, teacher.Id);
        }

        var request = Request(Confirmed(1));
        request.TeacherSharing = WorksheetTeacherSharing.BookAudience;
        request.Audience = new BookAudienceSaveDto { SchoolIds = [schoolId], TeacherIds = [teacherId] };

        (await ConfirmAsync(id, request)).Code.ShouldBe("bookImport.sharingAdminOnly");
        (await ConfirmAsync(id, request, OwnerId, "Admin")).Error.ShouldBe(ConfirmSetupError.None);

        await using var check = _db.NewContext();
        (await check.BookImportJobs.SingleAsync()).TeacherSharing.ShouldBe(WorksheetTeacherSharing.BookAudience);
        var bookId = (await check.Books.SingleAsync()).Id;
        (await check.BookAudienceMembers.Where(m => m.BookId == bookId).Select(m => new { m.SchoolId, m.TeacherUserId }).ToListAsync())
            .ShouldBe([new { SchoolId = (int?)schoolId, TeacherUserId = (int?)null }, new { SchoolId = (int?)null, TeacherUserId = (int?)4242 }],
                ignoreOrder: true);
    }

    [Theory]
    [InlineData(WorksheetTeacherSharing.SchoolOnly, null, "bookImport.schoolOnlyRequiresSchool")]
    [InlineData(WorksheetTeacherSharing.BookAudience, "Admin", "labeling.books.audienceEmpty")]
    [InlineData((WorksheetTeacherSharing)9, null, "bookImport.invalidSharing")]
    public async Task Confirm_rejects_a_sharing_the_importer_cannot_use(WorksheetTeacherSharing sharing, string? role, string code)
    {
        var id = await SetUpAsync();
        var request = Request(Confirmed(1));
        request.TeacherSharing = sharing;

        var result = await ConfirmAsync(id, request, OwnerId, role is null ? [] : [role]);

        (result.Error, result.Code).ShouldBe((ConfirmSetupError.Invalid, code));
        await AssertStillAwaitingAsync();
    }

    [Fact]
    public async Task A_teacher_shares_the_import_with_all_teachers_and_without_a_choice_it_stays_private()
    {
        var id = await SetUpAsync();
        var request = Request(Confirmed(1));
        request.TeacherSharing = WorksheetTeacherSharing.PublicAssignable;

        (await ConfirmAsync(id, request)).Error.ShouldBe(ConfirmSetupError.None);

        await using var check = _db.NewContext();
        (await check.BookImportJobs.SingleAsync()).TeacherSharing.ShouldBe(WorksheetTeacherSharing.PublicAssignable);
    }

    [Fact]
    public async Task Sharing_changed_after_confirmation_applies_to_unapproved_drafts_but_not_to_approved_tests()
    {
        // #1266
        var id = await SetUpAsync();
        (await ConfirmAsync(id, Request(Confirmed(1)))).Error.ShouldBe(ConfirmSetupError.None);
        int draftId, approvedId;
        await using (var seed = _db.NewContext())
        {
            var job = await seed.BookImportJobs.SingleAsync();
            var draft = new Worksheet { Name = "Taslak", Description = "", GradeId = job.GradeId, IsDraft = true };
            var approved = new Worksheet { Name = "Onaylı", Description = "", GradeId = job.GradeId };
            seed.Worksheets.AddRange(draft, approved);
            await seed.SaveChangesAsync();
            (draftId, approvedId) = (draft.Id, approved.Id);
            (await seed.BookImportJobTests.SingleAsync()).WorksheetId = draftId;
            seed.BookImportJobTests.Add(new BookImportJobTest
            {
                JobId = id, Order = 99, Unit = 9, TestNo = 9, Status = BookImportTestStatus.Approved, WorksheetId = approvedId,
            });
            await seed.SaveChangesAsync();
        }

        await using (var ctx = _db.NewContext())
        {
            var service = NewService(ctx);
            var owner = BookImportOwner.Create(OwnerId);
            (await service.GetAsync(owner, id, default))!.CanChangeSharing.ShouldBeTrue();
            (await service.SetSharingAsync(owner, id,
                new SetBookImportSharingDto { TeacherSharing = WorksheetTeacherSharing.BookAudience }, default))
                .ShouldBe(new SetBookImportSharingResult(SetBookImportSharingError.Invalid, "bookImport.sharingAdminOnly"));
            (await service.SetSharingAsync(owner, id,
                new SetBookImportSharingDto { TeacherSharing = WorksheetTeacherSharing.PublicAssignable }, default))
                .ShouldBe(new SetBookImportSharingResult(SetBookImportSharingError.None, UpdatedDrafts: 1));
        }

        await using (var check = _db.NewContext())
        {
            (await check.BookImportJobs.SingleAsync()).TeacherSharing.ShouldBe(WorksheetTeacherSharing.PublicAssignable);
            var sharing = await check.Worksheets.IgnoreQueryFilters([DraftQueryFilter.Key])
                .Where(w => w.Id == draftId || w.Id == approvedId).ToDictionaryAsync(w => w.Id, w => w.TeacherSharing);
            sharing[draftId].ShouldBe(WorksheetTeacherSharing.PublicAssignable);
            sharing[approvedId].ShouldBe(WorksheetTeacherSharing.Private);
            var job = await check.BookImportJobs.SingleAsync();
            job.Status = BookImportJobStatus.Completed;
            await check.SaveChangesAsync();
        }

        await using var done = _db.NewContext();
        var after = NewService(done);
        (await after.SetSharingAsync(BookImportOwner.Create(OwnerId), id,
            new SetBookImportSharingDto { TeacherSharing = WorksheetTeacherSharing.Private }, default))
            .Error.ShouldBe(SetBookImportSharingError.InvalidState);
        (await after.GetAsync(BookImportOwner.Create(OwnerId), id, default))!.CanChangeSharing.ShouldBeFalse();
    }

    [Fact]
    public async Task Sharing_cannot_be_changed_before_setup_confirmation()
    {
        var id = await SetUpAsync();
        await using var ctx = _db.NewContext();
        (await NewService(ctx).SetSharingAsync(BookImportOwner.Create(OwnerId), id,
            new SetBookImportSharingDto { TeacherSharing = WorksheetTeacherSharing.PublicView }, default))
            .Error.ShouldBe(SetBookImportSharingError.InvalidState);
    }

    [Fact]
    public async Task After_confirmation_the_runner_continues_past_the_setup()
    {
        var id = await SetUpAsync();
        (await ConfirmAsync(id, Request(Confirmed(1)))).Error.ShouldBe(ConfirmSetupError.None);

        await RunAsync(id);

        _ai.SurveyBatches.Count.ShouldBe(1); // kurulum yeniden yapılmadı
        await using var check = _db.NewContext();
        // Soru aktarımına geçildi (#1022; burada Claude tespiti yapılandırılmamış → okunur hata, BookQuestionImportTests).
        var job = await check.BookImportJobs.SingleAsync();
        job.Stage.ShouldBe(BookImportStage.Questions);
        job.Error.ShouldBe("Claude is not configured (Anthropic:ApiKey is empty).");
    }

    [Fact]
    public async Task Same_book_name_asks_to_reuse_the_existing_book_which_is_filled_when_it_has_no_registry()
    {
        var id = await SetUpAsync();
        int existingId;
        await using (var seed = _db.NewContext())
        {
            var existing = new Book { Name = "puan bts 5 matematik " };
            seed.Books.Add(existing);
            await seed.SaveChangesAsync();
            existingId = existing.Id;
        }

        var taken = await ConfirmAsync(id, Request(Confirmed(1)));
        taken.Error.ShouldBe(ConfirmSetupError.NameTaken);
        taken.ExistingBook!.Id.ShouldBe(existingId);

        var request = Request(Confirmed(1));
        request.ExistingBookId = existingId;
        (await ConfirmAsync(id, request)).Error.ShouldBe(ConfirmSetupError.None);

        await using var check = _db.NewContext();
        (await check.Books.CountAsync()).ShouldBe(1);
        (await check.BookImportJobs.SingleAsync()).BookId.ShouldBe(existingId);
        (await check.BookAnswerKeyRanges.SingleAsync()).BookId.ShouldBe(existingId);
    }

    [Theory]
    [InlineData("AB?B", "bookImport.invalidAnswerKey")]
    [InlineData("abcb", "bookImport.invalidAnswerKey")]
    public async Task Confirm_rejects_an_unresolved_answer_key(string key, string code)
    {
        var id = await SetUpAsync();
        var test = Confirmed(1);
        test.AnswerKey = key;

        var result = await ConfirmAsync(id, Request(test));

        result.ShouldBe(new ConfirmSetupResult(ConfirmSetupError.Invalid, Code: code));
        await AssertStillAwaitingAsync();
    }

    [Theory]
    [InlineData("ABCD", null, "Book")]   // kurulumdaki anahtar aynen: kitaptan
    [InlineData("ABCB", null, "Manual")] // değişti, kaynak bildirilmedi: elle
    [InlineData("ABCB", "Qr", "Qr")]     // #1219 "QR'dan al"
    public async Task Confirm_keeps_where_the_answer_key_came_from(string key, string? source, string expected)
    {
        var id = await SetUpAsync();
        await using (var check = _db.NewContext())
            (await check.BookImportJobTests.SingleAsync(t => t.Order == 1)).KeySource.ShouldBe(BookKeySources.Book);
        var test = Confirmed(1);
        test.AnswerKey = key;
        test.KeySource = source;

        (await ConfirmAsync(id, Request(test))).Error.ShouldBe(ConfirmSetupError.None);

        await using var after = _db.NewContext();
        (await after.BookImportJobTests.SingleAsync()).KeySource.ShouldBe(expected);
    }

    [Fact]
    public async Task Confirm_rejects_an_unknown_key_source()
    {
        var id = await SetUpAsync();
        var test = Confirmed(1);
        test.KeySource = "Guess";

        (await ConfirmAsync(id, Request(test))).Code.ShouldBe("bookImport.invalidAnswerKey");
        await AssertStillAwaitingAsync();
    }

    [Fact]
    public async Task Confirm_rejects_pages_outside_the_book_and_unknown_tests()
    {
        var id = await SetUpAsync();
        var outside = Confirmed(1);
        outside.FileTo = 7;

        (await ConfirmAsync(id, Request(outside))).Code.ShouldBe("bookImport.invalidPages");
        (await ConfirmAsync(id, Request(Confirmed(9)))).Code.ShouldBe("bookImport.unknownTest");
        (await ConfirmAsync(id, Request())).Code.ShouldBe("bookImport.noTests");
        await AssertStillAwaitingAsync();
    }

    [Fact]
    public async Task Confirm_is_blocked_when_the_plan_limit_is_reached()
    {
        var id = await SetUpAsync();
        var full = new EntitlementCheck(false, 1, 1, new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc), "basic");
        _entitlements.CheckAsync(Arg.Any<EntitlementSubject>(), Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(full);

        var result = await ConfirmAsync(id, Request(Confirmed(1)));

        result.Error.ShouldBe(ConfirmSetupError.QuotaReached);
        result.Quota.ShouldBe(full);
        await _entitlements.DidNotReceiveWithAnyArgs().RecordUsageAsync(default, default!, default!, default);
        await AssertStillAwaitingAsync();
    }

    [Fact]
    public async Task Other_users_jobs_and_jobs_not_awaiting_setup_cannot_be_confirmed_or_cancelled()
    {
        var id = await SetUpAsync();

        (await ConfirmAsync(id, Request(Confirmed(1)), userId: 99)).Error.ShouldBe(ConfirmSetupError.NotFound);
        await using (var ctx = _db.NewContext())
            (await NewService(ctx).CancelAsync(BookImportOwner.Create(99), id, false, default)).ShouldBe(CancelBookImportResult.NotFound);

        await using (var ctx = _db.NewContext())
            (await NewService(ctx).CancelAsync(BookImportOwner.Create(OwnerId), id, false, default)).ShouldBe(CancelBookImportResult.Cancelled);

        (await ConfirmAsync(id, Request(Confirmed(1)))).Error.ShouldBe(ConfirmSetupError.InvalidState);
        await using (var ctx = _db.NewContext())
            (await NewService(ctx).CancelAsync(BookImportOwner.Create(OwnerId), id, false, default)).ShouldBe(CancelBookImportResult.InvalidState);
        await using var check = _db.NewContext();
        (await check.BookImportJobs.SingleAsync()).Status.ShouldBe(BookImportJobStatus.Cancelled);
    }

    [Fact]
    public async Task Setup_view_shows_the_plan_with_topic_names_and_a_same_named_book()
    {
        _ai.StrongKeys[5] = [Row(1, 1, "ABCB"), Row(1, 2, "DDA")];
        var id = await SetUpAsync();
        await using (var seed = _db.NewContext())
        {
            seed.Books.Add(new Book { Name = "Puan BTS 5 Matematik" });
            await seed.SaveChangesAsync();
        }

        await using var ctx = _db.NewContext();
        var setup = (await NewService(ctx).GetSetupAsync(BookImportOwner.Create(OwnerId), id, default))!;

        setup.Units.Single().TopicName.ShouldBe("Doğal Sayılar");
        setup.ExistingBook!.Name.ShouldBe("Puan BTS 5 Matematik");
        setup.Tests.Select(t => t.KeyConflicts).ShouldBe(["...D", "..."]);
        setup.Tests[0].Flags.ShouldBe(["keyConflicts"]);
        setup.Tests.Select(t => t.KeySource).ShouldBe(["Book", "Book"]);
        setup.Tests.ShouldAllBe(t => t.QrLink == null);
        (await NewService(ctx).GetSetupAsync(BookImportOwner.Create(99), id, default)).ShouldBeNull();
    }

    [Fact]
    public async Task Tags_are_normalized_listed_counted_and_filter_the_list()
    {
        // #1440
        var id = await SetUpAsync();
        var owner = BookImportOwner.Create(OwnerId);
        await using (var ctx = _db.NewContext())
        {
            var set = await NewService(ctx).SetTagsAsync(owner, id, ["  anahtar   yok ", "Sonra bak", "ANAHTAR YOK", ""], default);
            set!.Tags.ShouldBe(["anahtar yok", "Sonra bak"]);
            (await NewService(ctx).SetTagsAsync(BookImportOwner.Create(99), id, ["x"], default)).ShouldBeNull();
            (await NewService(ctx).SetTagsAsync(owner, id, [new string('a', 41)], default))!.Error.ShouldBe(BookImportTags.TooLong);
            (await NewService(ctx).SetTagsAsync(owner, id, Enumerable.Range(1, 11).Select(i => $"t{i}").ToList(), default))!
                .Error.ShouldBe(BookImportTags.TooMany);
        }

        await using (var check = _db.NewContext())
        {
            var service = NewService(check);
            (await service.ListAsync(owner, 50, default, filter: new BookImportListFilter(Tag: "Sonra bak"))).Single().Tags
                .ShouldBe(["anahtar yok", "Sonra bak"]);
            (await service.ListAsync(owner, 50, default, filter: new BookImportListFilter(Tag: "başka"))).ShouldBeEmpty();
            (await service.CountsAsync(owner, default)).Tags.ShouldBe(new Dictionary<string, int> { ["anahtar yok"] = 1, ["Sonra bak"] = 1 });

            (await service.SetTagsAsync(owner, id, [], default))!.Tags.ShouldBeEmpty();
            (await NewService(check).CountsAsync(owner, default)).Tags.ShouldBeEmpty();
        }
    }

    [Fact]
    public async Task Printed_answer_marks_without_cleaning_hold_the_setup_until_the_owner_goes_on_without_it()
    {
        // #1431: Claude sees painted answers on the test pages and question-detector was down (no cleaning).
        _ai.AnswerMarkPages.UnionWith([2, 4]);
        var id = await SetUpAsync();

        _ai.MarkChecks.ShouldBe([[2, 3, 4]]);
        await using (var check = _db.NewContext())
        {
            var job = await check.BookImportJobs.SingleAsync();
            job.CleaningRequired.ShouldBeTrue();
            var marks = BookSetupSummary.Parse(job.SetupJson)!.PrintedMarks!;
            (marks.AnswerMarks, marks.Watermark).ShouldBe((true, false));
            marks.AnswerMarkPages.ShouldBe([2, 4]);
            var setup = (await NewService(check).GetSetupAsync(BookImportOwner.Create(OwnerId), id, default))!;
            setup.CleaningRequired.ShouldBeTrue();
            setup.PrintedMarks!.NeedsCleaning.ShouldBeTrue();
            var listed = await NewService(check).ListAsync(BookImportOwner.Create(OwnerId), 50, default,
                filter: new BookImportListFilter(View: BookImportListView.Cleaning));
            listed.Single().CleaningRequired.ShouldBeTrue();
            (await NewService(check).CountsAsync(BookImportOwner.Create(OwnerId), default)).AwaitingCleaning.ShouldBe(1);
        }

        (await ConfirmAsync(id, Request(Confirmed(1)))).Error.ShouldBe(ConfirmSetupError.CleaningRequired);
        await AssertStillAwaitingAsync();

        var request = Request(Confirmed(1));
        request.SkipCleaning = true;
        (await ConfirmAsync(id, request)).Error.ShouldBe(ConfirmSetupError.None);
    }

    [Fact]
    public async Task One_page_with_a_watermark_is_not_enough_and_a_clean_book_is_not_held()
    {
        _ai.WatermarkPages.Add(3);
        var id = await SetUpAsync();

        await using var check = _db.NewContext();
        var job = await check.BookImportJobs.SingleAsync();
        job.CleaningRequired.ShouldBeFalse();
        BookSetupSummary.Parse(job.SetupJson)!.PrintedMarks!.Watermark.ShouldBeFalse();
        (await NewService(check).ListAsync(BookImportOwner.Create(OwnerId), 50, default,
            filter: new BookImportListFilter(View: BookImportListView.Cleaning))).ShouldBeEmpty();
        (await ConfirmAsync(id, Request(Confirmed(1)))).Error.ShouldBe(ConfirmSetupError.None);
    }

    [Theory]
    [InlineData(BookPageCleaning.Done, false)]
    [InlineData(BookPageCleaning.NothingFound, false)]
    [InlineData(BookPageCleaning.Unavailable, true)]
    [InlineData(null, true)]
    public void Cleaning_is_still_needed_until_it_completes(string? status, bool needed)
    {
        var marks = new BookSetupPrintedMarks { CheckedPages = [2, 3, 4], WatermarkPages = [2, 3] };
        var clean = status is null ? null : new BookPageCleaning { Status = status }.Serialize();

        BookPrintedMarks.StillNeeded(marks, clean).ShouldBe(needed);
        BookPrintedMarks.StillNeeded(new BookSetupPrintedMarks { CheckedPages = [2, 3, 4] }, null).ShouldBeFalse();
    }

    [Fact]
    public void Sample_pages_are_spread_over_the_book()
    {
        BookPrintedMarks.Sample(Enumerable.Range(1, 100)).ShouldBe([1, 21, 41, 60, 80, 100]);
        BookPrintedMarks.Sample([5, 3, 3]).ShouldBe([3, 5]);
    }

    private static ConfirmBookImportTestDto Confirmed(int order) =>
        new() { Order = order, Title = "Milyonlar - I", Minutes = 16, FileFrom = 2, FileTo = 3, AnswerKey = "ABCB" };

    private static ConfirmBookImportSetupDto Request(params ConfirmBookImportTestDto[] tests) =>
        new() { BookName = "Puan BTS 5 Matematik", Tests = tests.ToList() };

    private async Task<Guid> SetUpAsync()
    {
        var id = await SeedJobAsync();
        await RunAsync(id);
        await using var check = _db.NewContext();
        (await check.BookImportJobs.SingleAsync()).Status.ShouldBe(BookImportJobStatus.AwaitingConfirmation);
        return id;
    }

    private async Task<ConfirmSetupResult> ConfirmAsync(Guid id, ConfirmBookImportSetupDto request, int userId = OwnerId,
        params string[] roles)
    {
        await using var ctx = _db.NewContext();
        return await NewService(ctx).ConfirmSetupAsync(BookImportOwner.Create(userId, roles), id, request, default);
    }

    private async Task AssertStillAwaitingAsync()
    {
        await using var check = _db.NewContext();
        (await check.BookImportJobs.SingleAsync()).Status.ShouldBe(BookImportJobStatus.AwaitingConfirmation);
        (await check.Books.CountAsync()).ShouldBe(0);
    }

    [Fact]
    public async Task Ai_find_suggests_an_orphan_key_row_for_a_keyless_test_without_saving_it()
    {
        // Test 1-02'nin anahtarı başka etiketle okunmuş ("3-07"): kurulum bağlayamaz, satır cevaplarıyla saklanır.
        _ai.Keys[5] = ([Row(1, 1, "ABCD"), Row(3, 7, "DDA"), Row(4, 9, "AB")], [Row(1, 1, "ABCD"), Row(3, 7, "DDA"), Row(4, 9, "AB")]);
        var id = await SeedJobAsync();
        await RunAsync(id);

        await using (var check = _db.NewContext())
        {
            var summary = BookSetupSummary.Parse((await check.BookImportJobs.SingleAsync()).SetupJson)!;
            summary.OrphanRows.Select(r => (r.Label, r.AnswerKey)).ShouldBe([("3-07", "DDA"), ("4-09", "AB")]);
            (await check.BookImportJobTests.SingleAsync(t => t.Order == 2)).AnswerKey.ShouldBeNull();
        }

        _ai.KeyMatches[2] = "3-07";
        await using var ctx = _db.NewContext();
        var costBefore = (await ctx.BookImportJobs.AsNoTracking().SingleAsync()).AiCostUsd;
        var result = await NewMatcher(ctx).FindAsync(id, 2, CancellationToken.None);

        result.Error.ShouldBe(KeyMatchError.None);
        (result.Match!.Order, result.Match.Label, result.Match.AnswerKey).ShouldBe((2, "3-07", "DDA"));
        result.AiCostUsd.ShouldBeGreaterThan(costBefore);
        _ai.FindKeyPages.ShouldBeEmpty(); // satır bulundu, sayfaya bakılmadı
        await using var after = _db.NewContext();
        (await after.BookImportJobTests.SingleAsync(t => t.Order == 2)).AnswerKey.ShouldBeNull(); // öneri kaydedilmez
        (await after.BookImportCosts.CountAsync(c => c.Stage == BookImportStage.SetupConfirmation)).ShouldBe(1);
    }

    [Theory]
    [InlineData("DDA", "DDA", null, "DDA", false)] // iki ucuz okuma uyuştu: güçlü model çağrılmaz
    [InlineData("DDA", "DCA", "DCA", "DCA", true)] // uyuşmadı: güçlü model karar verir
    [InlineData("DDAB", "DDAB", "DDA", "DDA", true)] // soru sayısı (3) tutmuyor: geçersiz okuma uyuşma sayılmaz
    [InlineData(null, null, "DXA", null, true)] // güçlü model de geçersiz: öneri yok
    public async Task Ai_find_reads_the_key_pages_twice_cheaply_and_asks_the_strong_model_when_they_disagree(
        string? whole, string? halves, string? strong, string? expected, bool strongCalled)
    {
        _ai.Keys[5] = ([Row(1, 1, "ABCD")], [Row(1, 1, "ABCD")]);
        var id = await SeedJobAsync();
        await RunAsync(id);
        _ai.FoundKeys[2] = (whole, halves, strong);

        await using var ctx = _db.NewContext();
        var result = await NewMatcher(ctx).FindAsync(id, 2, CancellationToken.None);

        result.Error.ShouldBe(KeyMatchError.None);
        result.Match?.AnswerKey.ShouldBe(expected);
        if (expected is not null)
            result.Match!.Label.ShouldBeNull();
        _ai.FindKeyCalls.Take(2).ShouldBe([(false, false), (true, false)]);
        _ai.FindKeyCalls.Any(c => c.Strong).ShouldBe(strongCalled);
        _ai.FindKeyPages.Distinct().ShouldBe([5]);
    }

    [Fact]
    public void Ai_match_drops_rows_with_another_question_count_rows_given_twice_and_unknown_labels()
    {
        KeyMatchTest Test(int order, int? expected) => new(order, 1, order, null, order, order, expected);
        var tests = new[] { Test(1, 3), Test(2, null), Test(3, 2), Test(4, 2) };
        var rows = new[] { new OrphanKey("5-36", "ABC", null, 9), new OrphanKey("5-37", "AB", "..", 9), new OrphanKey("5-38", "CD", null, 9) };

        var matches = BookKeyMatchService.Accept(tests, rows,
            new Dictionary<int, string> { [1] = "5-37", [2] = "5-36", [3] = "5-38", [4] = "5-38", [9] = "5-37" });

        // 1: soru sayısı tutmuyor; 3 ve 4 aynı satır; 9 bilinmeyen test; 2: soru sayısı bilinmiyor → kabul.
        matches.Select(m => (m.Order, m.Label)).ShouldBe([(2, "5-36")]);
    }

    [Fact]
    public async Task Ai_find_is_only_for_jobs_waiting_for_setup_confirmation_and_known_tests()
    {
        var id = await SeedJobAsync();
        await using (var ctx = _db.NewContext())
            (await NewMatcher(ctx).FindAsync(id, 1, CancellationToken.None)).Error.ShouldBe(KeyMatchError.InvalidState);

        await RunAsync(id);
        await using var again = _db.NewContext();
        (await NewMatcher(again).FindAsync(id, 99, CancellationToken.None)).Error.ShouldBe(KeyMatchError.NotFound);
    }

    private BookKeyMatchService NewMatcher(AppDbContext ctx) =>
        new(ctx, _minio, _ai, new InMemoryFixedWindowCounterStore(), Microsoft.Extensions.Options.Options.Create(new LabelingAiOptions()),
            new ConfigurationBuilder().Build());

    private BookImportService NewService(AppDbContext ctx) =>
        new(ctx, _minio, _jobs, _entitlements, new BookRegistryService(ctx, TimeProvider.System), new ConfigurationBuilder().Build());

    private async Task<Guid> SeedJobAsync()
    {
        await using var ctx = _db.NewContext();
        var job = new BookImportJob
        {
            Id = Guid.NewGuid(),
            BookName = "Puan BTS 5 Matematik",
            GradeId = _gradeId,
            SubjectId = _subjectId,
            FileUrl = "http://minio/exam-questions/book-imports/x/source.pdf",
            FileName = "kitap.pdf",
            FileSizeBytes = _pdf.Length,
        };
        ctx.SetCurrentUser(OwnerId);
        ctx.BookImportJobs.Add(job);
        await ctx.SaveChangesAsync();
        return job.Id;
    }

    private async Task RunAsync(Guid id, int batchSize = 8, IFixedWindowCounterStore? budgetStore = null)
    {
        var guard = Substitute.For<IApprovedTeacherGuard>();
        guard.CheckAsync(OwnerId, Arg.Any<CancellationToken>()).Returns(TeacherApprovalCheck.NoTeacherProfile);
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["BookImport:SurveyBatchSize"] = batchSize.ToString() })
            .Build();
        await using var ctx = _db.NewContext();
        await new BookImportJobRunner(ctx, guard, _minio, new PdfiumRasterizer(pageWidth: 200), _ai,
            Substitute.For<ExamApp.Api.Services.Labeling.ILabelingService>(), Substitute.For<IServiceScopeFactory>(), config,
            budgetStore: budgetStore).RunLockedAsync(id);
    }

    public void Dispose() => _db.Dispose();
}
