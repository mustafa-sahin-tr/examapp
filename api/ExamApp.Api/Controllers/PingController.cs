using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace ExamApp.Api.Controllers;

/// <summary>
/// Issue #1404: the tablet app asks whether the server can be reached (device online but server down → work offline).
/// Anonymous, no database, no body; not cached.
/// </summary>
[ApiController]
[Route("api/ping")]
[AllowAnonymous]
public sealed class PingController : ControllerBase
{
    [HttpGet]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public IActionResult Ping() => NoContent();
}
