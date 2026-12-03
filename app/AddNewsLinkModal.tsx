"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  extractNewsLink,
  importNewsLink,
  parseShareInput,
  suggestLinkTopics,
  type ExtractNewsLinkResponse,
  type ImportNewsLinkResponse,
  type TopicMatchSuggestion,
} from "./add-news-link";
import "./add-news-link.css";

export interface AddNewsLinkModalProps {
  isOpen: boolean;
  onClose: () => void;
  followedTopics: string[];
  initialShareInput?: string;
  initialTitleHint?: string;
  onArticleImported: (result: ImportNewsLinkResponse) => void;
  onOpenArticle?: (article: ImportNewsLinkResponse["article"]) => void;
  onViewTopic?: (topic: string) => void;
}

export default function AddNewsLinkModal({
  isOpen,
  onClose,
  followedTopics,
  initialShareInput = "",
  initialTitleHint = "",
  onArticleImported,
  onOpenArticle,
  onViewTopic,
}: AddNewsLinkModalProps) {
  const [rawInput, setRawInput] = useState(initialShareInput);
  const [extracting, setExtracting] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [extracted, setExtracted] = useState<ExtractNewsLinkResponse | null>(null);

  const [finalUrl, setFinalUrl] = useState("");
  const [title, setTitle] = useState("");
  const [source, setSource] = useState("");
  const [summary, setSummary] = useState("");
  const [fullText, setFullText] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [publishedAt, setPublishedAt] = useState<string | null>(null);
  const [keywords, setKeywords] = useState<string[]>([]);
  const [bodyExpanded, setBodyExpanded] = useState(false);

  const [topicMatches, setTopicMatches] = useState<TopicMatchSuggestion[]>([]);
  const [suggestedNewTopics, setSuggestedNewTopics] = useState<string[]>([]);
  const [matcherUsed, setMatcherUsed] = useState("");
  const [selectedTopics, setSelectedTopics] = useState<string[]>([]);
  const [topicFilter, setTopicFilter] = useState("");
  const [newTopicDraft, setNewTopicDraft] = useState("");
  const [bookmark, setBookmark] = useState(false);
  const [importedResult, setImportedResult] = useState<ImportNewsLinkResponse | null>(null);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const autoExtractedInputRef = useRef("");

  const parsedPreview = useMemo(() => parseShareInput(rawInput), [rawInput]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    if (initialShareInput && autoExtractedInputRef.current !== initialShareInput) {
      autoExtractedInputRef.current = initialShareInput;
      setRawInput(initialShareInput);
      void runExtraction(initialShareInput, initialTitleHint);
    } else if (!initialShareInput) {
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen, initialShareInput, initialTitleHint]);

  const knownTopics = useMemo(() => {
    const merged = new Set<string>(followedTopics);
    for (const t of extracted?.followedTopics ?? []) merged.add(t);
    for (const m of topicMatches) merged.add(m.topic);
    return Array.from(merged);
  }, [followedTopics, extracted, topicMatches]);

  const filteredRemainingTopics = useMemo(() => {
    const matchedSet = new Set(topicMatches.filter((m) => m.score > 0).map((m) => m.topic.toLowerCase()));
    const q = topicFilter.trim().toLowerCase();
    return knownTopics.filter((topic) => {
      if (matchedSet.has(topic.toLowerCase())) return false;
      return !q || topic.toLowerCase().includes(q);
    });
  }, [knownTopics, topicMatches, topicFilter]);

  function resetForAnother() {
    autoExtractedInputRef.current = "";
    setRawInput("");
    setExtracted(null);
    setFinalUrl("");
    setTitle("");
    setSource("");
    setSummary("");
    setFullText("");
    setImageUrl("");
    setPublishedAt(null);
    setKeywords([]);
    setBodyExpanded(false);
    setTopicMatches([]);
    setSuggestedNewTopics([]);
    setMatcherUsed("");
    setSelectedTopics([]);
    setTopicFilter("");
    setNewTopicDraft("");
    setBookmark(false);
    setImportedResult(null);
    setErrorMsg("");
    window.setTimeout(() => inputRef.current?.focus(), 20);
  }

  async function runExtraction(inputValue: string, titleHintValue = "") {
    const trimmed = inputValue.trim();
    if (!trimmed) {
      setErrorMsg("Paste a news article link or share text.");
      return;
    }

    setExtracting(true);
    setErrorMsg("");
    setImportedResult(null);

    try {
      const result = await extractNewsLink(trimmed, { titleHint: titleHintValue });
      setExtracted(result);
      setFinalUrl(result.finalUrl);
      setTitle(result.title);
      setSource(result.source);
      setSummary(result.summary);
      setFullText(result.fullText);
      setImageUrl(result.imageUrl);
      setPublishedAt(result.publishedAt);
      setKeywords(result.keywords);
      setBodyExpanded(result.status === "blocked");
      setTopicMatches(result.topicMatches);
      setSuggestedNewTopics(result.suggestedNewTopics);
      setMatcherUsed(result.matcherUsed);

      const preselected = result.topicMatches
        .filter((match) => match.selected)
        .map((match) => match.topic);
      if (preselected.length > 0) {
        setSelectedTopics(preselected);
      } else if (result.existingTopics.length > 0) {
        setSelectedTopics(result.existingTopics);
      } else if (result.followedTopics.length === 1) {
        setSelectedTopics([result.followedTopics[0]]);
      } else {
        setSelectedTopics([]);
      }
    } catch (caught) {
      setErrorMsg(caught instanceof Error ? caught.message : "Could not extract that news link.");
    } finally {
      setExtracting(false);
    }
  }

  async function handlePasteClipboard() {
    setErrorMsg("");
    try {
      if (!navigator.clipboard?.readText) {
        setErrorMsg("Clipboard paste is not supported in this browser. Paste into the box above.");
        return;
      }
      const clip = (await navigator.clipboard.readText()).trim();
      if (!clip) {
        setErrorMsg("Your clipboard is empty.");
        return;
      }
      setRawInput(clip);
      if (parseShareInput(clip).url) {
        void runExtraction(clip);
      }
    } catch {
      setErrorMsg("Could not read your clipboard. Paste the link manually into the box.");
    }
  }

  async function handleRefreshTopics() {
    if (!finalUrl && !parsedPreview.url) return;
    if (!title.trim() && !summary.trim() && !fullText.trim()) {
      setErrorMsg("Enter a headline or summary so Signal can match relevant topics.");
      return;
    }

    setSuggesting(true);
    setErrorMsg("");
    try {
      const result = await suggestLinkTopics({
        url: finalUrl || parsedPreview.url,
        title: title.trim(),
        summary: summary.trim(),
        fullText: fullText.trim(),
        keywords,
      });
      setTopicMatches(result.topicMatches);
      setSuggestedNewTopics(result.suggestedNewTopics);
      setMatcherUsed(result.matcherUsed);

      const suggestedSelection = result.topicMatches
        .filter((match) => match.selected)
        .map((match) => match.topic);
      if (suggestedSelection.length > 0) {
        setSelectedTopics((current) => Array.from(new Set([...current, ...suggestedSelection])));
      }
    } catch (caught) {
      setErrorMsg(caught instanceof Error ? caught.message : "Could not match topics right now.");
    } finally {
      setSuggesting(false);
    }
  }

  function toggleTopic(topic: string) {
    setSelectedTopics((current) => {
      const exists = current.some((item) => item.toLowerCase() === topic.toLowerCase());
      if (exists) {
        return current.filter((item) => item.toLowerCase() !== topic.toLowerCase());
      }
      return [...current, topic];
    });
  }

  function handleAddCustomTopic(event: React.FormEvent) {
    event.preventDefault();
    const cleaned = newTopicDraft.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!cleaned) return;
    const existingCanonical = knownTopics.find((t) => t.toLowerCase() === cleaned.toLowerCase()) ?? cleaned;
    setSelectedTopics((current) => (
      current.some((item) => item.toLowerCase() === existingCanonical.toLowerCase())
        ? current
        : [...current, existingCanonical]
    ));
    setNewTopicDraft("");
  }

  async function handleImport() {
    const targetUrl = finalUrl || parsedPreview.url;
    if (!targetUrl) {
      setErrorMsg("Extract a valid article link first.");
      return;
    }
    if (!title.trim()) {
      setErrorMsg("Enter a headline for this news story.");
      return;
    }
    if (selectedTopics.length === 0) {
      setErrorMsg("Select or create at least one topic.");
      return;
    }

    setImporting(true);
    setErrorMsg("");
    try {
      const result = await importNewsLink({
        url: targetUrl,
        title: title.trim(),
        source: source.trim(),
        summary: summary.trim(),
        fullText: fullText.trim(),
        imageUrl: imageUrl.trim(),
        publishedAt,
        topics: selectedTopics,
        followNewTopics: true,
        bookmark,
      });
      setImportedResult(result);
      onArticleImported(result);
    } catch (caught) {
      setErrorMsg(caught instanceof Error ? caught.message : "Could not add this story.");
    } finally {
      setImporting(false);
    }
  }

  if (!isOpen) return null;

  const canImport = Boolean((finalUrl || parsedPreview.url) && title.trim() && selectedTopics.length > 0 && !importing);
  const customSelectedTopics = selectedTopics.filter(
    (topic) => !knownTopics.some((known) => known.toLowerCase() === topic.toLowerCase()),
  );

  return (
    <div
      className="add-news-link-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="add-news-link-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-news-link-heading"
      >
        <header className="add-news-link-header">
          <div className="add-news-link-title-group">
            <span className="add-news-link-avatar" aria-hidden="true">🔗</span>
            <div>
              <h2 id="add-news-link-heading">Add News from Share Link</h2>
              <p className="add-news-link-subtitle">
                Paste any article URL or mobile share text to extract the story and add it to a relevant topic.
              </p>
            </div>
          </div>
          <button
            type="button"
            className="add-news-link-close"
            onClick={onClose}
            aria-label="Close Add News modal"
          >
            ×
          </button>
        </header>

        <div className="add-news-link-body">
          {errorMsg && (
            <div className="add-news-link-error" role="alert">
              {errorMsg}
            </div>
          )}

          {importedResult ? (
            <div className="add-news-link-success" role="status">
              <strong>
                {importedResult.created ? "Added to your briefing" : "Updated in your briefing"}
              </strong>
              <div>
                “{importedResult.article.title}” is now in{" "}
                <strong>{importedResult.article.topics.join(", ")}</strong>.
                {importedResult.addedTopics.length > 0 && (
                  <> Newly followed: <strong>{importedResult.addedTopics.join(", ")}</strong>.</>
                )}
              </div>
              <div className="add-news-link-button-row">
                {onOpenArticle && (
                  <button
                    type="button"
                    className="add-news-link-btn-primary"
                    onClick={() => onOpenArticle(importedResult.article)}
                  >
                    Open in Reader
                  </button>
                )}
                {onViewTopic && importedResult.article.topics[0] && (
                  <button
                    type="button"
                    className="add-news-link-btn-secondary"
                    onClick={() => onViewTopic(importedResult.article.topics[0])}
                  >
                    View {importedResult.article.topics[0]}
                  </button>
                )}
                <button
                  type="button"
                  className="add-news-link-btn-secondary"
                  onClick={resetForAnother}
                >
                  Add another link
                </button>
                <button
                  type="button"
                  className="add-news-link-btn-secondary"
                  onClick={onClose}
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <>
              <form
                className="add-news-link-card"
                onSubmit={(event) => {
                  event.preventDefault();
                  void runExtraction(rawInput, initialTitleHint);
                }}
              >
                <div className="add-news-link-field">
                  <label htmlFor="share-link-input">Share link or copied share message</label>
                  <textarea
                    ref={inputRef}
                    id="share-link-input"
                    rows={2}
                    value={rawInput}
                    onChange={(event) => setRawInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && (event.ctrlKey || event.metaKey || !rawInput.includes("\n"))) {
                        event.preventDefault();
                        void runExtraction(rawInput, initialTitleHint);
                      }
                    }}
                    placeholder="e.g. https://udn.com/news/story/125084/9916664 or paste a full share snippet"
                  />
                </div>
                <div className="add-news-link-input-actions">
                  <div className="add-news-link-url-pill">
                    {parsedPreview.url
                      ? <>Detected URL: <strong>{parsedPreview.url}</strong></>
                      : "Paste a public https:// news link or share snippet."}
                  </div>
                  <div className="add-news-link-button-row">
                    <button
                      type="button"
                      className="add-news-link-btn-secondary"
                      onClick={() => void handlePasteClipboard()}
                      disabled={extracting}
                    >
                      Paste
                    </button>
                    <button
                      type="submit"
                      className="add-news-link-btn-primary"
                      disabled={extracting || !parsedPreview.url}
                    >
                      {extracting ? "Extracting…" : extracted ? "Re-extract" : "Extract news"}
                    </button>
                  </div>
                </div>
              </form>

              {extracted && (
                <>
                  <div className={`add-news-link-banner ${extracted.status}`}>
                    <div>
                      {extracted.status === "extracted" && (
                        <>
                          <strong>Extracted full article</strong> · {extracted.paragraphs.length}{" "}
                          {extracted.paragraphs.length === 1 ? "paragraph" : "paragraphs"} ready for Signal Reader & audio.
                        </>
                      )}
                      {extracted.status === "metadata_only" && (
                        <>
                          <strong>Headline and summary extracted</strong>
                          {extracted.paywalled
                            ? " · Publisher requires a subscription for full text. You can still save it or paste text below."
                            : " · Full body could not be read automatically. You can still save it or paste text below."}
                        </>
                      )}
                      {extracted.status === "blocked" && (
                        <>
                          <strong>Publisher blocked automatic extraction</strong> · {extracted.reason}{" "}
                          Enter or paste the headline and summary below, then click <em>Find relevant topics</em>.
                        </>
                      )}
                      {extracted.alreadyInBriefing && extracted.existingTopics.length > 0 && (
                        <div>
                          Already in your briefing under: <strong>{extracted.existingTopics.join(", ")}</strong>. Saving will add any new topics.
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="add-news-link-card add-news-link-preview-grid">
                    <div className="add-news-link-preview-top">
                      {imageUrl && (
                        <img
                          className="add-news-link-thumb"
                          src={imageUrl}
                          alt=""
                        />
                      )}
                      <div className="add-news-link-field" style={{ flex: "1 1 auto" }}>
                        <label htmlFor="extracted-article-title">Headline</label>
                        <input
                          id="extracted-article-title"
                          maxLength={500}
                          value={title}
                          onChange={(event) => setTitle(event.target.value)}
                          placeholder="Enter article headline"
                        />
                      </div>
                    </div>

                    <div className="add-news-link-two-col">
                      <div className="add-news-link-field">
                        <label htmlFor="extracted-article-source">Source</label>
                        <input
                          id="extracted-article-source"
                          maxLength={256}
                          value={source}
                          onChange={(event) => setSource(event.target.value)}
                          placeholder="Publisher name"
                        />
                      </div>
                      <button
                        type="button"
                        className="add-news-link-btn-secondary"
                        onClick={() => void handleRefreshTopics()}
                        disabled={suggesting || (!title.trim() && !summary.trim() && !fullText.trim())}
                      >
                        {suggesting ? "Matching…" : "Find relevant topics"}
                      </button>
                    </div>

                    <div className="add-news-link-field">
                      <label htmlFor="extracted-article-summary">Summary</label>
                      <textarea
                        id="extracted-article-summary"
                        rows={2}
                        maxLength={4000}
                        value={summary}
                        onChange={(event) => setSummary(event.target.value)}
                        placeholder="Short description or lead paragraph"
                      />
                    </div>

                    <div>
                      <button
                        type="button"
                        className="add-news-link-btn-secondary"
                        onClick={() => setBodyExpanded((current) => !current)}
                        aria-expanded={bodyExpanded}
                      >
                        {bodyExpanded ? "Hide article text" : fullText ? "Edit extracted article text" : "Paste article text (optional)"}
                      </button>
                      {bodyExpanded && (
                        <div className="add-news-link-field" style={{ marginTop: "0.55rem" }}>
                          <label htmlFor="extracted-article-body">
                            Article text (saved for Signal Reader, summaries & audio)
                          </label>
                          <textarea
                            id="extracted-article-body"
                            rows={5}
                            maxLength={30000}
                            value={fullText}
                            onChange={(event) => setFullText(event.target.value)}
                            placeholder="Optional: paste full article text here if the publisher blocked automatic extraction"
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="add-news-link-card add-news-link-topic-section">
                    <div className="add-news-link-topic-header">
                      <h3>Relevant topics ({selectedTopics.length} selected)</h3>
                      {matcherUsed && (
                        <span className="add-news-link-matcher-tag">
                          Matched via {matcherUsed}
                        </span>
                      )}
                    </div>

                    {topicMatches.some((match) => match.score > 0) && (
                      <div className="add-news-link-matches">
                        {topicMatches
                          .filter((match) => match.score > 0)
                          .map((match) => {
                            const isSelected = selectedTopics.some(
                              (item) => item.toLowerCase() === match.topic.toLowerCase(),
                            );
                            return (
                              <label
                                key={match.topic}
                                className={`add-news-link-match-row${isSelected ? " selected" : ""}`}
                              >
                                <span className="add-news-link-match-left">
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => toggleTopic(match.topic)}
                                  />
                                  <strong>{match.topic}</strong>
                                </span>
                                <span className="add-news-link-match-reason">
                                  {match.reason || match.matchType} ({Math.round(match.score * 100)}%)
                                </span>
                              </label>
                            );
                          })}
                      </div>
                    )}

                    {suggestedNewTopics.length > 0 && (
                      <div>
                        <div className="add-news-link-match-reason" style={{ marginBottom: "0.35rem" }}>
                          Suggested new topics (click to follow & add):
                        </div>
                        <div className="add-news-link-topic-pills">
                          {suggestedNewTopics.map((topic) => {
                            const isSelected = selectedTopics.some(
                              (item) => item.toLowerCase() === topic.toLowerCase(),
                            );
                            return (
                              <button
                                key={topic}
                                type="button"
                                className={`add-news-link-topic-pill suggested${isSelected ? " selected" : ""}`}
                                onClick={() => toggleTopic(topic)}
                              >
                                {isSelected ? "✓" : "+"} {topic}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {customSelectedTopics.length > 0 && (
                      <div className="add-news-link-topic-pills">
                        {customSelectedTopics
                          .filter((topic) => !suggestedNewTopics.some((s) => s.toLowerCase() === topic.toLowerCase()))
                          .map((topic) => (
                            <button
                              key={topic}
                              type="button"
                              className="add-news-link-topic-pill selected"
                              onClick={() => toggleTopic(topic)}
                            >
                              ✓ {topic} (new)
                            </button>
                          ))}
                      </div>
                    )}

                    {knownTopics.length > 0 && (
                      <div>
                        <div className="add-news-link-topic-header" style={{ marginBottom: "0.35rem" }}>
                          <span className="add-news-link-match-reason">All followed topics</span>
                          {knownTopics.length > 10 && (
                            <input
                              type="search"
                              value={topicFilter}
                              onChange={(event) => setTopicFilter(event.target.value)}
                              placeholder="Filter topics…"
                              aria-label="Filter followed topics"
                              style={{
                                padding: "0.24rem 0.5rem",
                                borderRadius: "6px",
                                border: "1px solid var(--line, rgba(23,24,21,0.2))",
                                background: "transparent",
                                color: "inherit",
                                fontSize: "0.76rem",
                              }}
                            />
                          )}
                        </div>
                        <div className="add-news-link-topic-pills">
                          {filteredRemainingTopics.map((topic) => {
                            const isSelected = selectedTopics.some(
                              (item) => item.toLowerCase() === topic.toLowerCase(),
                            );
                            return (
                              <button
                                key={topic}
                                type="button"
                                className={`add-news-link-topic-pill${isSelected ? " selected" : ""}`}
                                onClick={() => toggleTopic(topic)}
                              >
                                {isSelected ? "✓ " : ""}
                                {topic}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <form className="add-news-link-new-topic-form" onSubmit={handleAddCustomTopic}>
                      <input
                        type="text"
                        maxLength={80}
                        value={newTopicDraft}
                        onChange={(event) => setNewTopicDraft(event.target.value)}
                        placeholder="Create & follow a new topic…"
                        aria-label="Create and follow a new topic"
                      />
                      <button
                        type="submit"
                        className="add-news-link-btn-secondary"
                        disabled={!newTopicDraft.trim()}
                      >
                        Add topic
                      </button>
                    </form>
                  </div>
                </>
              )}
            </>
          )}
        </div>

        {!importedResult && (
          <footer className="add-news-link-footer">
            <label className="add-news-link-checkbox">
              <input
                type="checkbox"
                checked={bookmark}
                onChange={(event) => setBookmark(event.target.checked)}
              />
              Also bookmark this story
            </label>
            <div className="add-news-link-button-row">
              <button
                type="button"
                className="add-news-link-btn-secondary"
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                type="button"
                className="add-news-link-btn-primary"
                onClick={() => void handleImport()}
                disabled={!canImport}
              >
                {importing
                  ? "Adding…"
                  : `Add to briefing${selectedTopics.length > 0 ? ` (${selectedTopics.length})` : ""}`}
              </button>
            </div>
          </footer>
        )}
      </section>
    </div>
  );
}
