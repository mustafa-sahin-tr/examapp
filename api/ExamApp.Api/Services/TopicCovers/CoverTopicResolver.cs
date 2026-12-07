using ExamApp.Api.Data;
using ExamApp.Api.Models.Dtos;
using Microsoft.EntityFrameworkCore;

namespace ExamApp.Api.Services.TopicCovers;

/// <summary>
/// Issue #1406: most tests (book imports) carry their topic on the questions, not on the test. For list rows without a
/// topic, the most common subtopic and topic among the test's questions pick the automatic cover
/// (<see cref="WorksheetDto.CoverSubTopicId"/>, <see cref="WorksheetDto.CoverTopicId"/>). Two grouped queries per page.
/// </summary>
public static class CoverTopicResolver
{
    public static async Task FillAsync(AppDbContext db, IReadOnlyCollection<WorksheetDto> items, CancellationToken ct = default)
    {
        var ids = items.Where(d => d.TopicId is null && d.SubTopicId is null).Select(d => d.Id).Distinct().ToList();
        if (ids.Count == 0) return;

        var subCounts = await (
                from wq in db.TestQuestions.AsNoTracking()
                where ids.Contains(wq.TestId)
                join qs in db.QuestionSubTopics.AsNoTracking() on wq.QuestionId equals qs.QuestionId
                group qs by new { wq.TestId, qs.SubTopicId } into g
                select new Count(g.Key.TestId, g.Key.SubTopicId, g.Count()))
            .ToListAsync(ct);

        var topicCounts = await (
                from wq in db.TestQuestions.AsNoTracking()
                where ids.Contains(wq.TestId)
                join q in db.Questions.AsNoTracking() on wq.QuestionId equals q.Id
                where q.TopicId != null
                group q by new { wq.TestId, TopicId = q.TopicId!.Value } into g
                select new Count(g.Key.TestId, g.Key.TopicId, g.Count()))
            .ToListAsync(ct);

        var sub = Top(subCounts);
        var topic = Top(topicCounts);
        foreach (var d in items)
        {
            if (sub.TryGetValue(d.Id, out var s)) d.CoverSubTopicId = s;
            if (topic.TryGetValue(d.Id, out var t)) d.CoverTopicId = t;
        }
    }

    /// <summary>Most frequent value per test; ties go to the lower id so the cover does not change between loads.</summary>
    internal static Dictionary<int, int> Top(IEnumerable<Count> counts) =>
        counts.GroupBy(c => c.TestId)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(c => c.N).ThenBy(c => c.Value).First().Value);

    internal sealed record Count(int TestId, int Value, int N);
}
