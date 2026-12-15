export type MessageReactionSummary = {
  emoji: string;
  count: number;
  reactedByMe: boolean;
};

export type ExtractedMessageUrl = {
  url: string;
  domain: string;
  displayPath: string;
};

export type MessageBodyToken =
  | { type: "text"; value: string }
  | { type: "link"; value: string; href: string };

export const QUICK_REACTION_EMOJIS = ["👍", "❤️", "😂", "😮", "🔥", "👏"] as const;

const URL_REGEX = /https?:\/\/[^\s<>"']+/gi;
const TRAILING_PUNCTUATION_CHARS = new Set([
  ")", "]", ".", ",", ";", ":", "!", "?", "。", "，", "、", "」", "』", "》", "】", "）", ">", "\"", "'", "`",
]);

function cleanDetectedUrl(raw: string): { clean: string; trailing: string } {
  let end = raw.length;
  while (end > 0) {
    const ch = raw[end - 1];
    if (!TRAILING_PUNCTUATION_CHARS.has(ch)) break;
    if (ch === ")") {
      const candidate = raw.slice(0, end);
      const opens = (candidate.match(/\(/g) ?? []).length;
      const closes = (candidate.match(/\)/g) ?? []).length;
      if (closes <= opens) break;
    }
    end--;
  }
  return {
    clean: raw.slice(0, end),
    trailing: raw.slice(end),
  };
}

export function tokenizeMessageWithLinks(body: string): MessageBodyToken[] {
  if (!body) return [];
  const tokens: MessageBodyToken[] = [];
  let lastIndex = 0;
  URL_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = URL_REGEX.exec(body)) !== null) {
    const start = match.index;
    if (start > lastIndex) {
      tokens.push({ type: "text", value: body.slice(lastIndex, start) });
    }
    const { clean, trailing } = cleanDetectedUrl(match[0]);
    try {
      const parsed = new URL(clean);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        tokens.push({ type: "link", value: clean, href: parsed.toString() });
      } else {
        tokens.push({ type: "text", value: clean });
      }
    } catch {
      tokens.push({ type: "text", value: clean });
    }
    if (trailing) {
      tokens.push({ type: "text", value: trailing });
    }
    lastIndex = start + match[0].length;
  }

  if (lastIndex < body.length) {
    tokens.push({ type: "text", value: body.slice(lastIndex) });
  }
  return tokens;
}

export function extractMessageUrls(
  body: string,
  sharedArticleUrl?: string | null,
  maxLinks = 2,
): ExtractedMessageUrl[] {
  if (!body) return [];
  const results: ExtractedMessageUrl[] = [];
  const seen = new Set<string>();
  if (sharedArticleUrl) seen.add(sharedArticleUrl.trim().toLowerCase());

  for (const token of tokenizeMessageWithLinks(body)) {
    if (token.type !== "link") continue;
    const key = token.href.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    try {
      const parsed = new URL(token.href);
      const domain = parsed.hostname.replace(/^www\./i, "");
      const rawPath = `${parsed.pathname}${parsed.search}`.replace(/\/$/, "");
      const displayPath =
        !rawPath || rawPath === "/"
          ? domain
          : rawPath.length > 48
            ? `${rawPath.slice(0, 45)}…`
            : rawPath;
      results.push({ url: token.href, domain, displayPath });
      if (results.length >= maxLinks) break;
    } catch {
      /* ignore invalid URL */
    }
  }
  return results;
}

export function highlightSearchParts(
  text: string,
  query: string,
): Array<{ text: string; match: boolean }> {
  const cleanQuery = (query || "").trim();
  if (!text) return [];
  if (!cleanQuery) return [{ text, match: false }];

  const lowerText = text.toLowerCase();
  const lowerQuery = cleanQuery.toLowerCase();
  const parts: Array<{ text: string; match: boolean }> = [];
  let cursor = 0;

  while (cursor < text.length) {
    const idx = lowerText.indexOf(lowerQuery, cursor);
    if (idx < 0) {
      parts.push({ text: text.slice(cursor), match: false });
      break;
    }
    if (idx > cursor) {
      parts.push({ text: text.slice(cursor, idx), match: false });
    }
    parts.push({ text: text.slice(idx, idx + cleanQuery.length), match: true });
    cursor = idx + cleanQuery.length;
  }
  return parts;
}
