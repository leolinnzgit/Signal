using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Signal.Server.Services;

public sealed record ContentModerationResult(bool Allowed, string Reason, string FlaggedCategory = "");
public sealed record PromptShieldResult(bool Safe, bool UserPromptAttack, int[] FlaggedDocumentIndices, string Reason);
public sealed record ImageModerationResult(bool Allowed, string Reason, string FlaggedCategory = "");

public sealed class AzureContentSafetyService(
    IOptions<AzureContentSafetyOptions> options,
    IHttpClientFactory clients,
    ILogger<AzureContentSafetyService> logger)
{
    public const string HttpClientName = "AzureContentSafety";

    public bool Enabled => options.Value.Enabled;

    public async Task<ContentModerationResult> AnalyzeTextAsync(string text, CancellationToken token)
    {
        if (!Enabled || string.IsNullOrWhiteSpace(text))
            return new(true, "");

        try
        {
            var client = clients.CreateClient(HttpClientName);
            var endpoint = options.Value.Endpoint.Trim().TrimEnd('/');
            var url = $"{endpoint}/contentsafety/text:analyze?api-version=2023-10-01-preview";

            using var request = new HttpRequestMessage(HttpMethod.Post, url);
            request.Headers.Add("Ocp-Apim-Subscription-Key", options.Value.SubscriptionKey.Trim());
            request.Content = JsonContent.Create(new
            {
                text = text.Length > 1000 ? text[..1000] : text,
                categories = new[] { "Hate", "Sexual", "SelfHarm", "Violence" },
                outputType = "FourSeverityLevels"
            });

            using var response = await client.SendAsync(request, token);
            if (!response.IsSuccessStatusCode)
            {
                logger.LogWarning("Azure Content Safety returned status {StatusCode}.", (int)response.StatusCode);
                return new(true, "");
            }

            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync(token));
            var (allowed, category) = Evaluate(json.RootElement, options.Value.RejectionThreshold);
            return allowed
                ? new(true, "")
                : new(false, "Your comment could not be posted because it was flagged by content moderation.", category);
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or TaskCanceledException)
        {
            logger.LogWarning(ex, "Azure Content Safety request failed.");
            return new(true, "");
        }
    }

    public async Task<PromptShieldResult> ShieldPromptAsync(
        string? userPrompt,
        IReadOnlyList<string>? documents,
        CancellationToken token)
    {
        if (!Enabled)
            return new(true, false, [], "");

        var cleanPrompt = (userPrompt ?? "").Trim();
        if (cleanPrompt.Length > 4_000) cleanPrompt = cleanPrompt[..4_000];
        var cleanDocs = (documents ?? [])
            .Take(12)
            .Select(d =>
            {
                var trimmed = (d ?? "").Trim();
                return trimmed.Length > 2_000 ? trimmed[..2_000] : trimmed;
            })
            .ToArray();

        if (cleanPrompt.Length == 0 && cleanDocs.Length == 0)
            return new(true, false, [], "");

        try
        {
            var client = clients.CreateClient(HttpClientName);
            var endpoint = options.Value.Endpoint.Trim().TrimEnd('/');
            var url = $"{endpoint}/contentsafety/text:shieldPrompt?api-version=2024-09-01";

            using var request = new HttpRequestMessage(HttpMethod.Post, url);
            request.Headers.Add("Ocp-Apim-Subscription-Key", options.Value.SubscriptionKey.Trim());
            request.Content = JsonContent.Create(new
            {
                userPrompt = cleanPrompt,
                documents = cleanDocs
            });

            using var response = await client.SendAsync(request, token);
            if (!response.IsSuccessStatusCode)
            {
                logger.LogWarning("Azure Prompt Shields returned status {StatusCode}.", (int)response.StatusCode);
                return new(true, false, [], "");
            }

            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync(token));
            return ParsePromptShield(json.RootElement);
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or TaskCanceledException)
        {
            logger.LogWarning(ex, "Azure Prompt Shields request failed.");
            return new(true, false, [], "");
        }
    }

    public static PromptShieldResult ParsePromptShield(JsonElement root)
    {
        var userAttack = root.TryGetProperty("userPromptAnalysis", out var userObj)
            && userObj.ValueKind == JsonValueKind.Object
            && userObj.TryGetProperty("attackDetected", out var uaProp)
            && uaProp.ValueKind == JsonValueKind.True;

        var flaggedIndices = new List<int>();
        if (root.TryGetProperty("documentsAnalysis", out var docsArr) && docsArr.ValueKind == JsonValueKind.Array)
        {
            var index = 0;
            foreach (var docObj in docsArr.EnumerateArray())
            {
                if (docObj.ValueKind == JsonValueKind.Object
                    && docObj.TryGetProperty("attackDetected", out var daProp)
                    && daProp.ValueKind == JsonValueKind.True)
                {
                    flaggedIndices.Add(index);
                }
                index++;
            }
        }

        if (userAttack)
        {
            return new(false, true, flaggedIndices.ToArray(), "Your prompt was blocked by content safety filtering. Please rephrase your question.");
        }

        if (flaggedIndices.Count > 0)
        {
            return new(false, false, flaggedIndices.ToArray(), "Indirect prompt injection detected in retrieved content.");
        }

        return new(true, false, [], "");
    }

    public async Task<ImageModerationResult> AnalyzeImageAsync(byte[] imageBytes, CancellationToken token)
    {
        if (!Enabled || imageBytes is null || imageBytes.Length == 0)
            return new(true, "");

        try
        {
            var client = clients.CreateClient(HttpClientName);
            var endpoint = options.Value.Endpoint.Trim().TrimEnd('/');
            var url = $"{endpoint}/contentsafety/image:analyze?api-version=2024-09-01";

            using var request = new HttpRequestMessage(HttpMethod.Post, url);
            request.Headers.Add("Ocp-Apim-Subscription-Key", options.Value.SubscriptionKey.Trim());
            request.Content = JsonContent.Create(new
            {
                image = new { content = Convert.ToBase64String(imageBytes) }
            });

            using var response = await client.SendAsync(request, token);
            if (!response.IsSuccessStatusCode)
            {
                logger.LogWarning("Azure Image Content Safety returned status {StatusCode}.", (int)response.StatusCode);
                return new(true, "");
            }

            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync(token));
            var (allowed, category) = Evaluate(json.RootElement, options.Value.RejectionThreshold);
            return allowed
                ? new(true, "")
                : new(false, "This photo could not be saved because it was flagged by content moderation.", category);
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or TaskCanceledException)
        {
            logger.LogWarning(ex, "Azure Image Content Safety request failed.");
            return new(true, "");
        }
    }

    public static (bool Allowed, string FlaggedCategory) Evaluate(JsonElement root, int threshold)
    {
        if (!root.TryGetProperty("categoriesAnalysis", out var categories) || categories.ValueKind != JsonValueKind.Array)
            return (true, "");

        foreach (var item in categories.EnumerateArray())
        {
            var category = item.TryGetProperty("category", out var cProp) ? cProp.GetString() ?? "" : "";
            var severity = item.TryGetProperty("severity", out var sProp) && sProp.TryGetInt32(out var s) ? s : 0;
            if (severity >= threshold)
            {
                return (false, category);
            }
        }
        return (true, "");
    }
}
