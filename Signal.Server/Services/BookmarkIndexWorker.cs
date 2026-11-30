using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Signal.Server.Data;

namespace Signal.Server.Services;

internal sealed class BookmarkIndexWorker(
    IServiceScopeFactory services,
    IHttpClientFactory clients,
    IOptions<CortexNewsOptions> options,
    ICortexNewsEmbeddings embeddings,
    ILogger<BookmarkIndexWorker> logger,
    PaidApiAccess access) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var settings = options.Value;
        if (!settings.CanSearchBookmarks || string.IsNullOrWhiteSpace(settings.AdminKey)
            || !embeddings.IsAvailable || string.IsNullOrEmpty(access.AdministratorId))
            return;

        await Task.Delay(TimeSpan.FromSeconds(15), stoppingToken);

        while (!stoppingToken.IsCancellationRequested)
        {
            var delay = TimeSpan.FromMinutes(60);
            try
            {
                await RefreshAsync(settings, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex)
            {
                logger.LogWarning("Bookmark index refresh failed ({Failure}).", ex.GetType().Name);
                delay = TimeSpan.FromMinutes(10);
            }
            await Task.Delay(delay, stoppingToken);
        }
    }

    private async Task RefreshAsync(CortexNewsOptions settings, CancellationToken token)
    {
        var administratorId = access.AdministratorId;
        using var owner = access.ForBackgroundUser(administratorId);
        await using var scope = services.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<SignalDbContext>();
        var grantedIds = PaidApiAccess.GrantedUserIds(database, PaidApiFeature.SemanticSearch);

        var bookmarkedRows = await database.StoredNewsArticles
            .AsNoTracking()
            .Where(a => a.IsBookmarked && (a.UserId == administratorId || grantedIds.Contains(a.UserId)))
            .OrderByDescending(a => a.BookmarkedAtUtc ?? a.LastSeenAtUtc)
            .Take(settings.MaxBookmarksPerIndex)
            .ToArrayAsync(token);

        var docs = bookmarkedRows
            .Select(row => BookmarkSearchService.ToIndexedDoc(row.UserId, row))
            .OfType<BookmarkIndexedDoc>()
            .DistinctBy(doc => doc.Id)
            .ToDictionary(doc => doc.Id, StringComparer.Ordinal);

        using var http = clients.CreateClient(CortexNewsIndexWorker.IndexClient);
        var index = new AzureBookmarkSearchIndex(http, settings);
        await index.EnsureIndexAsync(token);

        var existing = (await index.ListAsync(token)).ToDictionary(item => item.Id, StringComparer.Ordinal);
        var removed = existing.Keys.Where(id => !docs.ContainsKey(id)).ToArray();
        if (removed.Length > 0)
            await index.DeleteAsync(removed, token);

        var pending = docs.Values.Where(doc =>
            !existing.TryGetValue(doc.Id, out var current) || current.Fingerprint != doc.Fingerprint);

        var indexed = 0;
        foreach (var batch in pending.Chunk(25))
        {
            var payload = new List<(BookmarkIndexedDoc Doc, float[] Vector)>(batch.Length);
            foreach (var doc in batch)
            {
                var vector = await embeddings.EmbedAsync($"passage: {doc.Title}. {doc.Excerpt}", token);
                payload.Add((doc, vector));
            }
            await index.UpsertAsync(payload, token);
            indexed += payload.Count;
        }

        if (indexed > 0 || removed.Length > 0)
        {
            logger.LogInformation("Bookmark search index synced ({Indexed} updated, {Removed} removed, {Total} total).",
                indexed, removed.Length, docs.Count);
        }
    }
}
