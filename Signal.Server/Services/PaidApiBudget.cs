using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using Microsoft.Data.Sqlite;

namespace Signal.Server.Services;

internal enum PaidApi
{
    SpeechSynthesis,
    SpeechTranscription,
    Language,
    Translator,
    Maps,
    MapRendering,
    Foundry,
    MarketData,
    Vision,
    ContentSafety,
    DocumentIntelligence,
    Search
}

internal sealed record PaidApiLimits(int RequestsPerMinute, int RequestsPerDay, int UnitsPerDay, int MaxRequestBytes);

internal sealed class PaidApiBudget(string path, IConfiguration configuration, ILogger<PaidApiBudget> logger)
{
    private readonly string connectionString = new SqliteConnectionStringBuilder
    {
        DataSource = path,
        DefaultTimeout = 2
    }.ToString();
    private volatile bool initialized;

    private bool IsFreeTier(PaidApi api)
    {
        var resourceSection = api switch
        {
            PaidApi.SpeechSynthesis or PaidApi.SpeechTranscription => AzureSpeechOptions.SectionName,
            PaidApi.Translator => AzureTranslatorOptions.SectionName,
            _ => null
        };
        return IsEnabled($"PaidApiLimits:{api}:FreeTier")
            || (resourceSection is not null && IsEnabled($"{resourceSection}:FreeTier"));

        bool IsEnabled(string key) => bool.TryParse(configuration[key], out var enabled) && enabled;
    }

    internal PaidApiLimits Limits(PaidApi api)
    {
        var defaults = api switch
        {
            PaidApi.SpeechSynthesis => new PaidApiLimits(20, 250, 50_000, 8_192),
            PaidApi.SpeechTranscription => new PaidApiLimits(10, 60, 40_000_000, 2_000_000),
            PaidApi.Language => new PaidApiLimits(30, 350, 1_000_000, 128_000),
            PaidApi.Translator => new PaidApiLimits(15, 100, 400_000, 128_000),
            PaidApi.Maps => new PaidApiLimits(30, 300, 0, 0),
            PaidApi.MapRendering => new PaidApiLimits(120, 1_000, 0, 0),
            PaidApi.Foundry => new PaidApiLimits(12, 80, 750_000, 96_000),
            PaidApi.MarketData => new PaidApiLimits(8, 600, 0, 0),
            PaidApi.Vision => new PaidApiLimits(12, 100, 32_000_000, 5_242_880),
            PaidApi.ContentSafety => new PaidApiLimits(20, 200, 16_000_000, 6_000_000),
            PaidApi.DocumentIntelligence => new PaidApiLimits(15, 100, 32_000_000, 4_200_000),
            PaidApi.Search => new PaidApiLimits(30, 400, 8_000_000, 2_000_000),
            _ => throw new ArgumentOutOfRangeException(nameof(api))
        };
        var section = configuration.GetSection($"PaidApiLimits:{api}");
        return new PaidApiLimits(
            ReadLimit(nameof(defaults.RequestsPerMinute), defaults.RequestsPerMinute),
            ReadLimit(nameof(defaults.RequestsPerDay), defaults.RequestsPerDay),
            ReadLimit(nameof(defaults.UnitsPerDay), defaults.UnitsPerDay),
            ReadLimit(nameof(defaults.MaxRequestBytes), defaults.MaxRequestBytes));

        int ReadLimit(string key, int fallback) =>
            int.TryParse(section[key], NumberStyles.None, CultureInfo.InvariantCulture, out var value) ? value : fallback;
    }

    // Reserve before sending. One SQLite statement enforces both windows across
    // concurrent requests and overlapping IIS workers. Attempts are never refunded.
    internal bool TryReserve(PaidApi api, int units, PaidApiLimits limits, out int retryAfter,
        DateTimeOffset? utcNow = null)
    {
        if (IsFreeTier(api))
        {
            retryAfter = 0;
            return true;
        }

        var seconds = (utcNow ?? DateTimeOffset.UtcNow).ToUnixTimeSeconds();
        var minute = seconds / 60;
        var day = seconds / 86_400;
        retryAfter = (int)(60 - seconds % 60);
        if (limits.RequestsPerMinute == 0 || limits.RequestsPerDay == 0 || units > limits.UnitsPerDay)
            return false;

        try
        {
            using var db = new SqliteConnection(connectionString);
            db.Open();
            using var command = db.CreateCommand();
            if (!initialized)
            {
                command.CommandText = """
                    CREATE TABLE IF NOT EXISTS PaidApiUsage (
                        Api TEXT PRIMARY KEY, Day INTEGER NOT NULL, DailyCalls INTEGER NOT NULL,
                        DailyUnits INTEGER NOT NULL, Minute INTEGER NOT NULL, MinuteCalls INTEGER NOT NULL
                    )
                    """;
                command.ExecuteNonQuery();
                initialized = true;
            }

            command.CommandText = """
                INSERT INTO PaidApiUsage (Api, Day, DailyCalls, DailyUnits, Minute, MinuteCalls)
                VALUES ($api, $day, 1, $units, $minute, 1)
                ON CONFLICT (Api) DO UPDATE SET
                    Day = $day,
                    DailyCalls = CASE WHEN Day = $day THEN DailyCalls + 1 ELSE 1 END,
                    DailyUnits = CASE WHEN Day = $day THEN DailyUnits + $units ELSE $units END,
                    Minute = $minute,
                    MinuteCalls = CASE WHEN Minute = $minute THEN MinuteCalls + 1 ELSE 1 END
                WHERE Day <= $day AND Minute <= $minute
                    AND (Day <> $day OR (DailyCalls < $dailyCalls AND DailyUnits <= $dailyUnits - $units))
                    AND (Minute <> $minute OR MinuteCalls < $minuteCalls)
                """;
            command.Parameters.AddWithValue("$api", api.ToString());
            command.Parameters.AddWithValue("$day", day);
            command.Parameters.AddWithValue("$minute", minute);
            command.Parameters.AddWithValue("$units", units);
            command.Parameters.AddWithValue("$dailyCalls", limits.RequestsPerDay);
            command.Parameters.AddWithValue("$dailyUnits", limits.UnitsPerDay);
            command.Parameters.AddWithValue("$minuteCalls", limits.RequestsPerMinute);
            if (command.ExecuteNonQuery() != 0) return true;

            command.CommandText = """
                SELECT 1 FROM PaidApiUsage WHERE Api = $api AND Day = $day
                    AND (DailyCalls >= $dailyCalls OR DailyUnits > $dailyUnits - $units)
                """;
            if (command.ExecuteScalar() is not null) retryAfter = (int)(86_400 - seconds % 86_400);
        }
        catch (SqliteException error)
        {
            logger.LogWarning(error, "Could not reserve usage for {PaidApi}.", api);
        }

        return false;
    }
}

internal sealed class PaidApiBudgetHandler(PaidApiBudget budget, PaidApi api, PaidApiAccess? access = null) : DelegatingHandler
{
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        // MarketDataService uses the same client for its unkeyed Yahoo fallback.
        if (api == PaidApi.MarketData && request.RequestUri?.Host == "query1.finance.yahoo.com")
            return await base.SendAsync(request, token);
        if (access is not null)
        {
            PaidApiFeature feature;
            if (api == PaidApi.Foundry)
            {
                if (!request.Options.TryGetValue(PaidApiAccess.FoundryFeatureKey, out feature)
                    || !PaidApiAccess.IsFoundryFeature(feature))
                    return Rejected(HttpStatusCode.Forbidden, PaidApiAccess.DeniedMessage);
            }
            else feature = PaidApiAccess.FeatureFor(api);

            if (!await access.CanUseAsync(feature, token))
                return Rejected(HttpStatusCode.Forbidden, PaidApiAccess.DeniedMessage);
        }

        var limits = budget.Limits(api);
        var units = 0;
        if (request.Content is { } content)
        {
            if (content.Headers.ContentLength > limits.MaxRequestBytes)
                return Rejected(HttpStatusCode.RequestEntityTooLarge, "The request exceeds Signal's provider payload limit.");
            try
            {
                // JsonContent is often sized only when it is serialized.
                await content.LoadIntoBufferAsync(limits.MaxRequestBytes, token);
                units = (int)(content.Headers.ContentLength ?? (await content.ReadAsByteArrayAsync(token)).Length);
            }
            catch (HttpRequestException)
            {
                return Rejected(HttpStatusCode.RequestEntityTooLarge, "The request exceeds Signal's provider payload limit.");
            }
        }

        token.ThrowIfCancellationRequested();
        if (!budget.TryReserve(api, units, limits, out var retryAfter))
        {
            var response = Rejected(HttpStatusCode.TooManyRequests, "Signal's usage limit for this provider has been reached.");
            response.Headers.RetryAfter = new System.Net.Http.Headers.RetryConditionHeaderValue(TimeSpan.FromSeconds(retryAfter));
            return response;
        }
        return await base.SendAsync(request, token);
    }

    private static HttpResponseMessage Rejected(HttpStatusCode status, string message) =>
        new(status) { Content = JsonContent.Create(new { error = new { message } }) };
}

internal static class PaidApiBudgetRegistration
{
    internal static IHttpClientBuilder WithPaidApiBudget(this IHttpClientBuilder client, PaidApi api) =>
        client.AddHttpMessageHandler(services => new PaidApiBudgetHandler(
            services.GetRequiredService<PaidApiBudget>(), api, services.GetRequiredService<PaidApiAccess>()));
}
