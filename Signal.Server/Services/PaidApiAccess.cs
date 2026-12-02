using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Signal.Server.Data;

namespace Signal.Server.Services;

public enum PaidApiFeature
{
    RecordedAudio,
    VoiceTranscription,
    Translation,
    ArticleAnalysis,
    MapWeather,
    InteractiveMaps,
    SignalBot,
    ProductWatch,
    AiTextLookup,
    AiArticleLocations,
    MarketQuotes,
    ImageAnalysis,
    ContentSafety,
    PdfReading,
    SemanticSearch
}

public sealed class PaidApiAccess(
    IHttpContextAccessor http,
    IServiceScopeFactory scopes,
    IConfiguration configuration,
    IOptions<AzureTranslatorOptions> translator,
    IOptions<AzureSpeechOptions>? speech = null)
{
    internal const string LegacyGrantRoleKey = "SIGNALPAIDAPIACCESS";
    internal const string GrantRolePrefix = "SIGNALPAIDFEATURE-";
    internal const string DeniedMessage = "An administrator must grant your account access to this feature.";
    internal static readonly HttpRequestOptionsKey<PaidApiFeature> FoundryFeatureKey = new("Signal.FoundryFeature");
    internal static readonly PaidApiFeature[] Features = Enum.GetValues<PaidApiFeature>();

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

    internal bool IsFree(PaidApiFeature feature) =>
        (feature == PaidApiFeature.Translation && translator.Value is { Enabled: true, FreeTier: true })
        || (feature is PaidApiFeature.RecordedAudio or PaidApiFeature.VoiceTranscription
            && speech?.Value is { Enabled: true, FreeTier: true });

    internal Task<bool> CanUseAsync(PaidApiFeature feature, CancellationToken token) => CanUseAsync(CurrentUserId, feature, token);

    internal async Task<bool> CanUseAsync(string? userId, PaidApiFeature feature, CancellationToken token)
    {
        if (string.IsNullOrEmpty(userId)) return false;
        if (IsAdministrator(userId) || IsFree(feature)) return true;
        await using var scope = scopes.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<SignalDbContext>();
        return await GrantedUserIds(database, feature).AnyAsync(id => id == userId, token);
    }

    internal static string GrantRoleKey(PaidApiFeature feature) => GrantRolePrefix + feature.ToString().ToUpperInvariant();

    internal static IQueryable<string> GrantedUserIds(SignalDbContext database, PaidApiFeature feature)
    {
        var key = GrantRoleKey(feature);
        return from membership in database.UserRoles
            join role in database.Roles on membership.RoleId equals role.Id
            where role.NormalizedName == key || role.NormalizedName == LegacyGrantRoleKey
            select membership.UserId;
    }

    internal static PaidApiFeature[] GrantedFeatures(IEnumerable<string> roles)
    {
        var keys = roles.ToHashSet(StringComparer.Ordinal);
        return keys.Contains(LegacyGrantRoleKey) ? Features : Features.Where(feature => keys.Contains(GrantRoleKey(feature))).ToArray();
    }

    internal static bool IsFoundryFeature(PaidApiFeature feature) =>
        feature is PaidApiFeature.SignalBot or PaidApiFeature.ProductWatch
            or PaidApiFeature.AiTextLookup or PaidApiFeature.AiArticleLocations;

    internal static PaidApiFeature FeatureFor(PaidApi api) => api switch
    {
        PaidApi.SpeechSynthesis => PaidApiFeature.RecordedAudio,
        PaidApi.SpeechTranscription => PaidApiFeature.VoiceTranscription,
        PaidApi.Translator => PaidApiFeature.Translation,
        PaidApi.Language => PaidApiFeature.ArticleAnalysis,
        PaidApi.Maps => PaidApiFeature.MapWeather,
        PaidApi.MapRendering => PaidApiFeature.InteractiveMaps,
        PaidApi.MarketData => PaidApiFeature.MarketQuotes,
        PaidApi.Vision => PaidApiFeature.ImageAnalysis,
        PaidApi.ContentSafety => PaidApiFeature.ContentSafety,
        PaidApi.DocumentIntelligence => PaidApiFeature.PdfReading,
        PaidApi.Search => PaidApiFeature.SemanticSearch,
        _ => throw new ArgumentOutOfRangeException(nameof(api))
    };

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
