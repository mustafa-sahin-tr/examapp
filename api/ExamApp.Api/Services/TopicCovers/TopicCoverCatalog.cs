using System.Text.Json;
using System.Text.Json.Serialization;

namespace ExamApp.Api.Services.TopicCovers;

/// <summary>
/// Issue #1406: the ready-made test covers shipped with the UI (<c>ui/public/assets/images/topic-covers/manifest.json</c>,
/// linked into the API output as <c>Data/Packages/topic-covers.json</c>). Covers are matched to topics by the MEB catalog
/// <c>Code</c> (ids differ per environment); seed topics without a code are matched by id, which the seed fixes.
/// </summary>
public sealed record TopicCoverEntry
{
    public string Key { get; init; } = "";
    /// <summary><c>subtopic</c>, <c>topic</c>, <c>general</c> (subject level) or <c>deneme</c> (mixed tests).</summary>
    public string Kind { get; init; } = "";
    public string Subject { get; init; } = "";
    public string Name { get; init; } = "";
    public int? Id { get; init; }
    public string? Code { get; init; }
}

public interface ITopicCoverCatalog
{
    IReadOnlyList<TopicCoverEntry> Entries { get; }
    bool TryGetAssetPath(string key, out string assetPath);
}

public sealed class TopicCoverCatalog : ITopicCoverCatalog
{
    /// <summary>Relative to the UI base href, like the subject covers (`subject-cover.ts`); not a storage URL.</summary>
    public const string AssetDirectory = "assets/images/topic-covers";

    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNameCaseInsensitive = true };

    private readonly Lazy<IReadOnlyDictionary<string, TopicCoverEntry>> _byKey;

    public TopicCoverCatalog(ILogger<TopicCoverCatalog> logger)
        : this(Path.Combine(AppContext.BaseDirectory, "Data", "Packages", "topic-covers.json"), logger)
    {
    }

    public TopicCoverCatalog(string manifestPath, ILogger<TopicCoverCatalog> logger)
    {
        _byKey = new Lazy<IReadOnlyDictionary<string, TopicCoverEntry>>(() => Load(manifestPath, logger));
    }

    public IReadOnlyList<TopicCoverEntry> Entries => _byKey.Value.Values.ToList();

    public bool TryGetAssetPath(string key, out string assetPath)
    {
        assetPath = "";
        if (string.IsNullOrWhiteSpace(key) || !_byKey.Value.ContainsKey(key)) return false;
        assetPath = $"{AssetDirectory}/{key}.webp";
        return true;
    }

    /// <summary>True for a value written by <see cref="TryGetAssetPath"/> (not a MinIO object, never deleted).</summary>
    public static bool IsCoverAssetPath(string? imageUrl) =>
        imageUrl != null && imageUrl.StartsWith(AssetDirectory + "/", StringComparison.Ordinal);

    private static IReadOnlyDictionary<string, TopicCoverEntry> Load(string path, ILogger logger)
    {
        if (!File.Exists(path))
        {
            logger.LogWarning("Topic cover manifest {Path} not found; ready-made covers are off.", path);
            return new Dictionary<string, TopicCoverEntry>();
        }
        var manifest = JsonSerializer.Deserialize<Manifest>(File.ReadAllText(path), JsonOptions);
        return (manifest?.Covers ?? [])
            .Where(c => IsSafeKey(c.Key))
            .GroupBy(c => c.Key, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.Ordinal);
    }

    /// <summary>Keys become file names: letters, digits and dashes only.</summary>
    private static bool IsSafeKey(string key) =>
        key.Length is > 0 and <= 64 && key.All(ch => ch is >= 'a' and <= 'z' or >= '0' and <= '9' or '-');

    private sealed record Manifest
    {
        [JsonPropertyName("covers")]
        public List<TopicCoverEntry> Covers { get; init; } = [];
    }
}
