using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.Threading;
using System.Threading.Tasks;
using ExamApp.Api.Data;
using ExamApp.Api.Helpers;
using ExamApp.Api.Models.Dtos;
using ExamApp.Api.Models.Dtos.Admin;
using ExamApp.Api.Services.AdminUsers;
using ExamApp.Api.Services.Classifier;
using ExamApp.Api.Services.Dashboard;
using ExamApp.Api.Services.GradePromotion;
using ExamApp.Api.Services.Locations;
using ExamApp.Api.Services.Schools;
using ExamApp.Api.Services.Taxonomy;
using ExamApp.Api.Services.TeacherApprovals;
using ExamApp.Foundation.Localization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Localization;

namespace ExamApp.Api.Controllers;

/// <summary>
/// Platform administration — taxonomy management and the question-classifier
/// cache. Gated on the Keycloak realm role "Admin" (see KeycloakRoleTransformer),
/// which is distinct from the "exam-admin" service client.
/// </summary>
[ApiController]
[Route("api/admin")]
[Authorize(Roles = "Admin")]
public class AdminController : BaseController
{
    private readonly ITaxonomyService _taxonomy;
    private readonly IClassifierCacheService _classifierCache;
    private readonly ISchoolService _schools;
    private readonly IDashboardService _dashboard;
    private readonly ILocationService _locations;
    private readonly ITeacherApprovalService _teacherApprovals;
    private readonly IAdminTeacherService _adminTeachers;
    private readonly IAdminStudentService _adminStudents;
    private readonly IAdminDataAccessAuditService _dataAccessAudit;
    private readonly IAdminPasswordResetService _passwordReset;
    private readonly IAdminAccountStatusService _accountStatus;
    private readonly IAdminStudentSchoolService? _studentSchool;
    private readonly IAdminTeacherSuspensionService? _teacherSuspension;
    private readonly IAdminTeacherSchoolService? _teacherSchool;
    private readonly IAdminParentAccessAuditService? _parentAccessAudits;

    // Client'a donen tum metinler mesaj sozlugunden gelir (issue #184).
    private readonly IStringLocalizer<Messages> _localizer;

    public AdminController(ITaxonomyService taxonomy, IClassifierCacheService classifierCache, ISchoolService schools, IDashboardService dashboard, ILocationService locations, ITeacherApprovalService teacherApprovals, IAdminTeacherService adminTeachers, IAdminStudentService adminStudents, IAdminDataAccessAuditService dataAccessAudit, IAdminPasswordResetService passwordReset, IAdminAccountStatusService accountStatus, IStringLocalizer<Messages>? localizer = null, IAdminStudentSchoolService? studentSchool = null, IAdminTeacherSuspensionService? teacherSuspension = null, IAdminTeacherSchoolService? teacherSchool = null, IAdminParentAccessAuditService? parentAccessAudits = null)
    {
        _localizer = localizer ?? FallbackMessageLocalizer.Instance;
        _taxonomy = taxonomy;
        _classifierCache = classifierCache;
        _schools = schools;
        _dashboard = dashboard;
        _locations = locations;
        _teacherApprovals = teacherApprovals;
        _adminTeachers = adminTeachers;
        _adminStudents = adminStudents;
        _dataAccessAudit = dataAccessAudit;
        _passwordReset = passwordReset;
        _accountStatus = accountStatus;
        // DI her zaman verir; parametre yalnızca mevcut (DI'siz) controller testleri derlenmeye devam etsin diye opsiyonel.
        _studentSchool = studentSchool;
        _teacherSuspension = teacherSuspension;
        _teacherSchool = teacherSchool;
        _parentAccessAudits = parentAccessAudits;
    }

    private async Task<int> CurrentUserIdAsync()
    {
        var profile = await GetAuthenticatedUserAsync();
        return profile?.Id ?? 0;
    }

    // ---- Taxonomy ----

    /// <summary>
    /// GET api/admin/taxonomy            → all subjects (unfiltered)
    /// GET api/admin/taxonomy?gradeId=3  → only subjects linked to grade 3
    /// GET api/admin/taxonomy?unassigned=true → only subjects with no grade link
    /// gradeId and unassigned are mutually exclusive.
    /// </summary>
    [HttpGet("taxonomy")]
    public async Task<ActionResult<TaxonomyTreeDto>> GetTaxonomy(
        [FromQuery] int? gradeId,
        [FromQuery] bool unassigned = false,
        CancellationToken ct = default)
    {
        if (gradeId.HasValue && unassigned)
            return BadRequest(_localizer["admin.taxonomy.filterConflict"].Value);

        return Ok(await _taxonomy.GetTreeAsync(gradeId, unassigned, ct));
    }

    [HttpPost("subjects/{subjectId:int}/grades/{gradeId:int}")]
    public async Task<IActionResult> AddSubjectGrade(int subjectId, int gradeId, CancellationToken ct)
        => Result(await _taxonomy.AddSubjectGradeAsync(subjectId, gradeId, await CurrentUserIdAsync(), ct));

    [HttpDelete("subjects/{subjectId:int}/grades/{gradeId:int}")]
    public async Task<IActionResult> RemoveSubjectGrade(int subjectId, int gradeId, CancellationToken ct)
        => Result(await _taxonomy.RemoveSubjectGradeAsync(subjectId, gradeId, await CurrentUserIdAsync(), ct));

    [HttpPost("subjects")]
    public async Task<IActionResult> CreateSubject([FromBody] UpsertSubjectDto dto, CancellationToken ct)
        => Result(await _taxonomy.CreateSubjectAsync(dto, await CurrentUserIdAsync(), ct));

    [HttpPut("subjects/{id:int}")]
    public async Task<IActionResult> UpdateSubject(int id, [FromBody] UpsertSubjectDto dto, CancellationToken ct)
        => Result(await _taxonomy.UpdateSubjectAsync(id, dto, await CurrentUserIdAsync(), ct));

    [HttpDelete("subjects/{id:int}")]
    public async Task<IActionResult> DeleteSubject(int id, CancellationToken ct)
        => Result(await _taxonomy.DeleteSubjectAsync(id, await CurrentUserIdAsync(), ct));

    [HttpPost("topics")]
    public async Task<IActionResult> CreateTopic([FromBody] UpsertTopicDto dto, CancellationToken ct)
        => Result(await _taxonomy.CreateTopicAsync(dto, await CurrentUserIdAsync(), ct));

    [HttpPut("topics/{id:int}")]
    public async Task<IActionResult> UpdateTopic(int id, [FromBody] UpsertTopicDto dto, CancellationToken ct)
        => Result(await _taxonomy.UpdateTopicAsync(id, dto, await CurrentUserIdAsync(), ct));

    [HttpDelete("topics/{id:int}")]
    public async Task<IActionResult> DeleteTopic(int id, CancellationToken ct)
        => Result(await _taxonomy.DeleteTopicAsync(id, await CurrentUserIdAsync(), ct));

    [HttpPost("subtopics")]
    public async Task<IActionResult> CreateSubTopic([FromBody] UpsertSubTopicDto dto, CancellationToken ct)
        => Result(await _taxonomy.CreateSubTopicAsync(dto, await CurrentUserIdAsync(), ct));

    [HttpPut("subtopics/{id:int}")]
    public async Task<IActionResult> UpdateSubTopic(int id, [FromBody] UpsertSubTopicDto dto, CancellationToken ct)
        => Result(await _taxonomy.UpdateSubTopicAsync(id, dto, await CurrentUserIdAsync(), ct));

    [HttpDelete("subtopics/{id:int}")]
    public async Task<IActionResult> DeleteSubTopic(int id, CancellationToken ct)
        => Result(await _taxonomy.DeleteSubTopicAsync(id, await CurrentUserIdAsync(), ct));

    // ---- Schools ----

    [HttpGet("schools")]
    public async Task<ActionResult<Paged<SchoolDto>>> GetSchools(
        [FromQuery] string? q = null,
        [FromQuery] int? provinceId = null,
        [FromQuery] int? districtId = null,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = AdminListPaging.DefaultPageSize,
        CancellationToken ct = default)
        => Ok(await _schools.ListAsync(q, provinceId, districtId, page, pageSize, ct));

    [HttpPost("schools")]
    public async Task<IActionResult> CreateSchool([FromBody] UpsertSchoolDto dto, CancellationToken ct)
        => Result(await _schools.CreateAsync(dto, await CurrentUserIdAsync(), ct));

    [HttpPut("schools/{id:int}")]
    public async Task<IActionResult> UpdateSchool(int id, [FromBody] UpsertSchoolDto dto, CancellationToken ct)
        => Result(await _schools.UpdateAsync(id, dto, await CurrentUserIdAsync(), ct));

    [HttpDelete("schools/{id:int}")]
    public async Task<IActionResult> DeleteSchool(int id, CancellationToken ct)
        => Result(await _schools.DeleteAsync(id, await CurrentUserIdAsync(), ct));

    // ---- İl / ilçe referans verisi (issue #91, okul adres formu cascading dropdown) ----

    /// <summary>GET api/admin/provinces → tüm iller, alfabetik.</summary>
    [HttpGet("provinces")]
    public async Task<ActionResult<List<ProvinceDto>>> GetProvinces(CancellationToken ct)
        => Ok(await _locations.GetProvincesAsync(ct));

    /// <summary>GET api/admin/districts?provinceId=6 → o ilin ilçeleri, alfabetik. Bilinmeyen il → boş liste.</summary>
    [HttpGet("districts")]
    public async Task<ActionResult<List<DistrictDto>>> GetDistricts([FromQuery] int provinceId, CancellationToken ct)
        => Ok(await _locations.GetDistrictsAsync(provinceId, ct));

    // ---- Öğretmen başvuruları: bağımsız öğretmen (issue #94) + okul bağlantısı talebi (issue #234) ----

    /// <summary>
    /// GET api/admin/teacher-applications?status=pending&amp;page=1&amp;pageSize=20 → sayfalı (<c>Paged&lt;T&gt;</c>) başvuru listesi:
    /// bağımsız öğretmen başvuruları ve okul bağlantısı talepleri (<c>isIndependentTutor=false</c>,
    /// <c>requestedSchoolId</c>/<c>requestedSchoolName</c> dolu).
    /// issue #187: <c>status</c> = <c>pending</c> (varsayılan; yalnızca bekleyenler, en eski önce) | <c>all</c> (her durum: önce
    /// bekleyenler en eski önce, sonra karar verilmişler en yeni karar önce). Başka değer → 400. pageSize 1..100'e kırpılır.
    /// issue #262: e-posta maskeli (<c>a***@x.com</c>); her başarılı çağrı audit'lenir (durum filtresi dahil); admin liste
    /// uçlarıyla AYNI kullanıcı başına rate limit kovası (429, reddedilen istek de audit'lenir).
    /// </summary>
    [HttpGet("teacher-applications")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)] // kişisel veri
    [EnableRateLimiting(AdminUserListRateLimiting.Policy)]
    [AdminDataAccess(AdminDataAccessResource.TeacherApplicationList)]
    public async Task<ActionResult<Paged<TeacherApplicationListItemDto>>> GetTeacherApplications(
        [FromQuery] string? status = null,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = AdminListPaging.DefaultPageSize,
        CancellationToken ct = default)
    {
        if (!TeacherApplicationStatusQuery.TryParse(status, out var filter))
            return BadRequest(_localizer["admin.teacherApplication.invalidStatusFilter"].Value);

        var result = await _teacherApprovals.ListApplicationsAsync(filter, page, pageSize, ct);
        await _dataAccessAudit.RecordListAccessAsync(new AdminListAccessRecord(
            KeyCloakId ?? string.Empty, AdminDataAccessResource.TeacherApplicationList, null, false,
            result.PageNumber, result.PageSize, result.Items?.Count ?? 0, result.TotalCount, filter), ct);
        return Ok(result);
    }

    /// <summary>
    /// GET api/admin/teacher-applications/{id} → tek başvurunun detayı (issue #262). issue #187: her durumdaki
    /// (Pending/Approved/Rejected) başvuru; başvuru olmayan öğretmen / bilinmeyen id → 404. TAM e-posta YALNIZCA Pending'de;
    /// karar verilmiş başvuruda maskeli (veri minimizasyonu). Her çağrı audit'lenir (TargetId = teacherId, TargetStatus =
    /// başvuru durumu; veri dönmeden önce, fail-closed; 404 → Outcome=NotFound);
    /// liste uçlarıyla aynı rate limit kovası.
    /// </summary>
    [HttpGet("teacher-applications/{id:int}")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)] // kişisel veri
    [EnableRateLimiting(AdminUserListRateLimiting.Policy)]
    [AdminDataAccess(AdminDataAccessResource.TeacherApplicationDetail)]
    public async Task<ActionResult<TeacherApplicationDetailDto>> GetTeacherApplication(int id, CancellationToken ct)
    {
        var detail = await _teacherApprovals.GetApplicationAsync(id, ct);

        // 404 da audit'lenir (Outcome=NotFound): id tarama denemeleri iz bıraksın.
        await _dataAccessAudit.RecordDetailAccessAsync(new AdminDetailAccessRecord(
            KeyCloakId ?? string.Empty, AdminDataAccessResource.TeacherApplicationDetail, id,
            detail == null ? AdminDataAccessOutcome.NotFound : AdminDataAccessOutcome.Served,
            detail?.Status), ct);

        return detail == null ? NotFound() : Ok(detail);
    }

    /// <summary>
    /// POST api/admin/teacher-applications/{id}/approve → ApprovalStatus=Approved. Okul talebinde okul bağı burada kurulur
    /// (SchoolId = RequestedSchoolId) ve öğretmenin profil önbelleği tazelenir. Pending başvuru yoksa 400; arada karar
    /// verilmiş/talep değişmişse 409.
    /// </summary>
    [HttpPost("teacher-applications/{id:int}/approve")]
    public async Task<IActionResult> ApproveTeacherApplication(int id, CancellationToken ct)
    {
        var actor = KeyCloakId;
        if (string.IsNullOrWhiteSpace(actor))
            return Forbid();

        return Result(await _teacherApprovals.ApproveAsync(id, await CurrentUserIdAsync(), actor, ct));
    }

    /// <summary>
    /// POST api/admin/teacher-applications/{id}/reject → ApprovalStatus=Rejected + RejectionReason (zorunlu). Okul talebinde
    /// okul bağı kurulmaz. Pending başvuru yoksa 400; arada karar verilmiş/talep değişmişse 409.
    /// </summary>
    [HttpPost("teacher-applications/{id:int}/reject")]
    public async Task<IActionResult> RejectTeacherApplication(int id, [FromBody] TeacherRejectRequestDto dto, CancellationToken ct)
    {
        var actor = KeyCloakId;
        if (string.IsNullOrWhiteSpace(actor))
            return Forbid();

        return Result(await _teacherApprovals.RejectAsync(id, dto.Reason, await CurrentUserIdAsync(), actor, ct));
    }

    // ---- Öğretmen listesi (issue #152) ----

    /// <summary>
    /// GET api/admin/teachers?page=1&amp;pageSize=20           → tüm öğretmenler, Id'ye göre artan
    /// GET api/admin/teachers?schoolId=5                      → yalnızca 5 numaralı okulun öğretmenleri
    /// GET api/admin/teachers?unassigned=true                 → okul bağlantısı olmayanlar (SchoolId null)
    /// schoolId ve unassigned birlikte kullanılamaz (taxonomy gradeId/unassigned ile aynı konvansiyon).
    /// pageSize 1..100 aralığına kırpılır. Ad/e-posta/hesap durumu auth-api'den sayfa başına tek çağrıyla gelir;
    /// erişilemezse liste yine döner (ad/e-posta boş, isEnabled null).
    /// issue #246: e-posta maskeli (<c>a***@x.com</c>); her başarılı çağrı audit'lenir; kullanıcı başına rate limit (429).
    /// </summary>
    [HttpGet("teachers")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)] // kişisel veri; ara katmanda/tarayıcıda saklanmasın
    [EnableRateLimiting(AdminUserListRateLimiting.Policy)]
    [AdminDataAccess(AdminDataAccessResource.TeacherList)]
    public async Task<ActionResult<Paged<AdminTeacherListItemDto>>> GetTeachers(
        [FromQuery, Range(1, int.MaxValue)] int? schoolId,
        [FromQuery] bool unassigned = false,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = AdminListPaging.DefaultPageSize,
        [FromQuery] AdminTeacherStatusFilter status = AdminTeacherStatusFilter.All,
        CancellationToken ct = default)
    {
        if (schoolId.HasValue && unassigned)
            return BadRequest(_localizer["admin.teachers.filterConflict"].Value);

        var result = await _adminTeachers.ListAsync(page, pageSize, schoolId, unassigned, ct, status);
        await AuditListAccessAsync(AdminDataAccessResource.TeacherList, schoolId, unassigned, result, ct);
        return Ok(result);
    }

    /// <summary>
    /// issue #854: GET api/admin/teachers/status-counts?schoolId=5 → { all, pending, suspended } (durum çipleri).
    /// Yalnız sayı döner (kişisel veri yok); okul filtresi listeyle aynı kuralla.
    /// </summary>
    [HttpGet("teachers/status-counts")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<ActionResult<AdminTeacherStatusCountsDto>> GetTeacherStatusCounts(
        [FromQuery, Range(1, int.MaxValue)] int? schoolId,
        [FromQuery] bool unassigned = false,
        CancellationToken ct = default)
    {
        if (schoolId.HasValue && unassigned)
            return BadRequest(_localizer["admin.teachers.filterConflict"].Value);

        return Ok(await _adminTeachers.CountByStatusAsync(schoolId, unassigned, ct));
    }

    // ---- Öğrenci listesi (issue #153) ----

    /// <summary>
    /// GET api/admin/students?page=1&amp;pageSize=20           → tüm öğrenciler, Id'ye göre artan
    /// GET api/admin/students?schoolId=5                      → yalnızca 5 numaralı okulun öğrencileri
    /// GET api/admin/students?unassigned=true                 → okul bağlantısı olmayanlar (SchoolId null)
    /// GET api/admin/students?parentStatus=awaitingActivation → panodaki veli durumu sayacının öğrencileri (#917)
    /// schoolId ve unassigned birlikte kullanılamaz. pageSize 1..100 aralığına kırpılır. Ad/e-posta/hesap durumu
    /// auth-api'den sayfa başına tek çağrıyla gelir; erişilemezse liste yine döner (ad/e-posta boş, isEnabled null).
    /// issue #246: e-posta maskeli (<c>a***@x.com</c>); her başarılı çağrı audit'lenir; kullanıcı başına rate limit (429).
    /// issue #262: öğrenci numarası kısmi (<c>****1234</c>).
    /// </summary>
    [HttpGet("students")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)] // kişisel veri; ara katmanda/tarayıcıda saklanmasın
    [EnableRateLimiting(AdminUserListRateLimiting.Policy)]
    [AdminDataAccess(AdminDataAccessResource.StudentList)]
    public async Task<ActionResult<Paged<AdminStudentListItemDto>>> GetStudents(
        [FromQuery, Range(1, int.MaxValue)] int? schoolId,
        [FromQuery] bool unassigned = false,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = AdminListPaging.DefaultPageSize,
        [FromQuery] AdminStudentParentFilter? parentStatus = null,
        CancellationToken ct = default)
    {
        if (schoolId.HasValue && unassigned)
            return BadRequest(_localizer["admin.students.filterConflict"].Value);

        var result = await _adminStudents.ListAsync(page, pageSize, schoolId, unassigned, parentStatus, ct);
        await AuditListAccessAsync(AdminDataAccessResource.StudentList, schoolId, unassigned, result, ct);
        return Ok(result);
    }

    /// <summary>
    /// issue #246: veri dönmeden ÖNCE yazılır; yazılamazsa istisna yukarı çıkar ve liste dönmez (fail-closed).
    /// Sayfa/boyut servisin normalize ettiği değerlerdir (istemcinin gönderdiği ham değer değil).
    /// </summary>
    private Task AuditListAccessAsync<T>(AdminDataAccessResource resource, int? schoolId, bool unassigned, Paged<T> result, CancellationToken ct)
        => _dataAccessAudit.RecordListAccessAsync(new AdminListAccessRecord(
            KeyCloakId ?? string.Empty, resource, schoolId, unassigned,
            result.PageNumber, result.PageSize, result.Items?.Count ?? 0, result.TotalCount), ct);

    // ---- Veli erişim kayıtları (issue #424) ----

    /// <summary>
    /// GET api/admin/parent-access-audits?parentId=&amp;studentId=&amp;from=&amp;to=&amp;page=1&amp;pageSize=20 → veli erişim kayıtları
    /// (<c>ParentAccessAudits</c>), en yeni önce. Filtreler opsiyonel: <c>parentId</c> = <c>Parent.Id</c>, <c>studentId</c> =
    /// <c>Student.Id</c>, <c>from</c> (dahil) / <c>to</c> (hariç) ISO-8601 UTC; ikisi birlikte verilirse <c>from</c> &lt; <c>to</c>
    /// ve aralık en fazla 180 gün (aksi 400). pageSize 1..100 aralığına kırpılır. Salt okunur, yalnızca exam DB id'leri; yanıt
    /// önbelleğe alınmaz. Hangi velinin hangi çocuğa baktığı kişisel veri sayılır: her başarılı çağrı <c>AdminDataAccessLogs</c>'a
    /// yazılır (<c>Resource=ParentAccessAudits</c>, fail-closed) ve admin kullanıcı listeleriyle aynı rate limit kovasını kullanır (429).
    /// Kayıtlar <c>ParentAccessAudit:RetentionDays</c> (varsayılan 180) gün tutulur.
    /// </summary>
    [HttpGet("parent-access-audits")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [EnableRateLimiting(AdminUserListRateLimiting.Policy)]
    [AdminDataAccess(AdminDataAccessResource.ParentAccessAudits)]
    public async Task<ActionResult<Paged<AdminParentAccessAuditItemDto>>> GetParentAccessAudits(
        [FromQuery, Range(1, int.MaxValue)] int? parentId,
        [FromQuery, Range(1, int.MaxValue)] int? studentId,
        [FromQuery] DateTime? from,
        [FromQuery] DateTime? to,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = AdminListPaging.DefaultPageSize,
        CancellationToken ct = default)
    {
        var service = _parentAccessAudits
            ?? throw new InvalidOperationException("IAdminParentAccessAuditService is not registered.");
        var result = await service.ListAsync(new AdminParentAccessAuditQuery(parentId, studentId, from, to), page, pageSize, ct);
        switch (result.Status)
        {
            case AdminParentAccessAuditListStatus.InvalidRange:
                return BadRequest(new { message = _localizer["admin.parentAccessAudits.invalidRange"].Value });
            case AdminParentAccessAuditListStatus.RangeTooLong:
                return BadRequest(new
                {
                    message = _localizer["admin.parentAccessAudits.rangeTooLong", AdminParentAccessAuditQuery.MaxRangeDays].Value
                });
        }

        var paged = result.Page!;
        await AuditListAccessAsync(AdminDataAccessResource.ParentAccessAudits, null, false, paged, ct);
        return Ok(paged);
    }

    // ---- Şifre sıfırlama (issue #156) ----

    /// <summary>
    /// POST api/admin/teachers/{id}/reset-password → öğretmenin (Teacher.Id) Keycloak şifresini geçici bir şifreyle
    /// değiştirir (ilk girişte değiştirme zorunlu), tüm oturumlarını kapatır ve geçici şifreyi YALNIZCA bu yanıtta döner:
    /// <c>200 { "temporaryPassword": "..." }</c>. Yanıt önbelleğe alınmaz (no-store). Hedef admin/servis hesabı ya da
    /// çağıranın kendisi → 403; kayıt/hesap yok → 404; auth-api/Keycloak hatası → 502 (şifre değişip oturumlar kapatılamadıysa
    /// ayrı mesajla 502). Admin başına rate limit (429).
    /// </summary>
    [HttpPost("teachers/{id:int}/reset-password")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)] // Cache-Control: no-store + Pragma: no-cache
    [EnableRateLimiting(AdminPasswordResetRateLimiting.Policy)]
    public Task<IActionResult> ResetTeacherPassword(int id, CancellationToken ct)
        => ResetPasswordAsync(AdminUserTargetType.Teacher, id, ct);

    /// <summary>
    /// POST api/admin/students/{id}/reset-password → <see cref="ResetTeacherPassword"/> ile aynı sözleşme (Student.Id). Issue #438:
    /// veli tarafından açılmış (ParentManaged) öğrencide şifre KALICI set edilir (<c>permanent: true</c>, ilk girişte değiştirme
    /// zorunluluğu yok) — admin şifreyi veliye iletir; çocuk kendi şifresini koyup veli kontrolünü delemez.
    /// </summary>
    [HttpPost("students/{id:int}/reset-password")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [EnableRateLimiting(AdminPasswordResetRateLimiting.Policy)]
    public Task<IActionResult> ResetStudentPassword(int id, CancellationToken ct)
        => ResetPasswordAsync(AdminUserTargetType.Student, id, ct);

    private async Task<IActionResult> ResetPasswordAsync(AdminUserTargetType targetType, int id, CancellationToken ct)
    {
        var actor = KeyCloakId;
        if (string.IsNullOrWhiteSpace(actor))
            return Forbid();

        var result = await _passwordReset.ResetAsync(targetType, id, actor, ct);
        return result.Status switch
        {
            AdminPasswordResetStatus.Success =>
                Ok(new AdminPasswordResetResponseDto(result.TemporaryPassword!, result.Permanent)),
            AdminPasswordResetStatus.TargetNotFound => NotFound(Message(targetType == AdminUserTargetType.Teacher
                ? "admin.passwordReset.teacherNotFound"
                : "admin.passwordReset.studentNotFound")),
            AdminPasswordResetStatus.AccountNotFound => NotFound(Message("admin.passwordReset.accountNotFound")),
            AdminPasswordResetStatus.ForbiddenSelf =>
                StatusCode(StatusCodes.Status403Forbidden, Message("admin.passwordReset.self")),
            AdminPasswordResetStatus.ForbiddenProtectedRole =>
                StatusCode(StatusCodes.Status403Forbidden, Message("admin.passwordReset.protectedRole")),
            AdminPasswordResetStatus.SessionRevokeFailed =>
                StatusCode(StatusCodes.Status502BadGateway, Message("admin.passwordReset.sessionRevokeFailed")),
            _ => StatusCode(StatusCodes.Status502BadGateway, Message("admin.passwordReset.upstreamFailed"))
        };
    }

    // ---- Hesap durumu: devre dışı bırak / etkinleştir (issue #155) ----

    /// <summary>
    /// PATCH api/admin/teachers/{id}/account-status, gövde <c>{ "enabled": bool }</c> → öğretmenin (Teacher.Id) Keycloak
    /// hesabını etkinleştirir / devre dışı bırakır; devre dışı bırakmada tüm oturumlarını da kapatır. Yanıt
    /// <c>200 { "enabled": bool }</c>; zaten istenen durumdaysa da 200 (idempotent). Hedef admin/servis hesabı ya da
    /// çağıranın kendisi → 403; kayıt/hesap yok → 404; auth-api/Keycloak hatası → 502 (hesap kapanıp oturumlar
    /// kapatılamadıysa ayrı mesajla 502). Admin başına rate limit (429).
    /// </summary>
    [HttpPatch("teachers/{id:int}/account-status")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [EnableRateLimiting(AdminAccountStatusRateLimiting.Policy)]
    public Task<IActionResult> SetTeacherAccountStatus(int id, [FromBody] AdminAccountStatusRequestDto request, CancellationToken ct)
        => SetAccountStatusAsync(AdminUserTargetType.Teacher, id, request, ct);

    /// <summary>PATCH api/admin/students/{id}/account-status → <see cref="SetTeacherAccountStatus"/> ile aynı sözleşme (Student.Id).</summary>
    [HttpPatch("students/{id:int}/account-status")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [EnableRateLimiting(AdminAccountStatusRateLimiting.Policy)]
    public Task<IActionResult> SetStudentAccountStatus(int id, [FromBody] AdminAccountStatusRequestDto request, CancellationToken ct)
        => SetAccountStatusAsync(AdminUserTargetType.Student, id, request, ct);

    private async Task<IActionResult> SetAccountStatusAsync(
        AdminUserTargetType targetType, int id, AdminAccountStatusRequestDto request, CancellationToken ct)
    {
        var actor = KeyCloakId;
        if (string.IsNullOrWhiteSpace(actor))
            return Forbid();
        if (request?.Enabled is not bool enabled)
            return BadRequest(Message("admin.accountStatus.enabledRequired"));

        var result = await _accountStatus.SetEnabledAsync(targetType, id, enabled, actor, ct);
        return result.Status switch
        {
            AdminAccountStatusChangeStatus.Success =>
                Ok(new AdminAccountStatusResponseDto { Enabled = result.Enabled ?? enabled }),
            AdminAccountStatusChangeStatus.TargetNotFound => NotFound(Message(targetType == AdminUserTargetType.Teacher
                ? "admin.accountStatus.teacherNotFound"
                : "admin.accountStatus.studentNotFound")),
            AdminAccountStatusChangeStatus.AccountNotFound => NotFound(Message("admin.accountStatus.accountNotFound")),
            AdminAccountStatusChangeStatus.ForbiddenSelf =>
                StatusCode(StatusCodes.Status403Forbidden, Message("admin.accountStatus.self")),
            AdminAccountStatusChangeStatus.ForbiddenProtectedRole =>
                StatusCode(StatusCodes.Status403Forbidden, Message("admin.accountStatus.protectedRole")),
            AdminAccountStatusChangeStatus.SessionRevokeFailed =>
                StatusCode(StatusCodes.Status502BadGateway, Message("admin.accountStatus.sessionRevokeFailed")),
            _ => StatusCode(StatusCodes.Status502BadGateway, Message("admin.accountStatus.upstreamFailed"))
        };
    }

    /// <summary>
    /// POST api/admin/students/{id}/grade-promotion/revert → issue #1110: öğrenci sınıfta kaldı; son 1 Ağustos sınıf atlaması
    /// (Student.Id) geri alınır ve öğrenci eski sınıfına döner. 204; geri alınabilir atlama yok → 404; sınıf atlamadan sonra
    /// değiştiyse → 409 (yan etki yok). AdminUserActionLogs'a audit'lenir.
    /// </summary>
    [HttpPost("students/{id:int}/grade-promotion/revert")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<IActionResult> RevertGradePromotion(int id, [FromServices] IStudentGradePromotionService promotions,
        [FromServices] IAdminUserActionAuditService audit, CancellationToken ct)
    {
        var actor = KeyCloakId;
        if (string.IsNullOrWhiteSpace(actor))
            return Forbid();

        var status = await promotions.RevertAsync(id, await CurrentUserIdAsync(), ct);
        if (status == GradePromotionRevertStatus.Reverted)
            await audit.TryRecordAsync(
                new AdminUserActionRecord(actor, AdminUserAction.GradePromotionReverted, AdminUserTargetType.Student, id),
                AdminUserActionOutcome.Succeeded);
        return status switch
        {
            GradePromotionRevertStatus.Reverted => NoContent(),
            GradePromotionRevertStatus.NotFound => NotFound(Message("admin.gradePromotion.notFound")),
            _ => Conflict(Message("admin.gradePromotion.gradeChanged")),
        };
    }

    // ---- Öğrenci okul değişikliği (issue #277 madde 8) ----

    /// <summary>
    /// PUT api/admin/students/{id}/school, gövde <c>{ "schoolId": int | null }</c> → öğrencinin (Student.Id) okulunu değiştirir
    /// (öğrenci okulu kayıttan sonra kilitlidir, #259); <c>null</c> okulsuz yapar (#541; öğretmen ucunda yok). Yanıt <c>200 { studentId, schoolId, previousSchoolId, changed }</c>;
    /// zaten o okuldaysa da 200 (<c>changed=false</c>, yan etkisiz). schoolId eksik veya okul yok → 400; öğrenci/hesap yok
    /// → 404; hedef admin/servis hesabı ya da çağıranın kendisi → 403; eşzamanlı değişiklik → 409; auth-api/Keycloak
    /// hatası → 502 (okul değişmez). AdminUserActionLogs'a audit'lenir; admin başına rate limit (429).
    /// </summary>
    [HttpPut("students/{id:int}/school")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [EnableRateLimiting(AdminStudentSchoolRateLimiting.Policy)]
    public async Task<IActionResult> ChangeStudentSchool(int id, [FromBody] AdminStudentSchoolRequestDto request, CancellationToken ct)
    {
        var actor = KeyCloakId;
        if (string.IsNullOrWhiteSpace(actor))
            return Forbid();
        // issue #541: açık null okulsuz yapar; alan hiç yoksa 400 (yanlışlıkla boş gövde öğrenciyi okulsuz bırakmasın).
        if (request is null || !request.HasSchoolId)
            return BadRequest(Message("admin.studentSchool.schoolIdRequired"));
        var schoolId = request.SchoolId;

        var service = _studentSchool
            ?? throw new InvalidOperationException("IAdminStudentSchoolService is not registered.");
        var result = await service.ChangeSchoolAsync(id, schoolId, actor, await CurrentUserIdAsync(), ct);
        return result.Status switch
        {
            AdminStudentSchoolChangeStatus.Success => Ok(new AdminStudentSchoolResponseDto
            {
                StudentId = id,
                SchoolId = result.SchoolId,
                PreviousSchoolId = result.PreviousSchoolId,
                Changed = result.Changed
            }),
            AdminStudentSchoolChangeStatus.TargetNotFound => NotFound(Message("admin.studentSchool.studentNotFound")),
            AdminStudentSchoolChangeStatus.SchoolNotFound => BadRequest(Message("admin.studentSchool.schoolNotFound")),
            AdminStudentSchoolChangeStatus.AccountNotFound => NotFound(Message("admin.studentSchool.accountNotFound")),
            AdminStudentSchoolChangeStatus.ForbiddenSelf =>
                StatusCode(StatusCodes.Status403Forbidden, Message("admin.studentSchool.self")),
            AdminStudentSchoolChangeStatus.ForbiddenProtectedRole =>
                StatusCode(StatusCodes.Status403Forbidden, Message("admin.studentSchool.protectedRole")),
            AdminStudentSchoolChangeStatus.Conflict => Conflict(Message("admin.studentSchool.concurrentChange")),
            _ => StatusCode(StatusCodes.Status502BadGateway, Message("admin.studentSchool.upstreamFailed"))
        };
    }

    // ---- Öğretmen okul bağlama / değiştirme (issue #313) ----

    /// <summary>
    /// PUT api/admin/teachers/{id}/school, gövde <c>{ "schoolId": int }</c> → öğretmeni (Teacher.Id) okula bağlar ya da okulunu
    /// değiştirir. Yanıt <c>200 { teacherId, schoolId, previousSchoolId, changed, profileCacheStale }</c>; zaten o okuldaysa
    /// da 200 (<c>changed=false</c>, yan etkisiz). Bağımsız (onaysız) öğretmenin bağımsız profili değişmez (yalnız okul
    /// yazılır); bekleyen okul talebi temizlenir. schoolId eksik veya okul yok → 400; öğretmen/hesap yok → 404; hedef
    /// admin/servis hesabı ya da çağıranın kendisi → 403; eşzamanlı değişiklik, onaylı (aktif) bağımsız öğretmen, hesabı
    /// onaylanmamış ya da askıdaki öğretmen → 409 (ayrı mesajlar); auth-api/Keycloak hatası → 502 (okul değişmez).
    /// AdminUserActionLogs'a audit'lenir. Rate limit (429) öğrenci okul ucuyla AYNI admin başına kovadır: amaç toplu okul
    /// taşımayı (öğrenci ya da öğretmen) yavaşlatmak.
    /// </summary>
    [HttpPut("teachers/{id:int}/school")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [EnableRateLimiting(AdminStudentSchoolRateLimiting.Policy)]
    public async Task<IActionResult> ChangeTeacherSchool(int id, [FromBody] AdminTeacherSchoolRequestDto request, CancellationToken ct)
    {
        var actor = KeyCloakId;
        if (string.IsNullOrWhiteSpace(actor))
            return Forbid();
        if (request?.SchoolId is not int schoolId)
            return BadRequest(Message("admin.teacherSchool.schoolIdRequired"));

        var service = _teacherSchool
            ?? throw new InvalidOperationException("IAdminTeacherSchoolService is not registered.");
        var result = await service.ChangeSchoolAsync(id, schoolId, actor, ct);
        return result.Status switch
        {
            AdminTeacherSchoolChangeStatus.Success => Ok(new AdminTeacherSchoolResponseDto
            {
                TeacherId = id,
                SchoolId = result.SchoolId ?? schoolId,
                PreviousSchoolId = result.PreviousSchoolId,
                Changed = result.Changed,
                ProfileCacheStale = result.ProfileCacheStale,
                PrivatizedWorksheetCount = result.PrivatizedWorksheetCount
            }),
            AdminTeacherSchoolChangeStatus.TargetNotFound => NotFound(Message("admin.teacherSchool.teacherNotFound")),
            AdminTeacherSchoolChangeStatus.SchoolNotFound => BadRequest(Message("admin.teacherSchool.schoolNotFound")),
            AdminTeacherSchoolChangeStatus.AccountNotFound => NotFound(Message("admin.teacherSchool.accountNotFound")),
            AdminTeacherSchoolChangeStatus.ForbiddenSelf =>
                StatusCode(StatusCodes.Status403Forbidden, Message("admin.teacherSchool.self")),
            AdminTeacherSchoolChangeStatus.ForbiddenProtectedRole =>
                StatusCode(StatusCodes.Status403Forbidden, Message("admin.teacherSchool.protectedRole")),
            AdminTeacherSchoolChangeStatus.Conflict => Conflict(Message("admin.teacherSchool.concurrentChange")),
            AdminTeacherSchoolChangeStatus.IndependentActive => Conflict(Message("admin.teacherSchool.independentActive")),
            AdminTeacherSchoolChangeStatus.AccountNotApproved => Conflict(Message("admin.teacherSchool.accountNotApproved")),
            AdminTeacherSchoolChangeStatus.AccountSuspended => Conflict(Message("admin.teacherSchool.accountSuspended")),
            _ => StatusCode(StatusCodes.Status502BadGateway, Message("admin.teacherSchool.upstreamFailed"))
        };
    }

    // ---- Okul yöneticisi yetkisi (issue #1276, #1071 S1) ----

    /// <summary>
    /// PUT api/admin/teachers/{id}/school-admin, gövde <c>{ "isSchoolAdmin": bool }</c> → onaylı okul öğretmenine okul
    /// yöneticisi yetkisi verir ya da kaldırır. Yanıt <c>200 { teacherId, isSchoolAdmin, schoolId, changed }</c>; aynı değer
    /// yan etkisizdir (<c>changed=false</c>). Alan eksik → 400; öğretmen yok → 404; okulsuz / bağımsız, hesabı onaysız ya da
    /// askıdaki öğretmene vermek ve eşzamanlı değişiklik → 409. AdminUserActionLogs'a audit'lenir.
    /// </summary>
    [HttpPut("teachers/{id:int}/school-admin")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<IActionResult> SetTeacherSchoolAdmin(int id, [FromBody] AdminTeacherSchoolAdminRequestDto request,
        [FromServices] IAdminTeacherSchoolAdminService service, CancellationToken ct)
    {
        var actor = KeyCloakId;
        if (string.IsNullOrWhiteSpace(actor))
            return Forbid();
        if (request?.IsSchoolAdmin is not bool isSchoolAdmin)
            return BadRequest(Message("admin.schoolAdmin.isSchoolAdminRequired"));

        var result = await service.SetAsync(id, isSchoolAdmin, actor, ct);
        return result.Status switch
        {
            AdminTeacherSchoolAdminStatus.Success => Ok(new AdminTeacherSchoolAdminResponseDto
            {
                TeacherId = id,
                IsSchoolAdmin = result.IsSchoolAdmin,
                SchoolId = result.SchoolId,
                Changed = result.Changed
            }),
            AdminTeacherSchoolAdminStatus.TargetNotFound => NotFound(Message("admin.schoolAdmin.teacherNotFound")),
            AdminTeacherSchoolAdminStatus.NoSchool => Conflict(Message("admin.schoolAdmin.noSchool")),
            AdminTeacherSchoolAdminStatus.AccountNotApproved => Conflict(Message("admin.schoolAdmin.accountNotApproved")),
            AdminTeacherSchoolAdminStatus.AccountSuspended => Conflict(Message("admin.schoolAdmin.accountSuspended")),
            _ => Conflict(Message("admin.schoolAdmin.concurrentChange"))
        };
    }

    /// <summary>
    /// GET api/admin/teachers/{id}/school-change-impact → <c>200 { schoolOnlyWorksheetCount }</c> (issue #539): okul değişirse
    /// <c>Private</c> yapılacak <c>SchoolOnly</c> sınav sayısı — admin okul dialog'u onaydan önce uyarı gösterir. Öğretmen yok → 404.
    /// </summary>
    [HttpGet("teachers/{id:int}/school-change-impact")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<IActionResult> GetTeacherSchoolChangeImpact(int id, CancellationToken ct)
    {
        var service = _teacherSchool
            ?? throw new InvalidOperationException("IAdminTeacherSchoolService is not registered.");
        var count = await service.CountSchoolOnlyWorksheetsAsync(id, ct);
        return count is int n
            ? Ok(new AdminTeacherSchoolChangeImpactDto { SchoolOnlyWorksheetCount = n })
            : NotFound(Message("admin.teacherSchool.teacherNotFound"));
    }

    // ---- Öğretmen hesap onayı askıya alma / geri açma (issue #289) ----

    /// <summary>
    /// POST api/admin/teachers/{id}/suspend, gövde <c>{ "reason": string }</c> → öğretmenin (Teacher.Id) hesap onayını askıya
    /// alır: öğretmen özellikleri kapanır (ApprovedTeacher policy 403 TeacherNotApproved, Hangfire dashboard reddi). Keycloak
    /// hesabına DOKUNMAZ (#155 ayrı). Yanıt <c>200</c> <see cref="AdminTeacherSuspensionResponseDto"/>. Neden boş / 500'den
    /// uzun → 400; öğretmen yok → 404; zaten askıda / hesap hiç onaylanmamış / eşzamanlı değişiklik → 409. Hata gövdesi
    /// <c>{ message, errorCode }</c> (<see cref="AdminTeacherSuspensionErrorCodes"/>). AdminUserActionLogs'a audit'lenir
    /// (neden yazılmaz); hesap durumu uçlarıyla aynı admin başına rate limit kovası (429).
    /// </summary>
    [HttpPost("teachers/{id:int}/suspend")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [EnableRateLimiting(AdminAccountStatusRateLimiting.Policy)]
    public async Task<IActionResult> SuspendTeacher(int id, [FromBody] AdminTeacherSuspendRequestDto? request, CancellationToken ct)
    {
        var actor = KeyCloakId;
        if (string.IsNullOrWhiteSpace(actor))
            return Forbid();

        var result = await TeacherSuspension.SuspendAsync(id, request?.Reason, actor, await CurrentUserIdAsync(), ct);
        return SuspensionResult(id, result);
    }

    /// <summary>
    /// POST api/admin/teachers/{id}/unsuspend (gövde yok) → askıyı kaldırır: hesap onayı yeniden açılır
    /// (<c>accountApprovedAt = now</c>), askı alanları temizlenir. Öğretmen yok → 404; askıda değil / eşzamanlı değişiklik
    /// → 409. Sözleşmenin geri kalanı <see cref="SuspendTeacher"/> ile aynı.
    /// </summary>
    [HttpPost("teachers/{id:int}/unsuspend")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [EnableRateLimiting(AdminAccountStatusRateLimiting.Policy)]
    public async Task<IActionResult> UnsuspendTeacher(int id, CancellationToken ct)
    {
        var actor = KeyCloakId;
        if (string.IsNullOrWhiteSpace(actor))
            return Forbid();

        var result = await TeacherSuspension.UnsuspendAsync(id, actor, ct);
        return SuspensionResult(id, result);
    }

    private IAdminTeacherSuspensionService TeacherSuspension => _teacherSuspension
        ?? throw new InvalidOperationException("IAdminTeacherSuspensionService is not registered.");

    private IActionResult SuspensionResult(int teacherId, AdminTeacherSuspensionResult result) => result.Status switch
    {
        AdminTeacherSuspensionStatus.Success => Ok(new AdminTeacherSuspensionResponseDto
        {
            TeacherId = teacherId,
            AccountApproved = result.AccountApprovedAt != null,
            AccountSuspended = result.AccountSuspendedAt != null,
            AccountApprovedAt = result.AccountApprovedAt,
            AccountSuspendedAt = result.AccountSuspendedAt
        }),
        AdminTeacherSuspensionStatus.ReasonRequired => BadRequest(
            Error("admin.teacherSuspension.reasonRequired", AdminTeacherSuspensionErrorCodes.ReasonRequired)),
        AdminTeacherSuspensionStatus.ReasonTooLong => BadRequest(new
        {
            message = _localizer["admin.teacherSuspension.reasonTooLong", AdminTeacherSuspensionService.ReasonMaxLength].Value,
            errorCode = AdminTeacherSuspensionErrorCodes.ReasonTooLong
        }),
        AdminTeacherSuspensionStatus.TargetNotFound => NotFound(
            Error("admin.teacherSuspension.teacherNotFound", AdminTeacherSuspensionErrorCodes.TeacherNotFound)),
        AdminTeacherSuspensionStatus.AccountNotApproved => Conflict(
            Error("admin.teacherSuspension.accountNotApproved", AdminTeacherSuspensionErrorCodes.AccountNotApproved)),
        AdminTeacherSuspensionStatus.AlreadySuspended => Conflict(
            Error("admin.teacherSuspension.alreadySuspended", AdminTeacherSuspensionErrorCodes.AlreadySuspended)),
        AdminTeacherSuspensionStatus.NotSuspended => Conflict(
            Error("admin.teacherSuspension.notSuspended", AdminTeacherSuspensionErrorCodes.NotSuspended)),
        _ => Conflict(Error("admin.teacherSuspension.concurrentChange", AdminTeacherSuspensionErrorCodes.ConcurrentChange))
    };

    private object Error(string key, string errorCode) => new { message = _localizer[key].Value, errorCode };

    private object Message(string key) => new { message = _localizer[key].Value };

    // ---- Dashboard ----

    [HttpGet("dashboard/summary")]
    public async Task<ActionResult<DashboardSummaryDto>> GetDashboardSummary(CancellationToken ct)
        => Ok(await _dashboard.GetSummaryAsync(ct));

    [HttpGet("dashboard/trends")]
    public async Task<ActionResult<DashboardTrendsDto>> GetDashboardTrends([FromQuery] int days = 30, CancellationToken ct = default)
    {
        if (days < 1 || days > 365)
            return BadRequest(new { message = _localizer["admin.dashboard.invalidDays"].Value });

        return Ok(await _dashboard.GetTrendsAsync(days, ct));
    }

    /// <summary>Panodaki "Sınıflandırılmış" sayısının sınıf / ders / konu kırılımı.</summary>
    [HttpGet("dashboard/classification/by-topic")]
    public async Task<ActionResult<IReadOnlyList<ClassificationTopicCountDto>>> GetClassificationByTopic(CancellationToken ct)
        => Ok(await _dashboard.GetClassificationByTopicAsync(ct));

    /// <summary>
    /// Issue #1315: konusuz soruları yeniden sınıflandırmaya gönderir. <c>group</c> = <c>notClassified</c> (hiç denenmemiş,
    /// "AI ile sınıflandır") ya da <c>aiNoTopic</c> (AI konu bulamadı, "Yeniden dene"). Plan sınırı (#1031) uygulanmaz: admin kararı.
    /// </summary>
    [HttpPost("dashboard/classification/retry")]
    public async Task<ActionResult<ClassificationRetryResultDto>> RetryClassification([FromQuery] string? group, CancellationToken ct = default)
    {
        if (!Enum.TryParse<ClassificationRetryGroup>(group, ignoreCase: true, out var parsed) || !Enum.IsDefined(parsed))
            return BadRequest(new { message = _localizer["admin.dashboard.invalidClassificationGroup"].Value });

        return Ok(await _dashboard.QueueClassificationRetryAsync(parsed, ct));
    }

    // ---- Classifier cache ----

    [HttpGet("classifier-cache")]
    public async Task<ActionResult<ClassifierCacheStatusDto>> GetClassifierCache(CancellationToken ct)
        => Ok(await _classifierCache.GetStatusAsync(ct));

    [HttpPost("classifier-cache/refresh")]
    public async Task<ActionResult<ClassifierCacheRefreshResultDto>> RefreshClassifierCache(CancellationToken ct)
    {
        var result = await _classifierCache.RefreshAsync(await CurrentUserIdAsync(), ct);
        return result.Success ? Ok(result) : BadRequest(result);
    }

    private IActionResult Result(Models.Dtos.ResponseBaseDto dto)
    {
        if (dto.Success) return Ok(dto);
        if (dto.NotFound) return NotFound(dto);
        if (dto.Conflict) return Conflict(dto);
        return BadRequest(dto);
    }
}
