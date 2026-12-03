using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Signal.Server.Services;

namespace Signal.Server.Controllers;

[ApiController]
[Authorize]
[EnableRateLimiting("account")]
[Route("api/articles")]
[ResponseCache(Location = ResponseCacheLocation.None, NoStore = true)]
public sealed class SharedNewsLinkController(
    SharedNewsImportService importService,
    ILogger<SharedNewsLinkController> logger) : ControllerBase
{
    private string? CurrentUserId => User?.FindFirstValue(ClaimTypes.NameIdentifier);

    [HttpPost("extract-link")]
    [RequestSizeLimit(32_768)]
    public async Task<IActionResult> ExtractLink(
        [FromBody] ExtractNewsLinkRequest? request,
        CancellationToken cancellationToken)
    {
        var userId = CurrentUserId;
        if (string.IsNullOrEmpty(userId)) return Unauthorized();
        if (request is null) return BadRequest(new { error = "Paste a news article link or share text." });

        try
        {
            return Ok(await importService.ExtractAsync(userId, request, cancellationToken));
        }
        catch (ArgumentException exception)
        {
            return BadRequest(new { error = exception.Message });
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            return StatusCode(499);
        }
        catch (Exception exception)
        {
            logger.LogWarning(exception, "Could not extract shared news link.");
            return StatusCode(StatusCodes.Status502BadGateway, new { error = "Could not extract that news link right now." });
        }
    }

    [HttpPost("suggest-link-topics")]
    [RequestSizeLimit(65_536)]
    public async Task<IActionResult> SuggestLinkTopics(
        [FromBody] SuggestLinkTopicsRequest? request,
        CancellationToken cancellationToken)
    {
        var userId = CurrentUserId;
        if (string.IsNullOrEmpty(userId)) return Unauthorized();
        if (request is null) return BadRequest(new { error = "Provide an article headline or summary to match topics." });

        try
        {
            return Ok(await importService.SuggestTopicsAsync(userId, request, cancellationToken));
        }
        catch (ArgumentException exception)
        {
            return BadRequest(new { error = exception.Message });
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            return StatusCode(499);
        }
        catch (Exception exception)
        {
            logger.LogWarning(exception, "Could not suggest topics for shared news link.");
            return StatusCode(StatusCodes.Status500InternalServerError, new { error = "Could not match topics right now." });
        }
    }

    [HttpPost("import-link")]
    [RequestSizeLimit(131_072)]
    public async Task<IActionResult> ImportLink(
        [FromBody] ImportNewsLinkRequest? request,
        CancellationToken cancellationToken)
    {
        var userId = CurrentUserId;
        if (string.IsNullOrEmpty(userId)) return Unauthorized();
        if (request is null) return BadRequest(new { error = "Provide the news link details to add." });

        try
        {
            return Ok(await importService.ImportAsync(userId, request, cancellationToken));
        }
        catch (ArgumentException exception)
        {
            return BadRequest(new { error = exception.Message });
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            return StatusCode(499);
        }
        catch (Exception exception)
        {
            logger.LogWarning(exception, "Could not import shared news link.");
            return StatusCode(StatusCodes.Status500InternalServerError, new { error = "Could not save this news article right now." });
        }
    }
}
