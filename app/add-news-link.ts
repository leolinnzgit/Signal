export type TopicMatchSuggestion = {
  topic: string;
  score: number;
  matchType: string;
  reason: string;
  selected: boolean;
};

export type ExtractNewsLinkResponse = {
  requestedUrl: string;
  finalUrl: string;
  title: string;
  source: string;
  summary: string;
  imageUrl: string;
  publishedAt: string | null;
  byline: string;
  paragraphs: string[];
  fullText: string;
  keywords: string[];
  status: "extracted" | "metadata_only" | "blocked";
  reason: string;
  paywalled: boolean;
  sharedTitle: string;
  sharedSource: string;
  alreadyInBriefing: boolean;
  existingTopics: string[];
  followedTopics: string[];
  topicMatches: TopicMatchSuggestion[];
  suggestedNewTopics: string[];
  matcherUsed: string;
};

export type TopicSuggestionsResponse = {
  followedTopics: string[];
  topicMatches: TopicMatchSuggestion[];
  suggestedNewTopics: string[];
  matcherUsed: string;
};

export type ImportedBriefingArticle = {
  title: string;
  url: string;
  source: string;
  publishedAt: string;
  summary: string;
  imageUrl?: string;
  topics: string[];
  providers: string[];
  isBookmarked?: boolean;
  isRead?: boolean;
};

export type ImportNewsLinkResponse = {
  article: ImportedBriefingArticle;
  created: boolean;
  addedTopics: string[];
  followedTopics: string[];
  historyTotal: number;
  bookmarkTotal: number;
};

export type ParsedShareInput = {
  url: string;
  sharedTitle: string;
  sharedSource: string;
};

const TRAILING_URL_PUNCTUATION = /[\)\]\.,;:!\?。，、」』》】）>"'`]+$/;

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function parseShareInput(rawInput: string): ParsedShareInput {
  const raw = (rawInput || "").trim();
  if (!raw) {
    return { url: "", sharedTitle: "", sharedSource: "" };
  }

  const match = raw.match(/https?:\/\/[^\s<>"'`]+/i);
  if (!match || match.index === undefined) {
    return { url: "", sharedTitle: collapseWhitespace(raw), sharedSource: "" };
  }

  const candidate = match[0].replace(TRAILING_URL_PUNCTUATION, "");
  let url = "";
  try {
    const parsed = new URL(candidate);
    if ((parsed.protocol === "https:" || parsed.protocol === "http:") && !parsed.username && !parsed.password) {
      if (parsed.protocol === "http:") {
        parsed.protocol = "https:";
        if (parsed.port === "80") parsed.port = "";
      }
      url = parsed.toString();
    }
  } catch {
    url = "";
  }

  if (!url) {
    return { url: "", sharedTitle: collapseWhitespace(raw), sharedSource: "" };
  }

  const before = raw.slice(0, match.index);
  const after = raw.slice(match.index + match[0].length);
  let sharedTitle = collapseWhitespace(`${before} ${after}`);
  let sharedSource = "";

  if (sharedTitle.length >= 8) {
    for (const sep of [" | ", " - ", " — "]) {
      const idx = sharedTitle.lastIndexOf(sep);
      if (idx >= 8) {
        const right = sharedTitle.slice(idx + sep.length).trim();
        if (right.length >= 2 && right.length <= 40) {
          sharedSource = right;
          sharedTitle = sharedTitle.slice(0, idx).trim();
          break;
        }
      }
    }
  }

  return {
    url,
    sharedTitle: sharedTitle.slice(0, 500),
    sharedSource: sharedSource.slice(0, 256),
  };
}

export function parseIncomingShareParams(search: string): { input: string; titleHint: string } | null {
  const params = new URLSearchParams(search || "");
  const shareUrl = (params.get("share_url") || "").trim();
  const shareText = (params.get("share_text") || "").trim();
  const shareTitle = (params.get("share_title") || "").trim();

  if (!shareUrl && !shareText && !shareTitle) return null;

  let input = "";
  if (shareUrl && shareText) {
    input = shareText.includes(shareUrl) ? shareText : `${shareText} ${shareUrl}`;
  } else {
    input = shareUrl || shareText;
  }

  if (!input && shareTitle) {
    const parsed = parseShareInput(shareTitle);
    if (parsed.url) input = shareTitle;
  }

  if (!input) return null;
  return { input, titleHint: shareTitle };
}

export function stripIncomingShareParams(rawUrl: string): string {
  try {
    const base = "https://signal.local";
    const parsed = new URL(rawUrl, base);
    parsed.searchParams.delete("share_url");
    parsed.searchParams.delete("share_text");
    parsed.searchParams.delete("share_title");
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return rawUrl;
  }
}

async function getCsrfToken(fetcher: typeof fetch): Promise<string> {
  const response = await fetcher("/api/auth/csrf", { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) {
    throw new Error("Could not start a secure session. Refresh and try again.");
  }
  const data = (await response.json()) as { token?: string };
  if (!data.token) {
    throw new Error("Could not start a secure session. Refresh and try again.");
  }
  return data.token;
}

async function postLinkApi<T>(path: string, body: unknown, fetcher: typeof fetch): Promise<T> {
  const token = await getCsrfToken(fetcher);
  const response = await fetcher(path, {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      "X-XSRF-TOKEN": token,
    },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string; detail?: string };
  if (!response.ok) {
    throw new Error(data.error || data.detail || "The request could not be completed.");
  }
  return data as T;
}

export async function extractNewsLink(
  input: string,
  hints?: { titleHint?: string; summaryHint?: string },
  fetcher: typeof fetch = fetch,
): Promise<ExtractNewsLinkResponse> {
  return postLinkApi<ExtractNewsLinkResponse>(
    "/api/articles/extract-link",
    {
      input,
      titleHint: hints?.titleHint || null,
      summaryHint: hints?.summaryHint || null,
    },
    fetcher,
  );
}

export async function suggestLinkTopics(
  payload: {
    url: string;
    title: string;
    summary?: string;
    fullText?: string;
    keywords?: string[];
  },
  fetcher: typeof fetch = fetch,
): Promise<TopicSuggestionsResponse> {
  return postLinkApi<TopicSuggestionsResponse>(
    "/api/articles/suggest-link-topics",
    payload,
    fetcher,
  );
}

export async function importNewsLink(
  payload: {
    url: string;
    title: string;
    source?: string;
    summary?: string;
    fullText?: string;
    imageUrl?: string;
    publishedAt?: string | null;
    topics: string[];
    followNewTopics?: boolean;
    bookmark?: boolean;
  },
  fetcher: typeof fetch = fetch,
): Promise<ImportNewsLinkResponse> {
  return postLinkApi<ImportNewsLinkResponse>(
    "/api/articles/import-link",
    {
      ...payload,
      followNewTopics: payload.followNewTopics ?? true,
      bookmark: payload.bookmark ?? false,
    },
    fetcher,
  );
}
