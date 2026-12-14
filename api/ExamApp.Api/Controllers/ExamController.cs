using ExamApp.Api.Services.Entitlements;
using ExamApp.Api.Services.Teachers.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using ExamApp.Api.Data;
using ExamApp.Api.Models;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ExamApp.Api.Models.Dtos;
using Microsoft.AspNetCore.Authorization;
using System.Security.Claims;
using System.Globalization;
using ExamApp.Api.Helpers;
using ExamApp.Api.Controllers;
using ExamApp.Api.Services.Interfaces;
using ExamApp.Api.Services.Worksheets;
using ExamApp.Foundation.Localization;
using Microsoft.Extensions.Localization;

[Route("api/worksheet")]
[ApiController]
public class ExamController : BaseController
{


    private readonly IExamService _examService;
    private readonly IStudentService _studentService;
    private readonly IWorksheetAssignmentService _assignmentService;
    private readonly ITestSessionService _testSession;
    private readonly IWorksheetAuthoringService _authoring;
    private readonly IWorksheetDetailService _worksheetDetail;
    private readonly IWorksheetReminderService _reminderService;
    private readonly IWorksheetCalendarService _calendarService;
    private readonly IWorksheetAccessRequestService _accessRequestService;

    // Client'a donen tum metinler bu sozlukten gelir (issue #184). Aktif dil, istek kulturunu
    // ayarlayan RequestLocalization middleware'inden (#181) okunur. DI her zaman gercek
    // localizer'i verir; parametre yalnizca DI'siz kurulan (birim test) senaryolar icin opsiyonel.
    private readonly IStringLocalizer<Messages> _localizer;
    public ExamController(IMinIoService minioService, IExamService examService,
            IStudentService studentService,
            IWorksheetAssignmentService assignmentService,
            ITestSessionService testSession,
            IWorksheetAuthoringService authoring,
            IWorksheetDetailService worksheetDetail,
            IWorksheetReminderService reminderService,
            IWorksheetCalendarService calendarService,
            IWorksheetAccessRequestService accessRequestService,
            IStringLocalizer<Messages>? localizer = null
            )
        : base()
    {
        _localizer = localizer ?? FallbackMessageLocalizer.Instance;
        _accessRequestService = accessRequestService;
        _calendarService = calendarService;
        _examService = examService;
        _studentService = studentService;
        _assignmentService = assignmentService;
        _testSession = testSession;
        _authoring = authoring;
        _worksheetDetail = worksheetDetail;
        _reminderService = reminderService;
    }

    [HttpGet("{id:int}/reminder")]
    [Authorize(Roles = "Student")]
    public async Task<IActionResult> GetWorksheetReminder(int id, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);

        var student = await _studentService.GetStudentProfile(user.Id);
        if (student == null)
            return NotFound(_localizer["exam.studentProfileNotFound"].Value);

        // Frontend Observable<WorksheetReminderDto | null> bekliyor: yok durumunda da 200 + null.
        var result = await _reminderService.GetAsync(id, student.Id, ct);
        return Ok(result);
    }

    [HttpPut("{id:int}/reminder")]
    [Authorize(Roles = "Student")]
    public async Task<IActionResult> UpsertWorksheetReminder(int id, [FromBody] UpsertWorksheetReminderRequestDto request, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);

        var student = await _studentService.GetStudentProfile(user.Id);
        if (student == null)
            return NotFound(_localizer["exam.studentProfileNotFound"].Value);

        try
        {
            var result = await _reminderService.UpsertAsync(id, student.Id, user.KeycloakId, request.ScheduledFor, request.RemindBeforeMinutes, ct);
            return Ok(result);
        }
        catch (InvalidOperationException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }

    [HttpDelete("{id:int}/reminder")]
    [Authorize(Roles = "Student")]
    public async Task<IActionResult> DeleteWorksheetReminder(int id, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);

        var student = await _studentService.GetStudentProfile(user.Id);
        if (student == null)
            return NotFound(_localizer["exam.studentProfileNotFound"].Value);

        await _reminderService.DeleteAsync(id, student.Id, ct);
        return NoContent();
    }

    private const int MaxRangeDays = 180;

    /// <summary>
    /// Kullanıcının [from, to) aralığındaki takvim etkinlikleri.
    /// Öğrenci için: planlanmış hatırlatmalar + atama son teslim tarihleri + aktif çalışma programı
    /// sayfa planları + onaylanmış ders randevuları (issue #96).
    /// Öğretmen için: onaylanmış ders randevuları.
    /// from/to zorunlu ve açık offset/'Z' içeren ISO-8601 tarih olmalı; <c>to</c> hariç (exclusive).
    /// Aralık en fazla <see cref="MaxRangeDays"/> gün olabilir.
    /// </summary>
    [HttpGet("calendar/me")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherOrStudentCapability)] // issue #287
    [Authorize(Roles = "Student,Teacher")]
    public async Task<IActionResult> GetMyCalendar([FromQuery] string? from, [FromQuery] string? to, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(from) || string.IsNullOrWhiteSpace(to))
            return BadRequest(new { message = _localizer["exam.calendar.rangeRequired"].Value });

        if (!TryParseIsoUtc(from, out var fromUtc) || !TryParseIsoUtc(to, out var toUtc))
            return BadRequest(new { message = _localizer["exam.calendar.invalidIsoDate"].Value });

        if (toUtc <= fromUtc)
            return BadRequest(new { message = _localizer["exam.calendar.toBeforeFrom"].Value });

        if ((toUtc - fromUtc).TotalDays > MaxRangeDays)
            return BadRequest(new { message = _localizer["exam.calendar.rangeTooLarge", MaxRangeDays].Value });

        var user = await GetAuthenticatedUserAsync();
        if (user == null)
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);

        // Öğretmen takvimi onaylı randevuları (issue #96) ve verdiği ödevlerin teslim günlerini (#916) içerir.
        if (User.IsInRole("Teacher") && !User.IsInRole("Student"))
        {
            var teacherResult = await _calendarService.GetTeacherCalendarAsync(user.Id, fromUtc, toUtc, ct);
            return Ok(teacherResult);
        }

        var student = await _studentService.GetStudentProfile(user.Id);
        if (student == null)
            return NotFound(_localizer["exam.studentProfileNotFound"].Value);

        var result = await _calendarService.GetMyCalendarAsync(
            student.Id, user.KeycloakId, student.GradeId, student.SchoolId, fromUtc, toUtc, ct);
        return Ok(result);
    }

    private static bool TryParseIsoUtc(string value, out DateTime utc)
    {
        utc = default;
        if (!DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture,
                DateTimeStyles.RoundtripKind, out var dto))
            return false;

        // Offset/'Z' yoksa .NET yerel saati varsayar; katı ISO-8601 UTC istiyoruz.
        if (!value.Contains('Z') && !value.Contains('z')
            && !System.Text.RegularExpressions.Regex.IsMatch(value, @"[+\-]\d{2}:?\d{2}$"))
            return false;

        utc = dto.UtcDateTime;
        return true;
    }


    [HttpGet("{id:int}")]
    [Authorize(Roles = "Student,Teacher,Admin")] // issue #287 review H1: ApprovedTeacher policy tek başına rol kapısı değil
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherOrStudentCapability)] // issue #287
    public async Task<IActionResult> GetWorksheet(int id)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);

        var result = await _examService.GetWorksheetByIdAsync(id, user, User.IsInRole("Admin"));
        if (result == null)
            return NotFound();

        return Ok(result);
    }


    [HttpGet("{id:int}/detail")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherOrStudentCapability)] // issue #287
    // Issue #819: admin de açar (öğretmen rolü olmadan içe aktarılan kaydın paylaşımını değiştirmek için).
    [Authorize(Roles = "Student,Teacher,Admin")]
    public async Task<IActionResult> GetWorksheetDetail(int id, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
        {
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        }

        int? studentId = null;
        if (user.Role == UserRole.Student.ToString())
        {
            var student = await _studentService.GetStudentProfile(user.Id);
            studentId = student?.Id;
        }

        // Issue #819: öğrenci olmayan admin öğretmen verisini görür (servis admine her kaydı açar).
        var isAdmin = User.IsInRole("Admin");
        var role = isAdmin && user.Role != UserRole.Student.ToString() ? UserRole.Teacher.ToString() : user.Role;
        var result = await _worksheetDetail.GetWorksheetDetailAsync(id, role, studentId, user.Id, isAdmin, ct);
        if (result == null)
            return NotFound();

        return Ok(result);
    }

    [HttpPost("from-mistakes/{instanceId:int}")]
    [Authorize(Roles = "Student")]
    public async Task<IActionResult> CreateWorksheetFromMistakes(int instanceId, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
        {
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        }

        var student = await _studentService.GetStudentProfile(user.Id);
        if (student == null)
        {
            return NotFound(_localizer["exam.studentProfileNotFound"].Value);
        }

        try
        {
            var result = await _worksheetDetail.CreateWorksheetFromMistakesAsync(instanceId, student.Id, user.Id, ct);
            if (result == null)
                return NotFound(new { message = _localizer["exam.testSessionNotFound"].Value });

            return Ok(result);
        }
        catch (UnauthorizedAccessException)
        {
            return Forbid();
        }
        catch (InvalidOperationException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }

    [HttpGet("student-worksheets")]
    [Authorize(Roles = "Student")]
    public async Task<IActionResult> GetWorksheetAndInstancessAsync(int gradeId)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
        {
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        }

        var student = await _studentService.GetStudentProfile(user.Id);
        if (student == null)
        {
            // Issue #418 (#373 ile aynı savunma): Öğrenci rolü olup Student kaydı olmayan kullanıcı → 404, 500 değil.
            return NotFound(_localizer["exam.studentProfileNotFound"].Value);
        }

        var result = await _examService.GetWorksheetAndInstancesAsync(student, gradeId);
        return Ok(result);
    }

    [Authorize(Roles = "Teacher")]
    [HttpPost("assignments")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherCapability)] // issue #287
    public async Task<IActionResult> AssignWorksheet([FromBody] WorksheetAssignmentRequestDto request, CancellationToken ct)
    {
        // issue #222 (D2): servis hesabı adına atama yapılmaz (CreateUserId=0 kayıt üretirdi).
        if (IsServiceAccount)
        {
            return Forbid();
        }

        // issue #222: tenant bağlamı tek yoldan (#190 GetSchoolScopeAsync: admin → Unrestricted, SchoolId DB'den, fail-closed).
        var scope = await GetSchoolScopeAsync(ct);
        var response = await _assignmentService.AssignWorksheetAsync(request, scope, ct);

        if (!response.Success)
        {
            return BadRequest(response);
        }

        return Ok(response);
    }

    [Authorize(Roles = "Student")]
    [HttpGet("assignments/active")]
    public async Task<IActionResult> GetActiveAssignments([FromQuery] WorksheetKind? kind = null)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
        {
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        }

        var student = await _studentService.GetStudentProfile(user.Id);
        // issue #573: kind = tür filtresi (null = hepsi).
        var assignments = await _assignmentService.GetActiveAssignmentsForStudentAsync(student, kind);
        return Ok(assignments);
    }

    [Authorize(Roles = "Teacher")]
    [HttpGet("{id}/assignments/overview")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherCapability)] // issue #287
    public async Task<IActionResult> GetAssignmentsOverview(int id, CancellationToken ct)
    {
        // issue #190: öğrenci listesi istek sahibinin okuluyla sınırlı; okul sunucu tarafında çözülür.
        var scope = await GetSchoolScopeAsync(ct);
        var overview = await _assignmentService.GetWorksheetAssignmentsForTeacherAsync(id, scope);
        return Ok(overview);
    }

    /// <summary>
    /// issue #584: atanmış etkinlik sayfasının analizi — madde/satır doğru oranı, en sık yanlış cevap, öğrenci × madde ısı haritası.
    /// Kapsam öğretmen takibiyle aynı (kendi atamaları, okul kapsamı). Sayfa yok / etkinlik değil / atama yok → 404.
    /// </summary>
    [Authorize(Roles = "Teacher")]
    [HttpGet("{id}/activity-report")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherCapability)]
    public async Task<IActionResult> GetActivityReport(int id, [FromServices] IActivityReportService reports, CancellationToken ct)
    {
        var scope = await GetSchoolScopeAsync(ct);
        var report = await reports.GetReportAsync(id, scope, ct);
        return report == null ? NotFound() : Ok(report);
    }


    // ── Atama izni akışı (issue #13) ──────────────────────────────────────────

    [Authorize(Roles = "Teacher")]
    [HttpPost("access-requests")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherCapability)] // issue #287
    public async Task<IActionResult> CreateAccessRequest([FromBody] CreateWorksheetAccessRequestDto request, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);

        var result = await _accessRequestService.CreateRequestAsync(
            request.WorksheetId, request.Note, user.Id, user.KeycloakId, User.IsInRole("Admin"), ct);

        if (!result.Success)
        {
            if (result.Conflict)
                return Conflict(result);
            return BadRequest(result);
        }

        return Ok(result);
    }

    [Authorize(Roles = "Teacher")]
    [HttpGet("access-requests/incoming")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherCapability)] // issue #287
    public async Task<IActionResult> GetIncomingAccessRequests(CancellationToken ct, bool includeDecided = false)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);

        var result = await _accessRequestService.GetIncomingAsync(user.Id, includeDecided, ct);
        return Ok(result);
    }

    [Authorize(Roles = "Teacher")]
    [HttpGet("access-requests/incoming/count")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherCapability)] // issue #287
    public async Task<IActionResult> GetIncomingAccessRequestCount(CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);

        var count = await _accessRequestService.GetIncomingPendingCountAsync(user.Id, ct);
        return Ok(count);
    }

    [Authorize(Roles = "Teacher")]
    [HttpPost("access-requests/{id:int}/approve")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherCapability)] // issue #287
    public async Task<IActionResult> ApproveAccessRequest(int id, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);

        var result = await _accessRequestService.ApproveAsync(id, user.Id, User.IsInRole("Admin"), ct);
        return MapAccessDecisionResult(result);
    }

    [Authorize(Roles = "Teacher")]
    [HttpPost("access-requests/{id:int}/reject")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherCapability)] // issue #287
    public async Task<IActionResult> RejectAccessRequest(int id, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);

        var result = await _accessRequestService.RejectAsync(id, user.Id, User.IsInRole("Admin"), ct);
        return MapAccessDecisionResult(result);
    }

    [Authorize(Roles = "Teacher")]
    [HttpDelete("access-grants")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherCapability)] // issue #287
    public async Task<IActionResult> RevokeAccessGrant(int worksheetId, int teacherUserId, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);

        var result = await _accessRequestService.RevokeGrantAsync(worksheetId, teacherUserId, user.Id, User.IsInRole("Admin"), ct);
        return MapAccessDecisionResult(result);
    }

    private IActionResult MapAccessDecisionResult(ResponseBaseDto result)
    {
        if (result.Success)
            return Ok(result);
        // Yetki reddi de dahil "varlığı sızdırma" deseni (issue #10): NotFound.
        if (result.NotFound)
            return NotFound(result);
        return BadRequest(result);
    }

    [HttpGet("CompletedTests")]
    [Authorize(Roles = "Student")]
    public async Task<IActionResult> GetCompletedTests(int pageNumber = 1, int pageSize = 10)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
        {
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        }

        var student = await _studentService.GetStudentProfile(user.Id);
        var result = await _testSession.GetCompletedTestsAsync(student, pageNumber, pageSize);
        return Ok(result);
    }

    [HttpGet("latest")]
    [Authorize(Roles = "Student,Teacher,Admin")] // issue #287 review H1: ApprovedTeacher policy tek başına rol kapısı değil
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherOrStudentCapability)] // issue #287
    public async Task<IActionResult> GetLatestWorksheetsAsync(int pageNumber = 1, int pageSize = 10)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
        {
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        }

        var result = await _examService.GetLatestWorksheetsAsync(pageNumber, pageSize, TeacherOwnerFilter(user));
        return Ok(result);
    }

    /// <summary>
    /// Öğretmen (admin değil) ise sahiplik filtresi için kendi user id'si; öğrenci/admin için null.
    /// </summary>
    private int? TeacherOwnerFilter(UserProfileDto user) =>
        user.Role == UserRole.Teacher.ToString() && !User.IsInRole("Admin") ? user.Id : (int?)null;


    [Authorize(Roles = "Student,Teacher")]
    [HttpGet("popular")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherOrStudentCapability)] // issue #287
    public async Task<IActionResult> GetPopularWorksheetsAsync(int? gradeId = null, int pageNumber = 1, int pageSize = 10, int sinceDays = 30)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
        {
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        }

        // Öğrenci ise kendi sınıfına göre filtrele (istekte gradeId gelmediyse)
        int? effectiveGradeId = gradeId;
        if (effectiveGradeId == null && user.Role == UserRole.Student.ToString())
        {
            var student = await _studentService.GetStudentProfile(user.Id);
            effectiveGradeId = student?.GradeId;
        }

        var result = await _examService.GetPopularWorksheetsAsync(effectiveGradeId, pageNumber, pageSize, sinceDays, TeacherOwnerFilter(user));
        return Ok(result);
    }


    [Authorize(Roles = "Student,Teacher")]
    [HttpGet("list")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherOrStudentCapability)] // issue #287
    public async Task<IActionResult> GetWorksheetsAsync(
        int? id = 0,
        string? search = null,
        [FromQuery] List<int>? subjectIds = null,
        [FromQuery] List<int>? gradeIds = null,
        int pageNumber = 1,
        int pageSize = 10,
        int bookTestId = 0,
        string? sortBy = null,
        string? sortDir = null,
        [FromQuery] List<int>? statuses = null,
        int? minQuestionCount = null,
        int? maxQuestionCount = null,
        int? minDurationSeconds = null,
        int? maxDurationSeconds = null,
        bool? isPracticeTest = null,
        [FromQuery] List<int>? bookIds = null,
        bool includeShared = false,
        WorksheetKind? kind = null)
    {
        var filterDto = new ExamFilterDto
        {
            id = id,
            search = search,
            subjectIds = subjectIds,
            gradeIds = gradeIds,
            pageNumber = pageNumber,
            pageSize = pageSize,
            bookTestId = bookTestId,
            sortBy = sortBy,
            sortDir = sortDir,
            statuses = statuses,
            minQuestionCount = minQuestionCount,
            maxQuestionCount = maxQuestionCount,
            minDurationSeconds = minDurationSeconds,
            maxDurationSeconds = maxDurationSeconds,
            isPracticeTest = isPracticeTest,
            bookIds = bookIds,
            includeShared = includeShared,
            kind = kind // issue #573
        };

        Paged<WorksheetDto> result = null;
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
        {
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        }
        if (user.Role == UserRole.Student.ToString())
        {
            var student = await _studentService.GetStudentProfile(user.Id);
            result = await _examService.GetWorksheetsForStudentsAsync(filterDto, student);
        }
        else if (user.Role == UserRole.Teacher.ToString())
        {
            // var teacher = await _teacherService.GetTeacherProfile(user.Id);
            result = await _examService.GetWorksheetsForTeacherAsync(filterDto, user, User.IsInRole("Admin"));
        }
        return Ok(result);
    }

    // issue #402 (P1): GET api/worksheet/questions (tüm soru bankasını sayfalamasız/kapsamsız döken uç) kaldırıldı —
    // UI/servis tüketicisi yoktu. Test soruları için kapsamlı uç: GET api/questions/bytest/{testId}.

    // // 🟢 POST /api/exam/submit-answer - Öğrencinin cevabını kaydet
    // [HttpPost("submit-answer")]
    // public async Task<IActionResult> SubmitAnswer([FromBody] SubmitAnswerDto dto)
    // {
    //     await _context.SaveChangesAsync();

    //     return Ok(new { message = "Cevap başarıyla kaydedildi." });
    // }

    [HttpPost("start-test/{testId}")]
    [Authorize(Roles = "Student,Teacher,Admin")] // issue #287 review H1: ApprovedTeacher policy tek başına rol kapısı değil
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherOrStudentCapability)] // issue #287
    public async Task<IActionResult> StartTest(int testId)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
        {
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        }

        var student = await _studentService.GetStudentProfile(user.Id);


        try
        {
            var result = await _testSession.StartTestAsync(testId, student);
            if (result == null)
                return NotFound(new { message = _localizer["exam.testNotFound"].Value });

            return Ok(result);
        }
        catch (StudyScopeException ex)
        {
            // Issue #1109: tek ders planı, kendi açtığı başka ders testi / etkinliği / deneme oturumu.
            return EntitlementLimitResponse.OutOfScope(ex.ScopeSubjectId, ex.PlanKey);
        }
        catch (EntitlementLimitException ex) when (ex.FeatureKey == EntitlementFeatures.MockExam)
        {
            return EntitlementLimitResponse.Create(ex.FeatureKey, ex.Check, _localizer["exam.mockExamLimitReached"].Value);
        }
        catch (EntitlementLimitException ex)
        {
            // Issue #1089: kendi seçtiği test / etkinlik. Planda yoksa 403, sınır doluysa 429; arayüz yükseltme penceresini açar.
            return ex.Check.Limit == 0
                ? EntitlementLimitResponse.NotInPlan(ex.FeatureKey, ex.Check)
                : EntitlementLimitResponse.Create(ex.FeatureKey, ex.Check);
        }
        catch (UnauthorizedAccessException ex)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = ex.Message });
        }
        catch (InvalidOperationException)
        {
            // issue #367 (security Low-3): iç exception metni istemciye sızdırılmaz.
            return BadRequest(new { message = _localizer["exam.startTestFailed"].Value });
        }
    }

    [HttpGet("test-instance/{testInstanceId}")]
    [Authorize(Roles = "Student,Teacher,Admin")] // issue #287 review H1: ApprovedTeacher policy tek başına rol kapısı değil
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherOrStudentCapability)] // issue #287
    public async Task<IActionResult> GetTestInstanceQuestions(int testInstanceId)
    {
        var user = await GetAuthenticatedUserAsync();

        var result = await _testSession.GetTestInstanceQuestionsAsync(testInstanceId, user.Id);

        if (result == null)
            return NotFound(new { message = _localizer["exam.testNotFound"].Value });

        return Ok(result);
    }



    [HttpGet("test-canvas-instance-result/{testInstanceId}")]
    [Authorize(Roles = "Student,Teacher,Admin")] // issue #287 review H1: ApprovedTeacher policy tek başına rol kapısı değil
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherOrStudentCapability)] // issue #287
    public async Task<IActionResult> GetTestCanvasInstanceResults(int testInstanceId, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        var response = await _testSession.GetCanvasTestResultAsync(testInstanceId, user.Id, true, ct);
        return Ok(response);
    }


    /// <summary>Test çözme ekranı ayarları: şık gösterimi ve öğrencinin değiştirip değiştiremeyeceği.</summary>
    [HttpGet("test-solve-settings")]
    [Authorize(Roles = "Student,Teacher,Admin")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherOrStudentCapability)] // start-test ile aynı kapı (#287)
    public IActionResult GetTestSolveSettings([FromServices] Microsoft.Extensions.Options.IOptions<TestSolveOptions> options)
    {
        var value = options.Value;
        return Ok(new TestSolveSettingsDto(value.ChoiceDisplay, value.AllowStudentSwitch));
    }


    [HttpGet("test-canvas-instance/{testInstanceId}")]
    [Authorize(Roles = "Student,Teacher,Admin")] // issue #287 review H1: ApprovedTeacher policy tek başına rol kapısı değil
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherOrStudentCapability)] // issue #287
    public async Task<IActionResult> GetTestCanvasInstanceQuestions(int testInstanceId, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        var response = await _testSession.GetCanvasTestResultAsync(testInstanceId, user.Id, ct: ct);
        return Ok(response);
    }


    [HttpPost("save-answer")]
    [Authorize(Roles = "Student,Teacher,Admin")] // issue #287 review H1: ApprovedTeacher policy tek başına rol kapısı değil
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherOrStudentCapability)] // issue #287
    public async Task<IActionResult> SaveAnswer([FromBody] SaveAnswerDto dto, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        var response = await _testSession.SaveAnswer(dto, user, ct);
        // issue #367: test artık Started değil → 409 { success:false, conflict:true, errorCode:"TestNotInProgress" }.
        // issue #571: geçersiz etkileşim cevabı → 400 { success:false, invalidInput:true, errorCode:"InvalidAnswerPayload" }.
        // Diğer başarısızlıklar (soru/instance yok) eski sözleşmeyle 200 + success:false kalır.
        if (response.InvalidInput)
            return BadRequest(response);
        return response.Conflict ? Conflict(response) : Ok(response);
    }

    /// <summary>
    /// Issue #1448: "Eminim / Emin değilim" — gateway: <c>PUT /api/exam/test-instances/{instanceId}/questions/{instanceQuestionId}/confidence</c>,
    /// gövde <c>{ "confident": true | false | null }</c>. 204 · 404 satır yok / başkasının · 409 oturum bitti (TestNotInProgress) ya da
    /// cevapsız satır (NotAnswered). Puanı değiştirmez.
    /// </summary>
    [HttpPut("~/api/test-instances/{instanceId:int}/questions/{instanceQuestionId:int}/confidence")]
    [Authorize(Roles = "Student")]
    public async Task<IActionResult> SetConfidence(int instanceId, int instanceQuestionId, [FromBody] SetConfidenceDto request, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);

        return await _testSession.SetConfidenceAsync(instanceId, instanceQuestionId, request.Confident, user.Id, ct) switch
        {
            ConfidenceWriteResult.Saved => NoContent(),
            ConfidenceWriteResult.NotFound => NotFound(),
            ConfidenceWriteResult.NotAnswered => Conflict(new { errorCode = "NotAnswered" }),
            _ => Conflict(new { errorCode = "TestNotInProgress" }),
        };
    }

    /// <summary>
    /// issue #571: etkinlik "Cevapları kontrol et" — gateway: <c>POST /api/exam/test-instances/{instanceId}/check</c>.
    /// 200 satır bazlı sonuç (çözüm yok) · 400 geçersiz istek/cevap (hiçbir şey yazılmaz) · 404 oturum yok / başkasının ·
    /// 409 etkinlik değil (NotAnActivity) ya da oturum Started değil (TestNotInProgress).
    /// </summary>
    [HttpPost("~/api/test-instances/{instanceId:int}/check")]
    [Authorize(Roles = "Student,Teacher,Admin")] // save-answer ile aynı kapı (issue #287 review H1)
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherOrStudentCapability)] // issue #287
    [EnableRateLimiting(ActivityCheckRateLimiting.Policy)] // review #571: kullanıcı başına (RateLimiting:ActivityCheck), 429
    [RequestSizeLimit(ActivityCheckRequestSizeLimit)] // review #571: 100 madde × 16 KB + pay
    public async Task<IActionResult> CheckActivity(int instanceId, [FromBody] ActivityCheckRequestDto request, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);

        var response = await _testSession.CheckActivityAsync(instanceId, request, user.Id, ct);
        return ActivityResult(response);
    }

    /// <summary>
    /// issue #571: etkinlik "Doğru cevapları göster" — gateway: <c>GET /api/exam/test-instances/{instanceId}/solutions</c>.
    /// 200 çözümler · 404 oturum yok / başkasının · 409 etkinlik değil (NotAnActivity) ya da henüz kontrol yok
    /// (ActivityCheckRequired). İlk çağrı <c>SolutionsRevealedAt</c>'i yazar.
    /// </summary>
    [HttpGet("~/api/test-instances/{instanceId:int}/solutions")]
    [Authorize(Roles = "Student,Teacher,Admin")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherOrStudentCapability)]
    public async Task<IActionResult> GetActivitySolutions(int instanceId, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);

        var response = await _testSession.GetActivitySolutionsAsync(instanceId, user.Id, ct);
        return ActivityResult(response);
    }

    /// <summary>
    /// issue #609: tamamlanmış etkinliği "Yeniden çöz" — gateway: <c>POST /api/exam/test-instances/{instanceId}/retake</c> (gövdesiz).
    /// Aynı oturum sıfırlanır (yeni oturum açılmaz). 200 <c>{ success, instanceId, alreadyRetaking }</c> · 404 oturum yok /
    /// başkasının ya da etkinlik silinmiş · 403 öğrenci artık başlatamaz (AccessDenied: atama/sınıf/görünürlük, start-test kuralı) ·
    /// 409 etkinlik değil (NotAnActivity) ya da tamamlanmamış (ActivityNotCompleted) · 429 kullanıcı başına sınır (RateLimited).
    /// </summary>
    [HttpPost("~/api/test-instances/{instanceId:int}/retake")]
    [Authorize(Roles = "Student,Teacher,Admin")] // check ile aynı kapı (issue #287 review H1); sahiplik serviste
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherOrStudentCapability)] // issue #287
    [EnableRateLimiting(ActivityRetakeRateLimiting.Policy)] // issue #609 review L1: kullanıcı başına (RateLimiting:ActivityRetake), 429
    public async Task<IActionResult> RetakeActivity(int instanceId, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);

        var response = await _testSession.RetakeActivityAsync(instanceId, user.Id, ct);
        return ActivityResult(response);
    }

    /// <summary>review #571: kontrol gövdesi üst sınırı — <see cref="ActivityCheckRequestDto.MaxAnswers"/> × 16 KB payload + pay (2 MB).</summary>
    private const long ActivityCheckRequestSizeLimit = 2L * 1024 * 1024;

    private IActionResult ActivityResult(TestSessionResultDto response)
    {
        if (response.NotFound)
            return NotFound(response);
        if (response.Forbidden)
            return StatusCode(StatusCodes.Status403Forbidden, response); // issue #609: retake erişim kararı
        if (response.InvalidInput)
            return BadRequest(response);
        if (response.Conflict)
            return Conflict(response);
        return Ok(response);
    }

    /// <summary>
    /// Issue #1310: öğrencinin soru başına çizimleri (soru görseli üstü + karalama alanı). Çözerken arada ve bitirirken
    /// gönderilir; yalnız kendi oturumu. Bitmiş oturuma kısa bir süre daha kabul edilir (bitirme ile son yükleme yarışı).
    /// </summary>
    [HttpPut("test-instances/{testInstanceId:int}/drawings")]
    [Authorize(Roles = "Student")]
    [RequestSizeLimit(2_000_000)]
    public async Task<IActionResult> SaveDrawings(int testInstanceId, [FromBody] SaveSessionDrawingsDto dto,
        [FromServices] ISessionDrawingService drawings, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        return await drawings.SaveAsync(testInstanceId, user.Id, dto, ct) switch
        {
            SaveSessionDrawingsResult.NotFound => NotFound(),
            SaveSessionDrawingsResult.Closed => Conflict(),
            _ => NoContent(),
        };
    }

    /// <summary>
    /// Issue #1310: öğretmen, atadığı çalışma sayfasında kapsamındaki öğrencinin BİTMİŞ oturumunu soru soru görür
    /// (cevap + çizimler). Kapsam ödev tablosuyla aynı (<c>assignments/overview</c>): tabloda görünmeyen oturum 404.
    /// </summary>
    [HttpGet("{id:int}/assignments/sessions/{testInstanceId:int}/review")]
    [Authorize(Roles = "Teacher")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherCapability)]
    public async Task<IActionResult> GetSessionReview(int id, int testInstanceId,
        [FromServices] ISessionDrawingService drawings, CancellationToken ct)
    {
        var scope = await GetSchoolScopeAsync(ct);
        var overview = await _assignmentService.GetWorksheetAssignmentsForTeacherAsync(id, scope);
        var visible = overview.Assignments.Any(a => a.Students.Any(s => s.InstanceId == testInstanceId));
        if (!visible)
            return NotFound();
        var review = await drawings.BuildReviewAsync(testInstanceId, ct);
        return review == null ? NotFound() : Ok(review);
    }

    [HttpPut("end-test/{testInstanceId}")]
    [Authorize(Roles = "Student,Teacher,Admin")] // issue #287 review H1: ApprovedTeacher policy tek başına rol kapısı değil
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherOrStudentCapability)] // issue #287
    public async Task<IActionResult> EndTest(
        int testInstanceId,
        CancellationToken ct,
        [FromBody(EmptyBodyBehavior = Microsoft.AspNetCore.Mvc.ModelBinding.EmptyBodyBehavior.Allow)] EndTestRequestDto? request = null)
    {
        var user = await GetAuthenticatedUserAsync();
        // issue #572: gövde isteğe bağlı (test bitirme gövdesiz kalır); etkinlikte oynatıcının ölçtüğü ActiveSeconds'ı taşır.
        var response = await _testSession.EndTest(testInstanceId, user.Id, request, user.KeycloakId, ct);
        // issue #367: zaten Completed → 200 success (idempotent); Expired → 409 TestNotInProgress.
        return response.Conflict ? Conflict(response) : Ok(response);
    }
    [HttpPost]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherCapability)] // issue #287
    [Authorize(Roles = "Teacher,Admin")]
    public async Task<IActionResult> CreateOrUpdateAsync([FromBody] ExamDto examDto)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
        {
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        }
        var response = await _authoring.CreateOrUpdateAsync(examDto, user.Id, User.IsInRole("Admin"));
        if (!response.Success)
        {
            // Diğer doğrulama hataları (ör. "Kitap seçilmedi!") geriye dönük uyumluluk için Ok + Success=false
            // olarak kalır — frontend bu alanları okuyor. NotFound/Forbidden (issue #11) burada özel işlenir.
            if (response.NotFound)
            {
                return NotFound(response);
            }
            if (response.Forbidden)
            {
                return Forbid();
            }
            // issue #573: oturumu olan sayfanın türü değiştirilemez → 409 WorksheetKindLocked.
            if (response.Conflict)
            {
                return Conflict(response);
            }
        }
        return Ok(response);
    }

    [HttpGet("student/statistics")]
    // Issue #373: yalnız öğrencinin kendi istatistiği — tek tüketici /student-profile (studentGuard). Teacher/Admin 403.
    [Authorize(Roles = "Student")]
    // issue #287 / security review L4: Student+Teacher çift rollü onaysız öğretmen öğrenci rolüyle kapıyı aşamaz.
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherOrStudentCapability)]
    public async Task<IActionResult> GetGroupedStudentStatistics()
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
        {
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        }
        var student = await _studentService.GetStudentProfile(user.Id);
        if (student == null)
        {
            // Issue #373 (savunma derinliği): Öğrenci rolü olup Student kaydı olmayan kullanıcı → 404, 500 değil.
            return NotFound(_localizer["exam.studentProfileNotFound"].Value);
        }

        var result = await _examService.GetGroupedStudentStatistics(student.Id);
        return Ok(result);
    }

    [HttpGet("grades")]
    [Authorize]
    public async Task<IActionResult> GetGrades(CancellationToken ct)
    {
        var grades = await _examService.GetGradesAsync(ct);
        return Ok(grades);
    }

    [HttpDelete("{id}")]
    [Authorize(Roles = "Teacher,Admin")] // issue #287 review H1: ApprovedTeacher policy tek başına rol kapısı değil
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherCapability)] // issue #287
    public async Task<IActionResult> DeleteWorksheet(int id)
    {
        try
        {
            var user = await GetAuthenticatedUserAsync();
            if (user == null)
            {
                return UserNotResolved(_localizer["exam.unauthenticated"].Value);
            }
            var result = await _authoring.DeleteWorksheetAsync(id, user.Id, User.IsInRole("Admin"));

            if (!result.Success)
            {
                if (result.NotFound)
                {
                    return NotFound(result.Message);
                }
                if (result.Forbidden)
                {
                    return Forbid();
                }
                return BadRequest(result.Message);
            }

            return Ok(new { message = result.Message, success = true });
        }
        catch (UnauthorizedAccessException ex)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = ex.Message });
        }
        catch (ArgumentException ex)
        {
            return NotFound(ex.Message);
        }
        catch (Exception ex)
        {
            return StatusCode(500, new { message = _localizer["exam.unexpectedError", ex.Message].Value, success = false });
        }
    }

    [HttpPost("{id:int}/copy")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherCapability)] // issue #287
    [Authorize(Roles = "Teacher,Admin")]
    public async Task<IActionResult> CopyWorksheet(int id, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
        {
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        }

        var result = await _authoring.CopyWorksheetAsync(id, user.Id, User.IsInRole("Admin"), ct);
        if (!result.Success)
        {
            if (result.NotFound)
            {
                return NotFound(result);
            }
            // CanCopy şu an CanView ile aynı; ileride ayrışırsa 403 dalı burada devreye girer.
            if (result.Forbidden)
            {
                return Forbid();
            }
            return BadRequest(result);
        }

        return Ok(result);
    }

    [HttpPut("{id}/background-image")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherCapability)] // issue #287
    [Authorize(Roles = "Teacher,Admin")]
    public async Task<IActionResult> UpdateWorksheetBackgroundImage(int id, [FromForm] IFormFile file)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
        {
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        }

        var result = await _authoring.UpdateWorksheetBackgroundImageAsync(id, file, user.Id, User.IsInRole("Admin"));
        if (!result.Success)
        {
            if (result.NotFound)
            {
                return NotFound(result);
            }
            if (result.Forbidden)
            {
                return Forbid();
            }
            return BadRequest(result);
        }

        return Ok(result);
    }

    /// <summary>Issue #1406: ready-made cover by key, or <c>null</c> to clear the image (the card shows the automatic cover).</summary>
    [HttpPut("{id}/cover")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherCapability)]
    [Authorize(Roles = "Teacher,Admin")]
    public async Task<IActionResult> SetWorksheetCover(int id, [FromBody] SetWorksheetCoverDto dto,
        [FromServices] ExamApp.Api.Services.TopicCovers.IWorksheetCoverService covers, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
        {
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        }

        var result = await covers.SetCoverAsync(id, dto.CoverKey, user.Id, User.IsInRole("Admin"), ct);
        if (!result.Success)
        {
            if (result.NotFound) return NotFound(result);
            if (result.Forbidden) return Forbid();
            return BadRequest(result);
        }
        return Ok(result);
    }

    [HttpPut("{id}/visibility")]
    [Authorize(Policy = ApprovedTeacherPolicies.TeacherCapability)] // issue #287
    [Authorize(Roles = "Teacher,Admin")]
    public async Task<IActionResult> UpdateWorksheetVisibility(int id, [FromBody] UpdateWorksheetVisibilityDto dto)
    {
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
        {
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        }

        var result = await _authoring.UpdateVisibilityAsync(id, dto, user.Id, User.IsInRole("Admin"));
        if (!result.Success)
        {
            if (result.NotFound)
            {
                return NotFound(result);
            }
            if (result.Forbidden)
            {
                return Forbid();
            }
            return BadRequest(result);
        }

        var updated = await _examService.GetWorksheetByIdAsync(id, user, User.IsInRole("Admin"));
        if (updated == null)
            return NotFound();

        return Ok(updated);
    }

}
