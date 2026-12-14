using ExamApp.Api.Services.Storage;
using System.ComponentModel.DataAnnotations;
using ExamApp.Api.Data;
using ExamApp.Api.Helpers;

namespace ExamApp.Api.Models.Dtos;

public class ExamTemplateSectionDto
{
    public int Id { get; set; }

    [MaxLength(ExamTemplate.NameMaxLength)]
    public string? GroupName { get; set; }

    [Required, MaxLength(ExamTemplate.NameMaxLength)]
    public string Name { get; set; } = string.Empty;

    [Range(1, 200)]
    public int QuestionCount { get; set; }
}

public class ExamTemplateSessionDto
{
    public int Id { get; set; }

    [Required, MaxLength(ExamTemplate.NameMaxLength)]
    public string Name { get; set; } = string.Empty;

    [Range(60, WorksheetDurationLimits.MaxSeconds)]
    public int DurationSeconds { get; set; }

    [Required, MinLength(1), MaxLength(30)]
    public List<ExamTemplateSectionDto> Sections { get; set; } = [];
}

public class ExamTemplateDto
{
    public int Id { get; set; }

    [Required, MaxLength(ExamTemplate.CodeMaxLength)]
    public string Code { get; set; } = string.Empty;

    [Required, MaxLength(ExamTemplate.NameMaxLength)]
    public string Name { get; set; } = string.Empty;

    [Range(0, 10)]
    public int WrongAnswersPerCorrect { get; set; }

    [MaxLength(300)]
    public string? SourceReference { get; set; }

    [Required, MinLength(1), MaxLength(10)]
    public List<ExamTemplateSessionDto> Sessions { get; set; } = [];

    /// <summary>Bu şablondan deneme kuruldu: yapı değişirse sonuçlar bozulur, değiştirilemez.</summary>
    public bool InUse { get; set; }

    /// <summary>Bu şablondan kurulmuş deneme sayısı (#899); yalnız yanıtta dolar.</summary>
    public int MockExamCount { get; set; }

    /// <summary>#917: resmî şablon (LGS, YKS) — değiştirilemez, kopyalanarak düzenlenir; yalnız yanıtta dolar.</summary>
    public bool IsOfficial { get; set; }
}

public class CreateMockExamDto
{
    public int ExamTemplateId { get; set; }

    [Required, MaxLength(150), PlainText]
    public string Name { get; set; } = string.Empty;

    public int GradeId { get; set; }
}

public class SetSectionQuestionsDto
{
    [Required, MaxLength(200)]
    public List<int> QuestionIds { get; set; } = [];
}

public class PublishMockExamDto
{
    /// <summary>true: bu sınıftaki bütün öğrenciler (bütün okullar) başlatır. false: yalnız atanan öğrenciler. Varsayılan kapalıdır.</summary>
    public bool OpenToGrade { get; set; }
}

/// <summary>Kurulum ekranında soruyu ayırt etmeye yeter: görsel ya da metin.</summary>
public class MockExamQuestionCardDto
{
    public int Id { get; set; }
    public string? Text { get; set; }

    [StorageUrl(StorageArea.QuestionImage)]
    public string? ImageUrl { get; set; }
}

public class MockExamSectionDetailDto
{
    public int SectionId { get; set; }
    public string? GroupName { get; set; }
    public string Name { get; set; } = string.Empty;
    public int RequiredCount { get; set; }
    public List<int> QuestionIds { get; set; } = [];
    public List<MockExamQuestionCardDto> Questions { get; set; } = [];
}

public class MockExamSessionDetailDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public int DurationSeconds { get; set; }
    public int WorksheetId { get; set; }
    public List<MockExamSectionDetailDto> Sections { get; set; } = [];
}

/// <summary>Issue #1031: denemeyi sınıfın ücretsiz denemesi yapar ya da bundan çıkarır (yalnız admin).</summary>
public class SetMockExamFreeTrialDto
{
    public bool IsFreeTrial { get; set; }
}

public class MockExamDetailDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public int ExamTemplateId { get; set; }
    public string TemplateName { get; set; } = string.Empty;
    public int GradeId { get; set; }
    public string GradeName { get; set; } = string.Empty;
    public DateTime? PublishedAt { get; set; }
    public bool OpenToGrade { get; set; }

    /// <summary>Issue #1031: sınıfın Free öğrencilerine açık deneme.</summary>
    public bool IsFreeTrial { get; set; }
    public List<MockExamSessionDetailDto> Sessions { get; set; } = [];

    /// <summary>Yayını engelleyen sorunlar.</summary>
    public List<MockExamProblemDto> Problems { get; set; } = [];
}

/// <summary><see cref="Code"/> ekranda çevrilir: WrongCount, NoCorrectAnswer, Unpublished, LicenseEnded.</summary>
public class MockExamProblemDto
{
    public string Code { get; set; } = string.Empty;
    public string Section { get; set; } = string.Empty;
    public int? QuestionId { get; set; }
    public int? Required { get; set; }
    public int? Actual { get; set; }
}

public class MockExamListItemDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string TemplateName { get; set; } = string.Empty;
    public string GradeName { get; set; } = string.Empty;
    public DateTime? PublishedAt { get; set; }
    public bool IsFreeTrial { get; set; }
}

public class StudentMockExamSessionDto
{
    public string Name { get; set; } = string.Empty;
    public int WorksheetId { get; set; }
    public int DurationSeconds { get; set; }
    public int QuestionCount { get; set; }

    /// <summary>NotStarted, InProgress, Finished.</summary>
    public string Status { get; set; } = string.Empty;
    public int? InstanceId { get; set; }

    /// <summary>Atama yalnız bir oturumu kapsıyorsa diğerleri başlatılamaz.</summary>
    public bool CanStart { get; set; }
}

public class StudentMockExamDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string TemplateName { get; set; } = string.Empty;

    /// <summary>Issue #1031: plan sınırına sayılmayan, sınıfın ücretsiz denemesi.</summary>
    public bool IsFreeTrial { get; set; }
    public List<StudentMockExamSessionDto> Sessions { get; set; } = [];
}

public class MockExamScoreDto
{
    public string? GroupName { get; set; }
    public string Name { get; set; } = string.Empty;
    public int QuestionCount { get; set; }
    public int Correct { get; set; }
    public int Wrong { get; set; }
    public int Blank { get; set; }
    public decimal Net { get; set; }

    /// <summary>Oturumu bitmemiş ders: sayılar yok.</summary>
    public bool Pending { get; set; }
}

public class MockExamResultDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string TemplateName { get; set; } = string.Empty;
    public string TemplateCode { get; set; } = string.Empty;
    public int WrongAnswersPerCorrect { get; set; }
    public bool Complete { get; set; }
    public List<MockExamScoreDto> Sections { get; set; } = [];
    public int Correct { get; set; }
    public int Wrong { get; set; }
    public int Blank { get; set; }
    public decimal Net { get; set; }

    /// <summary>Yalnız geçmiş listesinde dolu: son oturumun bitişi.</summary>
    public DateTime? FinishedAt { get; set; }

    /// <summary>#1094: sonuç tamamsa bütün tamamlayanlar içindeki yeri (şu ana kadar); geçmiş listesinde null.</summary>
    public MockExamRankingDto? Ranking { get; set; }

    /// <summary>#1094: yalnız tek sonuç ucunda ve sonuç tamamsa dolu; ders ve ders içi sırayla.</summary>
    public List<MockExamQuestionResultDto> Questions { get; set; } = [];

    /// <summary>
    /// #1446: aynı şablondan, bundan önce bitirilmiş son deneme (toplam ve ders netleri). Yalnız tek sonuç ucunda ve sonuç tamamsa;
    /// önceki deneme yoksa null. Kıyas başka öğrencilerle değil, öğrencinin kendi geçmişiyle.
    /// </summary>
    public MockExamPreviousResultDto? Previous { get; set; }

    /// <summary>#1446: aynı şablondaki son en çok 6 tamamlanmış denemenin toplam neti, eskiden yeniye; son nokta bu deneme.</summary>
    public List<MockExamHistoryPointDto> History { get; set; } = [];
}

/// <summary>#1446: kıyas için önceki deneme.</summary>
public class MockExamPreviousResultDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public DateTime FinishedAt { get; set; }
    public decimal Net { get; set; }

    /// <summary>Ders netleri; bu denemenin dersleriyle <c>GroupName</c> + <c>Name</c> üzerinden eşlenir.</summary>
    public List<MockExamScoreDto> Sections { get; set; } = [];
}

/// <summary>#1446: geçmiş çizgisinde bir deneme.</summary>
public class MockExamHistoryPointDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public DateTime FinishedAt { get; set; }
    public decimal Net { get; set; }
}

/// <summary>#1094: öğrencinin bir maddeye cevabı ve denemeyi çözenlerin o maddedeki başarısı (doğru şık gösterilmez).</summary>
public class MockExamQuestionResultDto
{
    public string? GroupName { get; set; }
    public string SectionName { get; set; } = string.Empty;

    /// <summary>Ders içindeki sıra (1'den).</summary>
    public int Number { get; set; }

    /// <summary><c>correct</c> | <c>wrong</c> | <c>blank</c>.</summary>
    public string Outcome { get; set; } = string.Empty;

    public QuestionAnswerStatsDto? Stats { get; set; }

    /// <summary>#1446: sorunun konusu ("neti nereden kaybettin"); sınıflandırılmamış soruda null.</summary>
    public int? TopicId { get; set; }
    public string? TopicName { get; set; }

    /// <summary>#1446: konunun dersi (sorunun ders alanı); pratik bağlantısı için.</summary>
    public int? SubjectId { get; set; }
}

/// <summary>
/// #1094: denemeyi bütün oturumlarıyla bitiren öğrenciler arasında toplam nete göre yer. Eşit net aynı sırayı paylaşır (1, 2, 2, 4).
/// <see cref="Takers"/> en az <see cref="MockExamRankingRules.MinTakers"/> değilse sıra ve yüzde gösterilmez (null).
/// </summary>
public class MockExamRankingDto
{
    public int Takers { get; set; }
    public int? Rank { get; set; }

    /// <summary>İlk yüzde: ⌈100 × sıra / katılımcı⌉.</summary>
    public int? TopPercent { get; set; }
}

public static class MockExamRankingRules
{
    /// <summary>Bunun altında sıra gösterilmez: "1 kişiden 1." anlamsız.</summary>
    public const int MinTakers = 5;
}
