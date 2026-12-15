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
[Route("api/mute-rules")]
[ResponseCache(Location = ResponseCacheLocation.None, NoStore = true)]
public sealed class MuteRulesController(
    SignalDbContext database,
    UserManager<ApplicationUser> userManager) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List(CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();

        var now = DateTime.UtcNow;
        var staleCutoff = now.AddDays(-1);
        await database.UserMuteRules
            .Where(item => item.UserId == userId && item.ExpiresAtUtc != null && item.ExpiresAtUtc <= staleCutoff)
            .ExecuteDeleteAsync(cancellationToken);

        var rules = await database.UserMuteRules
            .AsNoTracking()
            .Where(item => item.UserId == userId && (item.ExpiresAtUtc == null || item.ExpiresAtUtc > now))
            .OrderByDescending(item => item.CreatedAtUtc)
            .ToArrayAsync(cancellationToken);

        return Ok(new MuteRulesListResponse(
            rules.Select(rule => ToResponse(rule, now)).ToArray(),
            MuteRuleMatcher.MaxRulesPerUser));
    }

    [HttpPost]
    public async Task<IActionResult> Create(
        [FromBody] CreateMuteRuleRequest? request,
        CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();
        if (request is null) return BadRequest(new { error = "Provide mute rule details." });

        string kind;
        string pattern;
        string scopeTopic;
        try
        {
            kind = MuteRuleMatcher.NormalizeKind(request.Kind);
            pattern = MuteRuleMatcher.NormalizePattern(request.Pattern);
            scopeTopic = kind == "topic" ? "" : MuteRuleMatcher.NormalizeScopeTopic(request.ScopeTopic);
        }
        catch (ArgumentException exception)
        {
            return BadRequest(new { error = exception.Message });
        }

        if (request.DurationHours is < 1 or > 8760)
            return BadRequest(new { error = "Snooze duration must be between 1 hour and 1 year, or permanent." });

        var now = DateTime.UtcNow;
        DateTime? expiresAt = request.DurationHours.HasValue
            ? now.AddHours(request.DurationHours.Value)
            : null;

        var existing = await database.UserMuteRules
            .Where(item => item.UserId == userId)
            .ToListAsync(cancellationToken);

        var match = existing.FirstOrDefault(item =>
            string.Equals(item.Kind, kind, StringComparison.OrdinalIgnoreCase)
            && string.Equals(item.Pattern, pattern, StringComparison.OrdinalIgnoreCase)
            && string.Equals(item.ScopeTopic, scopeTopic, StringComparison.OrdinalIgnoreCase));

        if (match is not null)
        {
            match.Pattern = pattern;
            match.ScopeTopic = scopeTopic;
            match.ExpiresAtUtc = expiresAt;
            match.CreatedAtUtc = now;
            await database.SaveChangesAsync(cancellationToken);
            return Ok(ToResponse(match, now));
        }

        var activeCount = existing.Count(item => MuteRuleMatcher.IsActive(item, now));
        if (activeCount >= MuteRuleMatcher.MaxRulesPerUser)
            return BadRequest(new { error = $"You can have up to {MuteRuleMatcher.MaxRulesPerUser} active mute rules." });

        var created = new UserMuteRule
        {
            Id = Guid.NewGuid().ToString("N"),
            UserId = userId,
            Kind = kind,
            Pattern = pattern,
            ScopeTopic = scopeTopic,
            ExpiresAtUtc = expiresAt,
            CreatedAtUtc = now,
        };
        database.UserMuteRules.Add(created);
        await database.SaveChangesAsync(cancellationToken);
        return StatusCode(StatusCodes.Status201Created, ToResponse(created, now));
    }

    [HttpDelete("{id}")]
    public async Task<IActionResult> Delete(string id, CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();

        var deleted = await database.UserMuteRules
            .Where(item => item.UserId == userId && item.Id == id)
            .ExecuteDeleteAsync(cancellationToken);
        return deleted > 0 ? NoContent() : NotFound(new { error = "That mute rule was not found." });
    }

    private static MuteRuleResponse ToResponse(UserMuteRule rule, DateTime nowUtc)
    {
        var created = DateTime.SpecifyKind(rule.CreatedAtUtc, DateTimeKind.Utc);
        DateTime? expires = rule.ExpiresAtUtc.HasValue
            ? DateTime.SpecifyKind(rule.ExpiresAtUtc.Value, DateTimeKind.Utc)
            : null;
        int? remainingMinutes = expires.HasValue
            ? Math.Max(1, (int)Math.Ceiling((expires.Value - nowUtc).TotalMinutes))
            : null;
        return new MuteRuleResponse(
            rule.Id,
            rule.Kind,
            rule.Pattern,
            rule.ScopeTopic,
            expires,
            created,
            !expires.HasValue,
            remainingMinutes);
    }
}

public sealed record CreateMuteRuleRequest(
    string? Kind,
    string? Pattern,
    string? ScopeTopic = null,
    int? DurationHours = null);

public sealed record MuteRuleResponse(
    string Id,
    string Kind,
    string Pattern,
    string ScopeTopic,
    DateTime? ExpiresAt,
    DateTime CreatedAt,
    bool IsPermanent,
    int? RemainingMinutes);

public sealed record MuteRulesListResponse(
    MuteRuleResponse[] Rules,
    int MaxRules);
