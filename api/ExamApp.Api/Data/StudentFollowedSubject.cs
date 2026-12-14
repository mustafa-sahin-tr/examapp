namespace ExamApp.Api.Data;

/// <summary>
/// Issue #1447 (geri bildirim): öğrencinin gelişim haritasında takip ettiği dersler. Satır yoksa varsayılan kullanılır (ana dersler ve
/// soru çözülmüş dersler); öğrenci seçimini kaydedince yalnız seçtikleri.
/// </summary>
public class StudentFollowedSubject
{
    public int Id { get; set; }
    public int StudentId { get; set; }
    public Student Student { get; set; } = default!;
    public int SubjectId { get; set; }
    public Subject Subject { get; set; } = default!;
}
