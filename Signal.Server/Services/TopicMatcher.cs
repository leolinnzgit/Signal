using System.Text.RegularExpressions;
using Signal.Server.Models;

namespace Signal.Server.Services;

public static class TopicMatcher
{
    private static readonly HashSet<string> StopWords = new(StringComparer.Ordinal)
    {
        "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "how", "in", "into", "is", "it",
        "of", "on", "or", "that", "the", "this", "to", "was", "were", "what", "when", "where", "who", "why",
        "with",
    };

    public static bool Matches(NewsArticle article, string topic) =>
        Matches($"{article.Title} {article.Summary}", topic);

    public static bool Matches(string searchableText, string topic)
    {
        var normalizedText = Normalize(searchableText);
        var normalizedTopic = Normalize(topic);
        if (normalizedText.Length == 0 || normalizedTopic.Length == 0) return false;

        if ($" {normalizedText} ".Contains($" {normalizedTopic} ", StringComparison.Ordinal)) return true;

        var textTokens = normalizedText.Split(' ', StringSplitOptions.RemoveEmptyEntries).ToHashSet(StringComparer.Ordinal);
        var requiredTokens = normalizedTopic
            .Split(' ', StringSplitOptions.RemoveEmptyEntries)
            .Where(token => !StopWords.Contains(token))
            .Distinct(StringComparer.Ordinal)
            .ToArray();

        if (requiredTokens.Length == 0) return false;

        if (ContainsCjk(normalizedTopic))
        {
            if (normalizedText.Contains(normalizedTopic, StringComparison.Ordinal)) return true;
            return requiredTokens.All(token => ContainsCjk(token)
                ? normalizedText.Contains(token, StringComparison.Ordinal)
                : textTokens.Contains(token));
        }

        return requiredTokens.All(textTokens.Contains);
    }

    internal static bool ContainsCjk(string value)
    {
        foreach (var ch in value)
        {
            if ((ch >= '\u3040' && ch <= '\u30FF')
                || (ch >= '\u3400' && ch <= '\u4DBF')
                || (ch >= '\u4E00' && ch <= '\u9FFF')
                || (ch >= '\uF900' && ch <= '\uFAFF')
                || (ch >= '\uAC00' && ch <= '\uD7AF'))
            {
                return true;
            }
        }
        return false;
    }

    private static string Normalize(string value) =>
        Regex.Replace(value.ToLowerInvariant(), @"[^\p{L}\p{N}]+", " ").Trim();
}
