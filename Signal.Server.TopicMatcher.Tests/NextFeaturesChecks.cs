using System.Security.Claims;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Signal.Server.Controllers;
using Signal.Server.Data;
using Signal.Server.Models;
using Signal.Server.Services;

internal static class NextFeaturesChecks
{
    internal static async Task RunAsync()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddDataProtection();
        services.AddDbContext<SignalDbContext>(opts => opts.UseSqlite(connection));
        services.AddIdentityCore<ApplicationUser>(opts =>
            {
                opts.User.RequireUniqueEmail = true;
            })
            .AddEntityFrameworkStores<SignalDbContext>();

        await using var provider = services.BuildServiceProvider();
        using var scope = provider.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<SignalDbContext>();
        var userManager = scope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();
        var dataProtection = scope.ServiceProvider.GetRequiredService<IDataProtectionProvider>();

        await db.Database.EnsureCreatedAsync();
        await NextFeaturesSchema.UpgradeAsync(db);
        // Verify idempotency
        await NextFeaturesSchema.UpgradeAsync(db);

        var alice = new ApplicationUser
        {
            Id = "user-alice",
            UserName = "alice@example.com",
            Email = "alice@example.com",
            EmailConfirmed = true,
        };
        var bob = new ApplicationUser
        {
            Id = "user-bob",
            UserName = "bob@example.com",
            Email = "bob@example.com",
            EmailConfirmed = true,
        };
        Check((await userManager.CreateAsync(alice)).Succeeded, "Create Alice user");
        Check((await userManager.CreateAsync(bob)).Succeeded, "Create Bob user");

        // 1. Mute Rules & TopicRefreshService filtering
        var muteController = WithUser(new MuteRulesController(db, userManager), alice);
        var createMuteRes = await muteController.Create(
            new CreateMuteRuleRequest("keyword", "Celebrity Gossip", null, 24),
            CancellationToken.None) as ObjectResult;
        Check(createMuteRes?.StatusCode == StatusCodes.Status201Created, "Mute rule created");
        var createdRule = (MuteRuleResponse)createMuteRes!.Value!;
        Check(createdRule.Kind == "keyword" && !createdRule.IsPermanent, "Mute rule has snooze expiry");

        db.UserNewsPreferences.Add(new UserNewsPreferences
        {
            UserId = alice.Id,
            TopicsJson = "[\"Technology\",\"Markets\"]",
            GoogleEnabled = true,
            GdeltEnabled = true,
            RssFeedsJson = "[]",
        });
        var nowUtc = DateTime.UtcNow;
        db.StoredNewsArticles.AddRange(
            new StoredNewsArticle
            {
                UserId = alice.Id,
                Url = "https://example.com/muted-story",
                Title = "Celebrity gossip dominates social feeds",
                Source = "Example Wire",
                Summary = "Noise article",
                TopicsJson = "[\"Technology\"]",
                ProvidersJson = "[\"Google News\"]",
                PublishedAtUtc = nowUtc,
                FirstSeenAtUtc = nowUtc,
                LastSeenAtUtc = nowUtc,
            },
            new StoredNewsArticle
            {
                UserId = alice.Id,
                Url = "https://example.com/clean-story",
                Title = "Semiconductor fab capacity expands in 2027",
                Source = "Reuters",
                Summary = "Clean signal story",
                TopicsJson = "[\"Technology\"]",
                ProvidersJson = "[\"Google News\"]",
                PublishedAtUtc = nowUtc,
                FirstSeenAtUtc = nowUtc,
                LastSeenAtUtc = nowUtc,
                IsRead = true,
                ReadAtUtc = nowUtc,
                IsBookmarked = true,
                BookmarkedAtUtc = nowUtc,
            });
        await db.SaveChangesAsync();

        using var httpClient = new HttpClient();
        var newsService = new NewsService(httpClient);
        var refreshService = new TopicRefreshService(
            db,
            newsService,
            new NoOpEmailSender(),
            null!,
            NullLogger<TopicRefreshService>.Instance);

        var briefing = await refreshService.LoadBriefingAsync(alice.Id, CancellationToken.None);
        Check(briefing.Articles.Length == 1 && briefing.Articles[0].Url == "https://example.com/clean-story",
            "Muted keyword story excluded from briefing while clean story remains");

        // 2. Private Highlights, Margin Notes & Markdown Export
        var highlightsController = WithUser(new ArticleHighlightsController(db, userManager), alice);
        var hlCreated = await highlightsController.Create(
            new CreateHighlightRequest(
                "https://example.com/clean-story",
                "Semiconductor fab capacity expands in 2027",
                "Reuters",
                "Semiconductor fab capacity expands",
                "Context paragraph",
                "Important supply-chain takeaway",
                "green",
                0),
            CancellationToken.None) as ObjectResult;
        Check(hlCreated?.StatusCode == StatusCodes.Status201Created, "Highlight created");
        var hlDto = (HighlightResponse)hlCreated!.Value!;
        Check(hlDto.Color == "green" && hlDto.Note.Contains("supply-chain"), "Highlight persisted color and note");

        var mdExport = await highlightsController.ExportMarkdown(CancellationToken.None) as FileContentResult;
        Check(mdExport is not null, "Markdown export returned file");
        var mdText = System.Text.Encoding.UTF8.GetString(mdExport!.FileContents);
        Check(mdText.Contains("> Semiconductor fab capacity expands") && mdText.Contains("Important supply-chain takeaway"),
            "Markdown export contains quote and margin note");

        // 3. Reading & Listening Insights + 5-Hour Quota Pacing
        var tempDir = Path.Combine(Path.GetTempPath(), "signal-next-features-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tempDir);
        try
        {
            var listeningTime = new ListeningTimeService(Path.Combine(tempDir, "listening-time.db"));
            listeningTime.Record(alice.Id,
            [
                new ListeningTimeReport(Guid.NewGuid().ToString("N"), "recorded", DateTimeOffset.UtcNow.AddMinutes(-10).ToUnixTimeMilliseconds(), 120_000),
            ]);

            var insightsController = WithUser(new ReadingInsightsController(db, userManager, listeningTime), alice);
            var insightsOk = await insightsController.GetReadingInsights(30, 0, null, CancellationToken.None) as OkObjectResult;
            Check(insightsOk is not null, "Reading insights returned 200 OK");
            var insights = (ReadingInsightsResponse)insightsOk!.Value!;
            Check(insights.ArticlesReadInWindow == 1, "Insights counted read story");
            Check(insights.TotalHighlights == 1, "Insights counted saved highlight");
            Check(insights.CurrentStreakDays >= 1, "Insights computed active streak");
            Check(insights.VoicePacing.UsedMs == 120_000, "Insights included recorded Signal voice milliseconds");
            Check(insights.StaleTopics.Any(s => s.Topic == "Markets"), "Insights detected unread Markets as a stale blind-spot topic");

            // 4. Private Podcast RSS Feed
            var queueService = new ListeningQueueService(Path.Combine(tempDir, "queue"));
            queueService.Apply(alice.Id, new ListeningQueueMutation(
                NativeNotificationService.AccountKey(alice.Id),
                "0",
                Guid.NewGuid().ToString("N"),
                "save",
                new ListeningQueueDocument(
                [
                    new ListeningProgressDocument(
                        "https://example.com/queue-1",
                        "Queued Audio Analysis",
                        "Signal Wire",
                        ["Queued Audio Analysis.", "First spoken section."],
                        0)
                ],
                "https://example.com/queue-1")));

            var fakeHeadlineAudio = new HeadlineAudioService(
                (req, _) => Task.FromResult(new HeadlineAudio([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4], [0.0])),
                TimeSpan.FromSeconds(5),
                TimeSpan.FromSeconds(5),
                windowsOnly: false);

            var podcastController = WithUser(
                new PodcastFeedController(db, userManager, dataProtection, queueService, fakeHeadlineAudio),
                alice);

            var configuredRes = await podcastController.Configure(
                new ConfigurePodcastFeedRequest(IncludeQueue: true, IncludeDailyCast: true, IncludeBookmarks: true),
                CancellationToken.None) as OkObjectResult;
            Check(configuredRes is not null, "Podcast feed configured");
            var podcastStatus = (PodcastFeedStatusResponse)configuredRes!.Value!;
            Check(podcastStatus.Enabled && podcastStatus.FeedUrl is not null && podcastStatus.EpisodeCount >= 2,
                "Podcast feed URL generated with queue + Daily Cast episodes");

            var rawToken = Path.GetFileNameWithoutExtension(new Uri(podcastStatus.FeedUrl!).AbsolutePath);
            var rssResult = await podcastController.GetRssFeed(rawToken, CancellationToken.None) as ContentResult;
            Check(rssResult is not null && rssResult.Content!.Contains("<enclosure") && rssResult.Content.Contains("Queued Audio Analysis"),
                "Podcast RSS XML includes valid <enclosure> and Listen Later episode");

            await podcastController.Revoke(CancellationToken.None);
            var afterRevoke = await podcastController.GetRssFeed(rawToken, CancellationToken.None);
            Check(afterRevoke is NotFoundResult, "Revoked podcast token immediately returns 404");
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            if (Directory.Exists(tempDir)) Directory.Delete(tempDir, recursive: true);
        }

        // 5. Collaborative Reading Lists with Friends + Public Digest XSS Escaping
        var (u1, u2) = string.CompareOrdinal(alice.Id, bob.Id) < 0 ? (alice.Id, bob.Id) : (bob.Id, alice.Id);
        db.FriendRelationships.Add(new FriendRelationship
        {
            UserOneId = u1,
            UserTwoId = u2,
            RequestedByUserId = alice.Id,
            Status = "Accepted",
            CreatedAtUtc = nowUtc,
            UpdatedAtUtc = nowUtc,
        });
        await db.SaveChangesAsync();

        var aliceCollections = WithUser(new ReadingCollectionsController(db, userManager), alice);
        var createdColRes = await aliceCollections.Create(
            new CreateCollectionRequest("Weekend AI Reads", "Co-curated research", "🚀"),
            CancellationToken.None) as ObjectResult;
        Check(createdColRes?.StatusCode == StatusCodes.Status201Created, "Reading collection created");
        var colDetail = (CollectionDetailDto)createdColRes!.Value!;

        var invitedRes = await aliceCollections.AddMember(
            colDetail.Id,
            new AddCollectionMemberRequest(bob.Id, "editor"),
            CancellationToken.None) as OkObjectResult;
        Check(invitedRes is not null, "Invited accepted friend Bob as co-editor");

        var bobCollections = WithUser(new ReadingCollectionsController(db, userManager), bob);
        var addedItemRes = await bobCollections.AddItem(
            colDetail.Id,
            new AddCollectionItemRequest(
                "https://example.com/shared-research",
                "Transformer Inference Efficiency <script>alert(1)</script>",
                "ArXiv",
                "Summary text",
                "",
                "Must read section 3"),
            CancellationToken.None) as ObjectResult;
        Check(addedItemRes?.StatusCode == StatusCodes.Status201Created, "Friend co-editor added story to shared list");

        var sharedPatch = await aliceCollections.Update(
            colDetail.Id,
            new UpdateCollectionRequest(EnablePublicShare: true),
            CancellationToken.None) as OkObjectResult;
        var sharedDto = (CollectionDetailDto)sharedPatch!.Value!;
        Check(sharedDto.PublicShareUrl is not null, "Public digest URL enabled");
        var slug = sharedDto.PublicShareUrl!.Split('/').Last();
        var digestPage = await aliceCollections.ViewPublicDigest(slug, CancellationToken.None) as ContentResult;
        Check(digestPage is not null
            && digestPage.Content!.Contains("&lt;script&gt;alert(1)&lt;/script&gt;")
            && !digestPage.Content.Contains("<script>alert(1)</script>"),
            "Public collection digest HTML safely escapes titles and notes");

        // 6. Direct Messaging Reactions & Full-History Search
        var aliceSocial = WithUser(
            new SocialController(db, userManager, new NoOpEmailSender(), NullLogger<SocialController>.Instance),
            alice);
        var sentMsgRes = await aliceSocial.SendMessage(
            new SendMessageRequest(bob.Id, "Check out https://rnz.co.nz/pacific-report on trade corridors!"),
            CancellationToken.None) as OkObjectResult;
        Check(sentMsgRes is not null, "Sent DM");
        var sentMsg = (DirectMessageResponse)sentMsgRes!.Value!;

        var bobSocial = WithUser(
            new SocialController(db, userManager, new NoOpEmailSender(), NullLogger<SocialController>.Instance),
            bob);
        var reactRes = await bobSocial.ToggleReaction(
            sentMsg.Id,
            new ToggleReactionRequest("🔥"),
            CancellationToken.None) as OkObjectResult;
        Check(reactRes is not null, "Friend reacted to DM");
        var reactedDto = (ToggleReactionResponse)reactRes!.Value!;
        Check(reactedDto.Reactions.Length == 1 && reactedDto.Reactions[0].Emoji == "🔥" && reactedDto.Reactions[0].Count == 1,
            "Reaction count recorded accurately");

        var searchRes = await bobSocial.SearchMessages(alice.Id, "trade corridors", 20, CancellationToken.None) as OkObjectResult;
        Check(searchRes is not null, "Conversation search succeeded");
        var searchDto = (MessageSearchResponse)searchRes!.Value!;
        Check(searchDto.TotalMatches == 1 && searchDto.Results[0].Reactions![0].Emoji == "🔥",
            "Conversation search returned matched message with its emoji reactions");

        Console.WriteLine("Next-generation feature checks passed: mute/snooze filtering, highlights & Markdown export, reading/voice pacing insights, private podcast RSS, collaborative reading lists, and DM reactions/search.");
    }

    private static T WithUser<T>(T controller, ApplicationUser user) where T : ControllerBase
    {
        var identity = new ClaimsIdentity(
        [
            new Claim(ClaimTypes.NameIdentifier, user.Id),
            new Claim(ClaimTypes.Name, user.UserName ?? user.Email ?? user.Id),
            new Claim(ClaimTypes.Email, user.Email ?? ""),
        ], "TestAuth");
        var httpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(identity),
        };
        httpContext.Request.Scheme = "https";
        httpContext.Request.Host = new HostString("signal.example.com");
        controller.ControllerContext = new ControllerContext { HttpContext = httpContext };
        return controller;
    }

    private static void Check(bool condition, string description)
    {
        if (!condition)
            throw new InvalidOperationException($"NextFeaturesChecks failed: {description}");
    }

    private sealed class NoOpEmailSender : IAccountEmailSender
    {
        public Task SendConfirmationAsync(string email, string confirmationUrl, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task SendPasswordResetAsync(string email, string resetUrl, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task SendNewsSummaryAsync(string email, NewsSummaryDigest digest, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task SendSharedArticleAsync(string email, SharedArticleEmail sharedArticle, CancellationToken cancellationToken) => Task.CompletedTask;
    }
}
