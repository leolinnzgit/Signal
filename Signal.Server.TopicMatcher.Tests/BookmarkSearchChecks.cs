using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Signal.Server.Data;
using Signal.Server.Models;
using Signal.Server.Services;

internal static class BookmarkSearchChecks
{
    private static void Assert(bool condition, string message)
    {
        if (!condition) throw new Exception(message);
    }

    public static async Task RunAsync()
    {
        // 1. OData filter escaping and injection safety
        Assert(
            AzureBookmarkSearchIndex.BuildUserFilter("user-123") == "userId eq 'user-123'",
            "Expected clean OData userId filter.");
        Assert(
            AzureBookmarkSearchIndex.BuildUserFilter("o'connor") == "userId eq 'o''connor'",
            "OData filter must escape single quotes.");
        try
        {
            AzureBookmarkSearchIndex.BuildUserFilter("bad\nuser");
            throw new Exception("Control characters in userId filter must be rejected.");
        }
        catch (ArgumentException) { }

        // 2. Options validation
        var opts = new CortexNewsOptions
        {
            Enabled = true,
            Endpoint = "https://signal-search.search.windows.net/",
            QueryKey = "query-key-1234567890",
            BookmarksIndexName = "signal-bookmarks-v1"
        };
        Assert(opts.CanSearchBookmarks, "Valid bookmarks index name should enable bookmark search.");
        opts.BookmarksIndexName = "INVALID_INDEX";
        Assert(!opts.CanSearchBookmarks, "Uppercase/underscore Azure index name must be rejected.");

        // 3. Local archive fallback + strict tenant isolation + related bookmark self-exclusion
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();
        var dbOptions = new DbContextOptionsBuilder<SignalDbContext>()
            .UseSqlite(connection)
            .Options;

        var services = new ServiceCollection();
        services.AddDbContext<SignalDbContext>(o => o.UseSqlite(connection));
        await using var provider = services.BuildServiceProvider();

        await using (var initScope = provider.CreateAsyncScope())
        {
            var db = initScope.ServiceProvider.GetRequiredService<SignalDbContext>();
            await db.Database.EnsureCreatedAsync();
            db.Users.AddRange(
                new ApplicationUser { Id = "bm-user-a", UserName = "a@example.com", NormalizedUserName = "A@EXAMPLE.COM", Email = "a@example.com", NormalizedEmail = "A@EXAMPLE.COM" },
                new ApplicationUser { Id = "bm-user-b", UserName = "b@example.com", NormalizedUserName = "B@EXAMPLE.COM", Email = "b@example.com", NormalizedEmail = "B@EXAMPLE.COM" }
            );
            db.StoredNewsArticles.AddRange(
                new StoredNewsArticle
                {
                    UserId = "bm-user-a",
                    Url = "https://example.com/rbnz-housing",
                    Title = "Reserve Bank reviews New Zealand housing debt rules",
                    Source = "RNZ",
                    Summary = "Macroprudential lending ratios and mortgage rates.",
                    TopicsJson = "[\"Economy\",\"Housing\"]",
                    PublishedAtUtc = DateTime.UtcNow.AddDays(-5),
                    IsBookmarked = true,
                    BookmarkedAtUtc = DateTime.UtcNow.AddDays(-2),
                },
                new StoredNewsArticle
                {
                    UserId = "bm-user-a",
                    Url = "https://example.com/rbnz-rates",
                    Title = "Monetary policy update from Reserve Bank",
                    Source = "BusinessDesk",
                    Summary = "Official cash rate outlook and housing inflation.",
                    TopicsJson = "[\"Economy\"]",
                    PublishedAtUtc = DateTime.UtcNow.AddDays(-1),
                    IsBookmarked = true,
                    BookmarkedAtUtc = DateTime.UtcNow,
                },
                new StoredNewsArticle
                {
                    UserId = "bm-user-a",
                    Url = "https://example.com/unbookmarked-story",
                    Title = "Housing construction slows in Wellington",
                    Source = "Stuff",
                    Summary = "Unbookmarked story must not appear in saved bookmark search.",
                    PublishedAtUtc = DateTime.UtcNow,
                    IsBookmarked = false,
                },
                new StoredNewsArticle
                {
                    UserId = "bm-user-b",
                    Url = "https://example.com/user-b-secret-housing",
                    Title = "Confidential Reserve Bank housing briefing for User B",
                    Source = "NZ Herald",
                    Summary = "Belongs strictly to another user.",
                    PublishedAtUtc = DateTime.UtcNow,
                    IsBookmarked = true,
                    BookmarkedAtUtc = DateTime.UtcNow,
                }
            );
            await db.SaveChangesAsync();
        }

        var searchService = new BookmarkSearchService(
            new DummyClientFactory(),
            Options.Create(new CortexNewsOptions { Enabled = false }),
            new UnavailableEmbeddings(),
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<BookmarkSearchService>.Instance);

        var userAHits = await searchService.SearchAsync("bm-user-a", "Reserve Bank housing", 5, CancellationToken.None);
        Assert(userAHits is not null && userAHits.Length == 2, $"Expected 2 bookmarked hits for User A, got {userAHits?.Length}.");
        Assert(!userAHits!.Any(h => h.Url.Contains("unbookmarked", StringComparison.Ordinal)), "Unbookmarked stories must be excluded.");
        Assert(!userAHits!.Any(h => h.Url.Contains("user-b", StringComparison.Ordinal)), "Another user's bookmarks must never leak.");

        var related = await searchService.FindRelatedBookmarksAsync(
            "bm-user-a",
            "https://example.com/rbnz-housing",
            "Reserve Bank reviews New Zealand housing debt rules",
            "Macroprudential lending ratios.",
            CancellationToken.None);
        Assert(related is not null && related.Length == 1 && related[0].Url == "https://example.com/rbnz-rates",
            "FindRelatedBookmarksAsync must exclude the active story URL and return other matching bookmarks.");

        Console.WriteLine("Bookmark semantic search checks passed: OData escaping, index validation, local fallback, bookmark filtering, and tenant isolation.");
    }

    private sealed class DummyClientFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new();
    }

    private sealed class UnavailableEmbeddings : ICortexNewsEmbeddings
    {
        public bool IsAvailable => false;
        public ValueTask<float[]> EmbedAsync(string text, CancellationToken cancellationToken) =>
            throw new NotSupportedException();
    }
}
