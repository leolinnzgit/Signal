using System.Net;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace Signal.Server.Services;

public sealed record AzureSpeechCredential(string Key, string Region, bool IsFallback);

public sealed class AzureSpeechCredentialProvider
{
    public const string HttpClientName = "AzureSpeechCredentials";
    internal static readonly TimeSpan DefaultQuotaCooldown = TimeSpan.FromMinutes(15);
    internal static readonly TimeSpan MinimumQuotaCooldown = TimeSpan.FromMinutes(1);
    internal static readonly TimeSpan MaximumQuotaCooldown = TimeSpan.FromHours(1);

    private static readonly HttpClient SharedHttpClient = new(new SocketsHttpHandler { AllowAutoRedirect = false })
    {
        Timeout = TimeSpan.FromSeconds(10),
    };

    private readonly AzureSpeechOptions settings;
    private readonly HttpClient httpClient;
    private readonly ILogger<AzureSpeechCredentialProvider> logger;
    private readonly Func<DateTimeOffset> utcNow;
    private readonly object stateLock = new();
    private readonly SemaphoreSlim probeLock = new(1, 1);
    private DateTimeOffset? primaryQuotaExceededUntil;

    [ActivatorUtilitiesConstructor]
    public AzureSpeechCredentialProvider(
        IOptions<AzureSpeechOptions> options,
        IHttpClientFactory httpClientFactory,
        ILogger<AzureSpeechCredentialProvider> logger)
        : this(options, httpClientFactory.CreateClient(HttpClientName), logger, null)
    {
    }

    internal AzureSpeechCredentialProvider(
        IOptions<AzureSpeechOptions> options,
        HttpClient? httpClient = null,
        ILogger<AzureSpeechCredentialProvider>? logger = null,
        Func<DateTimeOffset>? utcNow = null)
    {
        settings = options.Value;
        this.httpClient = httpClient ?? SharedHttpClient;
        this.logger = logger ?? NullLogger<AzureSpeechCredentialProvider>.Instance;
        this.utcNow = utcNow ?? (() => DateTimeOffset.UtcNow);
    }

    public AzureSpeechCredential GetActiveCredential()
    {
        settings.Validate();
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

        lock (stateLock)
        {
            if (primaryQuotaExceededUntil is { } cachedUntil && utcNow() < cachedUntil)
            {
                return CreateFallbackCredential();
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
                    return CreateFallbackCredential();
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
