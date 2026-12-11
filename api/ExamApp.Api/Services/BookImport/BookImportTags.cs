using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using ExamApp.Api.Data;

namespace ExamApp.Api.Services.BookImport;

public sealed record SetBookImportTagsResult(List<string>? Tags, string? Error);

/// <summary>#1440: the owner's free labels on an import.</summary>
public static partial class BookImportTags
{
    public const string TooMany = "bookImport.tagsTooMany";
    public const string TooLong = "bookImport.tagTooLong";

    /// <summary>Trims and collapses spaces, drops empty ones and case-insensitive duplicates (the first spelling stays).</summary>
    public static (List<string> Tags, string? Error) Normalize(IEnumerable<string?> tags)
    {
        var result = new List<string>();
        foreach (var raw in tags)
        {
            var tag = Spaces().Replace(raw ?? "", " ").Trim();
            if (tag.Length == 0 || result.Contains(tag, StringComparer.CurrentCultureIgnoreCase))
                continue;
            if (tag.Length > BookImportJob.MaxTagLength)
                return (result, TooLong);
            result.Add(tag);
        }
        return result.Count > BookImportJob.MaxTags ? (result, TooMany) : (result, null);
    }

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();
}
