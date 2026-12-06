using ExamApp.Api.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace ExamApp.Api.Services.TopicCovers;

/// <summary>Issue #1406: this environment's topic / subtopic id → cover key.</summary>
public sealed record TopicCoverMapDto(IReadOnlyDictionary<int, string> Topics, IReadOnlyDictionary<int, string> SubTopics);

public interface ITopicCoverMapService
{
    Task<TopicCoverMapDto> GetMapAsync(CancellationToken ct = default);
}

public sealed class TopicCoverMapService(AppDbContext db, ITopicCoverCatalog catalog, IMemoryCache cache) : ITopicCoverMapService
{
    private const string CacheKey = "topic-covers:map";

    public async Task<TopicCoverMapDto> GetMapAsync(CancellationToken ct = default)
    {
        if (cache.TryGetValue(CacheKey, out TopicCoverMapDto? cached) && cached != null) return cached;

        var entries = catalog.Entries;
        var topicCovers = entries.Where(e => e.Kind == "topic").ToList();
        var subTopicCovers = entries.Where(e => e.Kind == "subtopic").ToList();

        var topics = await db.Topics.AsNoTracking()
            .Where(t => !t.IsDeleted)
            .Select(t => new Row(t.Id, t.Code))
            .ToListAsync(ct);
        var subTopics = await db.SubTopics.AsNoTracking()
            .Where(s => !s.IsDeleted)
            .Select(s => new Row(s.Id, s.Code))
            .ToListAsync(ct);

        var map = new TopicCoverMapDto(Match(topicCovers, topics), Match(subTopicCovers, subTopics));
        cache.Set(CacheKey, map, TimeSpan.FromHours(1));
        return map;
    }

    /// <summary>Catalog rows by code (ids differ per environment); seed rows without a code by their fixed id.</summary>
    internal static IReadOnlyDictionary<int, string> Match(IReadOnlyList<TopicCoverEntry> covers, IReadOnlyList<Row> rows)
    {
        var byCode = rows.Where(r => !string.IsNullOrEmpty(r.Code))
            .GroupBy(r => r.Code!, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.First().Id, StringComparer.Ordinal);
        var uncodedIds = rows.Where(r => string.IsNullOrEmpty(r.Code)).Select(r => r.Id).ToHashSet();

        var result = new Dictionary<int, string>();
        foreach (var cover in covers)
        {
            if (!string.IsNullOrEmpty(cover.Code))
            {
                if (byCode.TryGetValue(cover.Code, out var id)) result.TryAdd(id, cover.Key);
            }
            else if (cover.Id is { } seedId && uncodedIds.Contains(seedId))
            {
                result.TryAdd(seedId, cover.Key);
            }
        }
        return result;
    }

    internal sealed record Row(int Id, string? Code);
}
