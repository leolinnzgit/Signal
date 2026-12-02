using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Signal.Server.Data;
using Signal.Server.Models;
using Signal.Server.Services;

namespace Signal.Server.Controllers;

[ApiController, Authorize(Policy = BrowserAccountPolicy), Route("api/paid-api-access")]
[EnableRateLimiting("account")]
[ResponseCache(Location = ResponseCacheLocation.None, NoStore = true)]
public sealed class PaidApiAccessController(
    PaidApiAccess access,
    UserManager<ApplicationUser> users,
    SignalDbContext database,
    ILogger<PaidApiAccessController> logger) : ControllerBase
{
    internal const string BrowserAccountPolicy = "paid-api-browser-account";

    [HttpGet]
    public async Task<IActionResult> Status(CancellationToken token)
    {
        var userId = users.GetUserId(User);
        var isAdmin = access.IsAdministrator(userId);
        var available = isAdmin ? PaidApiAccess.Features : PaidApiAccess.GrantedFeatures(await (
            from membership in database.UserRoles
            join role in database.Roles on membership.RoleId equals role.Id
            where membership.UserId == userId && role.NormalizedName != null
            select role.NormalizedName).ToArrayAsync(token));
        var paid = available.Where(feature => !access.IsFree(feature)).ToArray();
        return Ok(new
        {
            isAdmin,
            hasPaidAccess = paid.Length > 0,
            freeTranslation = access.IsFree(PaidApiFeature.Translation),
            freeSpeech = access.IsFree(PaidApiFeature.RecordedAudio),
            enabledFeatures = paid.Select(Describe),
            grantableFeatures = isAdmin ? PaidApiAccess.Features.Where(feature => !access.IsFree(feature)).Select(Describe) : []
        });
    }

    [HttpGet("grants")]
    public async Task<IActionResult> Grants(CancellationToken token)
    {
        if (!access.IsAdministrator(users.GetUserId(User))) return Forbid();
        var administratorId = access.AdministratorId;
        var rows = await (
            from membership in database.UserRoles
            join role in database.Roles on membership.RoleId equals role.Id
            join user in database.Users on membership.UserId equals user.Id
            where user.Id != administratorId && role.NormalizedName != null
                && (role.NormalizedName == PaidApiAccess.LegacyGrantRoleKey || role.NormalizedName.StartsWith(PaidApiAccess.GrantRolePrefix))
            orderby user.Email
            select new { user.Id, user.Email, Key = role.NormalizedName }).ToArrayAsync(token);
        return Ok(rows.GroupBy(row => new { row.Id, row.Email }).Select(group => new
        {
            group.Key.Id,
            group.Key.Email,
            features = PaidApiAccess.GrantedFeatures(group.Select(row => row.Key))
                .Where(feature => !access.IsFree(feature)).Select(feature => feature.ToString()).ToArray()
        }).Where(grant => grant.features.Length > 0));
    }

    [HttpPut("grants")]
    [RequestSizeLimit(4096)]
    public async Task<IActionResult> UpdateGrant(GrantPaidApiRequest request, CancellationToken token)
    {
        var adminId = users.GetUserId(User);
        if (!access.IsAdministrator(adminId)) return Forbid();
        var user = await users.FindByEmailAsync(request.Email.Trim());
        if (user is null || !user.EmailConfirmed)
            return NotFound(new { error = "No verified Signal account matches that email address." });
        if (access.IsAdministrator(user.Id))
            return BadRequest(new { error = "The administrator already has access to every feature." });

        var requested = request.Features.Distinct(StringComparer.Ordinal).ToHashSet(StringComparer.Ordinal);
        var features = PaidApiAccess.Features.Where(feature => requested.Contains(feature.ToString()) && !access.IsFree(feature)).ToArray();
        if (features.Length != requested.Count)
            return BadRequest(new { error = "Choose from the available paid features." });

        await using var transaction = await database.Database.BeginTransactionAsync(token);
        if (!await database.Users.AnyAsync(candidate => candidate.Id == user.Id && candidate.EmailConfirmed, token))
            return Conflict(new { error = "That account changed during the grant. Please try again." });
        await DeleteGrantsAsync(user.Id, token);
        foreach (var feature in features)
        {
            var roleId = Guid.NewGuid().ToString();
            var key = PaidApiAccess.GrantRoleKey(feature);
            await database.Database.ExecuteSqlInterpolatedAsync(
                $"""
                INSERT OR IGNORE INTO AspNetRoles (Id, Name, NormalizedName, ConcurrencyStamp)
                VALUES ({roleId}, {key}, {key}, {roleId})
                """, token);
            await database.Database.ExecuteSqlInterpolatedAsync(
                $"""
                INSERT INTO AspNetUserRoles (UserId, RoleId)
                SELECT {user.Id}, Id FROM AspNetRoles WHERE NormalizedName = {key}
                """, token);
        }
        await transaction.CommitAsync(token);
        logger.LogInformation("Paid features updated by {AdministratorId} for {UserId}: {Features}.",
            adminId, user.Id, string.Join(", ", features));
        return Ok(new { user.Id, user.Email, features = features.Select(feature => feature.ToString()).ToArray() });
    }

    [HttpDelete("grants/{userId}")]
    public async Task<IActionResult> Revoke(string userId, CancellationToken token)
    {
        var adminId = users.GetUserId(User);
        if (!access.IsAdministrator(adminId)) return Forbid();
        if (access.IsAdministrator(userId))
            return BadRequest(new { error = "The administrator's access cannot be revoked here." });

        var changed = await DeleteGrantsAsync(userId, token);
        if (changed != 0)
            logger.LogInformation("Paid API access revoked by {AdministratorId} for {UserId}.", adminId, userId);
        return NoContent();
    }

    private Task<int> DeleteGrantsAsync(string userId, CancellationToken token)
    {
        var pattern = PaidApiAccess.GrantRolePrefix + "%";
        return database.Database.ExecuteSqlInterpolatedAsync(
            $"""
            DELETE FROM AspNetUserRoles WHERE UserId = {userId} AND RoleId IN (
                SELECT Id FROM AspNetRoles WHERE NormalizedName = {PaidApiAccess.LegacyGrantRoleKey}
                    OR NormalizedName LIKE {pattern}
            )
            """, token);
    }

    private static FeatureChoice Describe(PaidApiFeature feature) => new(feature.ToString(), feature switch
    {
        PaidApiFeature.RecordedAudio => "Recorded narration",
        PaidApiFeature.VoiceTranscription => "Cloud voice transcription",
        PaidApiFeature.Translation => "Cloud translation",
        PaidApiFeature.ArticleAnalysis => "Article summaries and text analysis",
        PaidApiFeature.MapWeather => "Azure weather and location lookup",
        PaidApiFeature.InteractiveMaps => "Interactive maps and radar",
        PaidApiFeature.SignalBot => "Signal Bot",
        PaidApiFeature.ProductWatch => "Product Watch AI",
        PaidApiFeature.AiTextLookup => "AI lookup and translation fallback",
        PaidApiFeature.AiArticleLocations => "AI article location extraction",
        PaidApiFeature.MarketQuotes => "Twelve Data market quotes",
        PaidApiFeature.ImageAnalysis => "Cloud image analysis",
        PaidApiFeature.ContentSafety => "Cloud content safety",
        PaidApiFeature.PdfReading => "Cloud PDF reading",
        PaidApiFeature.SemanticSearch => "Cloud semantic search",
        _ => throw new ArgumentOutOfRangeException(nameof(feature))
    });

    private sealed record FeatureChoice(string Id, string Label);
}

public sealed record GrantPaidApiRequest(
    [Required, EmailAddress, StringLength(254)] string Email,
    [Required, MaxLength(32)] string[] Features);
