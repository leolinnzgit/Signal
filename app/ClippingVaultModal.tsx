"use client";

import React, { useEffect, useState } from "react";
import {
  deleteHighlight,
  formatHighlightsAsMarkdown,
  HIGHLIGHT_COLORS,
  listHighlights,
  updateHighlight,
  type ArticleHighlightItem,
  type HighlightColor,
} from "./article-highlights";
import "./article-highlights.css";

export default function ClippingVaultModal({
  isOpen,
  onClose,
  initialArticleUrl,
  onOpenArticle,
  onHighlightsMutated,
}: {
  isOpen: boolean;
  onClose: () => void;
  initialArticleUrl?: string;
  onOpenArticle?: (article: { url: string; title: string; source: string }) => void;
  onHighlightsMutated?: () => void;
}) {
  const [highlights, setHighlights] = useState<ArticleHighlightItem[]>([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState("");
  const [colorFilter, setColorFilter] = useState<HighlightColor | "">("");
  const [onlyCurrentArticle, setOnlyCurrentArticle] = useState(Boolean(initialArticleUrl));
  const [loading, setLoading] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingNote, setEditingNote] = useState("");
  const [editingColor, setEditingColor] = useState<HighlightColor>("yellow");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    setOnlyCurrentArticle(Boolean(initialArticleUrl));
  }, [isOpen, initialArticleUrl]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    listHighlights({
      articleUrl: onlyCurrentArticle && initialArticleUrl ? initialArticleUrl : undefined,
      q: query.trim() || undefined,
      color: colorFilter || undefined,
    })
      .then((res) => {
        if (!cancelled) {
          setHighlights(res.highlights);
          setTotal(res.total);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load clippings.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, query, colorFilter, onlyCurrentArticle, initialArticleUrl]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  async function saveEdit(id: string) {
    try {
      const updated = await updateHighlight(id, { note: editingNote, color: editingColor });
      setHighlights((prev) => prev.map((item) => (item.id === id ? updated : item)));
      setEditingId(null);
      onHighlightsMutated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save note.");
    }
  }

  async function handleDelete(id: string) {
    try {
      await deleteHighlight(id);
      setHighlights((prev) => prev.filter((item) => item.id !== id));
      setTotal((t) => Math.max(0, t - 1));
      onHighlightsMutated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete clipping.");
    }
  }

  function downloadMarkdown() {
    const md = formatHighlightsAsMarkdown(highlights);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "signal-clippings.md";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div
      className="clipping-vault-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="clipping-vault-modal" role="dialog" aria-modal="true" aria-labelledby="clipping-vault-title">
        <header className="mute-rules-header">
          <div>
            <p>Private reading vault</p>
            <h2 id="clipping-vault-title">Highlights &amp; margin notes ({total})</h2>
          </div>
          <button type="button" className="mute-rules-close" aria-label="Close clippings vault" onClick={onClose}>
            ×
          </button>
        </header>

        <div className="clipping-vault-toolbar">
          <input
            type="search"
            className="clipping-vault-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search quotes, notes, or titles…"
            aria-label="Search clippings"
          />
          {initialArticleUrl && (
            <button
              type="button"
              className="mute-rules-chip"
              aria-pressed={onlyCurrentArticle}
              onClick={() => setOnlyCurrentArticle((v) => !v)}
            >
              This story
            </button>
          )}
          <button
            type="button"
            className="mute-rules-chip"
            aria-pressed={colorFilter === ""}
            onClick={() => setColorFilter("")}
          >
            All colors
          </button>
          {HIGHLIGHT_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              className="word-lookup-swatch"
              style={{
                background: c.swatch,
                outline: colorFilter === c.id ? "2px solid currentColor" : "none",
                outlineOffset: "2px",
              }}
              aria-label={`Filter by ${c.label}`}
              aria-pressed={colorFilter === c.id}
              onClick={() => setColorFilter((curr) => (curr === c.id ? "" : c.id))}
            />
          ))}
          <button
            type="button"
            className="mute-rules-chip"
            disabled={highlights.length === 0}
            onClick={downloadMarkdown}
          >
            Export .md
          </button>
        </div>

        {error && <p className="social-error" role="alert">{error}</p>}

        {loading ? (
          <p className="social-empty">Loading highlights…</p>
        ) : highlights.length === 0 ? (
          <p className="social-empty">
            Select any sentence inside Signal Reader and tap a highlight swatch to save quotes and private notes here.
          </p>
        ) : (
          <ul className="clipping-vault-list">
            {highlights.map((item) => (
              <li key={item.id} className={`clipping-vault-card color-${item.color}`}>
                <blockquote className="clipping-vault-quote">“{item.quote}”</blockquote>
                {editingId === item.id ? (
                  <div className="word-lookup-note-editor">
                    <textarea
                      rows={2}
                      value={editingNote}
                      onChange={(e) => setEditingNote(e.target.value)}
                      placeholder="Add a private margin note…"
                      maxLength={2000}
                    />
                    <div className="word-lookup-note-actions">
                      <div className="word-lookup-highlight-bar">
                        {HIGHLIGHT_COLORS.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            className="word-lookup-swatch"
                            style={{
                              background: c.swatch,
                              outline: editingColor === c.id ? "2px solid currentColor" : "none",
                            }}
                            aria-label={c.label}
                            onClick={() => setEditingColor(c.id)}
                          />
                        ))}
                      </div>
                      <div className="clipping-vault-actions">
                        <button type="button" className="mute-rule-remove" onClick={() => setEditingId(null)}>
                          Cancel
                        </button>
                        <button type="button" className="mute-rules-chip active" onClick={() => void saveEdit(item.id)}>
                          Save
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  item.note && <p className="clipping-vault-note">📝 {item.note}</p>
                )}
                <div className="clipping-vault-meta">
                  <span>
                    <strong>{item.articleSource || "Article"}</strong>
                    {item.articleTitle ? ` · ${item.articleTitle}` : ""}
                  </span>
                  <div className="clipping-vault-actions">
                    {onOpenArticle && (
                      <button
                        type="button"
                        className="mute-rule-remove"
                        onClick={() => {
                          onClose();
                          onOpenArticle({
                            url: item.articleUrl,
                            title: item.articleTitle || item.articleUrl,
                            source: item.articleSource || "Saved clipping",
                          });
                        }}
                      >
                        Open story
                      </button>
                    )}
                    <button
                      type="button"
                      className="mute-rule-remove"
                      onClick={() => {
                        setEditingId(item.id);
                        setEditingNote(item.note);
                        setEditingColor(item.color);
                      }}
                    >
                      {item.note ? "Edit note" : "+ Note"}
                    </button>
                    <button type="button" className="mute-rule-remove" onClick={() => void handleDelete(item.id)}>
                      Remove
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
