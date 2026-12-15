export type MuteRuleKind = "keyword" | "publisher" | "topic";

export type MuteRule = {
  id: string;
  kind: MuteRuleKind;
  pattern: string;
  scopeTopic: string;
  expiresAt: string | null;
  createdAt: string;
  isPermanent: boolean;
  remainingMinutes: number | null;
};

export type MuteRulesListResponse = {
  rules: MuteRule[];
  maxRules: number;
};

export type MuteTargetArticle = {
  title: string;
  summary?: string;
  source: string;
  url: string;
  topics: string[];
};

export const MUTE_DURATION_PRESETS: ReadonlyArray<{ label: string; hours: number | null }> = [
  { label: "24 hours", hours: 24 },
  { label: "7 days", hours: 168 },
  { label: "30 days", hours: 720 },
  { label: "Forever", hours: null },
];

const STOPWORDS = new Set([
  "about", "after", "again", "against", "amid", "among", "around", "before", "being",
  "between", "could", "during", "every", "first", "found", "from", "have", "into",
  "latest", "might", "more", "most", "news", "other", "over", "report", "reports",
  "says", "should", "since", "still", "their", "there", "these", "they", "this",
  "those", "through", "today", "under", "until", "update", "what", "when", "where",
  "which", "while", "with", "would", "years",
]);

export function normalizeTopicKey(topic: string): string {
  return topic.trim().replace(/\s+/g, " ").toUpperCase();
}

export function isMuteRuleActive(rule: MuteRule, nowMs = Date.now()): boolean {
  if (!rule.expiresAt) return true;
  const expiresMs = Date.parse(rule.expiresAt);
  return !Number.isNaN(expiresMs) && expiresMs > nowMs;
}

function containsCjk(text: string): boolean {
  return /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/u.test(text);
}

function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /[\p{L}\p{N}]/u.test(ch));
}

export function containsBoundedPhrase(haystack: string, needle: string): boolean {
  const cleanNeedle = needle.trim();
  if (!cleanNeedle || !haystack) return false;
  if (containsCjk(cleanNeedle)) {
    return haystack.toLowerCase().includes(cleanNeedle.toLowerCase());
  }
  const lowerHaystack = haystack.toLowerCase();
  const lowerNeedle = cleanNeedle.toLowerCase();
  let startIndex = 0;
  while (startIndex <= lowerHaystack.length - lowerNeedle.length) {
    const idx = lowerHaystack.indexOf(lowerNeedle, startIndex);
    if (idx < 0) return false;
    const startBounded = !isWordChar(lowerNeedle[0]) || idx === 0 || !isWordChar(lowerHaystack[idx - 1]);
    const endPos = idx + lowerNeedle.length;
    const endBounded =
      !isWordChar(lowerNeedle[lowerNeedle.length - 1]) ||
      endPos >= lowerHaystack.length ||
      !isWordChar(lowerHaystack[endPos]);
    if (startBounded && endBounded) return true;
    startIndex = idx + 1;
  }
  return false;
}

export function matchesMutedPublisher(source: string, url: string, pattern: string): boolean {
  const needle = pattern.trim();
  if (!needle) return false;
  const cleanSource = (source || "").trim();
  if (cleanSource) {
    if (cleanSource.toLowerCase() === needle.toLowerCase()) return true;
    if (containsBoundedPhrase(cleanSource, needle)) return true;
  }
  if (url) {
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
      const cleanNeedle = needle.replace(/^www\./i, "").toLowerCase();
      if (host === cleanNeedle || host.endsWith(`.${cleanNeedle}`)) return true;
    } catch {
      /* ignore invalid URLs */
    }
  }
  return false;
}

export function filterArticleTopicsByMuteRules(
  article: MuteTargetArticle,
  rules: ReadonlyArray<MuteRule>,
  nowMs = Date.now(),
): string[] {
  if (!article.topics.length) return [];
  if (!rules.length) return [...article.topics];

  const blockedTopicKeys = new Set<string>();
  for (const rule of rules) {
    if (!isMuteRuleActive(rule, nowMs)) continue;
    const hasScope = Boolean(rule.scopeTopic && rule.scopeTopic.trim());
    const scopeKey = hasScope ? normalizeTopicKey(rule.scopeTopic) : "";

    if (rule.kind === "topic") {
      blockedTopicKeys.add(normalizeTopicKey(rule.pattern));
    } else if (rule.kind === "publisher") {
      if (matchesMutedPublisher(article.source, article.url, rule.pattern)) {
        if (!hasScope) return [];
        blockedTopicKeys.add(scopeKey);
      }
    } else if (rule.kind === "keyword") {
      if (
        containsBoundedPhrase(article.title || "", rule.pattern) ||
        containsBoundedPhrase(article.summary || "", rule.pattern)
      ) {
        if (!hasScope) return [];
        blockedTopicKeys.add(scopeKey);
      }
    }
  }

  if (blockedTopicKeys.size === 0) return [...article.topics];
  return article.topics.filter((t) => !blockedTopicKeys.has(normalizeTopicKey(t)));
}

export function isArticleMutedByRules(
  article: MuteTargetArticle,
  rules: ReadonlyArray<MuteRule>,
  nowMs = Date.now(),
): boolean {
  if (!rules.length) return false;
  if (!article.topics.length) {
    return rules.some(
      (rule) =>
        isMuteRuleActive(rule, nowMs) &&
        !rule.scopeTopic?.trim() &&
        ((rule.kind === "publisher" && matchesMutedPublisher(article.source, article.url, rule.pattern)) ||
          (rule.kind === "keyword" &&
            (containsBoundedPhrase(article.title || "", rule.pattern) ||
              containsBoundedPhrase(article.summary || "", rule.pattern)))),
    );
  }
  return filterArticleTopicsByMuteRules(article, rules, nowMs).length === 0;
}

export function extractSuggestedMuteKeywords(title: string, maxSuggestions = 5): string[] {
  const clean = (title || "").replace(/\s+-\s+[^-]+$/, "").trim();
  if (!clean) return [];
  const suggestions: string[] = [];
  const seen = new Set<string>();

  const capitalizedPhrases = clean.match(/\b[A-Z][a-zA-Z0-9]+(?:\s+[A-Z][a-zA-Z0-9]+){1,2}\b/g) ?? [];
  for (const phrase of capitalizedPhrases) {
    const key = phrase.toLowerCase();
    if (phrase.length >= 4 && !seen.has(key)) {
      seen.add(key);
      suggestions.push(phrase);
      if (suggestions.length >= maxSuggestions) return suggestions;
    }
  }

  const words = clean.match(/[\p{L}\p{N}]{4,}/gu) ?? [];
  for (const word of words) {
    const key = word.toLowerCase();
    if (STOPWORDS.has(key) || seen.has(key)) continue;
    seen.add(key);
    suggestions.push(word);
    if (suggestions.length >= maxSuggestions) break;
  }
  return suggestions;
}

export function formatMuteRemaining(rule: MuteRule, nowMs = Date.now()): string {
  if (!rule.expiresAt || rule.isPermanent) return "Permanent";
  const diffMs = Date.parse(rule.expiresAt) - nowMs;
  if (Number.isNaN(diffMs) || diffMs <= 0) return "Expired";
  const minutes = Math.ceil(diffMs / 60_000);
  if (minutes < 60) return `${minutes}m left`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h left`;
  const days = Math.round(hours / 24);
  return `${days}d left`;
}

async function getCsrfToken(fetcher: typeof fetch): Promise<string> {
  const response = await fetcher("/api/auth/csrf", { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error("Could not verify your session.");
  const data = (await response.json()) as { token?: string };
  if (!data.token) throw new Error("Could not verify your session.");
  return data.token;
}

export async function listMuteRules(fetcher: typeof fetch = fetch): Promise<MuteRulesListResponse> {
  const response = await fetcher("/api/mute-rules", { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error("Could not load mute rules.");
  return (await response.json()) as MuteRulesListResponse;
}

export async function createMuteRule(
  input: { kind: MuteRuleKind; pattern: string; scopeTopic?: string; durationHours?: number | null },
  fetcher: typeof fetch = fetch,
): Promise<MuteRule> {
  const token = await getCsrfToken(fetcher);
  const response = await fetcher("/api/mute-rules", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-XSRF-TOKEN": token },
    body: JSON.stringify({
      kind: input.kind,
      pattern: input.pattern,
      scopeTopic: input.scopeTopic || "",
      durationHours: input.durationHours ?? null,
    }),
  });
  const data = (await response.json().catch(() => ({}))) as MuteRule & { error?: string };
  if (!response.ok) throw new Error(data.error || "Could not save mute rule.");
  return data;
}

export async function deleteMuteRule(id: string, fetcher: typeof fetch = fetch): Promise<void> {
  const token = await getCsrfToken(fetcher);
  const response = await fetcher(`/api/mute-rules/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "same-origin",
    headers: { "X-XSRF-TOKEN": token },
  });
  if (!response.ok && response.status !== 404) {
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || "Could not remove mute rule.");
  }
}
