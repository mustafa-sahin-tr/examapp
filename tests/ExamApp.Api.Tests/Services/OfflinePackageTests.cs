using ExamApp.Api.Models.Dtos;
using ExamApp.Api.Services.Offline;

namespace ExamApp.Api.Tests.Services;

/// <summary>Issue #1378: the offline package never carries the answer key; it lists every image the solver shows.</summary>
public class OfflinePackageTests
{
    private static WorksheetInstanceResultDto Session(params QuestionDto[] questions) => new()
    {
        TestName = "t",
        TestInstanceQuestions = questions.Select((q, i) => new WorksheetInstanceQuestionDto { Id = i + 1, Order = i + 1, Question = q }).ToList(),
    };

    private static QuestionDto Question(bool example = false, string? image = null) => new()
    {
        IsExample = example,
        ImageUrl = image,
        CorrectAnswerId = 7,
        CorrectAnswer = "A",
        PracticeCorrectAnswer = "2",
        InteractionSolution = "{\"x\":1}",
        Answers = [new AnswerDto { Id = 7, IsCorrect = true, ImageUrl = "/img/q/a.png" }, new AnswerDto { Id = 8 }],
    };

    [Fact]
    public void StripAnswerKey_RemovesKeyAndSolutions_FromNonExampleQuestions()
    {
        var session = Session(Question());

        OfflineSessionService.StripAnswerKey(session);

        var q = session.TestInstanceQuestions[0].Question;
        q.CorrectAnswerId.ShouldBeNull();
        q.CorrectAnswer.ShouldBeNull();
        q.PracticeCorrectAnswer.ShouldBeNull();
        q.InteractionSolution.ShouldBeNull();
        q.Answers.ShouldAllBe(a => !a.IsCorrect);
    }

    [Fact]
    public void StripAnswerKey_KeepsExampleQuestions()
    {
        var session = Session(Question(example: true));

        OfflineSessionService.StripAnswerKey(session);

        session.TestInstanceQuestions[0].Question.PracticeCorrectAnswer.ShouldBe("2");
    }

    [Fact]
    public void CollectImages_ListsQuestionPassageAndChoiceImagesOnce()
    {
        var first = Question(image: "/img/q/1.png");
        first.Passage = new PassageDto { ImageUrl = "/img/q/p.png" };
        var second = Question(image: "/img/q/1.png");

        var images = OfflineSessionService.CollectImages(Session(first, second)).ToList();

        images.ShouldContain("/img/q/1.png");
        images.ShouldContain("/img/q/p.png");
        images.ShouldContain("/img/q/a.png");
        images.ShouldBeUnique();
        images.ShouldNotContain(string.Empty);
    }
}
