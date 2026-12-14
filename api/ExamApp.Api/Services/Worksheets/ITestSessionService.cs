using ExamApp.Api.Models;
using ExamApp.Api.Models.Dtos;

namespace ExamApp.Api.Services.Worksheets;

/// <summary>
/// A student's test-taking session. Split out of the former god-class <c>ExamService</c>.
/// </summary>
public interface ITestSessionService
{
    Task<Paged<InstanceSummaryDto>> GetCompletedTestsAsync(StudentProfileDto student, int pageNumber, int pageSize);

    Task<TestStartResultDto> StartTestAsync(int testId, StudentProfileDto student);

    Task<WorksheetInstanceDto?> GetTestInstanceQuestionsAsync(int testInstanceId, int userId);

    Task<WorksheetInstanceResultDto?> GetCanvasTestResultAsync(int testInstanceId, int userId, bool includeCorrectAnswer = false,
        CancellationToken ct = default);

    /// <summary>
    /// issue #367: yalnız <c>Started</c> instance'a yazar; aksi halde <c>Conflict=true</c> +
    /// <see cref="TestSessionErrorCodes.TestNotInProgress"/>, cevap ve outbox event'i yazılmaz.
    /// </summary>
    Task<TestSessionResultDto> SaveAnswer(SaveAnswerDto dto, UserProfileDto user, CancellationToken ct = default);

    /// <summary>
    /// Issue #1448: öğrencinin bir cevaptan ne kadar emin olduğunu yazar (true / false / null). Yalnız kendi, süren oturumunda ve cevaplanmış
    /// satırda; puan, revizyon ve olay yok. Sonuç: <see cref="ConfidenceWriteResult"/>.
    /// </summary>
    Task<ConfidenceWriteResult> SetConfidenceAsync(int instanceId, int instanceQuestionId, bool? confident, int userId, CancellationToken ct = default);

    /// <summary>
    /// Issue #1378: <see cref="SaveAnswer"/> for the offline sync — the only write path of an offline session (online
    /// save-answer is refused with <see cref="TestSessionErrorCodes.OfflineSession"/>). Same grading, lock and events.
    /// </summary>
    Task<TestSessionResultDto> SaveOfflineAnswer(SaveAnswerDto dto, UserProfileDto user, CancellationToken ct = default);

    /// <summary>issue #367: idempotent — zaten Completed instance için de başarı döner (EndTime değişmez).</summary>
    Task<TestSessionResultDto> EndTest(int testInstanceId, int userId, CancellationToken ct = default);

    /// <summary>
    /// issue #572: <see cref="EndTest(int, int, CancellationToken)"/> + etkinlik tamamlama verisi. Etkinlik Started → Completed
    /// olduğunda (koşullu yazım 1 satır) aynı transaction'da kırpılmış <c>ActiveSeconds</c> yazılır ve tek bir
    /// <c>ActivityCompletedEvent</c> outbox'a eklenir; tekrar çağrı event yazmaz. <paramref name="request"/> testte yok sayılır.
    /// <paramref name="clientId"/> öğrencinin Keycloak sub'ı (bildirim hedefi).
    /// </summary>
    Task<TestSessionResultDto> EndTest(int testInstanceId, int userId, EndTestRequestDto? request, string? clientId, CancellationToken ct = default);

    /// <summary>
    /// issue #571: etkinlik kontrolü — satır bazlı doğru/yanlış döner, çözümü döndürmez. NotFound (sahibi değil / yok),
    /// InvalidInput (400), Conflict (409: etkinlik değil / oturum Started değil).
    /// </summary>
    Task<ActivityCheckResultDto> CheckActivityAsync(int instanceId, ActivityCheckRequestDto request, int userId, CancellationToken ct = default);

    /// <summary>
    /// Issue #1378: one "check answers" of an offline activity at sync time, over the answers already saved (every item),
    /// so a session finished on the device (no check possible offline) can be ended — the end rule needs one check (#573).
    /// Same grading, lock and first-check summary as <see cref="CheckActivityAsync"/>; allowed only on offline sessions.
    /// </summary>
    Task<ActivityCheckResultDto> CheckOfflineActivityAsync(int instanceId, int userId, CancellationToken ct = default);

    /// <summary>issue #571: "doğru cevapları göster" — en az bir kontrolden sonra; aksi halde Conflict (409).</summary>
    Task<ActivitySolutionsResultDto> GetActivitySolutionsAsync(int instanceId, int userId, CancellationToken ct = default);

    /// <summary>
    /// issue #609: tamamlanmış etkinliği aynı oturumda yeniden çözmeye açar (cevaplar silinir, ilk sonuç korunur). NotFound
    /// (sahibi değil / yok), Conflict (409: etkinlik değil / tamamlanmamış). Zaten yeniden çözülüyorsa idempotent başarı.
    /// </summary>
    Task<ActivityRetakeResultDto> RetakeActivityAsync(int instanceId, int userId, CancellationToken ct = default);
}

/// <summary>Issue #1448: güven yazımının sonucu.</summary>
public enum ConfidenceWriteResult
{
    Saved,
    NotFound,
    NotInProgress,
    NotAnswered,
}
