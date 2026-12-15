"use client";

import React, { FormEvent, useEffect, useMemo, useState } from "react";
import {
  createMuteRule,
  deleteMuteRule,
  extractSuggestedMuteKeywords,
  formatMuteRemaining,
  MUTE_DURATION_PRESETS,
  type MuteRule,
  type MuteRuleKind,
  type MuteTargetArticle,
} from "./mute-rules";
import "./mute-rules.css";

export function MuteRulesSettingsSection({
  rules,
  onOpenManager,
}: {
  rules: MuteRule[];
  onOpenManager: () => void;
}) {
  return (
    <div className="mute-rules-settings-card">
      <div>
        <strong>Muted keywords, publishers &amp; snoozed topics</strong>
        <small>
          {rules.length === 0
            ? "Filter repetitive storylines or snooze noisy topics temporarily."
            : `${rules.length} active ${rules.length === 1 ? "rule" : "rules"} filtering your briefing.`}
        </small>
      </div>
      <button type="button" className="mute-rules-chip" onClick={onOpenManager}>
        Manage ({rules.length})
      </button>
    </div>
  );
}

export default function MuteRulesModal({
  isOpen,
  onClose,
  followedTopics,
  targetArticle,
  rules,
  onRulesChanged,
}: {
  isOpen: boolean;
  onClose: () => void;
  followedTopics: string[];
  targetArticle: MuteTargetArticle | null;
  rules: MuteRule[];
  onRulesChanged: (next: MuteRule[]) => void;
}) {
  const suggestedKeywords = useMemo(
    () => (targetArticle ? extractSuggestedMuteKeywords(targetArticle.title) : []),
    [targetArticle],
  );

  const [kind, setKind] = useState<MuteRuleKind>("keyword");
  const [pattern, setPattern] = useState("");
  const [scopeTopic, setScopeTopic] = useState("");
  const [durationHours, setDurationHours] = useState<number | null>(168);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    setError("");
    setNotice("");
    if (targetArticle) {
      setKind("keyword");
      setPattern(suggestedKeywords[0] ?? "");
      setScopeTopic("");
      setDurationHours(168);
    } else {
      setKind("keyword");
      setPattern("");
      setScopeTopic("");
      setDurationHours(168);
    }
  }, [isOpen, targetArticle, suggestedKeywords]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  function selectKind(nextKind: MuteRuleKind) {
    setKind(nextKind);
    setError("");
    if (nextKind === "publisher" && targetArticle?.source) {
      setPattern(targetArticle.source);
    } else if (nextKind === "topic") {
      setPattern(targetArticle?.topics[0] ?? followedTopics[0] ?? "");
      setScopeTopic("");
    } else if (nextKind === "keyword") {
      setPattern(suggestedKeywords[0] ?? "");
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!pattern.trim() || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await createMuteRule({
        kind,
        pattern: pattern.trim(),
        scopeTopic: kind === "topic" ? "" : scopeTopic,
        durationHours,
      });
      const next = [saved, ...rules.filter((r) => r.id !== saved.id)];
      onRulesChanged(next);
      setNotice(
        saved.isPermanent
          ? `Muted "${saved.pattern}" permanently.`
          : `Snoozed "${saved.pattern}" (${formatMuteRemaining(saved)}).`,
      );
      if (!targetArticle) setPattern("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save mute rule.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(ruleId: string) {
    setBusy(true);
    setError("");
    try {
      await deleteMuteRule(ruleId);
      onRulesChanged(rules.filter((r) => r.id !== ruleId));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not remove mute rule.");
    } finally {
      setBusy(false);
    }
  }

  const topicChoices = Array.from(
    new Set([...(targetArticle?.topics ?? []), ...followedTopics]),
  );

  return (
    <div
      className="mute-rules-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="mute-rules-modal" role="dialog" aria-modal="true" aria-labelledby="mute-rules-title">
        <header className="mute-rules-header">
          <div>
            <p>Noise control</p>
            <h2 id="mute-rules-title">{targetArticle ? "Mute or snooze stories like this" : "Mute rules & snoozed topics"}</h2>
          </div>
          <button type="button" className="mute-rules-close" aria-label="Close mute rules" onClick={onClose}>
            ×
          </button>
        </header>

        {targetArticle && (
          <div className="mute-rules-story-context">
            <small>{targetArticle.source}</small>
            <strong>{targetArticle.title}</strong>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="mute-rules-kind-tabs" role="group" aria-label="Mute rule type">
            <button
              type="button"
              className="mute-rules-chip"
              aria-pressed={kind === "keyword"}
              onClick={() => selectKind("keyword")}
            >
              Keyword or phrase
            </button>
            <button
              type="button"
              className="mute-rules-chip"
              aria-pressed={kind === "publisher"}
              onClick={() => selectKind("publisher")}
            >
              Publisher
            </button>
            <button
              type="button"
              className="mute-rules-chip"
              aria-pressed={kind === "topic"}
              onClick={() => selectKind("topic")}
            >
              Snooze topic
            </button>
          </div>

          {kind === "keyword" && suggestedKeywords.length > 0 && (
            <div className="mute-rules-suggestions" aria-label="Suggested keywords from headline">
              {suggestedKeywords.map((word) => (
                <button
                  key={word}
                  type="button"
                  className={`mute-rules-chip${pattern === word ? " active" : ""}`}
                  onClick={() => setPattern(word)}
                >
                  {word}
                </button>
              ))}
            </div>
          )}

          <div className="mute-rules-form-field">
            <label htmlFor="mute-pattern-input">
              {kind === "keyword"
                ? "Keyword or phrase to hide"
                : kind === "publisher"
                  ? "Publisher name or domain"
                  : "Topic to snooze"}
            </label>
            {kind === "topic" && topicChoices.length > 0 ? (
              <select
                id="mute-pattern-input"
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
              >
                {topicChoices.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="mute-pattern-input"
                type="text"
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                placeholder={
                  kind === "keyword"
                    ? "e.g. election poll, spoiler, crypto"
                    : "e.g. Daily Mail or dailymail.co.uk"
                }
                maxLength={160}
                required
              />
            )}
          </div>

          {kind !== "topic" && topicChoices.length > 0 && (
            <div className="mute-rules-form-field">
              <label htmlFor="mute-scope-select">Apply to</label>
              <select
                id="mute-scope-select"
                value={scopeTopic}
                onChange={(e) => setScopeTopic(e.target.value)}
              >
                <option value="">All followed topics (global)</option>
                {topicChoices.map((t) => (
                  <option key={t} value={t}>
                    Only in “{t}”
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="mute-rules-form-field">
            <label>Duration</label>
            <div className="mute-rules-duration-chips" role="group" aria-label="Mute duration">
              {MUTE_DURATION_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  className="mute-rules-chip"
                  aria-pressed={durationHours === preset.hours}
                  onClick={() => setDurationHours(preset.hours)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {error && <p className="social-error" role="alert">{error}</p>}
          {notice && <p className="social-notice" role="status">{notice}</p>}

          <div className="mute-rules-submit-row">
            <button type="submit" className="mute-rules-primary-btn" disabled={busy || pattern.trim().length < 2}>
              {busy ? "Saving…" : durationHours === null ? "Mute permanently" : "Apply snooze"}
            </button>
          </div>
        </form>

        <section className="mute-rules-list-section" aria-label="Active mute rules">
          <h3>Active rules ({rules.length})</h3>
          {rules.length === 0 ? (
            <p className="social-empty">No active mutes or snoozed topics.</p>
          ) : (
            <ul className="mute-rules-list">
              {rules.map((rule) => (
                <li key={rule.id}>
                  <div>
                    <span className="mute-rule-badge">{rule.kind}</span>
                    <strong>{rule.pattern}</strong>
                    <span className="mute-rule-meta">
                      {rule.scopeTopic ? `In "${rule.scopeTopic}" · ` : "All topics · "}
                      {formatMuteRemaining(rule)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="mute-rule-remove"
                    disabled={busy}
                    onClick={() => void handleRemove(rule.id)}
                  >
                    Unmute
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </section>
    </div>
  );
}
