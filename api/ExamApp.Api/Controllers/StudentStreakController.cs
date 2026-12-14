using ExamApp.Api.Services.Interfaces;
using ExamApp.Api.Services.Streaks;
using ExamApp.Foundation.Localization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Localization;

namespace ExamApp.Api.Controllers;

/// <summary>Issue #1450: öğrencinin haftalık serisi (Bugün ekranı). Öğrenci kimliği yalnız token'dan gelir; plan kapısı yok.</summary>
[ApiController]
[Route("api/student/me")]
[Authorize(Roles = "Student")]
public class StudentStreakController(IWeeklyStreakService service, IWeekSummaryService summaries, IStudentService students,
    IStringLocalizer<Messages> localizer) : BaseController
{
    /// <summary>Issue #1451: geçen haftanın özeti (Haftam kartları).</summary>
    [HttpGet("week-summary")]
    public async Task<IActionResult> GetWeekSummary(CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync(ct);
        if (!IsResolvedUser(user))
            return Unauthorized();
        var student = await students.GetStudentProfile(user.Id);
        if (student is null)
            return NotFound(new { message = localizer["student.profileNotFound"].Value });
        return Ok(await summaries.GetLastWeekAsync(student.Id, ct));
    }

    [HttpGet("weekly-streak")]
    public async Task<IActionResult> Get(CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync(ct);
        if (!IsResolvedUser(user))
            return Unauthorized();
        var student = await students.GetStudentProfile(user.Id);
        if (student is null)
            return NotFound(new { message = localizer["student.profileNotFound"].Value });
        return Ok(await service.GetAsync(student.Id, ct));
    }
}
