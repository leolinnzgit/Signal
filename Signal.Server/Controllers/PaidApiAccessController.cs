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
        return Ok(new { isAdmin = access.IsAdministrator(userId), hasPaidAccess = await access.CanUseAsync(userId, token) });
    }

    [HttpGet("grants")]
    public async Task<IActionResult> Grants(CancellationToken token)
    {
        if (!access.IsAdministrator(users.GetUserId(User))) return Forbid();
        var administratorId = access.AdministratorId;
        var grantedIds = PaidApiAccess.GrantedUserIds(database);
        var grants = await database.Users.AsNoTracking()
            .Where(user => user.Id != administratorId && grantedIds.Contains(user.Id))
            .OrderBy(user => user.Email)
            .Select(user => new { user.Id, user.Email })
            .ToArrayAsync(token);
        return Ok(grants);
    }

    [HttpPost("grants")]
    public async Task<IActionResult> Grant(GrantPaidApiRequest request, CancellationToken token)
    {
        var adminId = users.GetUserId(User);
        if (!access.IsAdministrator(adminId)) return Forbid();
        var user = await users.FindByEmailAsync(request.Email.Trim());
        if (user is null || !user.EmailConfirmed)
            return NotFound(new { error = "No verified Signal account matches that email address." });
        if (access.IsAdministrator(user.Id))
            return BadRequest(new { error = "The administrator already has paid API access." });

        // Use Identity's existing role tables. These statements are idempotent
        // and the unique indexes protect against overlapping admin requests.
        var candidateRoleId = Guid.NewGuid().ToString();
        await database.Database.ExecuteSqlInterpolatedAsync(
            $"""
            INSERT OR IGNORE INTO AspNetRoles (Id, Name, NormalizedName, ConcurrencyStamp)
            VALUES ({candidateRoleId}, {PaidApiAccess.GrantRole}, {PaidApiAccess.GrantRoleKey}, {candidateRoleId})
            """, token);
        var changed = await database.Database.ExecuteSqlInterpolatedAsync(
            $"""
            INSERT OR IGNORE INTO AspNetUserRoles (UserId, RoleId)
            SELECT u.Id, r.Id FROM AspNetUsers u CROSS JOIN AspNetRoles r
            WHERE u.Id = {user.Id} AND u.EmailConfirmed = 1 AND r.NormalizedName = {PaidApiAccess.GrantRoleKey}
            """, token);
        if (changed == 0 && !await PaidApiAccess.GrantedUserIds(database).ContainsAsync(user.Id, token))
            return Conflict(new { error = "That account changed during the grant. Please try again." });
        if (changed != 0)
            logger.LogInformation("Paid API access granted by {AdministratorId} to {UserId}.", adminId, user.Id);
        return Ok(new { user.Id, user.Email });
    }

    [HttpDelete("grants/{userId}")]
    public async Task<IActionResult> Revoke(string userId, CancellationToken token)
    {
        var adminId = users.GetUserId(User);
        if (!access.IsAdministrator(adminId)) return Forbid();
        if (access.IsAdministrator(userId))
            return BadRequest(new { error = "The administrator's access cannot be revoked here." });

        var changed = await database.Database.ExecuteSqlInterpolatedAsync(
            $"""
            DELETE FROM AspNetUserRoles WHERE UserId = {userId} AND RoleId IN (
                SELECT Id FROM AspNetRoles WHERE NormalizedName = {PaidApiAccess.GrantRoleKey}
            )
            """, token);
        if (changed != 0)
            logger.LogInformation("Paid API access revoked by {AdministratorId} for {UserId}.", adminId, userId);
        return NoContent();
    }
}

public sealed record GrantPaidApiRequest([Required, EmailAddress, StringLength(254)] string Email);
