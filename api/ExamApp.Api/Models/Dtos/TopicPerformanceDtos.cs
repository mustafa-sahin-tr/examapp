using System.Text.Json.Serialization;

namespace ExamApp.Api.Models.Dtos;

/// <summary>Yanıtta da istekteki adlarla döner.</summary>
[JsonConverter(typeof(JsonStringEnumConverter<TopicPerformanceGroupBy>))]
public enum TopicPerformanceGroupBy
{
    [JsonStringEnumMemberName("topic")]
    Topic,
    [JsonStringEnumMemberName("subtopic")]
    SubTopic,
    [JsonStringEnumMemberName("difficulty")]
    Difficulty,
    [JsonStringEnumMemberName("interactionType")]
    InteractionType,
}

/// <summary>Issue #497: bir grubun doğru, yanlış, boş sayıları. Yüzdeler sunucuda hesaplanır, istemci yeniden üretmez.</summary>
public class TopicPerformanceItemDto
{
    public int? SubjectId { get; set; }
    public string? SubjectName { get; set; }
    public int? TopicId { get; set; }
    public string? TopicName { get; set; }
    public int? SubTopicId { get; set; }
    public string? SubTopicName { get; set; }

    /// <summary>easy, medium, hard (<see cref="Helpers.DifficultyBands"/>). Yalnız zorluğa göre gruplarken dolu.</summary>
    public string? DifficultyBand { get; set; }

    /// <summary>Yalnız soru tipine göre gruplarken dolu; etkileşim tipi olmayan soru mcq'dur.</summary>
    public string? InteractionType { get; set; }

    public int Correct { get; set; }
    public int Wrong { get; set; }
    public int Blank { get; set; }
    public int Total { get; set; }

    /// <summary>Doğru / (doğru + yanlış). Boşlar girmez: terk edilmiş test konuyu zayıf göstermez.</summary>
    public decimal AccuracyPct { get; set; }

    /// <summary>Cevaplanan satırların ortalama süresi; boş satır ortalamayı düşürmez.</summary>
    public decimal? AvgTimeSec { get; set; }

    /// <summary>Aynı uzunluktaki önceki pencerede cevaplanan soru sayısı: az soruya dayanan eğilim buradan anlaşılır.</summary>
    public int PrevAnswered { get; set; }
    public decimal? PrevAccuracyPct { get; set; }

    /// <summary>Doğruluk farkı (yüzde puanı); önceki pencerede cevap yoksa boş.</summary>
    public decimal? Trend { get; set; }
}

/// <summary>Issue #531: bir haftanın sayıları.</summary>
public class TopicProgressWeekDto
{
    /// <summary>Haftanın Pazartesi'si (yerel takvim).</summary>
    public DateOnly WeekStart { get; set; }

    /// <summary>Doğru + yanlış; boşlar girmez.</summary>
    public int Answered { get; set; }
    public int Correct { get; set; }

    /// <summary>Cevapsız haftada boş: grafik orada boşluk bırakır, sıfır çizmez.</summary>
    public decimal? AccuracyPct { get; set; }

    /// <summary>Cevap var ama tek başına eğilim söylemeyecek kadar az.</summary>
    public bool LowSample { get; set; }
}

/// <summary>Issue #531: konu ya da alt konunun haftalık serisi.</summary>
public class TopicProgressTimelineDto
{
    public int? TopicId { get; set; }
    public int? SubTopicId { get; set; }

    /// <summary>Eskiden yeniye, içinde bulunulan hafta sonda. Cevapsız haftalar da listededir.</summary>
    public List<TopicProgressWeekDto> Weeks { get; set; } = [];
}

public class TopicPerformanceDto
{
    public DateTime From { get; set; }
    public DateTime To { get; set; }
    public TopicPerformanceGroupBy GroupBy { get; set; }

    /// <summary>En düşük doğruluk önce.</summary>
    public List<TopicPerformanceItemDto> Items { get; set; } = [];

    /// <summary>Pencerede cevaplanan ama konusu olmayan farklı soru sayısı; konuya göre gruplarken listeye girmez.</summary>
    public int UnclassifiedCount { get; set; }

    /// <summary>Issue #530: yalnız <c>includeUntouched=true</c> ile dolu; verilmezse yanıtta hiç yok (geri uyumlu).</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public List<UntouchedTopicDto>? Untouched { get; set; }
}

/// <summary>
/// Issue #530: öğrencinin sınıfının bir konusu ki pencerede <c>minQuestions</c>'tan az soru cevapladı (0 = hiç).
/// <c>AvailableQuestionCount</c> pratik havuzunun (#500) o konuda verebileceği soru sayısı; 0 ise <c>Practicable=false</c>.
/// </summary>
public sealed record UntouchedTopicDto(
    int SubjectId,
    string? SubjectName,
    int TopicId,
    string TopicName,
    int AnsweredCount,
    int AvailableQuestionCount,
    bool Practicable);

/// <summary>Issue #1447: konunun ustalık seviyesi (sıra önemli: küçükten büyüğe).</summary>
[System.Text.Json.Serialization.JsonConverter(typeof(System.Text.Json.Serialization.JsonStringEnumConverter))]
public enum ProgressLevel
{
    NotStarted = 0,
    Attempted = 1,
    Familiar = 2,
    Proficient = 3,
    Mastered = 4,
}

/// <summary>Issue #1447: gelişim haritası.</summary>
public class ProgressMapDto
{
    /// <summary>Öğrencinin sınıfı; sınıfı yoksa null ve liste boş.</summary>
    public int? GradeId { get; set; }
    /// <summary>Sınıfın bütün dersleri (ana dersler önce, sonra ada göre); sekmeler <c>Followed</c> olanlardır.</summary>
    public List<ProgressMapSubjectDto> Subjects { get; set; } = [];

    /// <summary>Öğrenci takip edilecek dersleri kendisi seçti (false: varsayılan).</summary>
    public bool FollowCustomized { get; set; }
    public List<ProgressMapTopicDto> Topics { get; set; } = [];
    public ProgressMapNextDto Next { get; set; } = new();
}

public class ProgressMapSubjectDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;

    /// <summary>Ana ders (Türkçe, Matematik, Fen …); seçmeli modüller ve lehçeler değil.</summary>
    public bool IsCore { get; set; }

    /// <summary>Öğrenci bu derste soru çözmüş.</summary>
    public bool HasAnswers { get; set; }

    /// <summary>Haritada sekme olarak görünür (öğrencinin seçimi ya da varsayılan).</summary>
    public bool Followed { get; set; }
}

/// <summary>Issue #1447: takip edilen derslerin kaydı; boş liste varsayılana döndürür.</summary>
public class ProgressMapFollowDto
{
    public List<int> SubjectIds { get; set; } = [];
}

public class ProgressMapTopicDto
{
    public int TopicId { get; set; }
    public string TopicName { get; set; } = string.Empty;
    public int SubjectId { get; set; }
    public string SubjectName { get; set; } = string.Empty;
    public ProgressLevel Level { get; set; }

    /// <summary>Bir hafta önceki seviye; o zamana kadar cevap yoksa null.</summary>
    public ProgressLevel? PreviousLevel { get; set; }

    /// <summary>Seviyeye bakılan cevap sayısı (en çok 20).</summary>
    public int Answered { get; set; }
    public decimal? AccuracyPct { get; set; }

    /// <summary>Son 28 gündeki yanlış sayısı.</summary>
    public int RecentWrong { get; set; }
    public DateTime? LastAnsweredAt { get; set; }
    public int? DaysSinceLast { get; set; }
}

/// <summary>Issue #1447: sıradaki en iyi adım kartları; uygun konu yoksa null.</summary>
public class ProgressMapNextDto
{
    public ProgressMapTopicDto? Focus { get; set; }
    public ProgressMapTopicDto? Stretch { get; set; }
    public ProgressMapTopicDto? Keep { get; set; }
}
