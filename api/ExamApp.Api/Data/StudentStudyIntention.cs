namespace ExamApp.Api.Data;

/// <summary>
/// Issue #1450 (dilim 3): öğrencinin çalışma niyeti — ne zaman, nerede, onu ne engelleyebilir ve "eğer … olursa, o zaman …" planı
/// (uygulama niyeti / MCII). Öğrenci başına tek satır; öğrenci değiştirir. Bugün ekranında gösterilir.
/// </summary>
public class StudentStudyIntention
{
    public const int WhenMax = 80;
    public const int WhereMax = 80;
    public const int ObstacleMax = 120;
    public const int ThenMax = 200;

    public int Id { get; set; }
    public int StudentId { get; set; }
    public Student Student { get; set; } = default!;
    public string When { get; set; } = string.Empty;
    public string Where { get; set; } = string.Empty;
    public string Obstacle { get; set; } = string.Empty;

    /// <summary>Engel olursa ne yapacağı ("o zaman …").</summary>
    public string Then { get; set; } = string.Empty;
    public DateTime UpdatedAtUtc { get; set; }
}
