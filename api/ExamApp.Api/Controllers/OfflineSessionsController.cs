using ExamApp.Api.Models.Dtos.Offline;
using ExamApp.Api.Services.Entitlements;
using ExamApp.Api.Services.Interfaces;
using ExamApp.Api.Services.Offline;
using ExamApp.Api.Services.Worksheets;
using ExamApp.Foundation.Localization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Localization;

namespace ExamApp.Api.Controllers;

/// <summary>
/// Issue #1378: sessions downloaded to the tablet app to be solved offline. Students only; gateway
/// <c>/api/exam/offline/*</c>. Conflicts are 409 <c>{ errorCode }</c> (<see cref="OfflineErrorCodes"/>).
/// </summary>
[ApiController]
[Route("api/offline")]
[Authorize(Roles = "Student")]
public class OfflineSessionsController : BaseController
{
    private readonly IOfflineSessionService _offline;
    private readonly IStudentService _students;
    private readonly IStringLocalizer<Messages> _localizer;

    public OfflineSessionsController(IOfflineSessionService offline, IStudentService students, IStringLocalizer<Messages>? localizer = null)
    {
        _offline = offline;
        _students = students;
        _localizer = localizer ?? FallbackMessageLocalizer.Instance;
    }

    /// <summary>
    /// Starts (or resumes) the session of a worksheet and returns its offline package. Same access and plan rules as
    /// <c>POST worksheet/start-test/{id}</c> (403 / 429 plan responses included).
    /// </summary>
    [HttpPost("worksheets/{worksheetId:int}")]
    [ProducesResponseType(typeof(OfflinePackageDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> Download(int worksheetId, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync(ct);
        if (!IsResolvedUser(user))
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);

        var student = await _students.GetStudentProfile(user.Id);
        try
        {
            return ToResult(await _offline.DownloadAsync(worksheetId, student, user.Id, ct));
        }
        catch (StudyScopeException ex)
        {
            return EntitlementLimitResponse.OutOfScope(ex.ScopeSubjectId, ex.PlanKey);
        }
        catch (EntitlementLimitException ex)
        {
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
            return BadRequest(new { message = _localizer["exam.startTestFailed"].Value });
        }
    }

    /// <summary>The package of an offline session again (e.g. the app lost its files). No plan use.</summary>
    [HttpGet("sessions/{instanceId:int}/package")]
    [ProducesResponseType(typeof(OfflinePackageDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> Package(int instanceId, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync(ct);
        if (!IsResolvedUser(user))
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        return ToResult(await _offline.GetPackageAsync(instanceId, user.Id, ct));
    }

    /// <summary>Removes a downloaded session with no answer and gives back its plan use. 409 once it has answers.</summary>
    [HttpDelete("sessions/{instanceId:int}")]
    public async Task<IActionResult> Cancel(int instanceId, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync(ct);
        if (!IsResolvedUser(user))
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        return ToResult(await _offline.CancelAsync(instanceId, user.Id, ct));
    }

    /// <summary>
    /// Writes what the app collected offline (answers, drawings, finish). Idempotent per <c>syncId</c>: a retry returns
    /// the first result. 409 <c>NotOffline</c> / <c>NotInProgress</c> / <c>SyncInProgress</c>, 400 <c>DuplicateItem</c>.
    /// </summary>
    [HttpPost("sessions/{instanceId:int}/sync")]
    [RequestSizeLimit(4_000_000)]
    [ProducesResponseType(typeof(OfflineSyncResultDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> Sync(int instanceId, [FromBody] OfflineSyncRequestDto request, CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync(ct);
        if (!IsResolvedUser(user))
            return UserNotResolved(_localizer["exam.unauthenticated"].Value);
        var result = await _offline.SyncAsync(instanceId, user, request, ct);
        return result.Outcome switch
        {
            OfflineOutcome.NotFound => NotFound(new { message = _localizer["exam.testNotFound"].Value }),
            OfflineOutcome.Conflict => Conflict(new { errorCode = result.ErrorCode }),
            OfflineOutcome.BadRequest => BadRequest(new { errorCode = result.ErrorCode }),
            _ => Ok(result.Result),
        };
    }

    private IActionResult ToResult(OfflineResult result) => result.Outcome switch
    {
        OfflineOutcome.NotFound => NotFound(new { message = _localizer["exam.testNotFound"].Value }),
        OfflineOutcome.Conflict => Conflict(new { errorCode = result.ErrorCode }),
        _ => result.Package is { } package ? Ok(package) : NoContent(),
    };
}
