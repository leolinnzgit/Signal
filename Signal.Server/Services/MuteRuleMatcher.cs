using System.Text.RegularExpressions;
using Signal.Server.Models;

namespace Signal.Server.Services;

public static class MuteRuleMatcher
{
    public const int MaxRulesPerUser = 200;
    public static readonly string[] AllowedKinds = ["keyword", "publisher", "topic"];

    public static string NormalizeKind(string? kind)
    {
        var normalized = (kind ?? "").Trim().ToLowerInvariant();
        if (!AllowedKinds.Contains(normalized, StringComparer.Ordinal))
            throw new ArgumentException("Choose keyword, publisher, or topic for the mute rule.");
        return normalized;
    }

    public static string NormalizePattern(string? pattern)
    {
        var collapsed = string.Join(' ', (pattern ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        if (collapsed.Length < 2)
            throw new ArgumentException("Mute pattern must be at least 2 characters.");
        if (collapsed.Length > 160)
            throw new ArgumentException("Mute pattern can be up to 160 characters.");
        return collapsed;
    }

    public static string NormalizeScopeTopic(string? scopeTopic)
    {
        var collapsed = string.Join(' ', (scopeTopic ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return collapsed.Length > 80 ? collapsed[..80] : collapsed;
    }

    public static bool IsActive(UserMuteRule rule, DateTime nowUtc) =>
        !rule.ExpiresAtUtc.HasValue || rule.ExpiresAtUtc.Value > nowUtc;

    /// <summary>
    /// Filters an article's matched topics after applying all active mute rules.
    /// If the returned array is empty, the article is completely muted from the briefing.
    /// </summary>
    public static string[] FilterArticleTopics(
        string title,
        string summary,
        string source,
        string url,
        IReadOnlyList<string> articleTopics,
        IReadOnlyList<UserMuteRule> rules,
        DateTime nowUtc)
    {
        if (articleTopics.Count == 0) return [];
        if (rules.Count == 0) return articleTopics as string[] ?? [.. articleTopics];

        var blockedTopicKeys = new HashSet<string>(StringComparer.Ordinal);
        foreach (var rule in rules)
        {
            if (!IsActive(rule, nowUtc)) continue;

            var hasScope = !string.IsNullOrWhiteSpace(rule.ScopeTopic);
            var scopeKey = hasScope ? TopicRefreshService.NormalizeTopicKey(rule.ScopeTopic) : "";

            switch (rule.Kind)
            {
                case "topic":
                    blockedTopicKeys.Add(TopicRefreshService.NormalizeTopicKey(rule.Pattern));
                    break;

                case "publisher":
                    if (MatchesPublisher(source, url, rule.Pattern))
                    {
                        if (!hasScope) return [];
                        blockedTopicKeys.Add(scopeKey);
                    }
                    break;

                case "keyword":
                    if (MatchesKeyword(title, summary, rule.Pattern))
                    {
                        if (!hasScope) return [];
                        blockedTopicKeys.Add(scopeKey);
                    }
                    break;
            }
        }

        if (blockedTopicKeys.Count == 0)
            return articleTopics as string[] ?? [.. articleTopics];

        return articleTopics
            .Where(topic => !blockedTopicKeys.Contains(TopicRefreshService.NormalizeTopicKey(topic)))
            .ToArray();
    }

    public static bool IsArticleMuted(
        string title,
        string summary,
        string source,
        string url,
        IReadOnlyList<string> articleTopics,
        IReadOnlyList<UserMuteRule> rules,
        DateTime nowUtc)
    {
        if (rules.Count == 0) return false;
        if (articleTopics.Count == 0)
        {
            return rules.Any(rule => IsActive(rule, nowUtc) && string.IsNullOrWhiteSpace(rule.ScopeTopic) && (
                (rule.Kind == "publisher" && MatchesPublisher(source, url, rule.Pattern)) ||
                (rule.Kind == "keyword" && MatchesKeyword(title, summary, rule.Pattern))));
        }
        return FilterArticleTopics(title, summary, source, url, articleTopics, rules, nowUtc).Length == 0;
    }

    public static bool MatchesPublisher(string? source, string? url, string pattern)
    {
        var needle = pattern.Trim();
        if (needle.Length == 0) return false;

        var cleanSource = (source ?? "").Trim();
        if (cleanSource.Length > 0)
        {
            if (cleanSource.Equals(needle, StringComparison.OrdinalIgnoreCase)) return true;
            if (ContainsBoundedPhrase(cleanSource, needle)) return true;
        }

        if (!string.IsNullOrWhiteSpace(url) && Uri.TryCreate(url, UriKind.Absolute, out var uri))
        {
            var host = uri.Host.StartsWith("www.", StringComparison.OrdinalIgnoreCase) ? uri.Host[4..] : uri.Host;
            var cleanNeedle = needle.StartsWith("www.", StringComparison.OrdinalIgnoreCase) ? needle[4..] : needle;
            if (host.Equals(cleanNeedle, StringComparison.OrdinalIgnoreCase)
                || host.EndsWith("." + cleanNeedle, StringComparison.OrdinalIgnoreCase))
                return true;
        }

        return false;
    }

    public static bool MatchesKeyword(string? title, string? summary, string pattern)
    {
        var needle = pattern.Trim();
        if (needle.Length == 0) return false;

        return (!string.IsNullOrWhiteSpace(title) && ContainsBoundedPhrase(title, needle))
            || (!string.IsNullOrWhiteSpace(summary) && ContainsBoundedPhrase(summary, needle));
    }

    private static bool ContainsBoundedPhrase(string haystack, string needle)
    {
        if (ContainsCjk(needle))
            return haystack.Contains(needle, StringComparison.OrdinalIgnoreCase);

        var startIndex = 0;
        while (startIndex <= haystack.Length - needle.Length)
        {
            var matchIndex = haystack.IndexOf(needle, startIndex, StringComparison.OrdinalIgnoreCase);
            if (matchIndex < 0) return false;

            var startBounded = !IsWordChar(needle[0])
                || matchIndex == 0
                || !IsWordChar(haystack[matchIndex - 1]);
            var endPos = matchIndex + needle.Length;
            var endBounded = !IsWordChar(needle[^1])
                || endPos >= haystack.Length
                || !IsWordChar(haystack[endPos]);

            if (startBounded && endBounded) return true;
            startIndex = matchIndex + 1;
        }
        return false;
    }

    private static bool IsWordChar(char ch) => char.IsLetterOrDigit(ch);

    private static bool ContainsCjk(string text)
    {
        foreach (var ch in text)
        {
            if (ch is (>= '\u4E00' and <= '\u9FFF')
                or (>= '\u3400' and <= '\u4DBF')
                or (>= '\u3040' and <= '\u30FF')
                or (>= '\uAC00' and <= '\uD7AF'))
                return true;
        }
        return false;
    }
}
