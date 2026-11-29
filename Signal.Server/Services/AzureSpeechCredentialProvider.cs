using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace Signal.Server.Services;

public sealed record AzureSpeechCredential(string Key, string Region, bool IsFallback);

public sealed partial class AzureSpeechCredentialProvider
{
    public const string HttpClientName = "AzureSpeechCredentials";
    internal static readonly TimeSpan DefaultQuotaCooldown = TimeSpan.FromMinutes(15);
    internal static readonly TimeSpan MinimumQuotaCooldown = TimeSpan.FromMinutes(1);
    internal static readonly TimeSpan MaximumQuotaCooldown = TimeSpan.FromHours(1);

    private static readonly HttpClient SharedHttpClient = new(new SocketsHttpHandler { AllowAutoRedirect = false })
    {
        Timeout = TimeSpan.FromSeconds(10),
    };

    private static readonly AsyncLocal<bool> FallbackSuppressed = new();
    private readonly AzureSpeechOptions settings;
    private readonly HttpClient httpClient;
    private readonly ILogger<AzureSpeechCredentialProvider> logger;
    private readonly Func<DateTimeOffset> utcNow;
    private readonly string? usageFilePath;
    private readonly object stateLock = new();
    private readonly SemaphoreSlim probeLock = new(1, 1);
    private DateTimeOffset? primaryQuotaExceededUntil;
    private string usageMonth;
    private long fallbackUsedCharacters;

    [GeneratedRegex("</?(?:speak|voice)(?:\\s[^>]*)?>", RegexOptions.IgnoreCase)]
    private static partial Regex OuterSsmlTagPattern();

    public static IDisposable SuppressFallback()
    {
        var previous = FallbackSuppressed.Value;
        FallbackSuppressed.Value = true;
        return new FallbackSuppressionScope(previous);
    }

    private sealed class FallbackSuppressionScope(bool previous) : IDisposable
    {
        public void Dispose() => FallbackSuppressed.Value = previous;
    }

    public bool IsPrimaryQuotaExceeded
    {
        get
        {
            lock (stateLock)
            {
                return settings.HasFallback && primaryQuotaExceededUntil is { } until && utcNow() < until;
            }
        }
    }

    [ActivatorUtilitiesConstructor]
    public AzureSpeechCredentialProvider(
        IOptions<AzureSpeechOptions> options,
        IHttpClientFactory httpClientFactory,
        ILogger<AzureSpeechCredentialProvider> logger,
        string? usageFilePath = null)
        : this(options, httpClientFactory.CreateClient(HttpClientName), logger, null, usageFilePath)
    {
    }

    internal AzureSpeechCredentialProvider(
        IOptions<AzureSpeechOptions> options,
        HttpClient? httpClient = null,
        ILogger<AzureSpeechCredentialProvider>? logger = null,
        Func<DateTimeOffset>? utcNow = null,
        string? usageFilePath = null)
    {
        settings = options.Value;
        this.httpClient = httpClient ?? SharedHttpClient;
        this.logger = logger ?? NullLogger<AzureSpeechCredentialProvider>.Instance;
        this.utcNow = utcNow ?? (() => DateTimeOffset.UtcNow);
        this.usageFilePath = string.IsNullOrWhiteSpace(usageFilePath) ? null : usageFilePath;
        usageMonth = FormatMonth(this.utcNow());
        LoadUsageFromDisk();
    }

    public AzureSpeechCredential GetActiveCredential()
    {
        settings.Validate();
        if (FallbackSuppressed.Value)
        {
            if (IsPrimaryQuotaExceeded)
            {
                throw new HeadlineAudioUnavailableException("quota", "Background audio preparation skipped because the primary Speech quota is exhausted.");
            }
            return CreatePrimaryCredential();
        }
        lock (stateLock)
        {
            if (settings.HasFallback && primaryQuotaExceededUntil is { } until && utcNow() < until)
            {
                return CreateFallbackCredential();
            }
        }
        return CreatePrimaryCredential();
    }

    public async Task<AzureSpeechCredential?> TryGetFallbackAsync(AzureSpeechCredential failedCredential, CancellationToken token)
    {
        settings.Validate();
        if (failedCredential.IsFallback || !settings.HasFallback)
        {
            return null;
        }

        var suppressed = FallbackSuppressed.Value;
        lock (stateLock)
        {
            if (primaryQuotaExceededUntil is { } cachedUntil && utcNow() < cachedUntil)
            {
                return suppressed ? null : CreateFallbackCredential();
            }
        }

        await probeLock.WaitAsync(token);
        try
        {
            var now = utcNow();
            lock (stateLock)
            {
                if (primaryQuotaExceededUntil is { } cachedUntil && now < cachedUntil)
                {
                    return suppressed ? null : CreateFallbackCredential();
                }
            }

            using var probeTimeout = CancellationTokenSource.CreateLinkedTokenSource(token);
            probeTimeout.CancelAfter(TimeSpan.FromSeconds(10));

            using var request = new HttpRequestMessage(
                HttpMethod.Post,
                $"https://{settings.Region}.api.cognitive.microsoft.com/sts/v1.0/issueToken");
            request.Headers.Add("Ocp-Apim-Subscription-Key", settings.Key);
            request.Content = new ByteArrayContent([]);

            HttpResponseMessage response;
            try
            {
                response = await httpClient.SendAsync(request, probeTimeout.Token);
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
            {
                logger.LogWarning(ex, "Azure Speech primary quota probe failed; keeping primary credential.");
                return null;
            }

            using (response)
            {
                if (response.StatusCode != HttpStatusCode.Forbidden)
                {
                    return null;
                }

                var cooldown = ResolveCooldown(response, now);
                lock (stateLock)
                {
                    primaryQuotaExceededUntil = now + cooldown;
                }

                if (suppressed)
                {
                    logger.LogWarning(
                        "Primary Azure Speech resource returned 403 Quota Exceeded; background preparation paused for {CooldownMinutes:F1} minutes.",
                        cooldown.TotalMinutes);
                    return null;
                }

                logger.LogWarning(
                    "Primary Azure Speech resource returned 403 Quota Exceeded; falling back to secondary resource for {CooldownMinutes:F1} minutes.",
                    cooldown.TotalMinutes);
                return CreateFallbackCredential();
            }
        }
        finally
        {
            probeLock.Release();
        }
    }

    internal static long CountBillableSsmlCharacters(string ssml)
    {
        if (string.IsNullOrEmpty(ssml)) return 0;
        var stripped = OuterSsmlTagPattern().Replace(ssml, "");
        return Math.Max(1, stripped.Length);
    }

    internal static long EstimateSttEquivalentCharacters(int waveByteLength)
        => Math.Max(1, (long)Math.Ceiling(Math.Max(0, waveByteLength - 44) / 32_000d * 20));

    public bool TryReserveFallbackCharacters(long characters)
    {
        settings.Validate();
        if (characters < 0) throw new ArgumentOutOfRangeException(nameof(characters));

        lock (stateLock)
        {
            var now = utcNow();
            EnsureCurrentMonthLocked(now);
            var limit = settings.FallbackMonthlyCharacterLimit;
            if (limit <= 0 || fallbackUsedCharacters > limit - characters)
            {
                logger.LogWarning(
                    "Azure Speech S0 monthly fallback character cap reached ({Used}/{Limit}); blocking S0 request.",
                    fallbackUsedCharacters,
                    limit);
                return false;
            }

            fallbackUsedCharacters += characters;
            SaveUsageToDiskLocked(now, limit);
            return true;
        }
    }

    internal (string Month, long UsedCharacters, long LimitCharacters) GetFallbackUsageSnapshot()
    {
        lock (stateLock)
        {
            EnsureCurrentMonthLocked(utcNow());
            return (usageMonth, fallbackUsedCharacters, settings.FallbackMonthlyCharacterLimit);
        }
    }

    private void EnsureCurrentMonthLocked(DateTimeOffset now)
    {
        var current = FormatMonth(now);
        if (!string.Equals(usageMonth, current, StringComparison.Ordinal))
        {
            usageMonth = current;
            fallbackUsedCharacters = 0;
        }
    }

    private void LoadUsageFromDisk()
    {
        if (usageFilePath is null || !File.Exists(usageFilePath)) return;
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(usageFilePath, Encoding.UTF8));
            var root = doc.RootElement;
            if (root.TryGetProperty("Month", out var monthProp)
                && monthProp.ValueKind == JsonValueKind.String
                && string.Equals(monthProp.GetString(), usageMonth, StringComparison.Ordinal)
                && root.TryGetProperty("UsedCharacters", out var usedProp)
                && usedProp.TryGetInt64(out var used)
                && used > 0)
            {
                fallbackUsedCharacters = used;
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            logger.LogWarning(ex, "Could not load Azure Speech fallback usage file; starting monthly counter at zero.");
        }
    }

    private void SaveUsageToDiskLocked(DateTimeOffset now, long limit)
    {
        if (usageFilePath is null) return;
        try
        {
            var directory = Path.GetDirectoryName(usageFilePath);
            if (!string.IsNullOrEmpty(directory))
            {
                Directory.CreateDirectory(directory);
            }
            var payload = JsonSerializer.Serialize(new
            {
                Month = usageMonth,
                UsedCharacters = fallbackUsedCharacters,
                LimitCharacters = limit,
                UpdatedAt = now,
            });
            var temporaryPath = usageFilePath + ".tmp";
            File.WriteAllText(temporaryPath, payload, new UTF8Encoding(false));
            File.Move(temporaryPath, usageFilePath, overwrite: true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            logger.LogWarning(ex, "Could not persist Azure Speech fallback usage.");
        }
    }

    private static string FormatMonth(DateTimeOffset timestamp)
        => timestamp.UtcDateTime.ToString("yyyy-MM", CultureInfo.InvariantCulture);

    private AzureSpeechCredential CreatePrimaryCredential()
        => new(settings.Key, settings.Region, false);

    private AzureSpeechCredential CreateFallbackCredential()
        => new(settings.FallbackKey, settings.EffectiveFallbackRegion, true);

    private static TimeSpan ResolveCooldown(HttpResponseMessage response, DateTimeOffset now)
    {
        var raw = DefaultQuotaCooldown;
        if (response.Headers.RetryAfter is { } retryAfter)
        {
            if (retryAfter.Delta is { } delta)
            {
                raw = delta;
            }
            else if (retryAfter.Date is { } date)
            {
                raw = date - now;
            }
        }

        if (raw < MinimumQuotaCooldown) return MinimumQuotaCooldown;
        if (raw > MaximumQuotaCooldown) return MaximumQuotaCooldown;
        return raw;
    }
}
