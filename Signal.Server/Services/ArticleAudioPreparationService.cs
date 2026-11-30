using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Signal.Server.Data;

namespace Signal.Server.Services;

public sealed class ArticleAudioPreparationService(
    IServiceScopeFactory scopeFactory,
    HeadlineAudioService audio,
    IWebHostEnvironment environment,
    ILogger<ArticleAudioPreparationService> logger,
    PaidApiAccess? access = null) : BackgroundService, IArticleAudioPrewarmer
{
    private readonly ArticleAudioPreparationQueue queue = new();
    private readonly SemaphoreSlim available = new(0, 1);
    private long preparedParts, preparedArticles, failedArticles;
    private DateTime lastStatus;
    private bool Enabled => audio.BackgroundPreparationEnabled;

    public void Enqueue(string url, string title, string summary)
    {
        var ownerId = access?.CurrentUserId;
        if (access is not null && ownerId is null) return;
        if (!Enabled || string.IsNullOrWhiteSpace(title) || title.Length > 1000 || url.Length > 2048 || summary.Length > 4000
            || !Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != "https" || !string.IsNullOrEmpty(uri.UserInfo)) return;
        var job = new ArticleAudioPreparationJob(url, title, summary, ownerId) {
            // Headline briefings keep the full title; article reading uses smaller parts.
            Parts = new[] { title }.Concat(ArticleNarrationParts.SplitText(title, audio.ArticlePartLength))
                .Append(HeadlineAudioService.BriefingCompleteMessage).Distinct().ToArray()
        };
        if (queue.Enqueue(job)) { try { available.Release(); } catch (SemaphoreFullException) { } }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!Enabled) return;
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken);
            try { await SeedAsync(stoppingToken); }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { throw; }
            catch (Exception exception) { logger.LogWarning(exception, "Could not restore recent audio jobs; newly saved news will still be prepared."); }
            while (!stoppingToken.IsCancellationRequested)
            {
                var job = queue.Take();
                if (job is null)
                {
                    await SaveStatusAsync(false, stoppingToken, force: true);
                    await available.WaitAsync(stoppingToken);
                    continue;
                }
                try
                {
                    using var owner = access?.ForBackgroundUser(job.OwnerId);
                    if (access is not null && !await access.CanUseAsync(PaidApiFeature.RecordedAudio, stoppingToken))
                    {
                        queue.Complete(job, prepared: false);
                        continue;
                    }
                    if (job.Article && !job.Extracted) await ExtractAsync(job, stoppingToken);
                    var batch = job.Parts.Skip(job.Index).Take(4).ToArray();
                    var ready = await audio.TryPrepareInBackgroundAsync(new HeadlineAudioRequest(batch, 3), stoppingToken);
                    if (!ready)
                    {
                        queue.Resume(job);
                        await SaveStatusAsync(false, stoppingToken);
                        await Task.Delay(TimeSpan.FromMilliseconds(500), stoppingToken);
                        continue;
                    }
                    preparedParts += batch.Length;
                    job.Index += batch.Length;
                    if (job.Index < job.Parts.Length) queue.Resume(job);
                    else if (!job.Article)
                    {
                        job.Article = true;
                        job.Index = 0;
                        queue.Resume(job);
                    }
                    else
                    {
                        preparedArticles++;
                        queue.Complete(job);
                    }
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { throw; }
                catch (Exception exception)
                {
                    logger.LogDebug(exception, "Background article audio preparation failed.");
                    if (++job.Failures < 2)
                    {
                        queue.Resume(job);
                        await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken);
                    }
                    else { failedArticles++; queue.Complete(job); }
                }
                await SaveStatusAsync(true, stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
        catch (Exception exception) { logger.LogWarning(exception, "Could not start background audio preparation."); }
    }

    private async Task SeedAsync(CancellationToken token)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<SignalDbContext>();
        var cutoff = DateTime.UtcNow.AddDays(-1);
        var administratorId = access?.AdministratorId;
        var grantedIds = PaidApiAccess.GrantedUserIds(database, PaidApiFeature.RecordedAudio);
        var articles = database.StoredNewsArticles.AsNoTracking().Where(article => article.LastSeenAtUtc >= cutoff);
        if (access is not null)
            articles = articles.Where(article => article.UserId == administratorId || grantedIds.Contains(article.UserId));
        var latest = await articles
            .OrderByDescending(article => article.PublishedAtUtc).ThenByDescending(article => article.Id)
            .Select(article => new { article.UserId, article.Url, article.Title, article.Summary }).Take(512).ToArrayAsync(token);
        // Restore the newest stories first without carrying tracked database entities.
        foreach (var article in latest.DistinctBy(article => article.Url).Take(128))
        {
            using var owner = access?.ForBackgroundUser(article.UserId);
            Enqueue(article.Url, article.Title, article.Summary);
        }
    }

    private async Task ExtractAsync(ArticleAudioPreparationJob job, CancellationToken token)
    {
        ArticleReaderResult? extracted = null;
        try
        {
            await using var scope = scopeFactory.CreateAsyncScope();
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
            deadline.CancelAfter(TimeSpan.FromSeconds(60));
            extracted = await scope.ServiceProvider.GetRequiredService<ArticleReaderService>().ReadAsync(job.Url, deadline.Token);
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
        catch (Exception exception) { logger.LogDebug(exception, "Background reader will use the feed summary."); }
        job.Parts = extracted is { Available: true, Article.Paragraphs.Count: > 0 }
            ? ArticleNarrationParts.Split(job.Title, extracted.Article.Paragraphs, audio.ArticlePartLength)
            : ArticleNarrationParts.Split(string.IsNullOrEmpty(job.Summary) || job.Summary == job.Title ? "" : job.Title,
                [string.IsNullOrEmpty(job.Summary) ? job.Title : job.Summary], audio.ArticlePartLength);
        job.Extracted = true;
    }

    private async Task SaveStatusAsync(bool active, CancellationToken token, bool force = false)
    {
        if (!force && DateTime.UtcNow - lastStatus < TimeSpan.FromSeconds(10)) return;
        lastStatus = DateTime.UtcNow;
        try
        {
            var directory = Path.Combine(environment.ContentRootPath, "App_Data");
            Directory.CreateDirectory(directory);
            var path = Path.Combine(directory, "article-audio-preparation.json");
            var temporary = path + ".tmp";
            await File.WriteAllTextAsync(temporary, JsonSerializer.Serialize(new {
                Engine = audio.EngineName, Enabled,
                QueuedArticles = queue.Count, Active = active, PreparedParts = preparedParts,
                PreparedArticles = preparedArticles, FailedArticles = failedArticles, UpdatedAt = DateTimeOffset.UtcNow
            }), token);
            File.Move(temporary, path, overwrite: true);
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
        catch (Exception exception) { logger.LogDebug(exception, "Could not save background audio status."); }
    }
}
