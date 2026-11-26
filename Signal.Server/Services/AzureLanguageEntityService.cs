using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace Signal.Server.Services;

public sealed record RecognizedEntity(
    string Text,
    string Category,
    string? Subcategory,
    double ConfidenceScore,
    string? WikipediaUrl = null,
    string? CanonicalName = null
);

public sealed record LinkedEntityInfo(
    string CanonicalName,
    string WikipediaUrl,
    string[] Matches,
    double ConfidenceScore
);

public sealed record ArticleEntitiesResult(
    bool Available,
    string Reason,
    RecognizedEntity[] Entities
);

public sealed class AzureLanguageEntityService(
    IOptions<AzureLanguageOptions> options,
    IHttpClientFactory clients,
    IMemoryCache cache)
{
    public const string HttpClientName = "AzureLanguageEntities";
    private static readonly HashSet<string> DesiredCategories = new(StringComparer.OrdinalIgnoreCase)
    {
        "Person", "Organization", "Location", "Product", "Event", "Skill"
    };

    public bool Enabled => options.Value.Enabled;

    public async Task<ArticleEntitiesResult> ExtractEntitiesAsync(string text, CancellationToken token)
    {
        if (!Enabled)
            return new(false, "Azure AI Language has not been configured yet.", []);

        var cleanText = (text ?? "").Trim();
        if (cleanText.Length < 30)
            return new(false, "Not enough text to extract entities.", []);

        if (cleanText.Length > 4_000)
            cleanText = cleanText[..4_000];

        var endpoint = options.Value.Validate();
        var cacheKey = "azure-ner-v2:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(endpoint + "\n" + cleanText)));

        if (cache.TryGetValue(cacheKey, out ArticleEntitiesResult? ready) && ready is not null)
            return ready;

        try
        {
            var client = clients.CreateClient(HttpClientName);
            var isChinese = cleanText.Count(c => c is >= '\u4e00' and <= '\u9fff') > cleanText.Length / 5;
            var lang = isChinese ? "zh-hans" : "en";

            var nerTask = SendLanguageTaskAsync(client, endpoint, "EntityRecognition", lang, cleanText, token);
            var linkingTask = TrySendEntityLinkingAsync(client, endpoint, lang, cleanText, token);
            await Task.WhenAll(nerTask, linkingTask);

            using var response = await nerTask;
            if (!response.IsSuccessStatusCode)
            {
                return new(false, $"Azure AI Language returned status {(int)response.StatusCode}.", []);
            }

            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync(token));
            var entities = Parse(json.RootElement);
            var linked = await linkingTask;
            if (linked.Length > 0)
            {
                entities = MergeLinkedEntities(entities, linked);
            }

            var result = new ArticleEntitiesResult(true, "", entities);
            cache.Set(cacheKey, result, TimeSpan.FromHours(24));
            return result;
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or TaskCanceledException)
        {
            return new(false, "Azure entity recognition is temporarily unavailable.", []);
        }
    }

    private Task<HttpResponseMessage> SendLanguageTaskAsync(
        HttpClient client,
        Uri endpoint,
        string kind,
        string language,
        string cleanText,
        CancellationToken token)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, new Uri(endpoint, "language/:analyze-text?api-version=2023-04-01"));
        request.Headers.Add("Ocp-Apim-Subscription-Key", options.Value.Key);
        request.Headers.Accept.ParseAdd("application/json");
        request.Content = JsonContent.Create(new
        {
            kind,
            parameters = new
            {
                modelVersion = "latest",
                loggingOptOut = true
            },
            analysisInput = new
            {
                documents = new[]
                {
                    new
                    {
                        id = "1",
                        language,
                        text = cleanText
                    }
                }
            }
        });
        return client.SendAsync(request, token);
    }

    private async Task<LinkedEntityInfo[]> TrySendEntityLinkingAsync(
        HttpClient client,
        Uri endpoint,
        string language,
        string cleanText,
        CancellationToken token)
    {
        try
        {
            using var response = await SendLanguageTaskAsync(client, endpoint, "EntityLinking", language, cleanText, token);
            if (!response.IsSuccessStatusCode) return [];
            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync(token));
            return ParseLinkedEntities(json.RootElement);
        }
        catch
        {
            return [];
        }
    }

    public static LinkedEntityInfo[] ParseLinkedEntities(JsonElement root)
    {
        var list = new List<LinkedEntityInfo>();
        if (!root.TryGetProperty("results", out var results) ||
            !results.TryGetProperty("documents", out var docs) ||
            docs.ValueKind != JsonValueKind.Array)
            return [];

        foreach (var doc in docs.EnumerateArray())
        {
            if (!doc.TryGetProperty("entities", out var entities) || entities.ValueKind != JsonValueKind.Array)
                continue;

            foreach (var entity in entities.EnumerateArray())
            {
                var name = entity.TryGetProperty("name", out var nProp) ? nProp.GetString()?.Trim() ?? "" : "";
                var url = entity.TryGetProperty("url", out var uProp) ? uProp.GetString()?.Trim() ?? "" : "";
                if (name.Length == 0 || !IsSafeWikipediaUrl(url)) continue;

                var matches = new List<string>();
                double bestConfidence = 0.0;
                if (entity.TryGetProperty("matches", out var matchesProp) && matchesProp.ValueKind == JsonValueKind.Array)
                {
                    foreach (var match in matchesProp.EnumerateArray())
                    {
                        var text = match.TryGetProperty("text", out var mt) ? mt.GetString()?.Trim() ?? "" : "";
                        var score = match.TryGetProperty("confidenceScore", out var cs) && cs.TryGetDouble(out var d) ? d : 0.0;
                        if (text.Length > 0 && !matches.Contains(text, StringComparer.OrdinalIgnoreCase))
                            matches.Add(text);
                        if (score > bestConfidence)
                            bestConfidence = score;
                    }
                }

                if (bestConfidence >= 0.25 || matches.Count > 0)
                {
                    list.Add(new LinkedEntityInfo(name, url, matches.ToArray(), bestConfidence));
                }
            }
        }

        return list.ToArray();
    }

    public static RecognizedEntity[] MergeLinkedEntities(
        RecognizedEntity[] entities,
        LinkedEntityInfo[] linked)
    {
        if (entities.Length == 0 || linked.Length == 0) return entities;

        return entities.Select(entity =>
        {
            LinkedEntityInfo? match = null;
            foreach (var candidate in linked)
            {
                if (candidate.CanonicalName.Equals(entity.Text, StringComparison.OrdinalIgnoreCase)
                    || candidate.Matches.Any(m => m.Equals(entity.Text, StringComparison.OrdinalIgnoreCase)))
                {
                    if (match is null || candidate.ConfidenceScore > match.ConfidenceScore)
                        match = candidate;
                }
            }

            return match is null
                ? entity
                : entity with { WikipediaUrl = match.WikipediaUrl, CanonicalName = match.CanonicalName };
        }).ToArray();
    }

    private static bool IsSafeWikipediaUrl(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri)) return false;
        return uri.Scheme == Uri.UriSchemeHttps
            && uri.IsDefaultPort
            && uri.UserInfo.Length == 0
            && (uri.Host.Equals("wikipedia.org", StringComparison.OrdinalIgnoreCase)
                || uri.Host.EndsWith(".wikipedia.org", StringComparison.OrdinalIgnoreCase));
    }

    public static RecognizedEntity[] Parse(JsonElement root)
    {
        var list = new List<RecognizedEntity>();
        if (!root.TryGetProperty("results", out var results) ||
            !results.TryGetProperty("documents", out var docs) ||
            docs.ValueKind != JsonValueKind.Array)
            return [];

        foreach (var doc in docs.EnumerateArray())
        {
            if (!doc.TryGetProperty("entities", out var entities) || entities.ValueKind != JsonValueKind.Array)
                continue;

            foreach (var entity in entities.EnumerateArray())
            {
                try
                {
                    var text = entity.GetProperty("text").GetString()?.Trim() ?? "";
                    var category = entity.GetProperty("category").GetString()?.Trim() ?? "";
                    var confidence = entity.GetProperty("confidenceScore").GetDouble();
                    string? subcategory = entity.TryGetProperty("subcategory", out var subProp) && subProp.ValueKind == JsonValueKind.String
                        ? subProp.GetString()?.Trim()
                        : null;

                    if (text.Length is < 2 or > 100 || confidence < 0.65)
                        continue;

                    if (!DesiredCategories.Contains(category))
                        continue;

                    list.Add(new RecognizedEntity(text, category, subcategory, confidence));
                }
                catch (Exception ex) when (ex is KeyNotFoundException or InvalidOperationException or FormatException)
                {
                    // Skip malformed entity
                }
            }
        }

        // Deduplicate entities case-insensitively, keeping the entry with the highest confidence
        var unique = list
            .GroupBy(e => e.Text, StringComparer.OrdinalIgnoreCase)
            .Select(g => g.OrderByDescending(e => e.ConfidenceScore).First())
            .OrderByDescending(e => e.ConfidenceScore)
            .Take(12)
            .ToArray();

        return unique;
    }
}
