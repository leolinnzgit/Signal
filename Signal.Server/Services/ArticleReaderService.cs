using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Caching.Memory;
using AngleSharp.Dom;
using AngleSharp.Html.Parser;
using Signal.Server.Data;

namespace Signal.Server.Services;

public sealed record ReaderArticle(
    string FinalUrl,
    string Byline,
    string SiteName,
    string PublishedAt,
    IReadOnlyList<string> Paragraphs);

public sealed record ArticleReaderResult(bool Available, string Reason, ReaderArticle? Article, bool Paywalled = false);

public sealed record ArticleLinkExtraction(
    string RequestedUrl,
    string FinalUrl,
    string Title,
    string Source,
    string Summary,
    string ImageUrl,
    DateTimeOffset? PublishedAt,
    string Byline,
    IReadOnlyList<string> Paragraphs,
    IReadOnlyList<string> Keywords,
    string Status,
    string Reason,
    bool Paywalled);

public sealed class ArticleReaderService(
    HttpClient httpClient,
    IMemoryCache cache,
    ILogger<ArticleReaderService> logger,
    IArticlePageRenderer? pageRenderer = null,
    IServiceScopeFactory? scopeFactory = null,
    AzureDocumentIntelligenceService? documentIntelligence = null)
{
    internal const string InsufficientTextReason = "Signal Reader could not find enough article text on this page.";
    internal const string GoogleNewsResolutionReason = "Google News did not provide the publisher link this time. Try again later, or open the original story.";
    internal const string PublisherBlockedReason = "This publisher blocked Signal Reader's request. Open the original article in your browser to read it.";
    internal const string BotProtectionReason = "This publisher's bot protection blocked Signal Reader. Open the original article in your browser to read it.";
    internal const string BrowserUserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    internal static void ApplyBrowserHeaders(HttpRequestMessage request)
    {
        request.Headers.Accept.ParseAdd("text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7");
        request.Headers.AcceptLanguage.ParseAdd("en-US,en;q=0.9");
        if (!request.Headers.UserAgent.Any())
        {
            request.Headers.UserAgent.ParseAdd(BrowserUserAgent);
        }
        request.Headers.TryAddWithoutValidation("Upgrade-Insecure-Requests", "1");
        request.Headers.TryAddWithoutValidation("sec-ch-ua", "\"Google Chrome\";v=\"131\", \"Chromium\";v=\"131\", \"Not_A Brand\";v=\"24\"");
        request.Headers.TryAddWithoutValidation("sec-ch-ua-mobile", "?0");
        request.Headers.TryAddWithoutValidation("sec-ch-ua-platform", "\"Windows\"");
        request.Headers.TryAddWithoutValidation("Sec-Fetch-Dest", "document");
        request.Headers.TryAddWithoutValidation("Sec-Fetch-Mode", "navigate");
        request.Headers.TryAddWithoutValidation("Sec-Fetch-Site", "none");
        request.Headers.TryAddWithoutValidation("Sec-Fetch-User", "?1");
    }

    private const int MaximumArticleBytes = 2_000_000;
    private const int MaximumParagraphs = 80;
    private const int MaximumTextLength = 30_000;
    private const int MaximumRedirects = 5;

    private static readonly Regex JsonLdBlock = new(
        @"<script\b[^>]*type\s*=\s*[""']application/ld\+json[""'][^>]*>([\s\S]*?)</script\s*>",
        RegexOptions.IgnoreCase | RegexOptions.Compiled,
        TimeSpan.FromSeconds(1));
    private static readonly Regex NextDataBlock = new(
        @"<script\b[^>]*id\s*=\s*[""']__NEXT_DATA__[""'][^>]*>([\s\S]*?)</script\s*>",
        RegexOptions.IgnoreCase | RegexOptions.Compiled,
        TimeSpan.FromSeconds(1));
    private static readonly Regex InitialStateBlock = new(
        @"(?:window\.__INITIAL_STATE__|window\.__PRELOADED_STATE__)\s*=\s*(\{[\s\S]*?\});",
        RegexOptions.Compiled,
        TimeSpan.FromSeconds(1));
    private static readonly Regex WhiteSpace = new(
        @"\s+",
        RegexOptions.Compiled,
        TimeSpan.FromSeconds(1));

    private static readonly string[] PaywallMarkers =
    [
        "subscribe to continue",
        "subscription required",
        "sign in to continue reading",
        "log in to continue reading",
        "register to continue reading",
        "this article is for subscribers",
        "exclusive to subscribers",
        "unlock this article",
        "data-paywall",
        "class=\"paywall",
        "class='paywall",
    ];

    public async Task<ArticleReaderResult> ReadAsync(
        string value, CancellationToken cancellationToken, bool storeSearchText = true)
    {
        var initialUri = await ValidatePublicArticleUriAsync(value, cancellationToken);
        var cacheKey = $"article-reader:{initialUri.AbsoluteUri}";
        if (cache.TryGetValue(cacheKey, out ArticleReaderResult? cached) && cached is not null)
        {
            if (storeSearchText) await StoreSearchTextAsync(value, cached, cancellationToken);
            return cached;
        }

        var result = await FetchAndExtractAsync(initialUri, cancellationToken);
        cache.Set(
            cacheKey,
            result,
            result.Available ? TimeSpan.FromMinutes(30) : TimeSpan.FromMinutes(5));
        if (storeSearchText) await StoreSearchTextAsync(value, result, cancellationToken);
        return result;
    }

    public async Task<ArticleLinkExtraction> ExtractArticleLinkAsync(
        string value,
        CancellationToken cancellationToken)
    {
        var initialUri = await ValidatePublicArticleUriAsync(value, cancellationToken);
        var currentUri = cache.TryGetValue($"article-url:{initialUri.AbsoluteUri}", out string? resolvedUrl)
            && !string.IsNullOrWhiteSpace(resolvedUrl)
            ? await ValidatePublicArticleUriAsync(resolvedUrl, cancellationToken)
            : initialUri;

        ArticleLinkExtraction Blocked(Uri uri, string reason, bool paywalled = false) => new(
            initialUri.AbsoluteUri,
            uri.AbsoluteUri,
            GetCachedPublicHeadline(uri.AbsoluteUri) ?? GetCachedPublicHeadline(initialUri.AbsoluteUri) ?? "",
            FriendlyHostName(uri),
            "",
            "",
            null,
            "",
            [],
            [],
            "blocked",
            reason,
            paywalled);

        try
        {
            for (var redirectCount = 0; redirectCount <= MaximumRedirects; redirectCount++)
            {
                using var request = new HttpRequestMessage(HttpMethod.Get, currentUri);
                ApplyBrowserHeaders(request);
                using var response = await httpClient.SendAsync(
                    request,
                    HttpCompletionOption.ResponseHeadersRead,
                    cancellationToken);

                if (IsRedirect(response.StatusCode))
                {
                    if (redirectCount == MaximumRedirects || response.Headers.Location is null)
                        return Blocked(currentUri, "The publisher redirected this story too many times.");

                    var redirectUri = response.Headers.Location.IsAbsoluteUri
                        ? response.Headers.Location
                        : new Uri(currentUri, response.Headers.Location);
                    currentUri = await ValidatePublicArticleUriAsync(redirectUri.AbsoluteUri, cancellationToken);
                    continue;
                }

                if (response.Headers.TryGetValues("cf-mitigated", out var mitigations)
                    && mitigations.Any(headerValue => headerValue.Equals("challenge", StringComparison.OrdinalIgnoreCase)))
                    return Blocked(currentUri, BotProtectionReason);

                if (response.StatusCode == HttpStatusCode.Forbidden)
                    return Blocked(currentUri, PublisherBlockedReason);

                if (response.StatusCode is HttpStatusCode.PaymentRequired or HttpStatusCode.Unauthorized)
                    return Blocked(currentUri, "This publisher requires a subscription or direct access.", paywalled: true);

                if (!response.IsSuccessStatusCode)
                    return Blocked(currentUri, "The publisher did not make this article available to Signal.");

                var mediaType = response.Content.Headers.ContentType?.MediaType ?? "";
                var looksLikePdf = mediaType.Contains("pdf", StringComparison.OrdinalIgnoreCase)
                    || ((mediaType.Length == 0 || mediaType.Equals("application/octet-stream", StringComparison.OrdinalIgnoreCase))
                        && currentUri.AbsolutePath.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase));
                if (looksLikePdf)
                {
                    if (documentIntelligence is null || !documentIntelligence.Enabled)
                        return Blocked(currentUri, "This link is a PDF document. Configure Azure AI Document Intelligence to extract PDFs automatically, or enter the details below.");

                    if (response.Content.Headers.ContentLength > AzureDocumentIntelligenceService.MaximumPdfBytes)
                        return Blocked(currentUri, "This PDF exceeds the 4 MB reader limit.");

                    var pdfBytes = await ReadLimitedBytesAsync(response.Content, AzureDocumentIntelligenceService.MaximumPdfBytes, cancellationToken);
                    if (!AzureDocumentIntelligenceService.IsPdfHeader(pdfBytes))
                        return Blocked(currentUri, "This link did not return a valid PDF document.");

                    var pdfResult = await documentIntelligence.ExtractPdfAsync(currentUri, pdfBytes, cancellationToken);
                    if (pdfResult is { Available: true, Article.Paragraphs.Count: > 0 })
                    {
                        cache.Set($"article-reader:{initialUri.AbsoluteUri}", pdfResult, TimeSpan.FromMinutes(30));
                        var pdfFileTitle = Path.GetFileNameWithoutExtension(currentUri.AbsolutePath.Split('/').LastOrDefault() ?? "")
                            .Replace('-', ' ').Replace('_', ' ').Trim();
                        var pdfSummary = BuildParagraphSummary(pdfResult.Article.Paragraphs);
                        return new ArticleLinkExtraction(
                            initialUri.AbsoluteUri,
                            pdfResult.Article.FinalUrl,
                            pdfFileTitle.Length > 0 ? pdfFileTitle : FriendlyHostName(currentUri),
                            FirstNonEmpty(pdfResult.Article.SiteName, FriendlyHostName(currentUri)),
                            pdfSummary,
                            "",
                            ParseArticleDate(pdfResult.Article.PublishedAt),
                            pdfResult.Article.Byline,
                            pdfResult.Article.Paragraphs,
                            [],
                            "extracted",
                            "",
                            false);
                    }
                    return Blocked(currentUri, pdfResult.Reason);
                }

                if (!mediaType.Contains("html", StringComparison.OrdinalIgnoreCase))
                    return Blocked(currentUri, "This link is not a readable web article.");

                if (response.Content.Headers.ContentLength > MaximumArticleBytes)
                    return Blocked(currentUri, "This article is too large for Signal Reader.");

                var html = await ReadLimitedHtmlAsync(response.Content, cancellationToken);
                if (GoogleNewsArticleUrl.IsRedirectPage(currentUri))
                {
                    var publisherUri = await ResolveGoogleNewsAsync(currentUri, html, cancellationToken);
                    if (publisherUri is null)
                        return Blocked(currentUri, GoogleNewsResolutionReason);
                    cache.Set($"article-url:{initialUri.AbsoluteUri}", publisherUri.AbsoluteUri, TimeSpan.FromHours(6));
                    currentUri = publisherUri;
                    continue;
                }

                var readerResult = ExtractArticle(html, currentUri);
                var effectiveHtml = html;
                var effectiveUri = currentUri;

                if (!readerResult.Available && readerResult.Reason == InsufficientTextReason
                    && StuffArticleApiUri(currentUri) is { } stuffApiUri)
                {
                    var stuffArticle = await ReadStuffArticleAsync(currentUri, stuffApiUri, cancellationToken);
                    if (stuffArticle is not null) readerResult = stuffArticle;
                }
                if (!readerResult.Available && readerResult.Reason == InsufficientTextReason && pageRenderer is not null)
                {
                    var rendered = await pageRenderer.RenderAsync(currentUri, html, cancellationToken);
                    if (rendered is not null)
                    {
                        effectiveHtml = rendered.Html;
                        effectiveUri = rendered.Url;
                        readerResult = ExtractArticle(rendered.Html, rendered.Url);
                    }
                }

                if (readerResult.Available)
                {
                    cache.Set($"article-reader:{initialUri.AbsoluteUri}", readerResult, TimeSpan.FromMinutes(30));
                }
                else
                {
                    CachePublicHeadline(initialUri, effectiveUri, effectiveHtml);
                }

                return ExtractLinkMetadata(initialUri, effectiveUri, effectiveHtml, readerResult);
            }

            return Blocked(currentUri, "The publisher did not make this article available to Signal.");
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception exception) when (exception is HttpRequestException or InvalidOperationException or OperationCanceledException)
        {
            logger.LogDebug(exception, "Link extraction fell back to manual metadata for {ArticleUrl}.", currentUri);
            return Blocked(currentUri, "Could not reach this publisher automatically. You can still enter the headline and add it to a topic.");
        }
    }

    public string? GetCachedResolvedUrl(string value)
    {
        if (Uri.TryCreate(value, UriKind.Absolute, out var uri)
            && cache.TryGetValue($"article-url:{uri.AbsoluteUri}", out string? resolved)
            && !string.IsNullOrWhiteSpace(resolved))
        {
            return resolved;
        }
        return null;
    }

    public string? GetCachedPublicHeadline(string value)
    {
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri)) return null;
        if (cache.TryGetValue($"article-headline:{uri.AbsoluteUri}", out string? headline)
            && !string.IsNullOrWhiteSpace(headline))
        {
            return headline;
        }
        var resolved = GetCachedResolvedUrl(uri.AbsoluteUri);
        if (resolved is not null
            && cache.TryGetValue($"article-headline:{resolved}", out headline)
            && !string.IsNullOrWhiteSpace(headline))
        {
            return headline;
        }
        return null;
    }

    private async Task StoreSearchTextAsync(string url, ArticleReaderResult result, CancellationToken token)
    {
        if (scopeFactory is null || !result.Available) return;
        try
        {
            await using var scope = scopeFactory.CreateAsyncScope();
            await ArticleHistorySearch.StoreReaderTextAsync(
                scope.ServiceProvider.GetRequiredService<SignalDbContext>(), url, result, token);
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
        catch (Exception exception) { logger.LogWarning(exception, "Could not save article text for search."); }
    }

    public async Task<string> ResolveUrlAsync(string value, CancellationToken cancellationToken)
    {
        var initialUri = await ValidatePublicArticleUriAsync(value, cancellationToken);
        var cacheKey = $"article-url:{initialUri.AbsoluteUri}";
        if (cache.TryGetValue(cacheKey, out string? cached) && !string.IsNullOrWhiteSpace(cached))
            return cached;

        var currentUri = initialUri;
        for (var redirectCount = 0; redirectCount <= MaximumRedirects; redirectCount++)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, currentUri);
            ApplyBrowserHeaders(request);
            using var response = await httpClient.SendAsync(
                request,
                HttpCompletionOption.ResponseHeadersRead,
                cancellationToken);

            if (!IsRedirect(response.StatusCode))
            {
                if (GoogleNewsArticleUrl.IsRedirectPage(currentUri))
                {
                    if (!response.IsSuccessStatusCode) return initialUri.AbsoluteUri;
                    var html = await ReadLimitedHtmlAsync(response.Content, cancellationToken);
                    var publisherUri = await ResolveGoogleNewsAsync(currentUri, html, cancellationToken);
                    if (publisherUri is null) return initialUri.AbsoluteUri;
                    currentUri = publisherUri;
                    continue;
                }
                var resolvedUrl = currentUri.AbsoluteUri;
                cache.Set(cacheKey, resolvedUrl, TimeSpan.FromHours(6));
                return resolvedUrl;
            }

            if (redirectCount == MaximumRedirects || response.Headers.Location is null)
                throw new InvalidOperationException("The publisher redirected this story too many times.");

            var redirectUri = response.Headers.Location.IsAbsoluteUri
                ? response.Headers.Location
                : new Uri(currentUri, response.Headers.Location);
            currentUri = await ValidatePublicArticleUriAsync(redirectUri.AbsoluteUri, cancellationToken);
        }

        return initialUri.AbsoluteUri;
    }

    private async Task<ArticleReaderResult> FetchAndExtractAsync(
        Uri initialUri,
        CancellationToken cancellationToken)
    {
        var currentUri = cache.TryGetValue($"article-url:{initialUri.AbsoluteUri}", out string? resolvedUrl)
            && !string.IsNullOrWhiteSpace(resolvedUrl)
            ? await ValidatePublicArticleUriAsync(resolvedUrl, cancellationToken)
            : initialUri;
        for (var redirectCount = 0; redirectCount <= MaximumRedirects; redirectCount++)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, currentUri);
            // Some publishers return HTTP 406 without a general fallback, even
            // though they serve HTML. Keep HTML preferred and validate the response below.
            ApplyBrowserHeaders(request);
            using var response = await httpClient.SendAsync(
                request,
                HttpCompletionOption.ResponseHeadersRead,
                cancellationToken);

            if (IsRedirect(response.StatusCode))
            {
                if (redirectCount == MaximumRedirects || response.Headers.Location is null)
                    return Unavailable("The publisher redirected this story too many times.");

                var redirectUri = response.Headers.Location.IsAbsoluteUri
                    ? response.Headers.Location
                    : new Uri(currentUri, response.Headers.Location);
                currentUri = await ValidatePublicArticleUriAsync(redirectUri.AbsoluteUri, cancellationToken);
                continue;
            }

            if (response.Headers.TryGetValues("cf-mitigated", out var mitigations)
                && mitigations.Any(value => value.Equals("challenge", StringComparison.OrdinalIgnoreCase)))
                return Unavailable(BotProtectionReason);

            if (response.StatusCode == HttpStatusCode.Forbidden)
                return Unavailable(PublisherBlockedReason);

            if (response.StatusCode is HttpStatusCode.PaymentRequired or HttpStatusCode.Unauthorized)
            {
                return Unavailable("This publisher requires a subscription or direct access.", paywalled: true);
            }

            if (!response.IsSuccessStatusCode)
                return Unavailable("The publisher did not make this article available to Signal Reader.");

            var mediaType = response.Content.Headers.ContentType?.MediaType ?? "";
            var looksLikePdf = mediaType.Contains("pdf", StringComparison.OrdinalIgnoreCase)
                || ((mediaType.Length == 0 || mediaType.Equals("application/octet-stream", StringComparison.OrdinalIgnoreCase))
                    && currentUri.AbsolutePath.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase));
            if (looksLikePdf)
            {
                if (documentIntelligence is null || !documentIntelligence.Enabled)
                    return Unavailable("This link is a PDF document. Configure Azure AI Document Intelligence to read PDFs inside Signal, or open the original link.");

                if (response.Content.Headers.ContentLength > AzureDocumentIntelligenceService.MaximumPdfBytes)
                    return Unavailable("This PDF exceeds the 4 MB reader limit.");

                var pdfBytes = await ReadLimitedBytesAsync(response.Content, AzureDocumentIntelligenceService.MaximumPdfBytes, cancellationToken);
                if (!AzureDocumentIntelligenceService.IsPdfHeader(pdfBytes))
                    return Unavailable("This link did not return a valid PDF document.");

                return await documentIntelligence.ExtractPdfAsync(currentUri, pdfBytes, cancellationToken);
            }
            if (!mediaType.Contains("html", StringComparison.OrdinalIgnoreCase))
                return Unavailable("This link is not a readable web article.");

            if (response.Content.Headers.ContentLength > MaximumArticleBytes)
                return Unavailable("This article is too large for Signal Reader.");

            var html = await ReadLimitedHtmlAsync(response.Content, cancellationToken);
            if (GoogleNewsArticleUrl.IsRedirectPage(currentUri))
            {
                var publisherUri = await ResolveGoogleNewsAsync(currentUri, html, cancellationToken);
                if (publisherUri is null) return Unavailable(GoogleNewsResolutionReason);
                cache.Set($"article-url:{initialUri.AbsoluteUri}", publisherUri.AbsoluteUri, TimeSpan.FromHours(6));
                currentUri = publisherUri;
                continue;
            }
            var extracted = ExtractArticle(html, currentUri);
            if (!extracted.Available)
            {
                CachePublicHeadline(initialUri, currentUri, html);
            }
            if (!extracted.Available && extracted.Reason == InsufficientTextReason
                && StuffArticleApiUri(currentUri) is { } stuffApiUri)
            {
                var stuffArticle = await ReadStuffArticleAsync(currentUri, stuffApiUri, cancellationToken);
                if (stuffArticle is not null) return stuffArticle;
            }
            if (!extracted.Available && extracted.Reason == InsufficientTextReason && pageRenderer is not null)
            {
                var rendered = await pageRenderer.RenderAsync(currentUri, html, cancellationToken);
                if (rendered is not null)
                    return ExtractArticle(rendered.Html, rendered.Url);
            }
            return extracted;
        }

        return Unavailable("The publisher did not make this article available to Signal Reader.");
    }

    internal static Uri? StuffArticleApiUri(Uri articleUri)
    {
        if (articleUri.Scheme != Uri.UriSchemeHttps
            || (!articleUri.IsDefaultPort && articleUri.Port != 443)
            || !string.IsNullOrEmpty(articleUri.UserInfo)
            || !(articleUri.Host.Equals("www.stuff.co.nz", StringComparison.OrdinalIgnoreCase)
                || articleUri.Host.Equals("stuff.co.nz", StringComparison.OrdinalIgnoreCase)))
            return null;

        var segments = articleUri.AbsolutePath.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length == 0 || segments[0] is "api" or "rss" or "assets" or "media") return null;
        var ids = segments.Where(segment => segment.Length is >= 6 and <= 12
            && segment.All(character => character is >= '0' and <= '9')).ToArray();
        return ids.Length == 1
            ? new Uri($"https://www.stuff.co.nz/api/v1.0/stuff/story/{ids[0]}")
            : null;
    }

    private async Task<ArticleReaderResult?> ReadStuffArticleAsync(
        Uri articleUri, Uri apiUri, CancellationToken cancellationToken)
    {
        try
        {
            // This is the public response used by Stuff's article page. It is only
            // used for explicitly open stories after the page itself has no text.
            apiUri = await ValidatePublicArticleUriAsync(apiUri.AbsoluteUri, cancellationToken);
            using var request = new HttpRequestMessage(HttpMethod.Get, apiUri);
            request.Headers.Accept.ParseAdd("application/json");
            using var response = await httpClient.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            if (!response.IsSuccessStatusCode
                || !(response.Content.Headers.ContentType?.MediaType?.Contains("json", StringComparison.OrdinalIgnoreCase) ?? false))
                return null;
            using var document = JsonDocument.Parse(await ReadLimitedHtmlAsync(response.Content, cancellationToken));
            var story = document.RootElement;
            if (story.ValueKind != JsonValueKind.Object
                || !story.TryGetProperty("id", out var id)
                || !string.Equals(id.ToString(), apiUri.Segments[^1], StringComparison.Ordinal)
                || !JsonString(story, "type").Equals("ARTICLE", StringComparison.OrdinalIgnoreCase))
                return null;

            var access = JsonString(story, "contentAccess");
            if (access.Length == 0) return null;
            if (!access.Equals("open", StringComparison.OrdinalIgnoreCase))
                return Unavailable("This story appears to require a subscription or publisher login.", paywalled: true);
            if (!story.TryGetProperty("content", out var content) || content.ValueKind != JsonValueKind.Object
                || !content.TryGetProperty("contentBody", out var body) || body.ValueKind != JsonValueKind.Object)
                return null;

            var metadata = JsonSerializer.Serialize(new Dictionary<string, object?>
            {
                ["@type"] = "NewsArticle",
                ["articleBody"] = JsonString(body, "body"),
                ["author"] = story.TryGetProperty("author", out var author) ? author.Clone() : null,
                ["publisher"] = new { name = FirstNonEmpty(JsonString(story, "mainPublicationName"), "Stuff") },
                ["datePublished"] = JsonString(story, "publishedDate"),
            });
            var extracted = ExtractArticle($"<script type='application/ld+json'>{metadata}</script>", articleUri);
            return extracted.Available ? extracted : null;
        }
        catch (Exception exception) when (exception is HttpRequestException or JsonException or InvalidOperationException
            || exception is OperationCanceledException && !cancellationToken.IsCancellationRequested)
        {
            logger.LogDebug(exception, "Could not read Stuff's public article response for {ArticleUrl}.", articleUri);
            return null;
        }
    }

    private async Task<Uri?> ResolveGoogleNewsAsync(Uri uri, string html, CancellationToken token)
    {
        try
        {
            return await GoogleNewsArticleUrl.ResolveAsync(httpClient, uri, html, token);
        }
        catch (Exception exception) when (exception is HttpRequestException or InvalidOperationException
            || exception is OperationCanceledException && !token.IsCancellationRequested)
        {
            logger.LogDebug(exception, "Could not resolve Google News article {ArticleUrl}.", uri);
            return null;
        }
    }

    internal ArticleReaderResult ExtractArticle(string html, Uri finalUri)
    {
        try
        {
            // Verification pages can contain enough prose to pass readability.
            // Identify the page itself, rather than mentions of Cloudflare in news.
            var title = new HtmlParser().ParseDocument(html).Title?.Trim() ?? "";
            if (title.Equals("Attention Required! | Cloudflare", StringComparison.OrdinalIgnoreCase)
                || (title.Equals("Just a moment...", StringComparison.OrdinalIgnoreCase)
                    && html.Contains("/cdn-cgi/challenge-platform/", StringComparison.OrdinalIgnoreCase)))
                return Unavailable(BotProtectionReason);

            var structured = ExtractStructuredArticle(html);
            // Paid metadata is authoritative even if hidden text is present in the HTML.
            if (structured.IsPaywalled)
                return Unavailable("This story appears to require a subscription or publisher login.", paywalled: true);

            var readable = ExtractReadableArticle(html, finalUri);
            var paragraphs = structured.Paragraphs.Sum(paragraph => paragraph.Length)
                > readable.Paragraphs.Sum(paragraph => paragraph.Length)
                ? structured.Paragraphs
                : readable.Paragraphs;

            var (document, cleanedHtml) = CleanDocument(html);

            if (paragraphs.Sum(paragraph => paragraph.Length) < 300)
            {
                var fallback = ExtractParagraphs(document);
                if (fallback.Sum(paragraph => paragraph.Length) > paragraphs.Sum(paragraph => paragraph.Length))
                    paragraphs = fallback;
            }

            if (paragraphs.Sum(paragraph => paragraph.Length) < 300)
            {
                var hydration = ExtractHydrationArticle(html);
                if (hydration.Paragraphs.Sum(p => p.Length) > paragraphs.Sum(p => p.Length))
                {
                    paragraphs = hydration.Paragraphs;
                    structured.Byline = FirstNonEmpty(structured.Byline, hydration.Byline);
                    structured.SiteName = FirstNonEmpty(structured.SiteName, hydration.SiteName);
                    structured.PublishedAt = FirstNonEmpty(structured.PublishedAt, hydration.PublishedAt);
                }
            }

            var textLength = paragraphs.Sum(paragraph => paragraph.Length);
            var paywallDetected = structured.IsPaywalled
                || PaywallMarkers.Any(marker => cleanedHtml.Contains(marker, StringComparison.OrdinalIgnoreCase));

            if (structured.IsPaywalled || (paywallDetected && textLength < 1_200))
                return Unavailable("This story appears to require a subscription or publisher login.", paywalled: true);

            if (paragraphs.Count == 0 || textLength < 300)
                return Unavailable(InsufficientTextReason);

            return new ArticleReaderResult(
                true,
                "",
                new ReaderArticle(
                    finalUri.AbsoluteUri,
                    FirstNonEmpty(structured.Byline, readable.Byline),
                    FirstNonEmpty(structured.SiteName, readable.SiteName),
                    FirstNonEmpty(structured.PublishedAt, readable.PublishedAt),
                    paragraphs));
        }
        catch (Exception exception) when (exception is JsonException or RegexMatchTimeoutException)
        {
            logger.LogDebug(exception, "Could not extract reader content from {ArticleUrl}.", finalUri);
            return Unavailable("The publisher blocked extraction or used an unsupported article format.");
        }
    }

    private static StructuredArticle ExtractStructuredArticle(string html)
    {
        var best = new StructuredArticle();
        foreach (Match match in JsonLdBlock.Matches(html))
        {
            var json = match.Groups[1].Value.Trim();
            if (string.IsNullOrWhiteSpace(json)) continue;

            try
            {
                using var document = JsonDocument.Parse(json);
                VisitJson(document.RootElement, candidate =>
                {
                    if (!IsArticle(candidate)) return;
                    best.Byline = FirstNonEmpty(best.Byline, ReadAuthor(candidate));
                    best.SiteName = FirstNonEmpty(best.SiteName, ReadPublisher(candidate));
                    best.PublishedAt = FirstNonEmpty(best.PublishedAt, JsonString(candidate, "datePublished"));
                    var body = ReadArticleBody(candidate);
                    var paragraphs = SplitStructuredBody(body);
                    if (paragraphs.Sum(paragraph => paragraph.Length)
                        > best.Paragraphs.Sum(paragraph => paragraph.Length))
                    {
                        best.Paragraphs = paragraphs;
                        best.Byline = ReadAuthor(candidate);
                        best.SiteName = ReadPublisher(candidate);
                        best.PublishedAt = JsonString(candidate, "datePublished");
                    }

                    if (candidate.TryGetProperty("isAccessibleForFree", out var accessible)
                        && ((accessible.ValueKind == JsonValueKind.False)
                            || (accessible.ValueKind == JsonValueKind.String
                                && bool.TryParse(accessible.GetString(), out var isFree)
                                && !isFree)))
                    {
                        best.IsPaywalled = true;
                    }
                });
            }
            catch (JsonException)
            {
                // Invalid publisher metadata should not prevent HTML paragraph extraction.
            }
        }
        return best;
    }

    private StructuredArticle ExtractReadableArticle(string html, Uri uri)
    {
        try
        {
            // Supplying HTML prevents SmartReader from fetching URLs itself.
            var reader = new SmartReader.Reader(uri.AbsoluteUri, html)
            {
                CharThreshold = 300,
                MaxElemsToParse = 50_000,
            };
            var article = reader.GetArticle();
            return new StructuredArticle
            {
                Paragraphs = SplitStructuredBody(article.TextContent ?? ""),
                Byline = article.Byline ?? article.Author ?? "",
                SiteName = article.SiteName ?? "",
                PublishedAt = article.PublicationDate?.ToString("o") ?? "",
            };
        }
        catch (Exception exception)
        {
            logger.LogDebug(exception, "Readability could not parse {ArticleUrl}; trying HTML paragraphs.", uri);
            return new StructuredArticle();
        }
    }

    private static string ReadArticleBody(JsonElement element)
    {
        if (element.TryGetProperty("articleBody", out var body))
        {
            if (body.ValueKind == JsonValueKind.String)
                return body.GetString()?.Trim() ?? "";
            if (body.ValueKind == JsonValueKind.Array)
            {
                var items = body.EnumerateArray()
                    .Where(item => item.ValueKind == JsonValueKind.String)
                    .Select(item => item.GetString()?.Trim())
                    .Where(item => !string.IsNullOrWhiteSpace(item));
                return string.Join("\n\n", items);
            }
        }
        if (element.TryGetProperty("text", out var text) && text.ValueKind == JsonValueKind.String)
        {
            return text.GetString()?.Trim() ?? "";
        }
        return "";
    }

    private static StructuredArticle ExtractHydrationArticle(string html)
    {
        var result = new StructuredArticle();
        var match = NextDataBlock.Match(html);
        var json = match.Success ? match.Groups[1].Value.Trim() : "";
        if (string.IsNullOrWhiteSpace(json))
        {
            var stateMatch = InitialStateBlock.Match(html);
            if (stateMatch.Success) json = stateMatch.Groups[1].Value.Trim();
        }
        if (string.IsNullOrWhiteSpace(json)) return result;

        try
        {
            using var document = JsonDocument.Parse(json);
            VisitJson(document.RootElement, candidate =>
            {
                if (string.IsNullOrWhiteSpace(result.Byline))
                    result.Byline = ReadAuthor(candidate);
                if (string.IsNullOrWhiteSpace(result.SiteName))
                    result.SiteName = ReadPublisher(candidate);
                if (string.IsNullOrWhiteSpace(result.PublishedAt))
                {
                    var date = JsonString(candidate, "datePublished");
                    if (string.IsNullOrWhiteSpace(date)) date = JsonString(candidate, "publishedAt");
                    if (string.IsNullOrWhiteSpace(date)) date = JsonString(candidate, "publishDate");
                    result.PublishedAt = date;
                }

                foreach (var propName in new[] { "articleBody", "storyBody", "contentBody", "fullText", "contentHtml", "bodyHtml" })
                {
                    if (candidate.TryGetProperty(propName, out var bodyProp) && bodyProp.ValueKind == JsonValueKind.String)
                    {
                        var body = bodyProp.GetString()?.Trim() ?? "";
                        if (body.Length >= 300)
                        {
                            var paragraphs = SplitStructuredBody(body);
                            if (paragraphs.Sum(p => p.Length) > result.Paragraphs.Sum(p => p.Length))
                                result.Paragraphs = paragraphs;
                        }
                    }
                }

                if (candidate.TryGetProperty("paragraphs", out var paragraphsProp) && paragraphsProp.ValueKind == JsonValueKind.Array)
                {
                    var items = paragraphsProp.EnumerateArray()
                        .Where(item => item.ValueKind == JsonValueKind.String)
                        .Select(item => item.GetString()?.Trim() ?? "")
                        .Where(item => !string.IsNullOrWhiteSpace(item))
                        .ToList();
                    if (items.Count > 0)
                    {
                        var paragraphs = LimitParagraphs(items);
                        if (paragraphs.Sum(p => p.Length) > result.Paragraphs.Sum(p => p.Length))
                            result.Paragraphs = paragraphs;
                    }
                }
            });
        }
        catch (JsonException) { }
        return result;
    }

    private static (IDocument Document, string CleanedHtml) CleanDocument(string html)
    {
        var document = new HtmlParser().ParseDocument(html);
        foreach (var unwanted in document.QuerySelectorAll("script, style, nav, header, footer, aside, form, button, svg, noscript, .advertisement, .ad-banner, .comments, #comments"))
            unwanted.Remove();
        return (document, document.Body?.InnerHtml ?? document.DocumentElement?.InnerHtml ?? "");
    }

    internal static List<string> ExtractParagraphs(string html)
    {
        var (document, _) = CleanDocument(html);
        return ExtractParagraphs(document);
    }

    private static List<string> ExtractParagraphs(IDocument document)
    {
        var containerSelectors = new[]
        {
            "article",
            "main",
            "[itemprop='articleBody']",
            ".article-body",
            ".story-body",
            ".entry-content",
            ".post-content",
            ".article__body",
            ".article-content",
            ".story-content",
            ".article__content",
        };

        var containers = document.QuerySelectorAll(string.Join(", ", containerSelectors)).ToList();
        if (containers.Count > 0)
        {
            var pCandidates = containers
                .Select(element => LimitParagraphs(element.QuerySelectorAll("p").Select(p => p.TextContent)))
                .OrderByDescending(paragraphs => paragraphs.Sum(paragraph => paragraph.Length))
                .ToList();
            var bestP = pCandidates.FirstOrDefault() ?? [];
            if (bestP.Sum(paragraph => paragraph.Length) >= 300)
                return bestP;

            var blockCandidates = containers
                .Select(element => ExtractContainerBlocks(element))
                .OrderByDescending(paragraphs => paragraphs.Sum(paragraph => paragraph.Length))
                .ToList();
            var bestBlock = blockCandidates.FirstOrDefault() ?? [];
            if (bestBlock.Sum(paragraph => paragraph.Length) >= 300)
                return bestBlock;
        }

        var documentParagraphs = LimitParagraphs(document.QuerySelectorAll("p").Select(p => p.TextContent));
        if (documentParagraphs.Sum(paragraph => paragraph.Length) >= 300)
            return documentParagraphs;

        var fallbackBlocks = LimitParagraphs(document.QuerySelectorAll(
            "div[class*='paragraph'], div[class*='text-block'], div[class*='story_body'], div[class*='article-text'], section[class*='paragraph']")
            .Select(element => element.TextContent));
        return fallbackBlocks.Sum(paragraph => paragraph.Length) > documentParagraphs.Sum(paragraph => paragraph.Length)
            ? fallbackBlocks
            : documentParagraphs;
    }

    private static List<string> ExtractContainerBlocks(IElement container)
    {
        var elements = container.QuerySelectorAll("p, div[class*='paragraph'], div[class*='text'], section, li, blockquote");
        if (elements.Length > 0)
        {
            var fromElements = LimitParagraphs(elements.Select(e => e.TextContent));
            if (fromElements.Sum(p => p.Length) >= 300)
                return fromElements;
        }
        return LimitParagraphs(Regex.Split(container.TextContent, @"[\r\n]+"));
    }

    private static List<string> SplitStructuredBody(string body)
    {
        if (string.IsNullOrWhiteSpace(body)) return [];
        if (body.Contains('<'))
        {
            var document = new HtmlParser().ParseDocument(body);
            var blocks = document.QuerySelectorAll("p, li");
            if (blocks.Length > 0) return LimitParagraphs(blocks.Select(block => block.TextContent));
            body = document.Body?.TextContent ?? body;
        }
        return LimitParagraphs(Regex.Split(body, @"[\r\n]+"));
    }

    private static List<string> LimitParagraphs(IEnumerable<string> values)
    {
        var paragraphs = new List<string>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var remaining = MaximumTextLength;
        foreach (var value in values)
        {
            var paragraph = WhiteSpace.Replace(WebUtility.HtmlDecode(value), " ").Trim();
            if (paragraph.Length < 20 || !seen.Add(paragraph)) continue;
            if (paragraph.Length > remaining) paragraph = paragraph[..remaining].TrimEnd();
            if (paragraph.Length == 0) break;
            paragraphs.Add(paragraph);
            remaining -= paragraph.Length;
            if (remaining == 0 || paragraphs.Count == MaximumParagraphs) break;
        }
        return paragraphs;
    }

    private static string FirstNonEmpty(string first, string second) =>
        string.IsNullOrWhiteSpace(first) ? second : first;

    private static void VisitJson(JsonElement element, Action<JsonElement> visitor)
    {
        if (element.ValueKind == JsonValueKind.Object)
        {
            visitor(element);
            foreach (var property in element.EnumerateObject())
                VisitJson(property.Value, visitor);
        }
        else if (element.ValueKind == JsonValueKind.Array)
        {
            foreach (var child in element.EnumerateArray())
                VisitJson(child, visitor);
        }
    }

    private static bool IsArticle(JsonElement candidate)
    {
        if (!candidate.TryGetProperty("@type", out var type)) return false;
        return type.ValueKind switch
        {
            JsonValueKind.String => IsArticleType(type.GetString()),
            JsonValueKind.Array => type.EnumerateArray()
                .Any(item => item.ValueKind == JsonValueKind.String && IsArticleType(item.GetString())),
            _ => false,
        };
    }

    private static bool IsArticleType(string? value) =>
        value is not null && (value.Equals("Article", StringComparison.OrdinalIgnoreCase)
            || value.EndsWith("Article", StringComparison.OrdinalIgnoreCase)
            || value.EndsWith("Posting", StringComparison.OrdinalIgnoreCase)
            || value.Equals("Report", StringComparison.OrdinalIgnoreCase)
            || value.Equals("NewsItem", StringComparison.OrdinalIgnoreCase));

    private static string JsonString(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()?.Trim() ?? ""
            : "";

    private static string ReadAuthor(JsonElement article)
    {
        if (!article.TryGetProperty("author", out var author)) return "";
        return ReadNames(author);
    }

    private static string ReadPublisher(JsonElement article)
    {
        if (!article.TryGetProperty("publisher", out var publisher)) return "";
        return ReadNames(publisher);
    }

    private static string ReadNames(JsonElement value)
    {
        if (value.ValueKind == JsonValueKind.String) return value.GetString()?.Trim() ?? "";
        if (value.ValueKind == JsonValueKind.Object) return JsonString(value, "name");
        if (value.ValueKind != JsonValueKind.Array) return "";
        return string.Join(", ", value.EnumerateArray()
            .Select(ReadNames)
            .Where(name => !string.IsNullOrWhiteSpace(name))
            .Distinct(StringComparer.OrdinalIgnoreCase));
    }

    internal static async Task<string> ReadLimitedHtmlAsync(
        HttpContent content,
        CancellationToken cancellationToken)
    {
        return Encoding.UTF8.GetString(await ReadLimitedBytesAsync(content, MaximumArticleBytes, cancellationToken));
    }

    internal static async Task<byte[]> ReadLimitedBytesAsync(
        HttpContent content,
        int maximumBytes,
        CancellationToken cancellationToken)
    {
        await using var stream = await content.ReadAsStreamAsync(cancellationToken);
        using var buffer = new MemoryStream();
        var chunk = new byte[16_384];
        while (true)
        {
            var read = await stream.ReadAsync(chunk, cancellationToken);
            if (read == 0) break;
            if (buffer.Length + read > maximumBytes)
                throw new InvalidOperationException("The article exceeded the reader size limit.");
            await buffer.WriteAsync(chunk.AsMemory(0, read), cancellationToken);
        }
        return buffer.ToArray();
    }

    internal static async Task<Uri> ValidatePublicArticleUriAsync(
        string value,
        CancellationToken cancellationToken)
    {
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri)
            || uri.Scheme != Uri.UriSchemeHttps
            || !string.IsNullOrEmpty(uri.UserInfo)
            || (!uri.IsDefaultPort && uri.Port != 443))
        {
            throw new ArgumentException("Articles must use a public HTTPS address.");
        }

        var host = uri.DnsSafeHost;
        if (host.Equals("localhost", StringComparison.OrdinalIgnoreCase)
            || host.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase)
            || host.EndsWith(".local", StringComparison.OrdinalIgnoreCase)
            || host.EndsWith(".internal", StringComparison.OrdinalIgnoreCase)
            || host.EndsWith(".lan", StringComparison.OrdinalIgnoreCase))
        {
            throw new ArgumentException("Articles must use a public HTTPS address.");
        }

        IPAddress[] addresses;
        try
        {
            addresses = await Dns.GetHostAddressesAsync(host, cancellationToken);
        }
        catch (SocketException exception)
        {
            throw new ArgumentException("The publisher address could not be resolved.", exception);
        }

        if (addresses.Length == 0 || addresses.Any(IsPrivateAddress))
            throw new ArgumentException("Articles must use a public HTTPS address.");
        return uri;
    }

    internal static async ValueTask<Stream> ConnectPublicAsync(
        SocketsHttpConnectionContext context,
        CancellationToken cancellationToken)
    {
        // Validate the addresses used for the socket too, so DNS cannot change
        // from a public address to an internal one between validation and fetch.
        var addresses = await Dns.GetHostAddressesAsync(context.DnsEndPoint.Host, cancellationToken);
        if (context.DnsEndPoint.Port != 443 || addresses.Length == 0 || addresses.Any(IsPrivateAddress))
            throw new HttpRequestException("Articles must use a public HTTPS address.");
        foreach (var address in addresses)
        {
            var socket = new Socket(address.AddressFamily, SocketType.Stream, ProtocolType.Tcp);
            try
            {
                await socket.ConnectAsync(new IPEndPoint(address, context.DnsEndPoint.Port), cancellationToken);
                return new NetworkStream(socket, ownsSocket: true);
            }
            catch (SocketException) { socket.Dispose(); }
            catch { socket.Dispose(); throw; }
        }
        throw new HttpRequestException("The publisher address could not be reached.");
    }

    private static bool IsPrivateAddress(IPAddress address)
    {
        if (IPAddress.IsLoopback(address)
            || address.IsIPv6LinkLocal
            || address.IsIPv6Multicast
            || address.IsIPv6SiteLocal)
            return true;

        if (address.IsIPv4MappedToIPv6) return IsPrivateAddress(address.MapToIPv4());
        if (address.Equals(IPAddress.IPv6Any)) return true;
        if (address.AddressFamily == AddressFamily.InterNetworkV6)
            return (address.GetAddressBytes()[0] & 0xfe) == 0xfc;

        var bytes = address.GetAddressBytes();
        return bytes[0] is 0 or 10 or 127
            || (bytes[0] == 169 && bytes[1] == 254)
            || (bytes[0] == 172 && bytes[1] is >= 16 and <= 31)
            || (bytes[0] == 192 && bytes[1] == 168)
            || (bytes[0] == 100 && bytes[1] is >= 64 and <= 127)
            || bytes[0] >= 224;
    }

    private static bool IsRedirect(HttpStatusCode statusCode) =>
        statusCode is HttpStatusCode.Moved
            or HttpStatusCode.Redirect
            or HttpStatusCode.RedirectMethod
            or HttpStatusCode.TemporaryRedirect
            or HttpStatusCode.PermanentRedirect;

    private static ArticleReaderResult Unavailable(string reason, bool paywalled = false) =>
        new(false, reason, null, paywalled);

    private void CachePublicHeadline(Uri initialUri, Uri currentUri, string html)
    {
        var headline = ExtractPublicHeadline(html);
        if (string.IsNullOrWhiteSpace(headline)) return;
        cache.Set($"article-headline:{currentUri.AbsoluteUri}", headline, TimeSpan.FromMinutes(30));
        if (!string.Equals(initialUri.AbsoluteUri, currentUri.AbsoluteUri, StringComparison.Ordinal))
        {
            cache.Set($"article-headline:{initialUri.AbsoluteUri}", headline, TimeSpan.FromMinutes(30));
        }
    }

    internal static string ExtractPublicHeadline(string html)
    {
        try
        {
            foreach (Match match in JsonLdBlock.Matches(html))
            {
                var json = match.Groups[1].Value.Trim();
                if (string.IsNullOrWhiteSpace(json)) continue;
                try
                {
                    using var doc = JsonDocument.Parse(json);
                    var found = "";
                    VisitJson(doc.RootElement, el =>
                    {
                        if (found.Length > 0 || !IsArticle(el)) return;
                        var candidate = JsonString(el, "headline");
                        if (!string.IsNullOrWhiteSpace(candidate))
                            found = WhiteSpace.Replace(WebUtility.HtmlDecode(candidate), " ").Trim();
                    });
                    if (found.Length >= 8) return found;
                }
                catch (JsonException) { }
            }

            var document = new HtmlParser().ParseDocument(html);
            var ogTitle = document.QuerySelector("meta[property='og:title'], meta[name='og:title']")?.GetAttribute("content");
            var raw = !string.IsNullOrWhiteSpace(ogTitle) ? ogTitle : document.Title;
            if (string.IsNullOrWhiteSpace(raw)) return "";
            var cleaned = WhiteSpace.Replace(WebUtility.HtmlDecode(raw), " ").Trim();
            if (cleaned.Equals("Attention Required! | Cloudflare", StringComparison.OrdinalIgnoreCase)
                || cleaned.Equals("Just a moment...", StringComparison.OrdinalIgnoreCase))
                return "";
            foreach (var sep in new[] { " - ", " | " })
            {
                var idx = cleaned.LastIndexOf(sep, StringComparison.Ordinal);
                if (idx >= 12 && cleaned.Length - idx <= 35)
                {
                    cleaned = cleaned[..idx].Trim();
                    break;
                }
            }
            return cleaned;
        }
        catch (RegexMatchTimeoutException)
        {
            return "";
        }
    }

    internal static ArticleLinkExtraction ExtractLinkMetadata(
        Uri requestedUri,
        Uri finalUri,
        string html,
        ArticleReaderResult readerResult)
    {
        var jsonLdTitle = "";
        var jsonLdSource = "";
        var jsonLdDescription = "";
        var jsonLdImage = "";
        var jsonLdPublishedAt = "";
        var jsonLdKeywords = new List<string>();

        try
        {
            foreach (Match match in JsonLdBlock.Matches(html))
            {
                var json = match.Groups[1].Value.Trim();
                if (string.IsNullOrWhiteSpace(json)) continue;
                try
                {
                    using var doc = JsonDocument.Parse(json);
                    VisitJson(doc.RootElement, el =>
                    {
                        if (!IsArticle(el)) return;
                        jsonLdTitle = FirstNonEmpty(jsonLdTitle, CleanHeadline(JsonString(el, "headline")));
                        if (string.IsNullOrWhiteSpace(jsonLdTitle))
                            jsonLdTitle = CleanHeadline(JsonString(el, "name"));
                        jsonLdSource = FirstNonEmpty(jsonLdSource, ReadPublisher(el));
                        jsonLdDescription = FirstNonEmpty(jsonLdDescription, CleanPlainText(JsonString(el, "description")));
                        jsonLdImage = FirstNonEmpty(jsonLdImage, ReadJsonImageUrl(el));
                        jsonLdPublishedAt = FirstNonEmpty(jsonLdPublishedAt, FirstNonEmpty(JsonString(el, "datePublished"), JsonString(el, "dateCreated")));
                        AddKeywordsFromJson(el, "keywords", jsonLdKeywords);
                        AddKeywordsFromJson(el, "articleSection", jsonLdKeywords);
                    });
                }
                catch (JsonException) { }
            }
        }
        catch (RegexMatchTimeoutException) { }

        var document = new HtmlParser().ParseDocument(html);
        string Meta(string selector) =>
            CleanPlainText(document.QuerySelector(selector)?.GetAttribute("content"));

        var ogTitle = CleanHeadline(Meta("meta[property='og:title'], meta[name='og:title']"));
        var twitterTitle = CleanHeadline(Meta("meta[name='twitter:title'], meta[property='twitter:title']"));
        var h1Title = CleanHeadline(CleanPlainText(document.QuerySelector("article h1, main h1, h1")?.TextContent));
        var docTitle = CleanHeadline(CleanPlainText(document.Title));

        var title = FirstNonEmpty(
            jsonLdTitle,
            FirstNonEmpty(ogTitle, FirstNonEmpty(twitterTitle, FirstNonEmpty(h1Title, docTitle))));

        var source = FirstNonEmpty(
            jsonLdSource,
            FirstNonEmpty(
                Meta("meta[property='og:site_name'], meta[name='og:site_name']"),
                FirstNonEmpty(
                    Meta("meta[name='application-name']"),
                    FirstNonEmpty(CleanPlainText(readerResult.Article?.SiteName), FriendlyHostName(finalUri)))));

        var paragraphs = readerResult.Available && readerResult.Article is not null
            ? readerResult.Article.Paragraphs
            : [];

        var summary = FirstNonEmpty(
            Meta("meta[property='og:description'], meta[name='og:description']"),
            FirstNonEmpty(
                Meta("meta[name='description']"),
                FirstNonEmpty(
                    Meta("meta[name='twitter:description'], meta[property='twitter:description']"),
                    FirstNonEmpty(jsonLdDescription, BuildParagraphSummary(paragraphs)))));
        if (summary.Length > 500)
            summary = TruncateCleanly(summary, 500);

        var rawImage = FirstNonEmpty(
            Meta("meta[property='og:image:secure_url'], meta[property='og:image'], meta[name='og:image']"),
            FirstNonEmpty(
                Meta("meta[name='twitter:image'], meta[property='twitter:image'], meta[name='twitter:image:src']"),
                jsonLdImage));
        var imageUrl = NormalizeLinkImageUrl(rawImage, finalUri);

        var publishedAt = ParseArticleDate(
            FirstNonEmpty(
                readerResult.Article?.PublishedAt ?? "",
                FirstNonEmpty(
                    jsonLdPublishedAt,
                    FirstNonEmpty(
                        Meta("meta[property='article:published_time'], meta[name='article:published_time']"),
                        FirstNonEmpty(
                            Meta("meta[name='pubdate'], meta[name='publishdate'], meta[name='date'], meta[name='DC.date.issued']"),
                            CleanPlainText(document.QuerySelector("time[datetime]")?.GetAttribute("datetime")))))));

        var keywordList = new List<string>();
        var seenKeywords = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        void AddKeyword(string raw)
        {
            var cleaned = CleanPlainText(raw);
            if (cleaned.Length is < 2 or > 60) return;
            if (seenKeywords.Add(cleaned) && keywordList.Count < 15)
                keywordList.Add(cleaned);
        }

        foreach (var kw in jsonLdKeywords) AddKeyword(kw);
        foreach (var rawMeta in new[]
        {
            Meta("meta[name='keywords']"),
            Meta("meta[property='article:section']"),
        })
        {
            foreach (var part in rawMeta.Split([',', '、', '，', ';'], StringSplitOptions.RemoveEmptyEntries))
                AddKeyword(part);
        }
        foreach (var tagEl in document.QuerySelectorAll("meta[property='article:tag']"))
        {
            var content = tagEl.GetAttribute("content");
            if (!string.IsNullOrWhiteSpace(content)) AddKeyword(content);
        }

        var status = readerResult.Available && paragraphs.Count > 0
            ? "extracted"
            : title.Length > 0
                ? "metadata_only"
                : "blocked";

        return new ArticleLinkExtraction(
            requestedUri.AbsoluteUri,
            finalUri.AbsoluteUri,
            title,
            source,
            summary,
            imageUrl,
            publishedAt,
            CleanPlainText(readerResult.Article?.Byline),
            paragraphs,
            keywordList,
            status,
            readerResult.Available ? "" : readerResult.Reason,
            readerResult.Paywalled);
    }

    internal static string FriendlyHostName(Uri uri)
    {
        var host = uri.DnsSafeHost.ToLowerInvariant();
        return host.StartsWith("www.", StringComparison.Ordinal) ? host[4..] : host;
    }

    private static string CleanPlainText(string? raw) =>
        string.IsNullOrWhiteSpace(raw)
            ? ""
            : WhiteSpace.Replace(WebUtility.HtmlDecode(raw), " ").Trim();

    private static string CleanHeadline(string? raw)
    {
        var cleaned = CleanPlainText(raw);
        if (cleaned.Length == 0) return "";
        if (cleaned.Equals("Attention Required! | Cloudflare", StringComparison.OrdinalIgnoreCase)
            || cleaned.Equals("Just a moment...", StringComparison.OrdinalIgnoreCase)
            || cleaned.Equals("Access Denied", StringComparison.OrdinalIgnoreCase))
            return "";
        foreach (var sep in new[] { " - ", " | ", " — ", " _ " })
        {
            var idx = cleaned.LastIndexOf(sep, StringComparison.Ordinal);
            if (idx >= 12 && cleaned.Length - idx <= 35)
            {
                cleaned = cleaned[..idx].Trim();
                break;
            }
        }
        return cleaned;
    }

    private static string BuildParagraphSummary(IReadOnlyList<string> paragraphs)
    {
        if (paragraphs.Count == 0) return "";
        var combined = paragraphs.Count == 1
            ? paragraphs[0]
            : $"{paragraphs[0]} {paragraphs[1]}";
        return TruncateCleanly(combined, 360);
    }

    private static string TruncateCleanly(string text, int maxLength)
    {
        if (text.Length <= maxLength) return text;
        var slice = text[..maxLength];
        var lastSpace = slice.LastIndexOf(' ');
        if (lastSpace >= maxLength / 2)
            slice = slice[..lastSpace];
        return slice.TrimEnd(' ', ',', '.', ';', ':') + "…";
    }

    private static string NormalizeLinkImageUrl(string raw, Uri baseUri)
    {
        if (string.IsNullOrWhiteSpace(raw)) return "";
        var trimmed = raw.Trim();
        if (!Uri.TryCreate(baseUri, trimmed, out var uri)) return "";
        if (uri.Scheme != Uri.UriSchemeHttps || !string.IsNullOrEmpty(uri.UserInfo)) return "";
        var result = uri.AbsoluteUri;
        return result.Length <= 2048 ? result : "";
    }

    private static DateTimeOffset? ParseArticleDate(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        if (!DateTimeOffset.TryParse(
                raw.Trim(),
                CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal,
                out var parsed))
            return null;
        var utc = parsed.ToUniversalTime();
        if (utc.Year < 2000 || utc > DateTimeOffset.UtcNow.AddDays(1)) return null;
        return utc;
    }

    private static string ReadJsonImageUrl(JsonElement element)
    {
        if (!element.TryGetProperty("image", out var image)) return "";
        if (image.ValueKind == JsonValueKind.String) return image.GetString()?.Trim() ?? "";
        if (image.ValueKind == JsonValueKind.Object) return JsonString(image, "url");
        if (image.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in image.EnumerateArray())
            {
                if (item.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(item.GetString()))
                    return item.GetString()!.Trim();
                if (item.ValueKind == JsonValueKind.Object)
                {
                    var url = JsonString(item, "url");
                    if (!string.IsNullOrWhiteSpace(url)) return url;
                }
            }
        }
        return "";
    }

    private static void AddKeywordsFromJson(JsonElement element, string propertyName, List<string> target)
    {
        if (!element.TryGetProperty(propertyName, out var prop)) return;
        if (prop.ValueKind == JsonValueKind.String)
        {
            var raw = prop.GetString();
            if (!string.IsNullOrWhiteSpace(raw))
            {
                foreach (var part in raw.Split([',', '、', '，', ';'], StringSplitOptions.RemoveEmptyEntries))
                    target.Add(part.Trim());
            }
        }
        else if (prop.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in prop.EnumerateArray())
            {
                if (item.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(item.GetString()))
                    target.Add(item.GetString()!.Trim());
            }
        }
    }

    private sealed class StructuredArticle
    {
        public List<string> Paragraphs { get; set; } = [];
        public string Byline { get; set; } = "";
        public string SiteName { get; set; } = "";
        public string PublishedAt { get; set; } = "";
        public bool IsPaywalled { get; set; }
    }
}
