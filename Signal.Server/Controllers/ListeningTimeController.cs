using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Data.Sqlite;
using Signal.Server.Services;

namespace Signal.Server.Controllers;

[ApiController, Authorize, Route("api/listening-time"), EnableRateLimiting("listening-handoff")]
[ResponseCache(Location = ResponseCacheLocation.None, NoStore = true)]
public sealed class ListeningTimeController(ListeningTimeService time, ILogger<ListeningTimeController> logger) : ControllerBase
{
    private string UserId => User.FindFirstValue(ClaimTypes.NameIdentifier)!;

    /// <param name="since">Start of the period to total, normally the start of the caller's local month.</param>
    [HttpGet]
    public IActionResult Get([FromQuery] DateTimeOffset? since)
    {
        var now = DateTimeOffset.UtcNow;
        var start = since ?? new DateTimeOffset(now.Year, now.Month, 1, 0, 0, 0, TimeSpan.Zero);
        if (start > now.AddDays(1) || start < now.AddDays(-400)) return BadRequest(new { error = "Choose a recent listening period." });
        try
        {
            var summary = time.Summarize(UserId, start);
            return Ok(new
            {
                since = start,
                period = Totals(summary.Period),
                allTime = Totals(summary.AllTime),
                trackingSince = summary.TrackingSince is { } first ? DateTimeOffset.FromUnixTimeMilliseconds(first) : (DateTimeOffset?)null,
            });
        }
        catch (SqliteException error)
        {
            logger.LogWarning(error, "Could not read listening time.");
            return StatusCode(503, new { error = "Listening time is temporarily unavailable." });
        }
    }

    [HttpPost, RequestSizeLimit(32_000)]
    public IActionResult Record(ListeningTimeUpload upload)
    {
        try { return Ok(new { accepted = time.Record(UserId, upload.Reports ?? []) }); }
        catch (ArgumentException error) { return BadRequest(new { error = error.Message }); }
        catch (SqliteException error)
        {
            logger.LogWarning(error, "Could not save listening time.");
            return StatusCode(503, new { error = "Listening time is temporarily unavailable. It is kept on this device." });
        }
    }

    private static object Totals(ListeningTimeTotals totals) => new
    {
        recordedMs = totals.RecordedMilliseconds,
        browserMs = totals.BrowserMilliseconds,
        totalMs = totals.TotalMilliseconds,
    };
}
