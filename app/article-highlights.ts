export type HighlightColor = "yellow" | "green" | "blue" | "pink";

export type ArticleHighlightItem = {
  id: string;
  articleUrl: string;
  articleTitle: string;
  articleSource: string;
  quote: string;
  context: string;
  note: string;
  color: HighlightColor;
  paragraphIndex: number | null;
  createdAt: string;
  updatedAt: string;
};

export type HighlightsListResponse = {
  highlights: ArticleHighlightItem[];
  total: number;
};

export const HIGHLIGHT_COLORS: ReadonlyArray<{ id: HighlightColor; label: string; swatch: string }> = [
  { id: "yellow", label: "Yellow", swatch: "#f6d365" },
  { id: "green", label: "Green", swatch: "#84d9a0" },
  { id: "blue", label: "Blue", swatch: "#84c3f6" },
  { id: "pink", label: "Pink", swatch: "#f39ac1" },
];

export type ParagraphHighlightSpan = {
  start: number;
  end: number;
  highlight: ArticleHighlightItem;
};

export function findHighlightSpansInParagraph(
  normalizedParagraph: string,
  highlights: ReadonlyArray<ArticleHighlightItem> | undefined,
  paragraphIndex: number,
): ParagraphHighlightSpan[] {
  if (!normalizedParagraph || !highlights?.length) return [];

  const candidates: ParagraphHighlightSpan[] = [];
  for (const item of highlights) {
    if (item.paragraphIndex !== null && item.paragraphIndex !== undefined && item.paragraphIndex !== paragraphIndex) {
      continue;
    }
    const cleanQuote = (item.quote || "").replace(/\s+/g, " ").trim();
    if (cleanQuote.length < 2) continue;
    const idx = normalizedParagraph.indexOf(cleanQuote);
    const matchIndex = idx >= 0 ? idx : normalizedParagraph.toLowerCase().indexOf(cleanQuote.toLowerCase());
    if (matchIndex < 0) continue;
    candidates.push({
      start: matchIndex,
      end: matchIndex + cleanQuote.length,
      highlight: item,
    });
  }

  candidates.sort((a, b) => a.start - b.start || b.end - a.end);
  const nonOverlapping: ParagraphHighlightSpan[] = [];
  let cursor = 0;
  for (const span of candidates) {
    if (span.start < cursor) continue;
    nonOverlapping.push(span);
    cursor = span.end;
  }
  return nonOverlapping;
}

export function formatHighlightsAsMarkdown(highlights: ReadonlyArray<ArticleHighlightItem>): string {
  const lines: string[] = ["# Signal Clippings & Reading Notes", ""];
  if (!highlights.length) {
    lines.push("_No highlights saved yet._");
    return lines.join("\n");
  }

  const byArticle = new Map<string, ArticleHighlightItem[]>();
  for (const item of highlights) {
    const list = byArticle.get(item.articleUrl) ?? [];
    list.push(item);
    byArticle.set(item.articleUrl, list);
  }

  for (const [url, items] of byArticle.entries()) {
    const first = items[0];
    lines.push(`## ${first.articleTitle || url}`);
    if (first.articleSource) lines.push(`- **Source:** ${first.articleSource}`);
    lines.push(`- **Link:** ${url}`, "");
    for (const clip of items) {
      lines.push(`> ${clip.quote}`, "");
      if (clip.note) {
        lines.push(`**Note (${clip.color}):** ${clip.note}`, "");
      }
    }
  }
  return lines.join("\n");
}

async function getCsrfToken(fetcher: typeof fetch): Promise<string> {
  const response = await fetcher("/api/auth/csrf", { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error("Could not verify your session.");
  const data = (await response.json()) as { token?: string };
  if (!data.token) throw new Error("Could not verify your session.");
  return data.token;
}

export async function listHighlights(
  filters?: { articleUrl?: string; q?: string; color?: HighlightColor | "" },
  fetcher: typeof fetch = fetch,
): Promise<HighlightsListResponse> {
  const params = new URLSearchParams();
  if (filters?.articleUrl) params.set("articleUrl", filters.articleUrl);
  if (filters?.q) params.set("q", filters.q);
  if (filters?.color) params.set("color", filters.color);
  const suffix = params.toString() ? `?${params.toString()}` : "";
  const response = await fetcher(`/api/highlights${suffix}`, {
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Could not load highlights.");
  return (await response.json()) as HighlightsListResponse;
}

export async function createHighlight(
  input: {
    articleUrl: string;
    articleTitle: string;
    articleSource: string;
    quote: string;
    context?: string;
    note?: string;
    color?: HighlightColor;
    paragraphIndex?: number | null;
  },
  fetcher: typeof fetch = fetch,
): Promise<ArticleHighlightItem> {
  const token = await getCsrfToken(fetcher);
  const response = await fetcher("/api/highlights", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-XSRF-TOKEN": token },
    body: JSON.stringify({
      articleUrl: input.articleUrl,
      articleTitle: input.articleTitle,
      articleSource: input.articleSource,
      quote: input.quote,
      context: input.context || "",
      note: input.note ?? null,
      color: input.color ?? "yellow",
      paragraphIndex: input.paragraphIndex ?? null,
    }),
  });
  const data = (await response.json().catch(() => ({}))) as ArticleHighlightItem & { error?: string };
  if (!response.ok) throw new Error(data.error || "Could not save highlight.");
  return data;
}

export async function updateHighlight(
  id: string,
  patch: { color?: HighlightColor; note?: string },
  fetcher: typeof fetch = fetch,
): Promise<ArticleHighlightItem> {
  const token = await getCsrfToken(fetcher);
  const response = await fetcher(`/api/highlights/${encodeURIComponent(id)}`, {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-XSRF-TOKEN": token },
    body: JSON.stringify(patch),
  });
  const data = (await response.json().catch(() => ({}))) as ArticleHighlightItem & { error?: string };
  if (!response.ok) throw new Error(data.error || "Could not update highlight.");
  return data;
}

export async function deleteHighlight(id: string, fetcher: typeof fetch = fetch): Promise<void> {
  const token = await getCsrfToken(fetcher);
  const response = await fetcher(`/api/highlights/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "same-origin",
    headers: { "X-XSRF-TOKEN": token },
  });
  if (!response.ok && response.status !== 404) {
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || "Could not delete highlight.");
  }
}
