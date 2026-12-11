using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Signal.Server.Controllers;
using Signal.Server.Services;

internal static class PaidApiBudgetChecks
{
    public static async Task RunAsync()
    {
        var directory = Directory.CreateTempSubdirectory("signal-paid-api-");
        try
        {
            var path = Path.Combine(directory.FullName, "usage.db");
            var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["PaidApiLimits:Foundry:RequestsPerDay"] = "1",
                ["PaidApiLimits:Foundry:MaxRequestBytes"] = "80",
                ["PaidApiLimits:SpeechSynthesis:RequestsPerDay"] = "0"
            }).Build();
            PaidApiBudget Open() => new(path, configuration, NullLogger<PaidApiBudget>.Instance);
            var first = Open();
            var second = Open();
            var morning = DateTimeOffset.Parse("2026-11-30T10:15:00Z");
            var limits = new PaidApiLimits(2, 4, 10, 20);
            var accepted = await Task.WhenAll(Enumerable.Range(0, 10).Select(i => Task.Run(() =>
                (i % 2 == 0 ? first : second).TryReserve(PaidApi.Language, 3, limits, out _, morning))));
            Check(accepted.Count(value => value) == 2, "Concurrent workers must share the burst allowance.");
            Check(!Open().TryReserve(PaidApi.Language, 3, limits, out var delay, morning.AddSeconds(30)) && delay == 30,
                "A fresh worker must keep the same minute limit.");
            Check(second.TryReserve(PaidApi.Language, 3, limits, out _, morning.AddMinutes(1))
                && !first.TryReserve(PaidApi.Language, 3, limits, out delay, morning.AddMinutes(1))
                && delay == 49_440, "The daily volume limit must survive the minute rollover.");
            Check(first.TryReserve(PaidApi.Language, 3, limits, out _, morning.AddDays(1)),
                "Daily allowance resets at UTC midnight.");
            var singleCall = limits with { RequestsPerDay = 1 };
            Check(first.TryReserve(PaidApi.Maps, 0, singleCall, out _, morning)
                && !second.TryReserve(PaidApi.Maps, 0, singleCall, out _, morning.AddMinutes(2)),
                "Bodyless requests must count toward the daily request limit.");

            var upstream = new CountingProvider();
            using var client = new HttpClient(new PaidApiBudgetHandler(first, PaidApi.Foundry) { InnerHandler = upstream });
            using var oversized = await client.PostAsync("https://example.test", JsonContent.Create(new { text = new string('x', 200) }));
            Check(oversized.StatusCode == HttpStatusCode.RequestEntityTooLarge && upstream.Calls == 0,
                "Oversized JSON must be rejected before spending a request.");
            using var allowed = await client.PostAsync("https://example.test", JsonContent.Create(new { text = "small" }));
            using var limited = await client.PostAsync("https://example.test", JsonContent.Create(new { text = "next" }));
            Check(allowed.IsSuccessStatusCode && limited.StatusCode == HttpStatusCode.TooManyRequests
                && limited.Headers.RetryAfter is not null && upstream.Calls == 1,
                "A rejected call must never reach the provider and must include a retry delay.");

            var speech = new AzureSpeechSynthesizer(Options.Create(new AzureSpeechOptions
                { Provider = "Azure", Region = "eastus", Key = "valid-shaped-fake-test-key" }), first);
            try
            {
                await speech.SynthesizeAsync("<speak>Test</speak>", default);
                throw new InvalidOperationException("The Speech SDK bypassed the paid API budget.");
            }
            catch (HeadlineAudioUnavailableException error) when (error.Code == "quota") { }

            await CheckFreeTiersAsync(Path.Combine(directory.FullName, "free-usage.db"));

            Check(MapRenderingController.ValidAsset("map/tile") && MapRenderingController.ValidAsset("styling/styles/road")
                && MapRenderingController.ValidAsset("styling/sprites/night/sprite@2x.json")
                && MapRenderingController.ValidAsset("styling/sprites/night/sprite@2x.png")
                && MapRenderingController.ValidAsset("styling/glyphs/Segoe UI Regular/0-255.pbf")
                && MapRenderingController.ValidAsset("traffic/incident/tile/pbf")
                && !MapRenderingController.ValidAsset("map/tile/../geocode")
                && !MapRenderingController.ValidAsset("styling//styles") && !MapRenderingController.ValidAsset("/geocode"),
                "The map relay must only accept allowlisted rendering paths.");
            var mapProvider = new CountingProvider();
            var map = new MapRenderingController(mapProvider, Options.Create(new AzureMapsOptions
            {
                SubscriptionKey = "valid-shaped-map-test-key"
            })) { ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() } };
            map.Request.QueryString = new QueryString("?subscription-key=browser-placeholder&api-version=2.0");
            Check(await map.Get("styling/glyphs/Segoe UI Regular/0-255.pbf", default)
                is FileContentResult { ContentType: "application/octet-stream" }
                && mapProvider.LastUri?.AbsoluteUri == "https://atlas.microsoft.com/styling/glyphs/Segoe%20UI%20Regular/0-255.pbf?api-version=2.0"
                && mapProvider.MapKey == "valid-shaped-map-test-key",
                "The map relay must scope and escape the provider URL and supply the private key on the upstream request.");
            mapProvider.NextMediaType = "binary/octet-stream";
            map.Request.QueryString = new QueryString("?api-version=2.0");
            Check(await map.Get("styling/glyphs/Roboto-Regular/0-255.pbf", default) is FileContentResult { ContentType: "binary/octet-stream" },
                "The map relay must pass through Azure Maps font glyphs served as binary/octet-stream.");
            mapProvider.NextMediaType = "image/pbf";
            map.Request.QueryString = new QueryString("?api-version=2.1&tilesetId=microsoft.base&zoom=2&x=3&y=2");
            Check(await map.Get("map/tile", default) is FileContentResult { ContentType: "image/pbf" },
                "The map relay must pass through Azure Maps vector tiles served as image/pbf.");
            mapProvider.NextStatusCode = HttpStatusCode.NoContent;
            Check(await map.Get("map/tile", default) is NoContentResult,
                "The map relay must preserve 204 No Content responses for empty ocean and overlay tiles.");
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            directory.Delete(recursive: true);
        }
        Console.WriteLine("Paid API budgets, free-tier exemptions, payload limits, Speech SDK and map relay checks passed.");
    }

    private static async Task CheckFreeTiersAsync(string path)
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Speech:FreeTier"] = "true",
            ["AzureTranslator:FreeTier"] = "true",
            ["PaidApiLimits:Translator:RequestsPerDay"] = "0",
            ["PaidApiLimits:Translator:MaxRequestBytes"] = "80",
            ["PaidApiLimits:Vision:FreeTier"] = "true"
        }).Build();
        var budget = new PaidApiBudget(path, configuration, NullLogger<PaidApiBudget>.Instance);
        var exhausted = new PaidApiLimits(0, 0, 0, 80);
        foreach (var api in new[] { PaidApi.SpeechSynthesis, PaidApi.SpeechTranscription, PaidApi.Translator, PaidApi.Vision })
            Check(budget.TryReserve(api, 20, exhausted, out var retryAfter) && retryAfter == 0,
                $"Free-tier {api} must bypass the local request and volume caps.");
        Check(!budget.TryReserve(PaidApi.Foundry, 20, exhausted, out _),
            "An API without a verified free tier must still enforce its usage caps.");

        var upstream = new CountingProvider();
        using var client = new HttpClient(new PaidApiBudgetHandler(budget, PaidApi.Translator) { InnerHandler = upstream });
        using var allowed = await client.PostAsync("https://example.test", JsonContent.Create(new { text = "small" }));
        using var oversized = await client.PostAsync("https://example.test", JsonContent.Create(new { text = new string('x', 200) }));
        Check(allowed.IsSuccessStatusCode && oversized.StatusCode == HttpStatusCode.RequestEntityTooLarge && upstream.Calls == 1,
            "Free-tier traffic must reach the provider while retaining its request payload limit.");
        Check(!File.Exists(path), "Free-tier traffic must never open the paid usage database.");
    }

    private static void Check(bool result, string message)
    {
        if (!result) throw new InvalidOperationException(message);
    }

    private sealed class CountingProvider : HttpMessageHandler, IHttpClientFactory
    {
        public int Calls { get; private set; }
        public Uri? LastUri { get; private set; }
        public string? MapKey { get; private set; }
        public HttpStatusCode NextStatusCode { get; set; } = HttpStatusCode.OK;
        public string NextMediaType { get; set; } = "application/octet-stream";
        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Calls++;
            LastUri = request.RequestUri;
            MapKey = request.Headers.TryGetValues("subscription-key", out var values) ? values.Single() : null;
            var status = NextStatusCode;
            var mediaType = NextMediaType;
            NextStatusCode = HttpStatusCode.OK;
            NextMediaType = "application/octet-stream";
            if (status == HttpStatusCode.NoContent)
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NoContent));
            return Task.FromResult(new HttpResponseMessage(status) { Content = new ByteArrayContent([0]) {
                Headers = { ContentType = new(mediaType) }
            } });
        }
    }
}
