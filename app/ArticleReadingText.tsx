import type { ReactNode } from "react";
import type { ArticleHighlightItem } from "./article-highlights";
import { normalizeArticleReadingText, type ArticleNarrationSection } from "./headline-audio";

function locateHighlights(
  normalizedParagraph: string,
  highlights: ReadonlyArray<ArticleHighlightItem> | undefined,
  paragraphIndex: number,
): Array<{ start: number; end: number; highlight: ArticleHighlightItem }> {
  if (!normalizedParagraph || !highlights?.length) return [];
  const candidates: Array<{ start: number; end: number; highlight: ArticleHighlightItem }> = [];
  for (const item of highlights) {
    if (item.paragraphIndex !== null && item.paragraphIndex !== undefined && item.paragraphIndex !== paragraphIndex) {
      continue;
    }
    const cleanQuote = (item.quote || "").replace(/\s+/g, " ").trim();
    if (cleanQuote.length < 2) continue;
    const exact = normalizedParagraph.indexOf(cleanQuote);
    const matchIndex = exact >= 0 ? exact : normalizedParagraph.toLowerCase().indexOf(cleanQuote.toLowerCase());
    if (matchIndex < 0) continue;
    candidates.push({ start: matchIndex, end: matchIndex + cleanQuote.length, highlight: item });
  }
  candidates.sort((a, b) => a.start - b.start || b.end - a.end);
  const nonOverlapping: Array<{ start: number; end: number; highlight: ArticleHighlightItem }> = [];
  let cursor = 0;
  for (const span of candidates) {
    if (span.start < cursor) continue;
    nonOverlapping.push(span);
    cursor = span.end;
  }
  return nonOverlapping;
}

export default function ArticleReadingText({
  text,
  paragraphIndex,
  section,
  highlights,
  onSelectHighlight,
}: {
  text: string;
  paragraphIndex: number;
  section: ArticleNarrationSection | null;
  highlights?: ReadonlyArray<ArticleHighlightItem>;
  onSelectHighlight?: (highlight: ArticleHighlightItem) => void;
}) {
  const normalized = normalizeArticleReadingText(text);
  if (section && section.paragraphIndex === paragraphIndex) {
    return (
      <>
        {normalized.slice(0, section.start)}
        <mark className="article-reading-highlight" aria-current="true">
          {normalized.slice(section.start, section.end)}
        </mark>
        {normalized.slice(section.end)}
      </>
    );
  }

  const spans = locateHighlights(normalized, highlights, paragraphIndex);
  if (spans.length === 0) return <>{normalized}</>;

  const nodes: ReactNode[] = [];
  let cursor = 0;
  spans.forEach((span, idx) => {
    if (span.start > cursor) {
      nodes.push(normalized.slice(cursor, span.start));
    }
    nodes.push(
      <mark
        key={`h-${span.highlight.id}-${idx}`}
        className={`article-user-highlight color-${span.highlight.color}`}
        title={span.highlight.note ? `Note: ${span.highlight.note}` : "Saved highlight — click to view in vault"}
        onClick={(e) => {
          if (onSelectHighlight) {
            e.stopPropagation();
            onSelectHighlight(span.highlight);
          }
        }}
      >
        {normalized.slice(span.start, span.end)}
        {span.highlight.note && (
          <span className="article-user-highlight-note-tag" aria-label="Has note">
            📝
          </span>
        )}
      </mark>,
    );
    cursor = span.end;
  });
  if (cursor < normalized.length) {
    nodes.push(normalized.slice(cursor));
  }
  return <>{nodes}</>;
}
