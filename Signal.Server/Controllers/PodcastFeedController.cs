using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Xml.Linq;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Signal.Server.Data;
using Signal.Server.Models;
using Signal.Server.Services;

namespace Signal.Server.Controllers;

[ApiController]
[Route("api/podcast")]
[ResponseCache(Location = ResponseCacheLocation.None, NoStore = true)]
public sealed class PodcastFeedController(
    SignalDbContext database,
    UserManager<ApplicationUser> userManager,
    IDataProtectionProvider dataProtection,
    ListeningQueueService listeningQueue,
    HeadlineAudioService headlineAudio,
    PaidApiAccess? paidApiAccess = null) : ControllerBase
{
    public const string ProtectionPurpose = "Signal.PodcastFeedToken.v1";
    private static readonly XNamespace ItunesNs = "http://www.itunes.com/dtds/podcast-1.0.dtd";
    private readonly IDataProtector protector = dataProtection.CreateProtector(ProtectionPurpose);

    [HttpGet]
    [Authorize]
    [EnableRateLimiting("account")]
    public async Task<IActionResult> GetStatus(CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();

        var active = await database.PodcastFeedTokens
            .AsNoTracking()
            .Where(item => item.UserId == userId && item.RevokedAtUtc == null)
            .OrderByDescending(item => item.CreatedAtUtc)
            .FirstOrDefaultAsync(cancellationToken);

        if (active is null)
        {
            return Ok(new PodcastFeedStatusResponse(
                Enabled: false,
                FeedUrl: null,
                ApplePodcastsUrl: null,
                IncludeQueue: true,
                IncludeDailyCast: true,
                IncludeBookmarks: false,
                EpisodeCount: 0,
                CreatedAt: null,
                LastAccessedAt: null));
        }

        string? rawToken = null;
        try
        {
            rawToken = string.IsNullOrEmpty(active.ProtectedToken) ? null : protector.Unprotect(active.ProtectedToken);
        }
        catch (CryptographicException)
        {
            rawToken = null;
        }

        var episodes = await BuildEpisodesAsync(active, cancellationToken);
        var origin = GetPublicOrigin();
        var feedUrl = rawToken is not null ? $"{origin}/api/podcast/feed/{rawToken}.xml" : null;
        var appleUrl = feedUrl is not null
            ? "podcast://" + feedUrl.Replace("https://", "", StringComparison.OrdinalIgnoreCase).Replace("http://", "", StringComparison.OrdinalIgnoreCase)
            : null;

        return Ok(new PodcastFeedStatusResponse(
            Enabled: feedUrl is not null,
            FeedUrl: feedUrl,
            ApplePodcastsUrl: appleUrl,
            IncludeQueue: active.IncludeQueue,
            IncludeDailyCast: active.IncludeDailyCast,
            IncludeBookmarks: active.IncludeBookmarks,
            EpisodeCount: episodes.Count,
            CreatedAt: DateTime.SpecifyKind(active.CreatedAtUtc, DateTimeKind.Utc),
            LastAccessedAt: active.LastAccessedAtUtc.HasValue
                ? DateTime.SpecifyKind(active.LastAccessedAtUtc.Value, DateTimeKind.Utc)
                : null));
    }

    [HttpPost]
    [Authorize]
    [EnableRateLimiting("account")]
    public async Task<IActionResult> Configure(
        [FromBody] ConfigurePodcastFeedRequest? request,
        CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();

        var includeQueue = request?.IncludeQueue ?? true;
        var includeDailyCast = request?.IncludeDailyCast ?? true;
        var includeBookmarks = request?.IncludeBookmarks ?? false;
        if (!includeQueue && !includeDailyCast && !includeBookmarks)
            return BadRequest(new { error = "Select at least one episode source for your podcast feed." });

        var now = DateTime.UtcNow;
        var activeTokens = await database.PodcastFeedTokens
            .Where(item => item.UserId == userId && item.RevokedAtUtc == null)
            .OrderByDescending(item => item.CreatedAtUtc)
            .ToListAsync(cancellationToken);

        var current = activeTokens.FirstOrDefault();
        string? rawToken = null;
        if (current is not null && request?.RotateToken != true)
        {
            try
            {
                rawToken = string.IsNullOrEmpty(current.ProtectedToken) ? null : protector.Unprotect(current.ProtectedToken);
            }
            catch (CryptographicException)
            {
                rawToken = null;
            }
        }

        if (current is null || rawToken is null || request?.RotateToken == true)
        {
            foreach (var old in activeTokens) old.RevokedAtUtc = now;

            rawToken = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(24));
            current = new PodcastFeedToken
            {
                Id = Guid.NewGuid().ToString("N"),
                UserId = userId,
                TokenHash = HashToken(rawToken),
                TokenPrefix = rawToken[..8],
                ProtectedToken = protector.Protect(rawToken),
                IncludeQueue = includeQueue,
                IncludeDailyCast = includeDailyCast,
                IncludeBookmarks = includeBookmarks,
                CreatedAtUtc = now,
            };
            database.PodcastFeedTokens.Add(current);
        }
        else
        {
            current.IncludeQueue = includeQueue;
            current.IncludeDailyCast = includeDailyCast;
            current.IncludeBookmarks = includeBookmarks;
        }

        await database.SaveChangesAsync(cancellationToken);

        var episodes = await BuildEpisodesAsync(current, cancellationToken);
        var origin = GetPublicOrigin();
        var feedUrl = $"{origin}/api/podcast/feed/{rawToken}.xml";
        var appleUrl = "podcast://" + feedUrl.Replace("https://", "", StringComparison.OrdinalIgnoreCase).Replace("http://", "", StringComparison.OrdinalIgnoreCase);

        return Ok(new PodcastFeedStatusResponse(
            Enabled: true,
            FeedUrl: feedUrl,
            ApplePodcastsUrl: appleUrl,
            IncludeQueue: current.IncludeQueue,
            IncludeDailyCast: current.IncludeDailyCast,
            IncludeBookmarks: current.IncludeBookmarks,
            EpisodeCount: episodes.Count,
            CreatedAt: DateTime.SpecifyKind(current.CreatedAtUtc, DateTimeKind.Utc),
            LastAccessedAt: current.LastAccessedAtUtc.HasValue
                ? DateTime.SpecifyKind(current.LastAccessedAtUtc.Value, DateTimeKind.Utc)
                : null));
    }

    [HttpDelete]
    [Authorize]
    [EnableRateLimiting("account")]
    public async Task<IActionResult> Revoke(CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();

        var now = DateTime.UtcNow;
        var active = await database.PodcastFeedTokens
            .Where(item => item.UserId == userId && item.RevokedAtUtc == null)
            .ToListAsync(cancellationToken);
        foreach (var item in active) item.RevokedAtUtc = now;
        if (active.Count > 0) await database.SaveChangesAsync(cancellationToken);
        return NoContent();
    }

    [HttpGet("feed/{token}.xml")]
    [AllowAnonymous]
    [EnableRateLimiting("audio")]
    public async Task<IActionResult> GetRssFeed(string token, CancellationToken cancellationToken)
    {
        SetPrivateNoIndexHeaders();
        var feedToken = await AuthenticateTokenAsync(token, updateLastAccessed: true, cancellationToken);
        if (feedToken is null) return NotFound();

        var user = await database.Users.AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == feedToken.UserId, cancellationToken);
        var ownerLabel = user is not null ? CommentsController.PublicName(user) : "Signal Listener";
        var episodes = await BuildEpisodesAsync(feedToken, cancellationToken);
        var origin = GetPublicOrigin();
        var xml = BuildRssXml(origin, token, ownerLabel, episodes);
        return Content(xml, "application/rss+xml; charset=utf-8");
    }

    [HttpGet("audio/{token}/{itemId}.wav")]
    [HttpHead("audio/{token}/{itemId}.wav")]
    [AllowAnonymous]
    [EnableRateLimiting("audio")]
    public async Task<IActionResult> GetEpisodeAudio(string token, string itemId, CancellationToken cancellationToken)
    {
        SetPrivateNoIndexHeaders();
        var feedToken = await AuthenticateTokenAsync(token, updateLastAccessed: false, cancellationToken);
        if (feedToken is null) return NotFound();

        var episodes = await BuildEpisodesAsync(feedToken, cancellationToken);
        var episode = episodes.FirstOrDefault(item => string.Equals(item.Id, itemId, StringComparison.Ordinal));
        if (episode is null) return NotFound();

        if (HttpMethods.IsHead(Request.Method))
        {
            Response.ContentType = "audio/wav";
            Response.Headers.AcceptRanges = "bytes";
            return Ok();
        }

        using var owner = paidApiAccess?.ForBackgroundUser(feedToken.UserId);
        var segments = TrimSegmentsToBudget(episode.NarrationSegments, maxChars: 14_000);
        var rendered = await headlineAudio.GenerateAsync(
            new HeadlineAudioRequest(segments, Seconds: 3),
            cancellationToken);
        return File(rendered.Wave, "audio/wav", enableRangeProcessing: true);
    }

    public static string BuildRssXml(
        string origin,
        string token,
        string ownerLabel,
        IReadOnlyList<PodcastEpisodeDescriptor> episodes)
    {
        var imageUrl = $"{origin}/icons/signal-medallion-512.png";
        var feedSelfUrl = $"{origin}/api/podcast/feed/{token}.xml";

        var channel = new XElement("channel",
            new XElement("title", $"Signal Briefing — {ownerLabel}"),
            new XElement("link", $"{origin}/"),
            new XElement("description", "Private Signal audio queue, Daily Cast briefing, and saved stories."),
            new XElement("language", "en-nz"),
            new XElement("lastBuildDate", DateTimeOffset.UtcNow.ToString("R", CultureInfo.InvariantCulture)),
            new XElement(ItunesNs + "author", "Signal"),
            new XElement(ItunesNs + "explicit", "false"),
            new XElement(ItunesNs + "type", "episodic"),
            new XElement(ItunesNs + "image", new XAttribute("href", imageUrl)),
            new XElement("image",
                new XElement("url", imageUrl),
                new XElement("title", $"Signal Briefing — {ownerLabel}"),
                new XElement("link", $"{origin}/")));

        foreach (var ep in episodes)
        {
            var audioUrl = $"{origin}/api/podcast/audio/{token}/{ep.Id}.wav";
            var estimatedChars = ep.NarrationSegments.Sum(s => s.Length);
            var estimatedSeconds = Math.Max(10, (int)Math.Round(estimatedChars / 14.0));
            var estimatedWaveBytes = Math.Max(32_000, estimatedSeconds * 32_000);

            channel.Add(new XElement("item",
                new XElement("title", ep.Title),
                new XElement("link", ep.LinkUrl),
                new XElement("guid", new XAttribute("isPermaLink", "false"), $"signal-podcast:{ep.Id}"),
                new XElement("pubDate", ep.PublishedAt.ToUniversalTime().ToString("R", CultureInfo.InvariantCulture)),
                new XElement("description", ep.Description),
                new XElement(ItunesNs + "author", ep.Source),
                new XElement(ItunesNs + "duration", estimatedSeconds.ToString(CultureInfo.InvariantCulture)),
                new XElement("enclosure",
                    new XAttribute("url", audioUrl),
                    new XAttribute("length", estimatedWaveBytes.ToString(CultureInfo.InvariantCulture)),
                    new XAttribute("type", "audio/wav"))));
        }

        var doc = new XDocument(
            new XDeclaration("1.0", "utf-8", null),
            new XElement("rss",
                new XAttribute("version", "2.0"),
                new XAttribute(XNamespace.Xmlns + "itunes", ItunesNs.NamespaceName),
                channel));

        return doc.Declaration + Environment.NewLine + doc.ToString();
    }

    private async Task<List<PodcastEpisodeDescriptor>> BuildEpisodesAsync(
        PodcastFeedToken feedToken,
        CancellationToken cancellationToken)
    {
        var episodes = new List<PodcastEpisodeDescriptor>();
        var origin = GetPublicOrigin();
        var seenUrls = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        if (feedToken.IncludeDailyCast)
        {
            var topStories = await database.StoredNewsArticles
                .AsNoTracking()
                .Where(a => a.UserId == feedToken.UserId)
                .OrderBy(a => a.IsRead)
                .ThenByDescending(a => a.PublishedAtUtc)
                .Take(6)
                .ToArrayAsync(cancellationToken);

            if (topStories.Length > 0)
            {
                var today = DateTimeOffset.UtcNow;
                var dayStamp = today.ToString("yyyyMMdd", CultureInfo.InvariantCulture);
                var segments = new List<string>
                {
                    $"Welcome to your Signal Daily Cast for {today:dddd, MMMM d}."
                };
                var notesLines = new List<string>();
                foreach (var story in topStories)
                {
                    var line = string.IsNullOrWhiteSpace(story.Summary)
                        ? $"{story.Source} reports: {story.Title}."
                        : $"{story.Source} reports: {story.Title}. {TruncateClean(story.Summary, 280)}";
                    segments.Add(line);
                    notesLines.Add($"• {story.Title} ({story.Source})");
                }
                segments.Add("That concludes your Signal Daily Cast.");

                episodes.Add(new PodcastEpisodeDescriptor(
                    Id: $"daily-{dayStamp}",
                    Title: $"Signal Daily Cast — {today:d MMM yyyy}",
                    Source: "Signal Daily Cast",
                    Description: string.Join("\n", notesLines),
                    LinkUrl: $"{origin}/",
                    PublishedAt: new DateTimeOffset(today.Year, today.Month, today.Day, 6, 0, 0, TimeSpan.Zero),
                    NarrationSegments: [.. segments]));
            }
        }

        if (feedToken.IncludeQueue)
        {
            try
            {
                var queueState = listeningQueue.Get(feedToken.UserId);
                if (queueState is { State: "active", Document.Items.Length: > 0 })
                {
                    var index = 0;
                    foreach (var item in queueState.Document.Items)
                    {
                        seenUrls.Add(item.Url);
                        var urlHash = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(item.Url)))[..16];
                        var parts = item.Parts.Where(p => !string.IsNullOrWhiteSpace(p))
                            .Select(p => TruncateClean(p, 900))
                            .ToArray();
                        if (parts.Length == 0) parts = [item.Title];

                        episodes.Add(new PodcastEpisodeDescriptor(
                            Id: $"queue-{urlHash}",
                            Title: item.Title,
                            Source: string.IsNullOrWhiteSpace(item.Source) ? "Listen Later" : item.Source,
                            Description: parts.Length > 1 ? parts[1] : item.Title,
                            LinkUrl: item.Url,
                            PublishedAt: queueState.UpdatedAt.AddMinutes(-index),
                            NarrationSegments: parts));
                        index++;
                    }
                }
            }
            catch (IOException)
            {
                // Ignore corrupted queue file when building podcast feed.
            }
        }

        if (feedToken.IncludeBookmarks)
        {
            var bookmarks = await database.StoredNewsArticles
                .AsNoTracking()
                .Where(a => a.UserId == feedToken.UserId && a.IsBookmarked)
                .OrderByDescending(a => a.BookmarkedAtUtc ?? a.PublishedAtUtc)
                .Take(10)
                .ToArrayAsync(cancellationToken);

            foreach (var bm in bookmarks)
            {
                if (!seenUrls.Add(bm.Url)) continue;
                var segments = BuildArticleSegments(bm);
                episodes.Add(new PodcastEpisodeDescriptor(
                    Id: $"bm-{bm.Id}",
                    Title: bm.Title,
                    Source: string.IsNullOrWhiteSpace(bm.Source) ? "Saved Bookmark" : bm.Source,
                    Description: string.IsNullOrWhiteSpace(bm.Summary) ? bm.Title : bm.Summary,
                    LinkUrl: bm.Url,
                    PublishedAt: new DateTimeOffset(DateTime.SpecifyKind(bm.BookmarkedAtUtc ?? bm.PublishedAtUtc, DateTimeKind.Utc)),
                    NarrationSegments: segments));
            }
        }

        return episodes;
    }

    private static string[] BuildArticleSegments(StoredNewsArticle article)
    {
        var list = new List<string>
        {
            string.IsNullOrWhiteSpace(article.Source) ? article.Title : $"{article.Title}. From {article.Source}."
        };
        var body = !string.IsNullOrWhiteSpace(article.FullText) ? article.FullText : article.Summary;
        if (!string.IsNullOrWhiteSpace(body))
        {
            foreach (var paragraph in body.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries))
            {
                var clean = TruncateClean(paragraph, 900);
                if (clean.Length > 0) list.Add(clean);
                if (list.Count >= 16) break;
            }
        }
        return [.. list];
    }

    private static string[] TrimSegmentsToBudget(IReadOnlyList<string> segments, int maxChars)
    {
        var result = new List<string>();
        var total = 0;
        foreach (var raw in segments)
        {
            var clean = TruncateClean(raw, 900);
            if (clean.Length == 0) continue;
            if (total + clean.Length > maxChars)
            {
                var remaining = maxChars - total;
                if (remaining >= 60) result.Add(TruncateClean(clean, remaining));
                break;
            }
            result.Add(clean);
            total += clean.Length;
        }
        return result.Count > 0 ? [.. result] : ["Signal audio episode."];
    }

    private static string TruncateClean(string value, int maxLen)
    {
        var collapsed = string.Join(' ', value.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return collapsed.Length <= maxLen ? collapsed : collapsed[..(maxLen - 1)] + "…";
    }

    private async Task<PodcastFeedToken?> AuthenticateTokenAsync(
        string token,
        bool updateLastAccessed,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(token) || token.Length != 48 || !token.All(char.IsAsciiHexDigit))
            return null;

        var hash = HashToken(token.ToLowerInvariant());
        var row = await database.PodcastFeedTokens
            .SingleOrDefaultAsync(item => item.TokenHash == hash && item.RevokedAtUtc == null, cancellationToken);
        if (row is null) return null;

        if (updateLastAccessed)
        {
            row.LastAccessedAtUtc = DateTime.UtcNow;
            await database.SaveChangesAsync(cancellationToken);
        }
        return row;
    }

    public static string HashToken(string rawToken) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(rawToken)));

    private string GetPublicOrigin() =>
        Request?.Host.HasValue == true
            ? $"{Request.Scheme}://{Request.Host}{Request.PathBase}"
            : "https://localhost";

    private void SetPrivateNoIndexHeaders()
    {
        Response.Headers.CacheControl = "private, no-store";
        Response.Headers["X-Robots-Tag"] = "noindex, nofollow";
        Response.Headers.XContentTypeOptions = "nosniff";
    }
}

public sealed record ConfigurePodcastFeedRequest(
    bool IncludeQueue = true,
    bool IncludeDailyCast = true,
    bool IncludeBookmarks = false,
    bool RotateToken = false);

public sealed record PodcastFeedStatusResponse(
    bool Enabled,
    string? FeedUrl,
    string? ApplePodcastsUrl,
    bool IncludeQueue,
    bool IncludeDailyCast,
    bool IncludeBookmarks,
    int EpisodeCount,
    DateTime? CreatedAt,
    DateTime? LastAccessedAt);

public sealed record PodcastEpisodeDescriptor(
    string Id,
    string Title,
    string Source,
    string Description,
    string LinkUrl,
    DateTimeOffset PublishedAt,
    string[] NarrationSegments);
