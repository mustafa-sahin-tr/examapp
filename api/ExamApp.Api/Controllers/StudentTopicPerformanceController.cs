using ExamApp.Api.Helpers;
using ExamApp.Api.Models.Dtos;
using ExamApp.Api.Services.Entitlements;
using ExamApp.Api.Services.Interfaces;
using ExamApp.Api.Services.TopicPerformance;
using ExamApp.Foundation.Localization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Localization;

namespace ExamApp.Api.Controllers;

/// <summary>Issue #497: öğrencinin kendi konu performansı. Öğrenci kimliği yalnız token'dan gelir.</summary>
[ApiController]
[Route("api/student/me/topic-performance")]
[Authorize(Roles = "Student")]
[RequiresEntitlement(EntitlementFeatures.Analytics, InPlanOnly = true)] // #1089: konu performansı ve haftalık gelişim Pro
public class StudentTopicPerformanceController(
    ITopicPerformanceService service,
    ITopicProgressTimelineService timeline,
    IProgressMapService progressMap,
    IStudentService students,
    IStringLocalizer<Messages> localizer) : BaseController
{
    [HttpGet]
    [EnableRateLimiting(TopicPerformanceRateLimiting.Policy)]
    public async Task<IActionResult> Get(
        [FromQuery] int days = TopicPerformanceQuery.DefaultDays,
        [FromQuery] int? subjectId = null,
        [FromQuery] string groupBy = TopicPerformanceQuery.DefaultGroupBy,
        [FromQuery] int minQuestions = TopicPerformanceQuery.DefaultMinQuestions,
        [FromQuery] bool includeUntouched = false,
        CancellationToken ct = default)
    {
        if (!TopicPerformanceQuery.TryParse(days, groupBy, minQuestions, out var grouping, out var problem))
            return BadRequest(new { message = localizer[problem!.MessageKey].Value, errorCode = problem.ErrorCode });
        // Issue #530: untouched topics are topics; another grouping has nothing to compare them with.
        if (includeUntouched && grouping != Models.Dtos.TopicPerformanceGroupBy.Topic)
            return BadRequest(new { message = localizer["student.topicPerformance.invalidUntouchedGroupBy"].Value, errorCode = "InvalidUntouchedGroupBy" });

        var user = await GetAuthenticatedUserAsync(ct);
        if (!IsResolvedUser(user))
            return Unauthorized();
        var student = await students.GetStudentProfile(user.Id);
        if (student is null)
            return NotFound(new { message = localizer["student.profileNotFound"].Value });

        var to = DateTime.UtcNow;
        var result = await service.GetAsync(student.Id, to.AddDays(-days), to, subjectId, grouping, minQuestions, ct);
        if (includeUntouched)
            result.Untouched = await service.GetUntouchedAsync(student.Id, student.GradeId, to.AddDays(-days), to, subjectId, minQuestions, ct);
        return Ok(result);
    }

    /// <summary>Issue #531: bir konu ya da alt konunun haftalık doğruluğu.</summary>
    [HttpGet("timeline")]
    [EnableRateLimiting(TopicPerformanceRateLimiting.Policy)]
    public async Task<IActionResult> GetTimeline(
        [FromQuery] int? topicId = null,
        [FromQuery] int? subTopicId = null,
        [FromQuery] int weeks = TopicPerformanceQuery.DefaultTimelineWeeks,
        CancellationToken ct = default)
    {
        if (!TopicPerformanceQuery.TryParseTimeline(topicId, subTopicId, weeks, out var problem))
            return BadRequest(new { message = localizer[problem!.MessageKey].Value, errorCode = problem.ErrorCode });

        var user = await GetAuthenticatedUserAsync(ct);
        if (!IsResolvedUser(user))
            return Unauthorized();
        var student = await students.GetStudentProfile(user.Id);
        if (student is null)
            return NotFound(new { message = localizer["student.profileNotFound"].Value });

        return Ok(await timeline.GetAsync(student.Id, topicId, subTopicId, weeks, ct));
    }

    /// <summary>Issue #1447: gelişim haritası — sınıfın her konusunda seviye, geçen haftaya göre değişim ve üç sıradaki adım.</summary>
    [HttpGet("map")]
    [EnableRateLimiting(TopicPerformanceRateLimiting.Policy)]
    public async Task<IActionResult> GetMap(CancellationToken ct = default)
    {
        var user = await GetAuthenticatedUserAsync(ct);
        if (!IsResolvedUser(user))
            return Unauthorized();
        var student = await students.GetStudentProfile(user.Id);
        if (student is null)
            return NotFound(new { message = localizer["student.profileNotFound"].Value });

        return Ok(await progressMap.GetAsync(student.Id, student.GradeId, DateTime.UtcNow, ct));
    }

    /// <summary>Issue #1447: haritada takip edilen dersler; boş liste varsayılana (ana dersler + soru çözülenler) döndürür.</summary>
    [HttpPut("map/subjects")]
    [EnableRateLimiting(TopicPerformanceRateLimiting.Policy)]
    public async Task<IActionResult> SetFollowed([FromBody] ProgressMapFollowDto request, CancellationToken ct = default)
    {
        var user = await GetAuthenticatedUserAsync(ct);
        if (!IsResolvedUser(user))
            return Unauthorized();
        var student = await students.GetStudentProfile(user.Id);
        if (student is null)
            return NotFound(new { message = localizer["student.profileNotFound"].Value });

        await progressMap.SetFollowedAsync(student.Id, student.GradeId, request.SubjectIds.Distinct().Take(200).ToList(), ct);
        return Ok(await progressMap.GetAsync(student.Id, student.GradeId, DateTime.UtcNow, ct));
    }
}
