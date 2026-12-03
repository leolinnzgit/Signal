using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Signal.Server.Controllers;
using Signal.Server.Data;
using Signal.Server.Models;

namespace Signal.Server.Services;

public sealed record ExtractNewsLinkRequest(
    string Input,
    string? TitleHint = null,
    string? SummaryHint = null);

public sealed record SuggestLinkTopicsRequest(
    string Url,
    string Title,
    string? Summary = null,
    string? FullText = null,
    string[]? Keywords = null);

public sealed record ImportNewsLinkRequest(
    string Url,
    string Title,
    string? Source = null,
    string? Summary = null,
    string? FullText = null,
    string? ImageUrl = null,
    DateTimeOffset? PublishedAt = null,
    string[]? Topics = null,
    bool FollowNewTopics = true,
    bool Bookmark = false);

public sealed record TopicMatchSuggestion(
    string Topic,
    double Score,
    string MatchType,
    string Reason,
    bool Selected);

public sealed record TopicSuggestionsResult(
    string[] FollowedTopics,
    TopicMatchSuggestion[] TopicMatches,
    string[] SuggestedNewTopics,
    string MatcherUsed);

public sealed record ExtractNewsLinkResponse(
    string RequestedUrl,
    string FinalUrl,
    string Title,
    string Source,
    string Summary,
    string ImageUrl,
    DateTimeOffset? PublishedAt,
    string Byline,
    IReadOnlyList<string> Paragraphs,
    string FullText,
    IReadOnlyList<string> Keywords,
    string Status,
    string Reason,
    bool Paywalled,
    string SharedTitle,
    string SharedSource,
    bool AlreadyInBriefing,
    string[] ExistingTopics,
    string[] FollowedTopics,
    TopicMatchSuggestion[] TopicMatches,
    string[] SuggestedNewTopics,
    string MatcherUsed);

public sealed record ImportNewsLinkResponse(
    TopicBriefingArticle Article,
    bool Created,
    string[] AddedTopics,
    string[] FollowedTopics,
    int HistoryTotal,
    int BookmarkTotal);

public sealed record ParsedShareInput(
    string Url,
    string SharedTitle,
    string SharedSource);

public static partial class SharedLinkParser
{
    private static readonly char[] TrailingUrlPunctuation =
        [')', ']', '.', ',', ';', ':', '!', '?', '。', '，', '、', '」', '』', '》', '】', '）', '>', '"', '\'', '`'];

    private static readonly HashSet<string> BoilerplateSlugTokens = new(StringComparer.OrdinalIgnoreCase)
    {
        "news", "story", "stories", "article", "articles", "post", "posts", "blog",
        "index", "html", "htm", "php", "aspx", "amp", "world", "business", "tech",
    };

    public static ParsedShareInput Parse(string? rawInput, string? titleHint = null)
    {
        var raw = (rawInput ?? "").Trim();
        if (raw.Length == 0)
            throw new ArgumentException("Paste a news article link or share text.");

        var match = HttpUrlRegex().Match(raw);
        if (!match.Success)
        {
            if (ExplicitSchemeRegex().IsMatch(raw))
                throw new ArgumentException("Only public HTTPS/HTTP article links are supported.");
            throw new ArgumentException("Could not find a valid article URL in that share text.");
        }

        var rawUrl = match.Value.TrimEnd(TrailingUrlPunctuation);
        if (!Uri.TryCreate(rawUrl, UriKind.Absolute, out var parsedUri)
            || (parsedUri.Scheme != Uri.UriSchemeHttps && parsedUri.Scheme != Uri.UriSchemeHttp)
            || !string.IsNullOrEmpty(parsedUri.UserInfo))
        {
            throw new ArgumentException("Articles must use a public HTTPS address.");
        }

        if (parsedUri.Scheme == Uri.UriSchemeHttp)
        {
            var builder = new UriBuilder(parsedUri)
            {
                Scheme = Uri.UriSchemeHttps,
                Port = parsedUri.IsDefaultPort ? -1 : 443,
            };
            parsedUri = builder.Uri;
        }

        var normalizedUrl = parsedUri.AbsoluteUri;
        if (normalizedUrl.Length > 2048)
            throw new ArgumentException("That article link is too long.");

        var remaining = (raw[..match.Index] + " " + raw[(match.Index + match.Length)..]).Trim();
        remaining = CollapseWhitespace(remaining);
        if (remaining.Length == 0 && !string.IsNullOrWhiteSpace(titleHint))
            remaining = CollapseWhitespace(titleHint);

        var sharedTitle = remaining;
        var sharedSource = "";
        if (sharedTitle.Length >= 8)
        {
            foreach (var sep in new[] { " | ", " - ", " — " })
            {
                var idx = sharedTitle.LastIndexOf(sep, StringComparison.Ordinal);
                if (idx >= 8 && sharedTitle.Length - (idx + sep.Length) is >= 2 and <= 40)
                {
                    sharedSource = sharedTitle[(idx + sep.Length)..].Trim();
                    sharedTitle = sharedTitle[..idx].Trim();
                    break;
                }
            }
        }

        if (sharedTitle.Length > 500) sharedTitle = sharedTitle[..500];
        if (sharedSource.Length > 256) sharedSource = sharedSource[..256];

        return new ParsedShareInput(normalizedUrl, sharedTitle, sharedSource);
    }

    public static string ExtractSlugHint(Uri uri)
    {
        var segments = uri.AbsolutePath.Split('/', StringSplitOptions.RemoveEmptyEntries);
        var tokens = new List<string>();
        foreach (var segment in segments)
        {
            var cleaned = Path.GetFileNameWithoutExtension(Uri.UnescapeDataString(segment));
            if (cleaned.Length < 3 || cleaned.All(char.IsDigit)) continue;
            foreach (var part in cleaned.Split(['-', '_'], StringSplitOptions.RemoveEmptyEntries))
            {
                if (part.Length < 2 || part.All(char.IsDigit) || BoilerplateSlugTokens.Contains(part)) continue;
                tokens.Add(part);
                if (tokens.Count >= 16) break;
            }
            if (tokens.Count >= 16) break;
        }
        return string.Join(' ', tokens);
    }

    internal static string CollapseWhitespace(string value) =>
        string.Join(' ', value.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));

    [GeneratedRegex(@"https?://[^\s<>""'`]+", RegexOptions.IgnoreCase)]
    private static partial Regex HttpUrlRegex();

    [GeneratedRegex(@"[a-z][a-z0-9+.-]*://|javascript:", RegexOptions.IgnoreCase)]
    private static partial Regex ExplicitSchemeRegex();
}

public sealed class SharedNewsImportService(
    SignalDbContext database,
    ArticleReaderService articleReader,
    ILogger<SharedNewsImportService> logger,
    MicrosoftFoundryService? foundry = null,
    ICortexNewsEmbeddings? embeddings = null,
    IArticleAudioPrewarmer? audioPrewarmer = null,
    MarketDataService? marketData = null,
    NewsLocationService? newsLocations = null,
    IBookmarkSearchService? bookmarkSearch = null)
{
    private const int MaximumTopicsPerArticle = 10;
    private const int MaximumTopicLength = 80;
    private const int MaximumFullTextLength = 30_000;
    private const double AutoSelectScoreThreshold = 0.50;

    private static readonly HashSet<string> PartialTokenStopWords = new(StringComparer.OrdinalIgnoreCase)
    {
        "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "how", "in", "into", "is", "it",
        "of", "on", "or", "that", "the", "this", "to", "was", "were", "what", "when", "where", "who", "why",
        "with", "news", "latest", "update", "updates", "report", "reports",
    };

    public async Task<ExtractNewsLinkResponse> ExtractAsync(
        string userId,
        ExtractNewsLinkRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var parsed = SharedLinkParser.Parse(request.Input, request.TitleHint);
        await ArticleReaderService.ValidatePublicArticleUriAsync(parsed.Url, cancellationToken);

        var extracted = await articleReader.ExtractArticleLinkAsync(parsed.Url, cancellationToken);
        var effectiveUrl = string.IsNullOrWhiteSpace(extracted.FinalUrl) ? parsed.Url : extracted.FinalUrl;

        var existingArticle = await FindExistingArticleAsync(userId, [parsed.Url, effectiveUrl], cancellationToken);
        var existingTopics = existingArticle is null ? [] : DeserializeList(existingArticle.TopicsJson);

        var title = FirstNonEmpty(
            extracted.Title,
            parsed.SharedTitle,
            SharedLinkParser.CollapseWhitespace(request.TitleHint ?? ""),
            existingArticle?.Title ?? "");
        var source = FirstNonEmpty(
            extracted.Source,
            parsed.SharedSource,
            existingArticle?.Source ?? "",
            Uri.TryCreate(effectiveUrl, UriKind.Absolute, out var finalUri)
                ? ArticleReaderService.FriendlyHostName(finalUri)
                : "");
        var summary = FirstNonEmpty(
            extracted.Summary,
            SharedLinkParser.CollapseWhitespace(request.SummaryHint ?? ""),
            existingArticle?.Summary ?? "");
        var imageUrl = FirstNonEmpty(extracted.ImageUrl, existingArticle?.ImageUrl ?? "");
        var fullText = extracted.Paragraphs.Count > 0
            ? string.Join("\n\n", extracted.Paragraphs)
            : existingArticle?.FullText ?? "";
        var publishedAt = extracted.PublishedAt
            ?? (existingArticle is not null
                ? new DateTimeOffset(DateTime.SpecifyKind(existingArticle.PublishedAtUtc, DateTimeKind.Utc))
                : null);

        var topicSuggestions = await SuggestTopicsAsync(
            userId,
            new SuggestLinkTopicsRequest(
                effectiveUrl,
                title,
                summary,
                fullText,
                extracted.Keywords.ToArray()),
            cancellationToken);

        return new ExtractNewsLinkResponse(
            extracted.RequestedUrl,
            effectiveUrl,
            title,
            source,
            summary,
            imageUrl,
            publishedAt,
            extracted.Byline,
            extracted.Paragraphs,
            fullText,
            extracted.Keywords,
            extracted.Status,
            extracted.Reason,
            extracted.Paywalled,
            parsed.SharedTitle,
            parsed.SharedSource,
            existingArticle is not null,
            existingTopics,
            topicSuggestions.FollowedTopics,
            topicSuggestions.TopicMatches,
            topicSuggestions.SuggestedNewTopics,
            topicSuggestions.MatcherUsed);
    }

    public async Task<TopicSuggestionsResult> SuggestTopicsAsync(
        string userId,
        SuggestLinkTopicsRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var followedTopics = await LoadFollowedTopicsAsync(userId, cancellationToken);
        var title = SharedLinkParser.CollapseWhitespace(request.Title ?? "");
        var summary = SharedLinkParser.CollapseWhitespace(request.Summary ?? "");
        var fullText = (request.FullText ?? "").Trim();
        if (fullText.Length > 4000) fullText = fullText[..4000];
        var keywords = (request.Keywords ?? [])
            .Select(k => SharedLinkParser.CollapseWhitespace(k ?? ""))
            .Where(k => k.Length >= 2)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(15)
            .ToArray();
        var slugHint = Uri.TryCreate(request.Url, UriKind.Absolute, out var uri)
            ? SharedLinkParser.ExtractSlugHint(uri)
            : "";

        var scores = new Dictionary<string, TopicAccumulator>(StringComparer.OrdinalIgnoreCase);
        foreach (var topic in followedTopics)
        {
            scores[topic] = new TopicAccumulator(topic);
        }

        var keywordText = string.Join(' ', keywords);
        foreach (var topic in followedTopics)
        {
            var acc = scores[topic];
            var matchedZones = new List<string>();
            double lexicalScore = 0;

            if (title.Length > 0 && TopicMatcher.Matches(title, topic))
            {
                lexicalScore += 0.65;
                matchedZones.Add("headline");
            }
            if (keywordText.Length > 0 && TopicMatcher.Matches(keywordText, topic))
            {
                lexicalScore += 0.25;
                matchedZones.Add("keywords");
            }
            if (summary.Length > 0 && TopicMatcher.Matches(summary, topic))
            {
                lexicalScore += 0.25;
                matchedZones.Add("summary");
            }
            if (fullText.Length > 0 && TopicMatcher.Matches(fullText, topic))
            {
                lexicalScore += 0.15;
                matchedZones.Add("article body");
            }
            if (slugHint.Length > 0 && TopicMatcher.Matches(slugHint, topic))
            {
                lexicalScore += 0.10;
                matchedZones.Add("link");
            }

            if (lexicalScore == 0)
            {
                var partial = ComputePartialOverlapScore($"{title} {keywordText} {summary} {slugHint}", topic);
                if (partial > 0)
                {
                    lexicalScore = partial;
                    matchedZones.Add("partial overlap");
                }
            }

            if (lexicalScore > 0)
            {
                acc.Score = Math.Min(1.0, lexicalScore);
                acc.MatchType = "lexical";
                acc.Reason = $"Matched in {string.Join(", ", matchedZones)}";
            }
        }

        var matcherModes = new List<string> { "lexical" };
        var combinedPassage = $"{title}. {summary}".Trim(' ', '.');

        if (embeddings is { IsAvailable: true }
            && followedTopics.Length > 0
            && combinedPassage.Length >= 8
            && AudioTopicThreadService.IsSuitableForEnglishEmbedding(combinedPassage))
        {
            try
            {
                using var embedBudget = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                embedBudget.CancelAfter(TimeSpan.FromMilliseconds(2500));
                var articleVector = await embeddings.EmbedAsync($"passage: {combinedPassage}", embedBudget.Token);
                var semanticMatched = false;
                foreach (var topic in followedTopics)
                {
                    if (embedBudget.IsCancellationRequested) break;
                    if (!AudioTopicThreadService.IsSuitableForEnglishEmbedding(topic)) continue;
                    var topicVector = await embeddings.EmbedAsync($"query: {topic}", embedBudget.Token);
                    var sim = AudioTopicThreadService.CosineSimilarity(articleVector, topicVector);
                    if (sim >= 0.78f)
                    {
                        semanticMatched = true;
                        var acc = scores[topic];
                        var semanticScore = Math.Clamp((sim - 0.70) / 0.25, 0.45, 0.95);
                        if (semanticScore > acc.Score)
                        {
                            acc.Score = semanticScore;
                            acc.MatchType = acc.Score > 0 && acc.MatchType == "lexical" ? "lexical+semantic" : "semantic";
                            acc.Reason = acc.Reason.Length > 0
                                ? $"{acc.Reason}; semantic match"
                                : "Semantic topic match";
                        }
                    }
                }
                if (semanticMatched) matcherModes.Add("semantic");
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested) { }
            catch (OperationCanceledException) { throw; }
            catch (Exception ex)
            {
                logger.LogDebug(ex, "Skipping semantic topic suggestion fallback.");
            }
        }

        var aiSuggestedNewTopics = new List<string>();
        var meaningfulLength = Math.Max(title.Length, Math.Max(summary.Length, fullText.Length));
        if (foundry is { Enabled: true }
            && meaningfulLength >= 6
            && await foundry.CanUseFeatureAsync(PaidApiFeature.SignalBot, cancellationToken))
        {
            var aiResult = await ClassifyWithFoundryAsync(
                followedTopics,
                request.Url,
                title,
                summary,
                fullText,
                keywords,
                cancellationToken);
            if (aiResult is not null)
            {
                matcherModes.Add("ai");
                var canonicalByKey = followedTopics.ToDictionary(t => t, StringComparer.OrdinalIgnoreCase);
                foreach (var hit in aiResult.MatchedTopics)
                {
                    if (!canonicalByKey.TryGetValue(hit.Topic, out var canonical)) continue;
                    var acc = scores[canonical];
                    var combinedScore = Math.Min(1.0, Math.Max(acc.Score, hit.Confidence));
                    acc.Score = combinedScore;
                    acc.MatchType = acc.MatchType.Length > 0 && acc.MatchType != "ai"
                        ? $"{acc.MatchType}+ai"
                        : "ai";
                    acc.Reason = !string.IsNullOrWhiteSpace(hit.Reason)
                        ? hit.Reason
                        : (acc.Reason.Length > 0 ? acc.Reason : "AI topic match");
                }

                foreach (var candidateNew in aiResult.SuggestedNewTopics)
                {
                    var normalized = NormalizeTopic(candidateNew);
                    if (normalized.Length >= 2
                        && !followedTopics.Contains(normalized, StringComparer.OrdinalIgnoreCase)
                        && !aiSuggestedNewTopics.Contains(normalized, StringComparer.OrdinalIgnoreCase))
                    {
                        aiSuggestedNewTopics.Add(normalized);
                    }
                }
            }
        }

        if (aiSuggestedNewTopics.Count == 0)
        {
            foreach (var kw in keywords)
            {
                var normalized = NormalizeTopic(kw);
                if (normalized.Length is < 2 or > 40) continue;
                if (followedTopics.Contains(normalized, StringComparer.OrdinalIgnoreCase)) continue;
                if (!aiSuggestedNewTopics.Contains(normalized, StringComparer.OrdinalIgnoreCase))
                    aiSuggestedNewTopics.Add(normalized);
                if (aiSuggestedNewTopics.Count >= 3) break;
            }
        }

        var ordered = scores.Values
            .OrderByDescending(item => item.Score)
            .ThenBy(item => item.Topic, StringComparer.OrdinalIgnoreCase)
            .ToArray();

        var selectedTopics = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var item in ordered)
        {
            if (item.Score >= AutoSelectScoreThreshold && selectedTopics.Count < 3)
                selectedTopics.Add(item.Topic);
        }
        if (selectedTopics.Count == 0 && ordered.Length > 0 && ordered[0].Score >= 0.35)
            selectedTopics.Add(ordered[0].Topic);

        var matches = ordered
            .Select(item => new TopicMatchSuggestion(
                item.Topic,
                Math.Round(item.Score, 2),
                item.MatchType.Length > 0 ? item.MatchType : "none",
                item.Reason,
                selectedTopics.Contains(item.Topic)))
            .ToArray();

        return new TopicSuggestionsResult(
            followedTopics,
            matches,
            aiSuggestedNewTopics.Take(3).ToArray(),
            string.Join('+', matcherModes));
    }

    public async Task<ImportNewsLinkResponse> ImportAsync(
        string userId,
        ImportNewsLinkRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var urlUri = await ArticleReaderService.ValidatePublicArticleUriAsync(
            SharedLinkParser.Parse(request.Url).Url,
            cancellationToken);
        var normalizedUrl = urlUri.AbsoluteUri;

        var title = NormalizeText(request.Title, 500);
        if (title.Length == 0)
            throw new ArgumentException("Enter a headline for this news story.");

        var requestedTopics = (request.Topics ?? [])
            .Select(NormalizeTopic)
            .Where(topic => topic.Length > 0)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(MaximumTopicsPerArticle)
            .ToArray();
        if (requestedTopics.Length == 0)
            throw new ArgumentException("Choose at least one topic for this story.");

        var source = NormalizeText(request.Source ?? "", 256);
        if (source.Length == 0)
            source = ArticleReaderService.FriendlyHostName(urlUri);

        var summary = NormalizeText(request.Summary ?? "", 4000);
        var fullText = NormalizeFullText(request.FullText);
        var imageUrl = NormalizeHttpsImageUrl(request.ImageUrl);
        var now = DateTime.UtcNow;
        var publishedAt = (request.PublishedAt ?? DateTimeOffset.UtcNow).ToUniversalTime();
        if (publishedAt.Year < 2000 || publishedAt > DateTimeOffset.UtcNow.AddDays(1))
            publishedAt = new DateTimeOffset(now, TimeSpan.Zero);

        var preferences = await database.UserNewsPreferences
            .SingleOrDefaultAsync(item => item.UserId == userId, cancellationToken);
        if (preferences is null)
        {
            preferences = new UserNewsPreferences
            {
                UserId = userId,
                TopicsJson = JsonSerializer.Serialize(NewsPreferencesResponse.Default.Topics),
                StoryLimit = NewsPreferencesResponse.Default.Limit,
                RefreshMinutes = NewsPreferencesResponse.Default.RefreshMinutes,
                PushNewsTitlesEnabled = NewsPreferencesResponse.Default.PushNewsTitlesEnabled,
                ArticleRetentionDays = NewsPreferencesResponse.Default.ArticleRetentionDays,
                GoogleEnabled = NewsPreferencesResponse.Default.Sources.Google,
                GdeltEnabled = NewsPreferencesResponse.Default.Sources.Gdelt,
                RssFeedsJson = JsonSerializer.Serialize(NewsPreferencesResponse.Default.Sources.RssFeeds),
            };
            database.UserNewsPreferences.Add(preferences);
        }

        var followedList = DeserializeList(preferences.TopicsJson)
            .Select(NormalizeTopic)
            .Where(t => t.Length > 0)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
        var followedByName = followedList.ToDictionary(t => t, StringComparer.OrdinalIgnoreCase);

        var resolvedTopics = new List<string>(requestedTopics.Length);
        var addedTopics = new List<string>();
        foreach (var candidateTopic in requestedTopics)
        {
            if (followedByName.TryGetValue(candidateTopic, out var existingCasing))
            {
                resolvedTopics.Add(existingCasing);
            }
            else
            {
                resolvedTopics.Add(candidateTopic);
                if (request.FollowNewTopics)
                {
                    followedList.Add(candidateTopic);
                    followedByName[candidateTopic] = candidateTopic;
                    addedTopics.Add(candidateTopic);
                }
            }
        }

        if (addedTopics.Count > 0)
        {
            preferences.TopicsJson = JsonSerializer.Serialize(followedList);
            preferences.UpdatedAtUtc = DateTimeOffset.UtcNow;
        }

        var stored = await FindExistingArticleAsync(userId, [normalizedUrl], cancellationToken);
        var created = stored is null;
        if (stored is null)
        {
            stored = new StoredNewsArticle
            {
                UserId = userId,
                Url = normalizedUrl,
                FirstSeenAtUtc = now,
                PublishedAtUtc = publishedAt.UtcDateTime,
            };
            database.StoredNewsArticles.Add(stored);
        }
        else if (request.PublishedAt.HasValue)
        {
            stored.PublishedAtUtc = publishedAt.UtcDateTime;
        }

        stored.Title = title;
        stored.Source = source;
        if (summary.Length > 0 || created) stored.Summary = summary;
        if (imageUrl.Length > 0) stored.ImageUrl = imageUrl;
        if (fullText.Length > 0) stored.FullText = fullText;
        stored.TopicsJson = JsonSerializer.Serialize(MergeLists(stored.TopicsJson, resolvedTopics));
        stored.ProvidersJson = JsonSerializer.Serialize(MergeLists(stored.ProvidersJson, [TopicRefreshService.SharedLinkProvider]));
        stored.LastSeenAtUtc = now;

        if (request.Bookmark)
        {
            stored.IsBookmarked = true;
            stored.BookmarkedAtUtc ??= now;
        }

        if (marketData is { IsConfigured: true }
            && (string.IsNullOrWhiteSpace(stored.MarketQuotesJson) || stored.MarketQuotesJson == "[]"))
        {
            try
            {
                using var marketBudget = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                marketBudget.CancelAfter(TimeSpan.FromSeconds(3));
                var tickerOverrides = MarketDataService.DeserializeTickerOverrides(preferences.TickerOverridesJson);
                var resolvedQuotes = await marketData.ResolveQuotesForArticlesAsync(
                    [(0L, stored.Title, resolvedTopics.ToArray(), stored.PublishedAtUtc)],
                    tickerOverrides,
                    marketBudget.Token);
                if (resolvedQuotes.TryGetValue(0L, out var quotes) && quotes.Length > 0)
                {
                    stored.MarketQuotesJson = JsonSerializer.Serialize(
                        MarketDataService.MergeMarketQuotes(stored.MarketQuotesJson, quotes));
                }
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested) { }
            catch (OperationCanceledException) { throw; }
            catch (Exception ex)
            {
                logger.LogDebug(ex, "Skipped market quote lookup while importing shared link.");
            }
        }

        var targetKeys = resolvedTopics
            .Where(t => followedByName.ContainsKey(t))
            .Select(TopicRefreshService.NormalizeTopicKey)
            .Distinct(StringComparer.Ordinal)
            .ToArray();
        if (targetKeys.Length > 0)
        {
            var existingStates = await database.TopicRefreshStates
                .Where(item => item.UserId == userId && targetKeys.Contains(item.TopicKey))
                .ToListAsync(cancellationToken);
            var statesByKey = existingStates.ToDictionary(item => item.TopicKey, StringComparer.Ordinal);
            foreach (var topic in resolvedTopics.Where(t => followedByName.ContainsKey(t)))
            {
                var key = TopicRefreshService.NormalizeTopicKey(topic);
                if (!statesByKey.TryGetValue(key, out var state))
                {
                    state = new TopicRefreshState
                    {
                        UserId = userId,
                        TopicKey = key,
                        Topic = topic,
                        NextRefreshAtUtc = preferences.RefreshMinutes == 0 ? null : now.AddMinutes(preferences.RefreshMinutes),
                    };
                    database.TopicRefreshStates.Add(state);
                    statesByKey[key] = state;
                }
                state.Topic = topic;
                state.LastSuccessfulAtUtc ??= now;
                state.LatestContentVersion = checked(state.LatestContentVersion + 1);
                state.HasUnread = state.LatestContentVersion > state.ViewedContentVersion;
            }
        }

        await database.SaveChangesAsync(cancellationToken);

        audioPrewarmer?.Enqueue(stored.Url, stored.Title, stored.Summary);

        if (bookmarkSearch is not null && stored.IsBookmarked)
        {
            try { await bookmarkSearch.SyncBookmarkAsync(userId, stored, cancellationToken); }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
            catch (Exception ex) { logger.LogDebug(ex, "Skipped bookmark search sync for imported link."); }
        }

        if (newsLocations is not null)
        {
            try
            {
                await newsLocations.ExtractAndSaveAsync(database, [stored], TimeSpan.FromSeconds(2), cancellationToken);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
            catch (Exception ex) { logger.LogDebug(ex, "Skipped location extraction for imported link."); }
        }

        var historyTotal = await database.StoredNewsArticles.CountAsync(item => item.UserId == userId, cancellationToken);
        var bookmarkTotal = await database.StoredNewsArticles.CountAsync(
            item => item.UserId == userId && item.IsBookmarked,
            cancellationToken);

        var responseArticle = new TopicBriefingArticle(
            stored.Title,
            stored.Url,
            stored.Source,
            new DateTimeOffset(DateTime.SpecifyKind(stored.PublishedAtUtc, DateTimeKind.Utc)),
            stored.Summary,
            stored.ImageUrl,
            DeserializeList(stored.TopicsJson),
            DeserializeList(stored.ProvidersJson),
            stored.IsBookmarked,
            stored.IsRead,
            MarketDataService.DeserializeMarketQuotes(stored.MarketQuotesJson));

        return new ImportNewsLinkResponse(
            responseArticle,
            created,
            addedTopics.ToArray(),
            followedList.ToArray(),
            historyTotal,
            bookmarkTotal);
    }

    private async Task<string[]> LoadFollowedTopicsAsync(string userId, CancellationToken cancellationToken)
    {
        var topicsJson = await database.UserNewsPreferences
            .AsNoTracking()
            .Where(item => item.UserId == userId)
            .Select(item => item.TopicsJson)
            .SingleOrDefaultAsync(cancellationToken);

        var topics = topicsJson is null
            ? NewsPreferencesResponse.Default.Topics
            : DeserializeList(topicsJson);

        return topics
            .Select(NormalizeTopic)
            .Where(topic => topic.Length > 0)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();
    }

    private async Task<StoredNewsArticle?> FindExistingArticleAsync(
        string userId,
        IEnumerable<string> urls,
        CancellationToken cancellationToken)
    {
        var candidates = urls
            .SelectMany(ArticleIdentity.GetUrlLookupCandidates)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();
        if (candidates.Length > 0)
        {
            var direct = await database.StoredNewsArticles
                .Where(item => item.UserId == userId && candidates.Contains(item.Url))
                .OrderByDescending(item => item.LastSeenAtUtc)
                .FirstOrDefaultAsync(cancellationToken);
            if (direct is not null) return direct;
        }

        var storyKeys = urls
            .Select(ArticleIdentity.GetStoryUrlKey)
            .Where(key => key.Length > 0)
            .ToHashSet(StringComparer.Ordinal);
        if (storyKeys.Count == 0) return null;

        var recent = await database.StoredNewsArticles
            .Where(item => item.UserId == userId)
            .OrderByDescending(item => item.LastSeenAtUtc)
            .Take(1000)
            .ToListAsync(cancellationToken);
        return recent.FirstOrDefault(item => storyKeys.Contains(ArticleIdentity.GetStoryUrlKey(item.Url)));
    }

    private async Task<AiTopicClassification?> ClassifyWithFoundryAsync(
        string[] followedTopics,
        string url,
        string title,
        string summary,
        string fullText,
        string[] keywords,
        CancellationToken cancellationToken)
    {
        try
        {
            using var aiTimeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            aiTimeout.CancelAfter(TimeSpan.FromSeconds(12));

            var bodyExcerpt = fullText.Length > 1500 ? fullText[..1500] : fullText;
            var userPrompt = JsonSerializer.Serialize(new
            {
                followedTopics,
                article = new
                {
                    url,
                    title,
                    summary,
                    keywords,
                    excerpt = bodyExcerpt,
                },
            });

            var messages = new[]
            {
                new FoundryMessage(
                    "system",
                    "You classify a shared news article into the user's followed topics. Match across languages (e.g., a Chinese article about Buffett or semiconductors matches an English topic like \"Warren Buffett\" or \"Semiconductors\"). Respond ONLY with JSON: {\"matchedTopics\":[{\"topic\":\"<exact item from followedTopics>\",\"confidence\":0.0-1.0,\"reason\":\"<brief 4-8 word reason>\"}],\"suggestedNewTopics\":[\"<concise 1-4 word topic>\"]}. Only include followedTopics with confidence >= 0.45. Include up to 3 suggestedNewTopics only if helpful."),
                new FoundryMessage("user", userPrompt),
            };

            var result = await foundry!.CompleteChatAsync(
                messages,
                new FoundryChatOptions(
                    Temperature: 0.1,
                    MaxTokens: 400,
                    JsonObjectResponse: true,
                    Feature: PaidApiFeature.SignalBot),
                aiTimeout.Token);

            using var doc = JsonDocument.Parse(result.Content);
            var root = doc.RootElement;
            var matched = new List<AiMatchedTopic>();
            if (root.TryGetProperty("matchedTopics", out var matchedEl) && matchedEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var entry in matchedEl.EnumerateArray())
                {
                    if (entry.ValueKind != JsonValueKind.Object) continue;
                    var topic = entry.TryGetProperty("topic", out var t) && t.ValueKind == JsonValueKind.String
                        ? (t.GetString() ?? "").Trim()
                        : "";
                    var confidence = entry.TryGetProperty("confidence", out var c) && c.TryGetDouble(out var d)
                        ? Math.Clamp(d, 0.0, 1.0)
                        : 0.0;
                    var reason = entry.TryGetProperty("reason", out var r) && r.ValueKind == JsonValueKind.String
                        ? NormalizeText(r.GetString() ?? "", 120)
                        : "";
                    if (topic.Length > 0 && confidence >= 0.45)
                        matched.Add(new AiMatchedTopic(topic, confidence, reason));
                }
            }

            var suggestedNew = new List<string>();
            if (root.TryGetProperty("suggestedNewTopics", out var newEl) && newEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in newEl.EnumerateArray())
                {
                    if (item.ValueKind == JsonValueKind.String)
                    {
                        var val = NormalizeTopic(item.GetString() ?? "");
                        if (val.Length >= 2) suggestedNew.Add(val);
                    }
                }
            }

            return new AiTopicClassification(matched.ToArray(), suggestedNew.Take(3).ToArray());
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            logger.LogDebug(ex, "Skipped AI topic classification for shared link.");
            return null;
        }
    }

    private static double ComputePartialOverlapScore(string text, string topic)
    {
        if (string.IsNullOrWhiteSpace(text) || string.IsNullOrWhiteSpace(topic)) return 0;
        var normalizedTopic = Regex.Replace(topic.ToLowerInvariant(), @"[^\p{L}\p{N}]+", " ").Trim();
        var topicTokens = normalizedTopic
            .Split(' ', StringSplitOptions.RemoveEmptyEntries)
            .Where(token => token.Length >= 2 && !PartialTokenStopWords.Contains(token))
            .Distinct(StringComparer.Ordinal)
            .ToArray();
        if (topicTokens.Length < 2) return 0;

        var normalizedText = Regex.Replace(text.ToLowerInvariant(), @"[^\p{L}\p{N}]+", " ").Trim();
        var textTokens = normalizedText.Split(' ', StringSplitOptions.RemoveEmptyEntries).ToHashSet(StringComparer.Ordinal);
        var hits = topicTokens.Count(token => TopicMatcher.ContainsCjk(token)
            ? normalizedText.Contains(token, StringComparison.Ordinal)
            : textTokens.Contains(token));
        if (hits == 0) return 0;

        var ratio = (double)hits / topicTokens.Length;
        return ratio >= 0.5 ? Math.Round(0.35 + ratio * 0.25, 2) : 0;
    }

    private static string FirstNonEmpty(params string[] candidates) =>
        candidates.FirstOrDefault(value => !string.IsNullOrWhiteSpace(value))?.Trim() ?? "";

    private static string NormalizeTopic(string value)
    {
        var normalized = SharedLinkParser.CollapseWhitespace(value ?? "");
        return normalized[..Math.Min(normalized.Length, MaximumTopicLength)];
    }

    private static string NormalizeText(string value, int maxLength)
    {
        var normalized = SharedLinkParser.CollapseWhitespace(value ?? "");
        return normalized[..Math.Min(normalized.Length, maxLength)];
    }

    private static string NormalizeFullText(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return "";
        var lines = value
            .Replace("\r\n", "\n", StringComparison.Ordinal)
            .Replace('\r', '\n')
            .Split('\n')
            .Select(line => SharedLinkParser.CollapseWhitespace(line))
            .Where(line => line.Length > 0);
        var joined = string.Join('\n', lines);
        return joined[..Math.Min(joined.Length, MaximumFullTextLength)];
    }

    private static string NormalizeHttpsImageUrl(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)
            || value.Length > 2048
            || !Uri.TryCreate(value.Trim(), UriKind.Absolute, out var uri)
            || uri.Scheme != Uri.UriSchemeHttps
            || !string.IsNullOrEmpty(uri.UserInfo))
            return "";
        return uri.AbsoluteUri;
    }

    private static string[] MergeLists(string json, IEnumerable<string> additions) => DeserializeList(json)
        .Concat(additions)
        .Distinct(StringComparer.OrdinalIgnoreCase)
        .ToArray();

    private static string[] DeserializeList(string json)
    {
        try { return JsonSerializer.Deserialize<string[]>(json) ?? []; }
        catch (JsonException) { return []; }
    }

    private sealed class TopicAccumulator(string topic)
    {
        public string Topic { get; } = topic;
        public double Score { get; set; }
        public string MatchType { get; set; } = "";
        public string Reason { get; set; } = "";
    }

    private sealed record AiMatchedTopic(string Topic, double Confidence, string Reason);
    private sealed record AiTopicClassification(AiMatchedTopic[] MatchedTopics, string[] SuggestedNewTopics);
}
