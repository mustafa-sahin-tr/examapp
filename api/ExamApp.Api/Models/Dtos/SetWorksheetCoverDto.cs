namespace ExamApp.Api.Models.Dtos;

/// <summary>Issue #1406: a key from the topic cover manifest, or null for the automatic cover.</summary>
public class SetWorksheetCoverDto
{
    public string? CoverKey { get; set; }
}
