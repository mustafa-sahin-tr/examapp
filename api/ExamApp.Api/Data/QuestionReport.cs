using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace ExamApp.Api.Data;

/// <summary>Soru bildirim nedeni (issue #781). DB'de string.</summary>
public enum QuestionReportReason
{
    WrongAnswer = 1,
    Unreadable = 2,
    WrongContent = 3,
    Other = 4,
    /// <summary>#1425: sistem bulgusu — şık kesimi yazıyı bölüyor (#1423 taraması düzeltemedi).</summary>
    OptionCut = 5
}

public enum QuestionReportStatus
{
    Open = 0,
    Reviewed = 1
}

/// <summary>issue #865: incelenen bildirimin sonucu. DB'de string; #865 öncesi kapatılanlarda null.</summary>
public enum QuestionReportOutcome
{
    Fixed = 1,
    NoIssue = 2
}

/// <summary>
/// issue #781: öğrencinin çözdüğü testteki bir soruyu bildirmesi. Soru sahibi ve admin görür; bildireni görmezler.
/// Aynı öğrenci aynı soruyu bir kez bildirir, tekrar istek mevcut kaydı döner.
/// </summary>
public class QuestionReport : BaseEntity
{
    public const int NoteMaxLength = 500;

    [Key]
    public int Id { get; set; }

    public int QuestionId { get; set; }

    [ForeignKey(nameof(QuestionId))]
    public Question Question { get; set; } = null!;

    /// <summary>Bildiren öğrenci; #1425 sistem bulgusunda null.</summary>
    public int? ReporterUserId { get; set; }

    /// <summary>Bildirimin yapıldığı test oturumu; #1425 sistem bulgusunda null.</summary>
    public int? TestInstanceId { get; set; }

    public QuestionReportReason Reason { get; set; }

    [MaxLength(NoteMaxLength)]
    public string? Note { get; set; }

    public QuestionReportStatus Status { get; set; } = QuestionReportStatus.Open;

    public QuestionReportOutcome? Outcome { get; set; }

    /// <summary>"Sorun yok" kararının kısa gerekçesi (#865); öğrenciye gösterilmez.</summary>
    [MaxLength(NoteMaxLength)]
    public string? OutcomeNote { get; set; }

    public int? ReviewedByUserId { get; set; }

    public DateTime? ReviewedAt { get; set; }
}
