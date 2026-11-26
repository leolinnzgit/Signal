using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Signal.Server.Data;
using Signal.Server.Models;

namespace Signal.Server.Services;

public interface IBookmarkSearchService
{
    Task SyncBookmarkAsync(string userId, StoredNewsArticle article, CancellationToken cancellationToken);
    Task<BookmarkSearchHit[]?> SearchAsync(string userId, string query, int count, CancellationToken cancellationToken);
    Task<BookmarkSearchHit[]?> FindRelatedBookmarksAsync(string userId, string currentUrl, string title, string summary, CancellationToken cancellationToken);
}

internal sealed class BookmarkSearchService(
    IHttpClientFactory clients,
    IOptions<CortexNewsOptions> options,
    ICortexNewsEmbeddings embeddings,
    IServiceScopeFactory scopeFactory,
    ILogger<BookmarkSearchService> logger) : IBookmarkSearchService
{
    internal static string DocumentId(string userId, string url)
    {
        var key = ArticleIdentity.GetStoryUrlKey(url);
        var basis = $"{userId}\n{(key.Length > 0 ? key : url.Trim())}";
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(basis))).ToLowerInvariant();
    }

    internal static BookmarkIndexedDoc? ToIndexedDoc(string userId, StoredNewsArticle article)
    {
        var url = ArticleIdentity.NormalizeUrl(article.Url);
        var title = (article.Title ?? "").Trim();
        if (url is null || title.Length == 0) return null;

        var excerpt = BuildExcerpt(article);
        var topics = DeserializeTopics(article.TopicsJson);
        var id = DocumentId(userId, url);
        var published = new DateTimeOffset(DateTime.SpecifyKind(article.PublishedAtUtc, DateTimeKind.Utc));
        var bookmarked = article.BookmarkedAtUtc is { } bm
            ? new DateTimeOffset(DateTime.SpecifyKind(bm, DateTimeKind.Utc))
            : (DateTimeOffset?)null;
        var fingerprint = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
            $"{title}\n{article.Source}\n{url}\n{excerpt}\n{string.Join(',', topics)}")));

        return new BookmarkIndexedDoc(id, userId, title, article.Source ?? "", url, published, bookmarked, excerpt, topics, fingerprint);
    }

    public async Task SyncBookmarkAsync(string userId, StoredNewsArticle article, CancellationToken cancellationToken)
    {
        var settings = options.Value;
        if (!settings.CanSearchBookmarks || string.IsNullOrWhiteSpace(settings.AdminKey) || !embeddings.IsAvailable)
            return;

        try
        {
            using var http = clients.CreateClient(CortexNewsIndexWorker.IndexClient);
            var index = new AzureBookmarkSearchIndex(http, settings);
            await index.EnsureIndexAsync(cancellationToken);
            var docId = DocumentId(userId, article.Url);
            if (!article.IsBookmarked)
            {
                await index.DeleteAsync([docId], cancellationToken);
                return;
            }

            var doc = ToIndexedDoc(userId, article);
            if (doc is null) return;
            var vector = await embeddings.EmbedAsync($"passage: {doc.Title}. {doc.Excerpt}", cancellationToken);
            await index.UpsertAsync([(doc, vector)], cancellationToken);
        }
        catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
        {
            logger.LogDebug("Bookmark index sync skipped ({Failure}).", ex.GetType().Name);
        }
    }

    public async Task<BookmarkSearchHit[]?> SearchAsync(
        string userId,
        string query,
        int count,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(userId)) return null;
        var trimmed = (query ?? "").Trim();
        if (trimmed.Length == 0 || trimmed.Length > 500 || !trimmed.Any(char.IsLetterOrDigit))
            return null;

        var limit = Math.Clamp(count, 1, 20);
        var settings = options.Value;
        if (settings.CanSearchBookmarks && embeddings.IsAvailable)
        {
            try
            {
                using var http = clients.CreateClient(CortexNewsSearch.QueryClient);
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                timeout.CancelAfter(http.Timeout);
                var vector = await embeddings.EmbedAsync($"query: {trimmed}", timeout.Token);
                var index = new AzureBookmarkSearchIndex(http, settings);
                var hits = await index.SearchAsync(userId, trimmed, vector, limit, timeout.Token);
                return hits.Where(hit => ArticleIdentity.NormalizeUrl(hit.Url) is not null).ToArray();
            }
            catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
            {
                logger.LogDebug("Azure bookmark search fell back to local archive ({Failure}).", ex.GetType().Name);
            }
        }

        return await SearchLocalBookmarksAsync(userId, trimmed, limit, cancellationToken);
    }

    public async Task<BookmarkSearchHit[]?> FindRelatedBookmarksAsync(
        string userId,
        string currentUrl,
        string title,
        string summary,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(userId) || string.IsNullOrWhiteSpace(title)) return [];
        var query = string.IsNullOrWhiteSpace(summary) ? title.Trim() : $"{title.Trim()}. {summary.Trim()}";
        if (query.Length > 500) query = query[..500];
        var hits = await SearchAsync(userId, query, 8, cancellationToken);
        if (hits is null || hits.Length == 0) return [];

        var currentKey = ArticleIdentity.GetStoryUrlKey(currentUrl);
        return hits
            .Where(hit => !string.Equals(ArticleIdentity.GetStoryUrlKey(hit.Url), currentKey, StringComparison.Ordinal))
            .Take(5)
            .ToArray();
    }

    internal async Task<BookmarkSearchHit[]> SearchLocalBookmarksAsync(
        string userId,
        string query,
        int limit,
        CancellationToken cancellationToken)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<SignalDbContext>();

        var rows = await database.StoredNewsArticles
            .AsNoTracking()
            .Where(a => a.UserId == userId && a.IsBookmarked)
            .OrderByDescending(a => a.BookmarkedAtUtc ?? a.LastSeenAtUtc)
            .Take(400)
            .ToArrayAsync(cancellationToken);

        if (rows.Length == 0) return [];

        var seenKeys = new HashSet<string>(StringComparer.Ordinal);
        var unique = new List<StoredNewsArticle>(rows.Length);
        foreach (var row in rows)
        {
            var key = ArticleIdentity.GetStoryUrlKey(row.Url);
            if (key.Length == 0 || !seenKeys.Add(key)) continue;
            unique.Add(row);
        }

        float[]? queryVector = null;
        if (embeddings.IsAvailable)
        {
            try
            {
                using var embedTimeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                embedTimeout.CancelAfter(TimeSpan.FromMilliseconds(1500));
                queryVector = await embeddings.EmbedAsync($"query: {query}", embedTimeout.Token);
            }
            catch
            {
                queryVector = null;
            }
        }

        var queryTokens = NarratedNews.ExtractCombinedTokens(query, "");
        var scored = new List<(BookmarkSearchHit Hit, double Score)>();

        foreach (var row in unique)
        {
            var excerpt = BuildExcerpt(row);
            var topics = DeserializeTopics(row.TopicsJson);
            var titleAndSummaryTokens = NarratedNews.ExtractCombinedTokens(row.Title, excerpt + " " + string.Join(' ', topics));
            var overlap = queryTokens.Count == 0 ? 0.0 : queryTokens.Count(t => titleAndSummaryTokens.Contains(t)) / (double)queryTokens.Count;

            double semanticScore = 0.0;
            if (queryVector is not null && embeddings.IsAvailable && scored.Count < 80)
            {
                try
                {
                    using var docTimeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                    docTimeout.CancelAfter(TimeSpan.FromMilliseconds(500));
                    var docVector = await embeddings.EmbedAsync($"passage: {row.Title}. {excerpt}", docTimeout.Token);
                    semanticScore = CosineSimilarity(queryVector, docVector);
                }
                catch
                {
                    // Continue with lexical score on timeout.
                }
            }

            var combined = (semanticScore * 0.7) + (overlap * 0.5);
            if (overlap > 0 || semanticScore >= 0.72)
            {
                var hit = new BookmarkSearchHit(
                    DocumentId(userId, row.Url),
                    row.Title,
                    row.Source,
                    row.Url,
                    new DateTimeOffset(DateTime.SpecifyKind(row.PublishedAtUtc, DateTimeKind.Utc)),
                    row.BookmarkedAtUtc is { } bm ? new DateTimeOffset(DateTime.SpecifyKind(bm, DateTimeKind.Utc)) : null,
                    excerpt,
                    topics);
                scored.Add((hit, combined));
            }
        }

        return scored
            .OrderByDescending(item => item.Score)
            .ThenByDescending(item => item.Hit.BookmarkedAt ?? item.Hit.PublishedAt)
            .Take(limit)
            .Select(item => item.Hit)
            .ToArray();
    }

    private static double CosineSimilarity(float[] left, float[] right)
    {
        var len = Math.Min(left.Length, right.Length);
        double dot = 0;
        for (var i = 0; i < len; i++) dot += left[i] * right[i];
        return dot;
    }

    private static string BuildExcerpt(StoredNewsArticle article)
    {
        var raw = !string.IsNullOrWhiteSpace(article.Summary) ? article.Summary : article.FullText;
        var clean = string.Join(' ', (raw ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return clean.Length <= 280 ? clean : clean[..277] + "...";
    }

    private static string[] DeserializeTopics(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try { return JsonSerializer.Deserialize<string[]>(json) ?? []; }
        catch { return []; }
    }
}
