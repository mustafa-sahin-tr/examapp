using ExamApp.Api.Services.TopicCovers;
using Microsoft.AspNetCore.Mvc;

namespace ExamApp.Api.Controllers;

/// <summary>Issue #1406: which ready-made cover belongs to which topic / subtopic in this environment.</summary>
[Route("api/topic-covers")]
public class TopicCoverController(ITopicCoverMapService map) : BaseController
{
    [HttpGet("map")]
    [ResponseCache(Duration = 3600, Location = ResponseCacheLocation.Client)]
    public async Task<ActionResult<TopicCoverMapDto>> GetMap(CancellationToken ct) => Ok(await map.GetMapAsync(ct));
}
