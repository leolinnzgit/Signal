using System.Text.RegularExpressions;
using System.Xml.Linq;

namespace Signal.Server.Services;

internal static partial class SpeechPronunciationLexicon
{
    private sealed record Entry(string Pattern, string Alias, bool IgnoreCase = true);

    private static readonly Entry[] Entries =
    [
        new("Aotearoa", "Ah-oh-teh-ah-roh-ah"),
        new("Whang(?:ā|a)rei", "Fah-ngah-ray"),
        new("Ng(?:ā|a)ruaw(?:ā|a)hia", "Ngah-roo-ah-wah-hee-ah"),
        new("K(?:ā|a)inga\\s+Ora", "Kah-ee-ngah Oh-rah"),
        new("Te\\s+Huia", "Teh Hoo-ee-ah"),
        new("Waka\\s+Kotahi", "Wah-kah Koh-tah-hee"),
        new("Te\\s+Reo", "Teh Reh-oh"),
        new("Tauranga", "Tow-rah-ngah"),
        new("Waikato", "Why-kah-toh"),
        new("Taup(?:ō|o)", "Tow-poh"),
        new("Rotorua", "Roh-toh-roo-ah"),
        new("Whanganui", "Fah-ngah-noo-ee"),
        new("P(?:ō|o)keno", "Poh-keh-noh"),
        new("T(?:ū|u)(?:ā|a)kau", "Too-ah-kow"),
        new("RBNZ", "R B N Z", IgnoreCase: false),
        new("NZX", "N Z X", IgnoreCase: false),
        new("NZTA", "N Z T A", IgnoreCase: false),
        new("NVDA", "Nvidia", IgnoreCase: false),
        new("TSMC", "T S M C", IgnoreCase: false),
        new("ASML", "A S M L", IgnoreCase: false),
        new("EUV", "E U V", IgnoreCase: false),
        new("FOMC", "F O M C", IgnoreCase: false),
    ];

    private static readonly (Regex Pattern, string Alias)[] Compiled = BuildCompiled();

    private static (Regex Pattern, string Alias)[] BuildCompiled()
    {
        return Entries.Select(e =>
        {
            var options = RegexOptions.Compiled | (e.IgnoreCase ? RegexOptions.IgnoreCase : RegexOptions.None);
            var pattern = new Regex($@"(?<![\p{{L}}\p{{N}}_])(?:{e.Pattern})(?![\p{{L}}\p{{N}}_])", options, TimeSpan.FromSeconds(1));
            return (pattern, e.Alias);
        }).ToArray();
    }

    private static readonly Regex CombinedRegex = new(
        string.Join("|", Entries.Select(e => $@"(?<![\p{{L}}\p{{N}}_])(?:{(e.IgnoreCase ? $"(?i:{e.Pattern})" : e.Pattern)})(?![\p{{L}}\p{{N}}_])")),
        RegexOptions.Compiled,
        TimeSpan.FromSeconds(1));

    public static object[] BuildVoiceContent(XNamespace ns, string text, bool isChineseVoice)
    {
        if (isChineseVoice || string.IsNullOrEmpty(text))
        {
            return [new XText(text ?? "")];
        }

        var nodes = new List<object>();
        var cursor = 0;

        foreach (Match match in CombinedRegex.Matches(text))
        {
            if (match.Index > cursor)
            {
                nodes.Add(new XText(text[cursor..match.Index]));
            }

            var matchedText = match.Value;
            string? alias = null;
            foreach (var (pattern, entryAlias) in Compiled)
            {
                if (pattern.IsMatch(matchedText))
                {
                    alias = entryAlias;
                    break;
                }
            }

            if (alias is not null)
            {
                nodes.Add(new XElement(ns + "sub", new XAttribute("alias", alias), matchedText));
            }
            else
            {
                nodes.Add(new XText(matchedText));
            }

            cursor = match.Index + match.Length;
        }

        if (cursor < text.Length)
        {
            nodes.Add(new XText(text[cursor..]));
        }

        return nodes.Count > 0 ? nodes.ToArray() : [new XText(text)];
    }
}
