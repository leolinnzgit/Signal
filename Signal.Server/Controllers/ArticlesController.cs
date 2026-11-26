using System.ComponentModel.DataAnnotations;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Signal.Server.Data;
using Signal.Server.Models;
using Signal.Server.Services;

namespace Signal.Server.Controllers;

[ApiController]
[Authorize]
[Route("api/articles")]
[ResponseCache(Location = ResponseCacheLocation.None, NoStore = true)]
public sealed class ArticlesController(
    SignalDbContext database,
    UserManager<ApplicationUser> userManager,
    IArticleAudioPrewarmer? audioPrewarmer = null,
    MarketDataService? marketData = null,
    NewsLocationService? newsLocations = null,
    IBookmarkSearchService? bookmarkSearch = null) : ControllerBase
{
    private const int DefaultRetentionDays = 30;
    private const int MaximumSyncItems = 500;
    private const int DefaultPageSize = 50;
    private const int MaximumPageSize = 100;

    [HttpGet("map")]
    public async Task<IActionResult> Map(
        [FromQuery] double? latitude = null,
        [FromQuery] double? longitude = null,
        [FromQuery] string? topic = null,
        [FromQuery] int limit = 60,
        CancellationToken cancellationToken = default)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();
        if (newsLocations is null)
            return Ok(new NewsMapResponse([], 0, 0, DateTime.UtcNow));

        double? userLat = null;
        double? userLon = null;
        if (latitude.HasValue && longitude.HasValue && EarthquakeFeed.ValidLocation(latitude.Value, longitude.Value))
        {
            userLat = latitude.Value;
            userLon = longitude.Value;
        }
        else
        {
            var device = await database.EarthquakeDevices.AsNoTracking()
                .Where(d => d.UserId == userId)
                .OrderByDescending(d => d.LocationUpdatedAtUtc)
                .FirstOrDefaultAsync(cancellationToken);
            if (device is not null && EarthquakeFeed.ValidLocation(device.Latitude, device.Longitude))
            {
                userLat = device.Latitude;
                userLon = device.Longitude;
            }
        }

        var response = await newsLocations.GetMappedNewsAsync(
            database,
            userId,
            userLat,
            userLon,
            NormalizeText(topic ?? "", 80),
            limit,
            cancellationToken);
        return Ok(response);
    }

    [HttpGet]
    public async Task<IActionResult> Get(
        [FromQuery] int offset = 0,
        [FromQuery] int limit = DefaultPageSize,
        [FromQuery] string? search = null,
        [FromQuery] bool bookmarksOnly = false,
        [FromQuery] string? topic = null,
        [FromQuery] string? provider = null,
        CancellationToken cancellationToken = default)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();

        await PurgeExpiredAsync(userId, cancellationToken);
        return Ok(await LoadHistoryAsync(
            userId,
            ArticleHistorySearch.Normalize(search),
            bookmarksOnly,
            NormalizeText(topic ?? "", 80),
            NormalizeText(provider ?? "", 256),
            Math.Max(0, offset),
            Math.Clamp(limit, 1, MaximumPageSize),
            [],
            [],
            cancellationToken));
    }

    [HttpPost("sync")]
    public async Task<IActionResult> Sync(ArticleSyncRequest request, CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();

        var normalized = request.Articles
            .Select(NormalizeArticle)
            .Where(item => item is not null)
            .Cast<NormalizedArticle>()
            .GroupBy(item => item.Url, StringComparer.OrdinalIgnoreCase)
            .Select(group => group.First())
            .Take(MaximumSyncItems)
            .ToArray();
        var urls = normalized.Select(item => item.Url).ToArray();
        var existing = urls.Length == 0
            ? []
            : await database.StoredNewsArticles
                .Where(item => item.UserId == userId && urls.Contains(item.Url))
                .ToListAsync(cancellationToken);
        var byUrl = existing.ToDictionary(item => item.Url, StringComparer.OrdinalIgnoreCase);
        var now = DateTime.UtcNow;
        var newArticles = new List<StoredNewsArticle>();
        var tickerOverridesJson = await database.UserNewsPreferences
            .AsNoTracking()
            .Where(item => item.UserId == userId)
            .Select(item => item.TickerOverridesJson)
            .SingleOrDefaultAsync(cancellationToken);
        var tickerOverrides = MarketDataService.DeserializeTickerOverrides(tickerOverridesJson);
        var resolvedByIndex = new Dictionary<long, ArticleMarketQuote[]>();
        if (marketData is { IsConfigured: true } && normalized.Length > 0)
        {
            var indexedArticles = normalized
                .Select((item, index) => (Item: item, Key: (long)index))
                .Where(entry => entry.Item.MarketQuotes.Length == 0
                    && (!byUrl.TryGetValue(entry.Item.Url, out var existingRow)
                        || string.IsNullOrWhiteSpace(existingRow.MarketQuotesJson)
                        || existingRow.MarketQuotesJson == "[]"))
                .Select(entry => (
                    Key: entry.Key,
                    Title: entry.Item.Title,
                    Topics: entry.Item.Topics,
                    PublishedAtUtc: entry.Item.PublishedAtUtc))
                .ToArray();
            if (indexedArticles.Length > 0)
            {
                resolvedByIndex = await marketData.ResolveQuotesForArticlesAsync(
                    indexedArticles,
                    tickerOverrides,
                    cancellationToken);
            }
        }

        var itemIndex = -1L;
        foreach (var item in normalized)
        {
            itemIndex++;
            if (!byUrl.TryGetValue(item.Url, out var stored))
            {
                stored = new StoredNewsArticle
                {
                    UserId = userId,
                    Url = item.Url,
                    FirstSeenAtUtc = now,
                };
                database.StoredNewsArticles.Add(stored);
                newArticles.Add(stored);
                byUrl[item.Url] = stored;
            }

            stored.Title = item.Title;
            stored.Source = item.Source;
            stored.PublishedAtUtc = item.PublishedAtUtc;
            stored.Summary = item.Summary;
            if (item.ImageUrl.Length > 0) stored.ImageUrl = item.ImageUrl;
            stored.TopicsJson = JsonSerializer.Serialize(MergeLists(stored.TopicsJson, item.Topics));
            stored.ProvidersJson = JsonSerializer.Serialize(MergeLists(stored.ProvidersJson, item.Providers));
            resolvedByIndex.TryGetValue(itemIndex, out var resolvedForItem);
            var matchedQuotes = MarketDataService.MergeMarketQuotes(
                "[]",
                item.MarketQuotes.Concat(resolvedForItem ?? []));
            if (matchedQuotes.Length > 0)
            {
                stored.MarketQuotesJson = JsonSerializer.Serialize(
                    MarketDataService.MergeMarketQuotes(stored.MarketQuotesJson, matchedQuotes));
            }
            stored.LastSeenAtUtc = now;
        }

        await database.SaveChangesAsync(cancellationToken);
        foreach (var article in newArticles) audioPrewarmer?.Enqueue(article.Url, article.Title, article.Summary);
        await PurgeExpiredAsync(userId, cancellationToken);
        var bookmarkedUrls = urls.Length == 0
            ? []
            : await database.StoredNewsArticles
                .AsNoTracking()
                .Where(item => item.UserId == userId && item.IsBookmarked && urls.Contains(item.Url))
                .Select(item => item.Url)
                .ToArrayAsync(cancellationToken);
        var readUrls = urls.Length == 0
            ? []
            : await database.StoredNewsArticles
                .AsNoTracking()
                .Where(item => item.UserId == userId && item.IsRead && urls.Contains(item.Url))
                .Select(item => item.Url)
                .ToArrayAsync(cancellationToken);
        return Ok(await LoadHistoryAsync(
            userId,
            "",
            false,
            "",
            "",
            0,
            DefaultPageSize,
            bookmarkedUrls,
            readUrls,
            cancellationToken));
    }

    [HttpPost("bookmark")]
    public async Task<IActionResult> Bookmark(BookmarkRequest request, CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();
        var url = NormalizeUrl(request.Url);
        if (url is null) return BadRequest(new { error = "Choose a valid article link." });

        var candidates = ArticleIdentity.GetUrlLookupCandidates(request.Url);
        var matches = await database.StoredNewsArticles
            .Where(item => item.UserId == userId && candidates.Contains(item.Url))
            .ToListAsync(cancellationToken);
        var article = matches.FirstOrDefault(item => string.Equals(item.Url, url, StringComparison.OrdinalIgnoreCase))
            ?? matches.FirstOrDefault();
        if (article is null)
        {
            var storyKey = ArticleIdentity.GetStoryUrlKey(url);
            if (storyKey.Length > 0)
            {
                var recent = await database.StoredNewsArticles
                    .Where(item => item.UserId == userId)
                    .OrderByDescending(item => item.LastSeenAtUtc)
                    .Take(2000)
                    .ToListAsync(cancellationToken);
                article = recent.FirstOrDefault(item =>
                    string.Equals(ArticleIdentity.GetStoryUrlKey(item.Url), storyKey, StringComparison.Ordinal));
            }
        }
        if (article is null) return NotFound(new { error = "Refresh this briefing before bookmarking that story." });

        var bookmarkedAt = request.Bookmarked ? DateTime.UtcNow : (DateTime?)null;
        article.IsBookmarked = request.Bookmarked;
        article.BookmarkedAtUtc = bookmarkedAt;
        foreach (var match in matches)
        {
            match.IsBookmarked = request.Bookmarked;
            match.BookmarkedAtUtc = bookmarkedAt;
        }
        await database.SaveChangesAsync(cancellationToken);
        if (bookmarkSearch is not null) await bookmarkSearch.SyncBookmarkAsync(userId, article, cancellationToken);
        if (!request.Bookmarked) await PurgeExpiredAsync(userId, cancellationToken);

        return Ok(new BookmarkResponse(url, article.IsBookmarked, article.BookmarkedAtUtc));
    }

    [HttpGet("bookmarks/semantic-search")]
    public async Task<IActionResult> SemanticBookmarkSearch(
        [FromQuery] string? query,
        [FromQuery] int limit = 10,
        CancellationToken cancellationToken = default)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();
        var trimmed = (query ?? "").Trim();
        if (trimmed.Length == 0) return Ok(new { available = bookmarkSearch is not null, query = "", hits = Array.Empty<BookmarkSearchHit>() });
        if (bookmarkSearch is null) return Ok(new { available = false, query = trimmed, hits = Array.Empty<BookmarkSearchHit>() });
        var hits = await bookmarkSearch.SearchAsync(userId, trimmed, Math.Clamp(limit, 1, 20), cancellationToken) ?? [];
        return Ok(new { available = true, query = trimmed, hits });
    }

    [HttpPost("read")]
    public async Task<IActionResult> MarkRead(ReadRequest request, CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();
        var url = NormalizeUrl(request.Url);
        if (url is null) return BadRequest(new { error = "Choose a valid article link." });

        var candidates = ArticleIdentity.GetUrlLookupCandidates(request.Url);
        var directMatches = await database.StoredNewsArticles
            .Where(item => item.UserId == userId && candidates.Contains(item.Url))
            .ToListAsync(cancellationToken);
        var recent = await database.StoredNewsArticles
            .Where(item => item.UserId == userId)
            .OrderByDescending(item => item.LastSeenAtUtc)
            .Take(2000)
            .ToListAsync(cancellationToken);

        var storyKey = ArticleIdentity.GetStoryUrlKey(url);
        var article = directMatches.FirstOrDefault(item => string.Equals(item.Url, url, StringComparison.OrdinalIgnoreCase))
            ?? directMatches.FirstOrDefault()
            ?? (storyKey.Length > 0
                ? recent.FirstOrDefault(item =>
                    string.Equals(ArticleIdentity.GetStoryUrlKey(item.Url), storyKey, StringComparison.Ordinal))
                : null);
        if (article is null) return NotFound(new { error = "Refresh this briefing before opening that story." });

        var headlineKey = ArticleIdentity.GetHeadlineKey(article.Title);
        var effectiveStoryKey = ArticleIdentity.GetStoryUrlKey(article.Url);
        var duplicates = directMatches
            .Concat(recent.Where(item =>
                (effectiveStoryKey.Length > 0
                    && string.Equals(ArticleIdentity.GetStoryUrlKey(item.Url), effectiveStoryKey, StringComparison.Ordinal))
                || (headlineKey.Length > 0
                    && string.Equals(ArticleIdentity.GetHeadlineKey(item.Title), headlineKey, StringComparison.Ordinal))))
            .Append(article)
            .GroupBy(item => item.Id)
            .Select(group => group.First())
            .ToArray();

        var now = DateTime.UtcNow;
        var changed = false;
        foreach (var copy in duplicates)
        {
            if (!copy.IsRead)
            {
                copy.IsRead = true;
                copy.ReadAtUtc = now;
                changed = true;
            }
        }
        if (changed) await database.SaveChangesAsync(cancellationToken);

        return Ok(new ReadResponse(url, article.IsRead, article.ReadAtUtc));
    }

    [HttpPost("read-batch")]
    public async Task<IActionResult> MarkReadBatch(ReadBatchRequest request, CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();
        if (request.Urls is null || request.Urls.Length == 0)
            return BadRequest(new { error = "Choose at least one article link." });

        var normalizedUrls = request.Urls
            .Take(100)
            .Select(NormalizeUrl)
            .Where(url => url is not null)
            .Cast<string>()
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();
        if (normalizedUrls.Length == 0)
            return BadRequest(new { error = "Choose at least one valid article link." });

        var lookupCandidates = normalizedUrls
            .SelectMany(ArticleIdentity.GetUrlLookupCandidates)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();
        var directMatches = await database.StoredNewsArticles
            .Where(item => item.UserId == userId && lookupCandidates.Contains(item.Url))
            .ToListAsync(cancellationToken);
        var recent = await database.StoredNewsArticles
            .Where(item => item.UserId == userId)
            .OrderByDescending(item => item.LastSeenAtUtc)
            .Take(2000)
            .ToListAsync(cancellationToken);

        var storyKeys = new HashSet<string>(StringComparer.Ordinal);
        foreach (var url in normalizedUrls)
        {
            var key = ArticleIdentity.GetStoryUrlKey(url);
            if (key.Length > 0) storyKeys.Add(key);
        }

        var matched = new List<StoredNewsArticle>(directMatches);
        foreach (var item in recent)
        {
            var itemStoryKey = ArticleIdentity.GetStoryUrlKey(item.Url);
            if (itemStoryKey.Length > 0 && storyKeys.Contains(itemStoryKey))
                matched.Add(item);
        }

        var headlineKeys = matched
            .Select(item => ArticleIdentity.GetHeadlineKey(item.Title))
            .Where(key => key.Length > 0)
            .ToHashSet(StringComparer.Ordinal);
        var effectiveStoryKeys = matched
            .Select(item => ArticleIdentity.GetStoryUrlKey(item.Url))
            .Where(key => key.Length > 0)
            .ToHashSet(StringComparer.Ordinal);

        var toMark = matched
            .Concat(recent.Where(item =>
                effectiveStoryKeys.Contains(ArticleIdentity.GetStoryUrlKey(item.Url))
                || headlineKeys.Contains(ArticleIdentity.GetHeadlineKey(item.Title))))
            .GroupBy(item => item.Id)
            .Select(group => group.First())
            .ToArray();

        var now = DateTime.UtcNow;
        var changed = false;
        foreach (var copy in toMark)
        {
            if (!copy.IsRead)
            {
                copy.IsRead = true;
                copy.ReadAtUtc = now;
                changed = true;
            }
        }
        if (changed) await database.SaveChangesAsync(cancellationToken);

        return Ok(new ReadBatchResponse(
            toMark.Select(item => item.Url).Distinct(StringComparer.OrdinalIgnoreCase).ToArray(),
            now));
    }

    private async Task<ArticleHistoryResponse> LoadHistoryAsync(
        string userId,
        string search,
        bool bookmarksOnly,
        string topic,
        string provider,
        int offset,
        int limit,
        string[] bookmarkedUrls,
        string[] readUrls,
        CancellationToken cancellationToken)
    {
        var userArticles = database.StoredNewsArticles
            .AsNoTracking()
            .Where(item => item.UserId == userId);
        var historyTotal = await userArticles.CountAsync(cancellationToken);
        var bookmarkTotal = await userArticles.CountAsync(item => item.IsBookmarked, cancellationToken);

        IQueryable<StoredNewsArticle> matching = userArticles;
        if (bookmarksOnly) matching = matching.Where(item => item.IsBookmarked);
        matching = ArticleHistorySearch.Apply(matching, search);

        var facetRows = await matching
            .Select(item => new { item.TopicsJson, item.ProvidersJson })
            .ToArrayAsync(cancellationToken);
        var topicFacets = BuildFacets(facetRows.Select(item => item.TopicsJson));
        var providerFacets = BuildFacets(facetRows.Select(item => item.ProvidersJson));

        matching = ArticleHistorySearch.ApplyFilters(matching, topic, provider);

        var matchingTotal = await matching.CountAsync(cancellationToken);
        var articles = await matching
            .OrderByDescending(item => item.LastSeenAtUtc)
            .Skip(offset)
            .Take(limit)
            .ToArrayAsync(cancellationToken);
        return new ArticleHistoryResponse(
            articles.Select(ToResponse).ToArray(),
            historyTotal,
            bookmarkTotal,
            matchingTotal,
            facetRows.Length,
            offset + articles.Length < matchingTotal,
            bookmarkedUrls,
            readUrls,
            topicFacets,
            providerFacets);
    }

    private async Task PurgeExpiredAsync(string userId, CancellationToken cancellationToken)
    {
        var retentionDays = await database.UserNewsPreferences
            .Where(item => item.UserId == userId)
            .Select(item => (int?)item.ArticleRetentionDays)
            .SingleOrDefaultAsync(cancellationToken) ?? DefaultRetentionDays;
        retentionDays = PreferencesController.NormalizeRetentionDays(retentionDays);
        var cutoff = DateTime.UtcNow.AddDays(-retentionDays);
        var expired = await database.StoredNewsArticles
            .Where(item => item.UserId == userId && !item.IsBookmarked && item.LastSeenAtUtc < cutoff)
            .ToArrayAsync(cancellationToken);
        if (expired.Length == 0) return;
        database.StoredNewsArticles.RemoveRange(expired);
        await database.SaveChangesAsync(cancellationToken);
    }

    private static NormalizedArticle? NormalizeArticle(StoredArticleRequest item)
    {
        var url = NormalizeUrl(item.Url);
        var title = NormalizeText(item.Title, 500);
        var source = NormalizeText(item.Source, 256);
        if (url is null || title.Length == 0 || source.Length == 0) return null;
        var publishedAt = item.PublishedAt.ToUniversalTime();
        if (publishedAt.Year < 2000 || publishedAt > DateTimeOffset.UtcNow.AddDays(1))
            publishedAt = DateTimeOffset.UtcNow;
        return new NormalizedArticle(
            url,
            title,
            source,
            publishedAt.UtcDateTime,
            NormalizeText(item.Summary, 4000),
            NormalizeImageUrl(item.ImageUrl),
            NormalizeList(item.Topics),
            NormalizeList(item.Providers),
            MarketDataService.MergeMarketQuotes("[]", item.MarketQuotes));
    }

    private static string? NormalizeUrl(string value)
    {
        if (value.Length > 2048 || !Uri.TryCreate(value.Trim(), UriKind.Absolute, out var uri)) return null;
        if ((uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp) || !string.IsNullOrEmpty(uri.UserInfo)) return null;
        return uri.AbsoluteUri;
    }

    private static string NormalizeImageUrl(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)
            || value.Length > 2048
            || !Uri.TryCreate(value.Trim(), UriKind.Absolute, out var uri)
            || uri.Scheme != Uri.UriSchemeHttps
            || !string.IsNullOrEmpty(uri.UserInfo))
            return "";
        return uri.AbsoluteUri;
    }

    private static string NormalizeText(string value, int maxLength)
    {
        var normalized = string.Join(' ', value.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return normalized[..Math.Min(normalized.Length, maxLength)];
    }

    private static string[] NormalizeList(IEnumerable<string> values) => values
        .Select(value => NormalizeText(value, 80))
        .Where(value => value.Length > 0)
        .Distinct(StringComparer.OrdinalIgnoreCase)
        .ToArray();

    private static string[] MergeLists(string json, IEnumerable<string> additions) => DeserializeList(json)
        .Concat(additions)
        .Distinct(StringComparer.OrdinalIgnoreCase)
        .ToArray();

    private static string[] DeserializeList(string json)
    {
        try { return JsonSerializer.Deserialize<string[]>(json) ?? []; }
        catch (JsonException) { return []; }
    }

    private static ArticleHistoryFacet[] BuildFacets(IEnumerable<string> values) => values
        .SelectMany(DeserializeList)
        .GroupBy(value => value, StringComparer.OrdinalIgnoreCase)
        .Select(group => new ArticleHistoryFacet(group.Key, group.Count()))
        .OrderByDescending(facet => facet.Count)
        .ThenBy(facet => facet.Value, StringComparer.OrdinalIgnoreCase)
        .ToArray();

    private static ArticleHistoryItem ToResponse(StoredNewsArticle article) => new(
        article.Title,
        article.Url,
        article.Source,
        article.PublishedAtUtc,
        article.Summary,
        article.ImageUrl,
        DeserializeList(article.TopicsJson),
        DeserializeList(article.ProvidersJson),
        article.FirstSeenAtUtc,
        article.LastSeenAtUtc,
        article.IsBookmarked,
        article.BookmarkedAtUtc,
        article.IsRead,
        article.ReadAtUtc,
        MarketDataService.DeserializeMarketQuotes(article.MarketQuotesJson));

    private sealed record NormalizedArticle(
        string Url,
        string Title,
        string Source,
        DateTime PublishedAtUtc,
        string Summary,
        string ImageUrl,
        string[] Topics,
        string[] Providers,
        ArticleMarketQuote[] MarketQuotes);
}

public sealed record ArticleSyncRequest([Required] StoredArticleRequest[] Articles);

public sealed record StoredArticleRequest(
    [Required] string Title,
    [Required] string Url,
    [Required] string Source,
    DateTimeOffset PublishedAt,
    string Summary,
    string? ImageUrl,
    [Required] string[] Topics,
    [Required] string[] Providers,
    ArticleMarketQuote[]? MarketQuotes = null);

public sealed record BookmarkRequest([Required] string Url, bool Bookmarked);

public sealed record BookmarkResponse(string Url, bool Bookmarked, DateTime? BookmarkedAt);

public sealed record ReadRequest([Required] string Url);

public sealed record ReadResponse(string Url, bool IsRead, DateTime? ReadAt);

public sealed record ReadBatchRequest([Required] string[] Urls);

public sealed record ReadBatchResponse(string[] MarkedUrls, DateTime ReadAt);

public sealed record ArticleHistoryResponse(
    ArticleHistoryItem[] Articles,
    int HistoryTotal,
    int BookmarkTotal,
    int MatchingTotal,
    int FilterTotal,
    bool HasMore,
    string[] BookmarkedUrls,
    string[] ReadUrls,
    ArticleHistoryFacet[] TopicFacets,
    ArticleHistoryFacet[] ProviderFacets);

public sealed record ArticleHistoryFacet(string Value, int Count);

public sealed record ArticleHistoryItem(
    string Title,
    string Url,
    string Source,
    DateTime PublishedAt,
    string Summary,
    string ImageUrl,
    string[] Topics,
    string[] Providers,
    DateTime FirstSeenAt,
    DateTime LastSeenAt,
    bool IsBookmarked,
    DateTime? BookmarkedAt,
    bool IsRead,
    DateTime? ReadAt,
    ArticleMarketQuote[]? MarketQuotes = null);
