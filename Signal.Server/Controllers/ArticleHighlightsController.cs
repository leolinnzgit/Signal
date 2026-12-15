using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Signal.Server.Data;
using Signal.Server.Models;
using Signal.Server.Services;

namespace Signal.Server.Controllers;

[ApiController]
[Authorize]
[EnableRateLimiting("account")]
[Route("api/highlights")]
[ResponseCache(Location = ResponseCacheLocation.None, NoStore = true)]
public sealed class ArticleHighlightsController(
    SignalDbContext database,
    UserManager<ApplicationUser> userManager) : ControllerBase
{
    public const int MaxHighlightsPerUser = 1000;
    public static readonly string[] AllowedColors = ["yellow", "green", "blue", "pink"];

    public static string NormalizeColor(string? color)
    {
        var normalized = (color ?? "yellow").Trim().ToLowerInvariant();
        if (!AllowedColors.Contains(normalized, StringComparer.Ordinal))
            throw new ArgumentException("Choose yellow, green, blue, or pink for the highlight color.");
        return normalized;
    }

    [HttpGet]
    public async Task<IActionResult> List(
        [FromQuery] string? articleUrl = null,
        [FromQuery] string? q = null,
        [FromQuery] string? color = null,
        [FromQuery] int limit = 200,
        CancellationToken cancellationToken = default)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();

        var query = database.ArticleHighlights
            .AsNoTracking()
            .Where(item => item.UserId == userId);

        if (!string.IsNullOrWhiteSpace(articleUrl))
        {
            var normalizedUrl = ArticleIdentity.NormalizeUrl(articleUrl.Trim()) ?? articleUrl.Trim();
            query = query.Where(item => item.ArticleUrl == normalizedUrl || item.ArticleUrl == articleUrl.Trim());
        }

        if (!string.IsNullOrWhiteSpace(color))
        {
            var normalizedColor = color.Trim().ToLowerInvariant();
            if (AllowedColors.Contains(normalizedColor, StringComparer.Ordinal))
                query = query.Where(item => item.Color == normalizedColor);
        }

        var items = await query
            .OrderByDescending(item => item.CreatedAtUtc)
            .Take(Math.Clamp(limit, 1, 500))
            .ToArrayAsync(cancellationToken);

        if (!string.IsNullOrWhiteSpace(q))
        {
            var needle = q.Trim();
            items = items
                .Where(item =>
                    item.Quote.Contains(needle, StringComparison.OrdinalIgnoreCase) ||
                    item.Note.Contains(needle, StringComparison.OrdinalIgnoreCase) ||
                    item.ArticleTitle.Contains(needle, StringComparison.OrdinalIgnoreCase) ||
                    item.ArticleSource.Contains(needle, StringComparison.OrdinalIgnoreCase))
                .ToArray();
        }

        var totalCount = await database.ArticleHighlights.CountAsync(item => item.UserId == userId, cancellationToken);
        return Ok(new HighlightsListResponse(
            items.Select(ToResponse).ToArray(),
            totalCount));
    }

    [HttpPost]
    public async Task<IActionResult> Create(
        [FromBody] CreateHighlightRequest? request,
        CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();
        if (request is null) return BadRequest(new { error = "Provide highlight details." });

        var rawUrl = (request.ArticleUrl ?? "").Trim();
        if (!Uri.TryCreate(rawUrl, UriKind.Absolute, out var parsedUri)
            || parsedUri.Scheme is not ("http" or "https"))
            return BadRequest(new { error = "A valid article link is required." });

        var normalizedUrl = ArticleIdentity.NormalizeUrl(parsedUri.AbsoluteUri) ?? parsedUri.AbsoluteUri;
        var quote = string.Join(' ', (request.Quote ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        if (quote.Length < 2)
            return BadRequest(new { error = "Select at least 2 characters to highlight." });
        if (quote.Length > 2000)
            quote = quote[..2000];

        string color;
        try
        {
            color = NormalizeColor(request.Color);
        }
        catch (ArgumentException exception)
        {
            return BadRequest(new { error = exception.Message });
        }

        var note = (request.Note ?? "").Trim();
        if (note.Length > 2000)
            return BadRequest(new { error = "Notes can contain up to 2,000 characters." });

        var title = (request.ArticleTitle ?? "").Trim();
        if (title.Length > 500) title = title[..500];
        var source = (request.ArticleSource ?? "").Trim();
        if (source.Length > 256) source = source[..256];
        var context = (request.Context ?? "").Trim();
        if (context.Length > 2400) context = context[..2400];

        var now = DateTime.UtcNow;
        var existing = await database.ArticleHighlights
            .FirstOrDefaultAsync(
                item => item.UserId == userId && item.ArticleUrl == normalizedUrl && item.Quote == quote,
                cancellationToken);

        if (existing is not null)
        {
            existing.Color = color;
            if (request.Note is not null) existing.Note = note;
            if (title.Length > 0) existing.ArticleTitle = title;
            if (source.Length > 0) existing.ArticleSource = source;
            if (request.ParagraphIndex.HasValue) existing.ParagraphIndex = request.ParagraphIndex;
            existing.UpdatedAtUtc = now;
            await database.SaveChangesAsync(cancellationToken);
            return Ok(ToResponse(existing));
        }

        var count = await database.ArticleHighlights.CountAsync(item => item.UserId == userId, cancellationToken);
        if (count >= MaxHighlightsPerUser)
            return BadRequest(new { error = $"You can save up to {MaxHighlightsPerUser} highlights." });

        var created = new ArticleHighlight
        {
            Id = Guid.NewGuid().ToString("N"),
            UserId = userId,
            ArticleUrl = normalizedUrl,
            ArticleTitle = title,
            ArticleSource = source,
            Quote = quote,
            Context = context,
            Note = note,
            Color = color,
            ParagraphIndex = request.ParagraphIndex,
            CreatedAtUtc = now,
            UpdatedAtUtc = now,
        };
        database.ArticleHighlights.Add(created);
        await database.SaveChangesAsync(cancellationToken);
        return StatusCode(StatusCodes.Status201Created, ToResponse(created));
    }

    [HttpPatch("{id}")]
    public async Task<IActionResult> Update(
        string id,
        [FromBody] UpdateHighlightRequest? request,
        CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();
        if (request is null) return BadRequest(new { error = "Provide an update." });

        var existing = await database.ArticleHighlights
            .SingleOrDefaultAsync(item => item.UserId == userId && item.Id == id, cancellationToken);
        if (existing is null) return NotFound(new { error = "That highlight was not found." });

        if (request.Color is not null)
        {
            try
            {
                existing.Color = NormalizeColor(request.Color);
            }
            catch (ArgumentException exception)
            {
                return BadRequest(new { error = exception.Message });
            }
        }

        if (request.Note is not null)
        {
            var note = request.Note.Trim();
            if (note.Length > 2000)
                return BadRequest(new { error = "Notes can contain up to 2,000 characters." });
            existing.Note = note;
        }

        existing.UpdatedAtUtc = DateTime.UtcNow;
        await database.SaveChangesAsync(cancellationToken);
        return Ok(ToResponse(existing));
    }

    [HttpDelete("{id}")]
    public async Task<IActionResult> Delete(string id, CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();

        var deleted = await database.ArticleHighlights
            .Where(item => item.UserId == userId && item.Id == id)
            .ExecuteDeleteAsync(cancellationToken);
        return deleted > 0 ? NoContent() : NotFound(new { error = "That highlight was not found." });
    }

    [HttpGet("export.md")]
    public async Task<IActionResult> ExportMarkdown(CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();

        var items = await database.ArticleHighlights
            .AsNoTracking()
            .Where(item => item.UserId == userId)
            .OrderByDescending(item => item.CreatedAtUtc)
            .ToArrayAsync(cancellationToken);

        var markdown = BuildMarkdownExport(items);
        var bytes = Encoding.UTF8.GetBytes(markdown);
        return File(bytes, "text/markdown; charset=utf-8", "signal-clippings.md");
    }

    public static string BuildMarkdownExport(IReadOnlyList<ArticleHighlight> items)
    {
        var sb = new StringBuilder();
        sb.AppendLine("# Signal Clippings & Reading Notes");
        sb.AppendLine();
        if (items.Count == 0)
        {
            sb.AppendLine("_No highlights saved yet._");
            return sb.ToString();
        }

        foreach (var group in items.GroupBy(item => item.ArticleUrl))
        {
            var first = group.First();
            var heading = string.IsNullOrWhiteSpace(first.ArticleTitle) ? first.ArticleUrl : first.ArticleTitle;
            sb.AppendLine($"## {heading}");
            if (!string.IsNullOrWhiteSpace(first.ArticleSource))
                sb.AppendLine($"- **Source:** {first.ArticleSource}");
            sb.AppendLine($"- **Link:** {first.ArticleUrl}");
            sb.AppendLine();

            foreach (var clip in group.OrderBy(item => item.ParagraphIndex ?? int.MaxValue).ThenBy(item => item.CreatedAtUtc))
            {
                sb.AppendLine($"> {clip.Quote}");
                sb.AppendLine();
                if (!string.IsNullOrWhiteSpace(clip.Note))
                {
                    sb.AppendLine($"**Note ({clip.Color}):** {clip.Note}");
                    sb.AppendLine();
                }
            }
        }
        return sb.ToString();
    }

    private static HighlightResponse ToResponse(ArticleHighlight item) => new(
        item.Id,
        item.ArticleUrl,
        item.ArticleTitle,
        item.ArticleSource,
        item.Quote,
        item.Context,
        item.Note,
        item.Color,
        item.ParagraphIndex,
        DateTime.SpecifyKind(item.CreatedAtUtc, DateTimeKind.Utc),
        DateTime.SpecifyKind(item.UpdatedAtUtc, DateTimeKind.Utc));
}

public sealed record CreateHighlightRequest(
    string? ArticleUrl,
    string? ArticleTitle,
    string? ArticleSource,
    string? Quote,
    string? Context = null,
    string? Note = null,
    string? Color = "yellow",
    int? ParagraphIndex = null);

public sealed record UpdateHighlightRequest(
    string? Color = null,
    string? Note = null);

public sealed record HighlightResponse(
    string Id,
    string ArticleUrl,
    string ArticleTitle,
    string ArticleSource,
    string Quote,
    string Context,
    string Note,
    string Color,
    int? ParagraphIndex,
    DateTime CreatedAt,
    DateTime UpdatedAt);

public sealed record HighlightsListResponse(
    HighlightResponse[] Highlights,
    int Total);
