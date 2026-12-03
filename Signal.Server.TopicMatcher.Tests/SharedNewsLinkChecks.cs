using System.Net;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Logging.Abstractions;
using Signal.Server.Controllers;
using Signal.Server.Data;
using Signal.Server.Models;
using Signal.Server.Services;

internal static class SharedNewsLinkChecks
{
    private static readonly Uri FixtureArticleUri = new("https://93.184.216.34/news/story/125084/9916664");
    private static readonly Uri FixturePaywallUri = new("https://93.184.216.34/paywall-story");
    private static readonly Uri FixtureBlockedUri = new("https://93.184.216.34/blocked-story");

    private const string Paragraph =
        "Researchers and investors reviewed Berkshire Hathaway's multi-decade compounding model and value investing principles in detail across global equity markets.";

    public static async Task RunAsync()
    {
        RunShareParserAndTopicMatcherChecks();
        await RunExtractionChecksAsync();
        await RunImportAndReaderFallbackChecksAsync();
        Console.WriteLine("Shared news link checks passed: share snippet parsing, CJK topic matching, link extraction (full/metadata/403-blocked), topic routing, briefing persistence, and stored-text reader fallback.");
    }

    private static void Require(bool condition, string message)
    {
        if (!condition)
            throw new InvalidOperationException(message);
    }

    private static void RunShareParserAndTopicMatcherChecks()
    {
        var bare = SharedLinkParser.Parse("https://udn.com/news/story/125084/9916664");
        Require(bare.Url == "https://udn.com/news/story/125084/9916664", "Bare UDN URL failed to parse.");
        Require(bare.SharedTitle == "", "Bare URL should have empty SharedTitle.");

        var snippet = SharedLinkParser.Parse(
            "股神傳奇謝幕 巴菲特雪球哲學滾出金脈人脈 | 聯合新聞網 https://udn.com/news/story/125084/9916664。");
        Require(snippet.Url == "https://udn.com/news/story/125084/9916664", "Share snippet URL should trim trailing CJK punctuation.");
        Require(snippet.SharedTitle == "股神傳奇謝幕 巴菲特雪球哲學滾出金脈人脈", "Share snippet title extraction mismatch.");
        Require(snippet.SharedSource == "聯合新聞網", "Share snippet source extraction mismatch.");

        var upgraded = SharedLinkParser.Parse("http://udn.com/news/story/125084/9916664");
        Require(upgraded.Url == "https://udn.com/news/story/125084/9916664", "HTTP share URL should upgrade to HTTPS.");

        foreach (var bad in new[] { "", "no link here", "javascript:alert(1)" })
        {
            var threw = false;
            try { _ = SharedLinkParser.Parse(bad); }
            catch (ArgumentException) { threw = true; }
            Require(threw, $"Invalid share input '{bad}' must throw ArgumentException.");
        }

        Require(TopicMatcher.Matches("股神傳奇謝幕 巴菲特雪球哲學滾出金脈人脈", "巴菲特"),
            "TopicMatcher must match CJK topic inside CJK headline.");
        Require(!TopicMatcher.Matches("經濟日報投資理財專題", "巴菲特"),
            "TopicMatcher must not falsely match unrelated CJK headline.");
        Require(!TopicMatcher.Matches("Ukraine election reporting continues", "UK"),
            "TopicMatcher Latin word boundary behavior must remain intact.");
    }

    private static async Task RunExtractionChecksAsync()
    {
        var fullHtml = $$"""
            <!doctype html>
            <html>
            <head>
              <title>Value Investing Legacy - Global Finance</title>
              <meta property="og:title" content="Value Investing Legacy | Global Finance" />
              <meta property="og:site_name" content="Global Finance" />
              <meta property="og:description" content="How Warren Buffett built Berkshire Hathaway over six decades." />
              <meta property="og:image" content="/images/hero.jpg" />
              <meta property="article:published_time" content="2026-12-01T08:00:00Z" />
              <meta name="keywords" content="Warren Buffett, Berkshire Hathaway, Value Investing" />
              <script type="application/ld+json">
                {
                  "@type": "NewsArticle",
                  "headline": "Value Investing Legacy",
                  "publisher": { "name": "Global Finance" },
                  "datePublished": "2026-12-01T08:00:00Z",
                  "author": { "name": "Jane Doe" }
                }
              </script>
            </head>
            <body>
              <article>
                <p>Paragraph 1. {{Paragraph}}</p>
                <p>Paragraph 2. {{Paragraph}}</p>
                <p>Paragraph 3. {{Paragraph}}</p>
              </article>
            </body>
            </html>
            """;

        var paywallHtml = """
            <!doctype html>
            <html>
            <head>
              <meta property="og:title" content="Subscriber Analysis: Semiconductor Supply" />
              <meta property="og:site_name" content="Tech Insider" />
              <meta property="og:description" content="Foundry capacity shifts across East Asia." />
              <script type="application/ld+json">
                { "@type": "NewsArticle", "isAccessibleForFree": false, "headline": "Subscriber Analysis: Semiconductor Supply" }
              </script>
            </head>
            <body><article><p>Subscribe to continue reading.</p></article></body>
            </html>
            """;

        using var client = new HttpClient(new LinkFixtureHandler(new Dictionary<string, (HttpStatusCode Status, string Body)>
        {
            [FixtureArticleUri.AbsoluteUri] = (HttpStatusCode.OK, fullHtml),
            [FixturePaywallUri.AbsoluteUri] = (HttpStatusCode.OK, paywallHtml),
            [FixtureBlockedUri.AbsoluteUri] = (HttpStatusCode.Forbidden, "<html><title>Access Denied</title></html>"),
        }));
        using var cache = new MemoryCache(new MemoryCacheOptions());
        var reader = new ArticleReaderService(client, cache, NullLogger<ArticleReaderService>.Instance);

        var extracted = await reader.ExtractArticleLinkAsync(FixtureArticleUri.AbsoluteUri, CancellationToken.None);
        Require(extracted.Status == "extracted", $"Expected 'extracted', got '{extracted.Status}'.");
        Require(extracted.Title == "Value Investing Legacy", $"Unexpected extracted title: {extracted.Title}");
        Require(extracted.Source == "Global Finance", $"Unexpected extracted source: {extracted.Source}");
        Require(extracted.ImageUrl == "https://93.184.216.34/images/hero.jpg", $"Unexpected resolved og:image: {extracted.ImageUrl}");
        Require(extracted.Paragraphs.Count == 3, "Expected 3 extracted paragraphs.");
        Require(extracted.Keywords.Contains("Warren Buffett", StringComparer.OrdinalIgnoreCase), "Expected keywords extraction.");

        var paywalled = await reader.ExtractArticleLinkAsync(FixturePaywallUri.AbsoluteUri, CancellationToken.None);
        Require(paywalled.Status == "metadata_only" && paywalled.Paywalled, "Paywalled article with OG metadata should return metadata_only.");
        Require(paywalled.Title == "Subscriber Analysis: Semiconductor Supply", "Paywalled article title must survive.");

        var blocked = await reader.ExtractArticleLinkAsync(FixtureBlockedUri.AbsoluteUri, CancellationToken.None);
        Require(blocked.Status == "blocked", $"403 response must return 'blocked', got '{blocked.Status}'.");
        Require(blocked.Source == "93.184.216.34", $"Blocked fallback source should use host, got '{blocked.Source}'.");
        Require(blocked.Reason == ArticleReaderService.PublisherBlockedReason, "Blocked reason mismatch.");
    }

    private static async Task RunImportAndReaderFallbackChecksAsync()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();
        var dbOptions = new DbContextOptionsBuilder<SignalDbContext>()
            .UseSqlite(connection)
            .Options;

        await using var db = new SignalDbContext(dbOptions);
        await db.Database.EnsureCreatedAsync();

        const string userId = "shared-link-user";
        db.Users.Add(new ApplicationUser
        {
            Id = userId,
            UserName = "reader@example.com",
            NormalizedUserName = "READER@EXAMPLE.COM",
        });
        db.UserNewsPreferences.Add(new UserNewsPreferences
        {
            UserId = userId,
            TopicsJson = JsonSerializer.Serialize(new[] { "Warren Buffett", "Artificial intelligence", "巴菲特" }),
            GoogleEnabled = false,
            GdeltEnabled = false,
            RssFeedsJson = "[]",
        });
        await db.SaveChangesAsync();

        var fullHtml = $"""
            <!doctype html>
            <html>
            <head>
              <meta property="og:title" content="Warren Buffett Snowball Philosophy" />
              <meta property="og:site_name" content="Finance Daily" />
              <meta property="og:description" content="A look at Berkshire Hathaway and Warren Buffett's long-term strategy." />
            </head>
            <body>
              <article>
                <p>Section 1. {Paragraph}</p>
                <p>Section 2. {Paragraph}</p>
                <p>Section 3. {Paragraph}</p>
              </article>
            </body>
            </html>
            """;

        using var client = new HttpClient(new LinkFixtureHandler(new Dictionary<string, (HttpStatusCode Status, string Body)>
        {
            [FixtureArticleUri.AbsoluteUri] = (HttpStatusCode.OK, fullHtml),
            [FixtureBlockedUri.AbsoluteUri] = (HttpStatusCode.Forbidden, "<html><title>Access Denied</title></html>"),
        }));
        using var cache = new MemoryCache(new MemoryCacheOptions());
        var reader = new ArticleReaderService(client, cache, NullLogger<ArticleReaderService>.Instance);
        var importService = new SharedNewsImportService(
            db,
            reader,
            NullLogger<SharedNewsImportService>.Instance);

        var controller = new SharedNewsLinkController(importService, NullLogger<SharedNewsLinkController>.Instance)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                        [new Claim(ClaimTypes.NameIdentifier, userId)],
                        "TestAuth")),
                },
            },
        };

        var extractAction = await controller.ExtractLink(
            new ExtractNewsLinkRequest(FixtureArticleUri.AbsoluteUri),
            CancellationToken.None);
        var extractOk = extractAction as OkObjectResult
            ?? throw new InvalidOperationException("ExtractLink did not return 200 OK.");
        var extractPayload = (ExtractNewsLinkResponse)extractOk.Value!;
        Require(extractPayload.TopicMatches.Any(m => m.Topic == "Warren Buffett" && m.Selected),
            "Warren Buffett topic should be matched and auto-selected.");

        var importAction = await controller.ImportLink(
            new ImportNewsLinkRequest(
                extractPayload.FinalUrl,
                extractPayload.Title,
                extractPayload.Source,
                extractPayload.Summary,
                extractPayload.FullText,
                extractPayload.ImageUrl,
                extractPayload.PublishedAt,
                ["Warren Buffett", "Value Investing"],
                FollowNewTopics: true,
                Bookmark: true),
            CancellationToken.None);
        var importOk = importAction as OkObjectResult
            ?? throw new InvalidOperationException("ImportLink did not return 200 OK.");
        var importPayload = (ImportNewsLinkResponse)importOk.Value!;
        Require(importPayload.Created, "First import should report Created = true.");
        Require(importPayload.AddedTopics.SequenceEqual(["Value Investing"]), "New topic 'Value Investing' should be followed.");
        Require(importPayload.Article.Providers.Contains(TopicRefreshService.SharedLinkProvider),
            "Imported article must include 'Shared link' provider.");

        // Re-import the same URL with an extra CJK topic and verify topics merge on a single row.
        var reimportAction = await controller.ImportLink(
            new ImportNewsLinkRequest(
                extractPayload.FinalUrl,
                extractPayload.Title,
                extractPayload.Source,
                extractPayload.Summary,
                extractPayload.FullText,
                extractPayload.ImageUrl,
                extractPayload.PublishedAt,
                ["巴菲特"],
                FollowNewTopics: false,
                Bookmark: false),
            CancellationToken.None);
        var reimportPayload = (ImportNewsLinkResponse)((OkObjectResult)reimportAction).Value!;
        Require(!reimportPayload.Created, "Re-importing same URL must update existing row instead of duplicating.");
        Require(reimportPayload.Article.Topics.Contains("Warren Buffett") && reimportPayload.Article.Topics.Contains("巴菲特"),
            "Re-import must preserve existing topics and merge new topics.");
        Require(await db.StoredNewsArticles.CountAsync(a => a.UserId == userId) == 1,
            "Re-import must not create duplicate StoredNewsArticles rows.");

        // Verify TopicRefreshService.LoadBriefingAsync returns the shared article even when Google/GDELT/RSS are disabled.
        using var newsHttp = new HttpClient(new LinkFixtureHandler([]));
        var tempRoot = Path.Combine(Path.GetTempPath(), $"signal-shared-link-{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempRoot);
        try
        {
            var refreshService = new TopicRefreshService(
                db,
                new NewsService(newsHttp),
                new NoopEmailSender(),
                new PushNotificationService(db, new VapidKeyStore(new TempHostEnv(tempRoot), NullLogger<VapidKeyStore>.Instance), NullLogger<PushNotificationService>.Instance),
                NullLogger<TopicRefreshService>.Instance);
            var briefing = await refreshService.LoadBriefingAsync(userId, CancellationToken.None, "Value Investing");
            Require(briefing.Articles.Length == 1 && briefing.Articles[0].Url == extractPayload.FinalUrl,
                "Shared link article must appear in TopicRefreshService.LoadBriefingAsync even when external providers are disabled.");
        }
        finally
        {
            try { Directory.Delete(tempRoot, recursive: true); } catch { }
        }

        // Verify manually pasted text on a 403-blocked URL can be read back via ArticleReaderController.Get.
        var blockedText = $"Paragraph A. {Paragraph}\n\nParagraph B. {Paragraph}";
        await controller.ImportLink(
            new ImportNewsLinkRequest(
                FixtureBlockedUri.AbsoluteUri,
                "股神傳奇謝幕 巴菲特雪球哲學滾出金脈人脈",
                "聯合新聞網",
                "巴菲特生平與投資哲學。",
                blockedText,
                null,
                null,
                ["巴菲特"],
                FollowNewTopics: false,
                Bookmark: false),
            CancellationToken.None);

        var readerController = new ArticleReaderController(
            reader,
            NullLogger<ArticleReaderController>.Instance,
            database: db)
        {
            ControllerContext = controller.ControllerContext,
        };
        var readerAction = await readerController.Get(FixtureBlockedUri.AbsoluteUri, CancellationToken.None);
        var readerOk = readerAction as OkObjectResult
            ?? throw new InvalidOperationException("ArticleReaderController.Get did not return 200 OK.");
        var readerResult = (ArticleReaderResult)readerOk.Value!;
        Require(readerResult.Available && readerResult.Article!.Paragraphs.Count == 2,
            "ArticleReaderController.Get must fall back to stored FullText when publisher blocks live fetch.");
    }

    private sealed class LinkFixtureHandler(Dictionary<string, (HttpStatusCode Status, string Body)> responses) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var url = request.RequestUri?.AbsoluteUri ?? "";
            if (!responses.TryGetValue(url, out var entry))
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NotFound));
            }
            return Task.FromResult(new HttpResponseMessage(entry.Status)
            {
                Content = new StringContent(entry.Body, Encoding.UTF8, "text/html"),
            });
        }
    }

    private sealed class TempHostEnv(string contentRoot) : IWebHostEnvironment
    {
        public string WebRootPath { get; set; } = contentRoot;
        public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
        public string ApplicationName { get; set; } = "Signal.Server.Tests";
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
        public string ContentRootPath { get; set; } = contentRoot;
        public string EnvironmentName { get; set; } = "Development";
    }

    private sealed class NoopEmailSender : IAccountEmailSender
    {
        public Task SendConfirmationAsync(string email, string confirmationUrl, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task SendPasswordResetAsync(string email, string resetUrl, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task SendNewsSummaryAsync(string email, NewsSummaryDigest digest, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task SendSharedArticleAsync(string email, SharedArticleEmail sharedArticle, CancellationToken cancellationToken) => Task.CompletedTask;
    }
}
