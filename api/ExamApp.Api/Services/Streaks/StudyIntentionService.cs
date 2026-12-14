using ExamApp.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace ExamApp.Api.Services.Streaks;

public interface IStudyIntentionService
{
    Task<StudyIntentionDto?> GetAsync(int studentId, CancellationToken ct = default);

    /// <summary>Yazar ya da günceller; alanlar kırpılır, hepsi boşsa satır silinir (null döner).</summary>
    Task<StudyIntentionDto?> SaveAsync(int studentId, StudyIntentionDto request, CancellationToken ct = default);
}

/// <summary>Issue #1450 (dilim 3): öğrencinin çalışma niyeti.</summary>
public sealed class StudyIntentionService(AppDbContext db, TimeProvider? clock = null) : IStudyIntentionService
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<StudyIntentionDto?> GetAsync(int studentId, CancellationToken ct = default)
    {
        var row = await db.StudentStudyIntentions.AsNoTracking().FirstOrDefaultAsync(i => i.StudentId == studentId, ct);
        return row is null ? null : ToDto(row);
    }

    public async Task<StudyIntentionDto?> SaveAsync(int studentId, StudyIntentionDto request, CancellationToken ct = default)
    {
        var when = Clean(request.When, StudentStudyIntention.WhenMax);
        var where = Clean(request.Where, StudentStudyIntention.WhereMax);
        var obstacle = Clean(request.Obstacle, StudentStudyIntention.ObstacleMax);
        var then = Clean(request.Then, StudentStudyIntention.ThenMax);
        var row = await db.StudentStudyIntentions.FirstOrDefaultAsync(i => i.StudentId == studentId, ct);

        if (when.Length + where.Length + obstacle.Length + then.Length == 0)
        {
            if (row is not null)
            {
                db.StudentStudyIntentions.Remove(row);
                await db.SaveChangesAsync(ct);
            }
            return null;
        }

        if (row is null)
        {
            row = new StudentStudyIntention { StudentId = studentId };
            db.StudentStudyIntentions.Add(row);
        }
        (row.When, row.Where, row.Obstacle, row.Then) = (when, where, obstacle, then);
        row.UpdatedAtUtc = _clock.GetUtcNow().UtcDateTime;
        await db.SaveChangesAsync(ct);
        return ToDto(row);
    }

    /// <summary>Kırpar ve uzun metni sınırda keser (istemci de sınırlar; sunucu hata vermez).</summary>
    private static string Clean(string? value, int max)
    {
        var trimmed = (value ?? string.Empty).Trim();
        return trimmed.Length > max ? trimmed[..max] : trimmed;
    }

    private static StudyIntentionDto ToDto(StudentStudyIntention row) => new()
    {
        When = row.When, Where = row.Where, Obstacle = row.Obstacle, Then = row.Then, UpdatedAtUtc = row.UpdatedAtUtc,
    };
}

public class StudyIntentionDto
{
    public string? When { get; set; }
    public string? Where { get; set; }
    public string? Obstacle { get; set; }
    public string? Then { get; set; }
    public DateTime? UpdatedAtUtc { get; set; }
}
