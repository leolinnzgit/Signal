using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using Signal.Server.Data;

namespace Signal.Server.Services;

public sealed class PaidApiAccess(
    IHttpContextAccessor http,
    IServiceScopeFactory scopes,
    IConfiguration configuration)
{
    internal const string GrantRole = "SignalPaidApiAccess";
    internal const string GrantRoleKey = "SIGNALPAIDAPIACCESS";
    internal const string DeniedMessage = "An administrator must grant your account access to paid APIs.";

    private readonly AsyncLocal<string?> backgroundUser = new();

    internal string? AdministratorId => configuration["PaidApiAccess:AdministratorUserId"]?.Trim();

    internal bool IsAdministrator(string? userId) =>
        !string.IsNullOrEmpty(userId) && string.Equals(AdministratorId, userId, StringComparison.Ordinal);

    internal string? CurrentUserId
    {
        get
        {
            var principal = http.HttpContext?.User;
            return principal?.Identity?.IsAuthenticated == true
                ? principal.FindFirstValue(ClaimTypes.NameIdentifier)
                : backgroundUser.Value;
        }
    }

    internal Task<bool> CanUseAsync(CancellationToken token) => CanUseAsync(CurrentUserId, token);

    internal async Task<bool> CanUseAsync(string? userId, CancellationToken token)
    {
        if (string.IsNullOrEmpty(userId)) return false;
        if (IsAdministrator(userId)) return true;
        await using var scope = scopes.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<SignalDbContext>();
        return await GrantedUserIds(database).AnyAsync(id => id == userId, token);
    }

    internal static IQueryable<string> GrantedUserIds(SignalDbContext database) =>
        from membership in database.UserRoles
        join role in database.Roles on membership.RoleId equals role.Id
        where role.NormalizedName == GrantRoleKey
        select membership.UserId;

    // Only server code that already knows the authenticated or persisted owner
    // may pass an ID here. A signed-in request always uses its own principal.
    internal IDisposable ForBackgroundUser(string? userId)
    {
        var scope = new BackgroundScope(backgroundUser, backgroundUser.Value);
        backgroundUser.Value = userId;
        return scope;
    }

    private sealed class BackgroundScope(AsyncLocal<string?> current, string? previous) : IDisposable
    {
        public void Dispose() => current.Value = previous;
    }
}
