using System.Globalization;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Signal.Server.Data;
using Signal.Server.Models;
using Signal.Server.Services;

namespace Signal.Server.Controllers;

[ApiController]
[Authorize]
[EnableRateLimiting("account")]
[Route("api/insights")]
[ResponseCache(Location = ResponseCacheLocation.None, NoStore = true)]
public sealed class ReadingInsightsController(
    SignalDbContext database,
    UserManager<ApplicationUser> userManager,
    ListeningTimeService listeningTime) : ControllerBase
{
    public const long MonthlyVoiceAllowanceMs = 5L * 60 * 60 * 1000;

    [HttpGet("reading")]
    public async Task<IActionResult> GetReadingInsights(
        [FromQuery] int days = 30,
        [FromQuery] int tzOffsetMinutes = 0,
        [FromQuery] string? monthStart = null,
        CancellationToken cancellationToken = default)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();

        var windowDays = Math.Clamp(days, 7, 60);
        var clampedOffset = Math.Clamp(tzOffsetMinutes, -840, 840);
        var userOffset = TimeSpan.FromMinutes(-clampedOffset); // JS getTimezoneOffset() is UTC - local
        var nowUtc = DateTimeOffset.UtcNow;
        var localNow = nowUtc.ToOffset(userOffset);

        DateTimeOffset monthStartOffset;
        if (!string.IsNullOrWhiteSpace(monthStart) && DateTimeOffset.TryParse(
                monthStart, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var parsedMonthStart))
        {
            monthStartOffset = parsedMonthStart;
        }
        else
        {
            monthStartOffset = new DateTimeOffset(localNow.Year, localNow.Month, 1, 0, 0, 0, userOffset);
        }

        var localTodayStart = new DateTimeOffset(localNow.Year, localNow.Month, localNow.Day, 0, 0, 0, userOffset);
        var windowStart = localTodayStart.AddDays(-(windowDays - 1));
        var staleCutoffUtc = nowUtc.UtcDateTime.AddDays(-14);

        var preferences = await database.UserNewsPreferences
            .AsNoTracking()
            .SingleOrDefaultAsync(item => item.UserId == userId, cancellationToken);
        var followedTopics = DeserializeTopics(preferences?.TopicsJson);

        var articles = await database.StoredNewsArticles
            .AsNoTracking()
            .Where(item => item.UserId == userId)
            .Select(item => new
            {
                item.Source,
                item.TopicsJson,
                item.IsRead,
                item.ReadAtUtc,
                item.IsBookmarked,
                item.LastSeenAtUtc,
            })
            .ToArrayAsync(cancellationToken);

        int highlightsTotal = 0;
        try
        {
            highlightsTotal = await database.ArticleHighlights.CountAsync(item => item.UserId == userId, cancellationToken);
        }
        catch (Microsoft.Data.Sqlite.SqliteException)
        {
            highlightsTotal = 0;
        }

        var dailyBuckets = new Dictionary<string, (int ArticlesRead, long RecordedMs, long BrowserMs)>(StringComparer.Ordinal);
        for (var i = 0; i < windowDays; i++)
        {
            var d = windowStart.AddDays(i);
            dailyBuckets[d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)] = (0, 0, 0);
        }

        var topicReadsWindow = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var topicReads14d = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var topicUnreadCounts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var publisherReads = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);

        var totalReadWindow = 0;
        var totalBookmarked = 0;

        foreach (var art in articles)
        {
            if (art.IsBookmarked) totalBookmarked++;
            var artTopics = DeserializeTopics(art.TopicsJson);

            if (!art.IsRead)
            {
                foreach (var t in artTopics)
                    topicUnreadCounts[t] = topicUnreadCounts.GetValueOrDefault(t) + 1;
                continue;
            }

            if (art.ReadAtUtc.HasValue)
            {
                var readUtc = new DateTimeOffset(DateTime.SpecifyKind(art.ReadAtUtc.Value, DateTimeKind.Utc));
                if (readUtc.UtcDateTime >= staleCutoffUtc)
                {
                    foreach (var t in artTopics)
                        topicReads14d.Add(TopicRefreshService.NormalizeTopicKey(t));
                }

                if (readUtc >= windowStart)
                {
                    totalReadWindow++;
                    var localRead = readUtc.ToOffset(userOffset);
                    var key = localRead.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                    if (dailyBuckets.TryGetValue(key, out var bucket))
                        dailyBuckets[key] = (bucket.ArticlesRead + 1, bucket.RecordedMs, bucket.BrowserMs);

                    foreach (var t in artTopics)
                        topicReadsWindow[t] = topicReadsWindow.GetValueOrDefault(t) + 1;

                    if (!string.IsNullOrWhiteSpace(art.Source))
                        publisherReads[art.Source.Trim()] = publisherReads.GetValueOrDefault(art.Source.Trim()) + 1;
                }
            }
        }

        var listeningSummary = listeningTime.Summarize(userId, monthStartOffset);
        var slices = listeningTime.GetSlicesSince(userId, windowStart);
        foreach (var slice in slices)
        {
            var sliceLocal = DateTimeOffset.FromUnixTimeMilliseconds(slice.StartedAt).ToOffset(userOffset);
            var key = sliceLocal.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            if (!dailyBuckets.TryGetValue(key, out var bucket)) continue;
            if (slice.Kind == "recorded")
                dailyBuckets[key] = (bucket.ArticlesRead, bucket.RecordedMs + slice.Milliseconds, bucket.BrowserMs);
            else
                dailyBuckets[key] = (bucket.ArticlesRead, bucket.RecordedMs, bucket.BrowserMs + slice.Milliseconds);
        }

        var dailyPoints = dailyBuckets
            .OrderBy(kv => kv.Key, StringComparer.Ordinal)
            .Select(kv => new DailyInsightPoint(
                kv.Key,
                kv.Value.ArticlesRead,
                kv.Value.RecordedMs,
                kv.Value.BrowserMs))
            .ToArray();

        var (currentStreak, longestStreak) = ComputeStreaks(dailyPoints);
        var pacing = ComputeQuotaPacing(listeningSummary.Period.RecordedMilliseconds, MonthlyVoiceAllowanceMs, localNow);

        var topTopics = topicReadsWindow
            .OrderByDescending(kv => kv.Value)
            .ThenBy(kv => kv.Key, StringComparer.OrdinalIgnoreCase)
            .Take(8)
            .Select(kv => new RankedCountItem(kv.Key, kv.Value))
            .ToArray();

        var topPublishers = publisherReads
            .OrderByDescending(kv => kv.Value)
            .ThenBy(kv => kv.Key, StringComparer.OrdinalIgnoreCase)
            .Take(8)
            .Select(kv => new RankedCountItem(kv.Key, kv.Value))
            .ToArray();

        var staleTopics = followedTopics
            .Where(topic => !topicReads14d.Contains(TopicRefreshService.NormalizeTopicKey(topic)))
            .Select(topic => new StaleTopicItem(
                topic,
                topicUnreadCounts.GetValueOrDefault(topic)))
            .OrderByDescending(item => item.UnreadCount)
            .ThenBy(item => item.Topic, StringComparer.OrdinalIgnoreCase)
            .ToArray();

        return Ok(new ReadingInsightsResponse(
            WindowDays: windowDays,
            ArticlesReadInWindow: totalReadWindow,
            TotalStoredArticles: articles.Length,
            TotalBookmarks: totalBookmarked,
            TotalHighlights: highlightsTotal,
            CurrentStreakDays: currentStreak,
            LongestStreakDays: longestStreak,
            VoicePacing: pacing,
            Daily: dailyPoints,
            TopTopics: topTopics,
            TopPublishers: topPublishers,
            StaleTopics: staleTopics));
    }

    public static (int CurrentStreak, int LongestStreak) ComputeStreaks(IReadOnlyList<DailyInsightPoint> orderedDays)
    {
        if (orderedDays.Count == 0) return (0, 0);
        static bool Active(DailyInsightPoint p) => p.ArticlesRead > 0 || (p.RecordedMs + p.BrowserMs) >= 30_000;

        var longest = 0;
        var run = 0;
        foreach (var day in orderedDays)
        {
            if (Active(day))
            {
                run++;
                if (run > longest) longest = run;
            }
            else
            {
                run = 0;
            }
        }

        // Current streak counts backwards from today (or yesterday if today hasn't started activity yet)
        var current = 0;
        var idx = orderedDays.Count - 1;
        if (!Active(orderedDays[idx]) && idx > 0) idx--;
        while (idx >= 0 && Active(orderedDays[idx]))
        {
            current++;
            idx--;
        }
        return (current, longest);
    }

    public static VoiceQuotaPacing ComputeQuotaPacing(
        long usedRecordedMs,
        long allowanceMs,
        DateTimeOffset localNow)
    {
        var daysInMonth = DateTime.DaysInMonth(localNow.Year, localNow.Month);
        var elapsedDays = Math.Max(1.0, (localNow.Day - 1) + Math.Max(0.25, localNow.TimeOfDay.TotalDays));
        var remainingDays = Math.Max(0.0, daysInMonth - elapsedDays);
        var dailyRate = usedRecordedMs / elapsedDays;
        var projectedMonthEndMs = (long)Math.Round(dailyRate * daysInMonth);
        var remainingAllowanceMs = Math.Max(0L, allowanceMs - usedRecordedMs);
        var recommendedDailyRemainingMs = remainingDays >= 0.5
            ? (long)Math.Round(remainingAllowanceMs / remainingDays)
            : remainingAllowanceMs;

        string status;
        string? depletionDate = null;
        if (usedRecordedMs >= allowanceMs)
        {
            status = "exhausted";
            depletionDate = localNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        }
        else if (projectedMonthEndMs > allowanceMs * 1.05)
        {
            status = "over_pace";
            if (dailyRate > 0)
            {
                var daysUntilDepletion = remainingAllowanceMs / dailyRate;
                depletionDate = localNow.AddDays(daysUntilDepletion).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            }
        }
        else if (projectedMonthEndMs >= allowanceMs * 0.75)
        {
            status = "on_track";
        }
        else
        {
            status = "under";
        }

        return new VoiceQuotaPacing(
            UsedMs: usedRecordedMs,
            AllowanceMs: allowanceMs,
            ProjectedMonthEndMs: projectedMonthEndMs,
            RecommendedDailyRemainingMs: recommendedDailyRemainingMs,
            DaysElapsed: Math.Round(elapsedDays, 1),
            DaysInMonth: daysInMonth,
            Status: status,
            EstimatedDepletionDate: depletionDate);
    }

    private static string[] DeserializeTopics(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try
        {
            return JsonSerializer.Deserialize<string[]>(json) ?? [];
        }
        catch (JsonException)
        {
            return [];
        }
    }
}

public sealed record DailyInsightPoint(
    string Date,
    int ArticlesRead,
    long RecordedMs,
    long BrowserMs);

public sealed record RankedCountItem(
    string Name,
    int Count);

public sealed record StaleTopicItem(
    string Topic,
    int UnreadCount);

public sealed record VoiceQuotaPacing(
    long UsedMs,
    long AllowanceMs,
    long ProjectedMonthEndMs,
    long RecommendedDailyRemainingMs,
    double DaysElapsed,
    int DaysInMonth,
    string Status,
    string? EstimatedDepletionDate);

public sealed record ReadingInsightsResponse(
    int WindowDays,
    int ArticlesReadInWindow,
    int TotalStoredArticles,
    int TotalBookmarks,
    int TotalHighlights,
    int CurrentStreakDays,
    int LongestStreakDays,
    VoiceQuotaPacing VoicePacing,
    DailyInsightPoint[] Daily,
    RankedCountItem[] TopTopics,
    RankedCountItem[] TopPublishers,
    StaleTopicItem[] StaleTopics);
