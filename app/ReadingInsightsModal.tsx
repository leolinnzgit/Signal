"use client";

import React, { useEffect, useState } from "react";
import { formatListeningDuration } from "./listening-time";
import {
  fetchReadingInsights,
  formatVoicePacingHeadline,
  type ReadingInsightsResponse,
} from "./reading-insights";
import "./reading-insights.css";

export default function ReadingInsightsModal({
  isOpen,
  onClose,
  onSelectTopic,
  onSnoozeTopic,
}: {
  isOpen: boolean;
  onClose: () => void;
  onSelectTopic?: (topic: string) => void;
  onSnoozeTopic?: (topic: string) => void;
}) {
  const [data, setData] = useState<ReadingInsightsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    fetchReadingInsights(30)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load insights.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const maxDailyReads = Math.max(1, ...(data?.daily.map((d) => d.articlesRead) ?? [1]));
  const maxDailyAudioMs = Math.max(60_000, ...(data?.daily.map((d) => d.recordedMs + d.browserMs) ?? [60_000]));

  return (
    <div
      className="insights-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="insights-modal" role="dialog" aria-modal="true" aria-labelledby="reading-insights-title">
        <header className="mute-rules-header">
          <div>
            <p>Personal briefing telemetry</p>
            <h2 id="reading-insights-title">Reading &amp; listening insights</h2>
          </div>
          <button type="button" className="mute-rules-close" aria-label="Close insights" onClick={onClose}>
            ×
          </button>
        </header>

        {error && <p className="social-error" role="alert">{error}</p>}
        {loading && !data ? (
          <p className="social-empty">Calculating your 30-day reading &amp; audio pacing…</p>
        ) : data ? (
          <>
            <div className="insights-kpi-grid">
              <div className="insights-kpi-card">
                <small>Current streak</small>
                <strong>
                  🔥 {data.currentStreakDays} {data.currentStreakDays === 1 ? "day" : "days"}
                </strong>
              </div>
              <div className="insights-kpi-card">
                <small>Stories read (30d)</small>
                <strong>{data.articlesReadInWindow}</strong>
              </div>
              <div className="insights-kpi-card">
                <small>Saved bookmarks</small>
                <strong>{data.totalBookmarks}</strong>
              </div>
              <div className="insights-kpi-card">
                <small>Highlights &amp; notes</small>
                <strong>{data.totalHighlights}</strong>
              </div>
            </div>

            <section className="insights-pacing-panel" data-status={data.voicePacing.status} aria-label="5-hour voice budget forecast">
              <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
                <strong>Signal voice 5-hour monthly budget</strong>
                <span>
                  {formatListeningDuration(data.voicePacing.usedMs)} / {formatListeningDuration(data.voicePacing.allowanceMs)}
                </span>
              </div>
              <div className="insights-pacing-meter" aria-hidden="true">
                <span
                  style={{
                    width: `${Math.min(100, Math.round((data.voicePacing.usedMs / data.voicePacing.allowanceMs) * 100))}%`,
                  }}
                />
              </div>
              <small>{formatVoicePacingHeadline(data.voicePacing)}</small>
            </section>

            <section className="insights-chart-box" aria-label="Last 30 days activity">
              <h3>30-day activity (blue: stories read · green: audio time)</h3>
              <div className="insights-bars" style={{ gridTemplateColumns: `repeat(${data.daily.length}, minmax(4px, 1fr))` }}>
                {data.daily.map((point) => {
                  const readPct = point.articlesRead > 0 ? Math.max(8, Math.round((point.articlesRead / maxDailyReads) * 52)) : 0;
                  const audioTotal = point.recordedMs + point.browserMs;
                  const audioPct = audioTotal > 0 ? Math.max(8, Math.round((audioTotal / maxDailyAudioMs) * 48)) : 0;
                  return (
                    <div
                      key={point.date}
                      className="insights-bar-col"
                      title={`${point.date}: ${point.articlesRead} read · ${formatListeningDuration(audioTotal)} listened`}
                    >
                      {readPct > 0 && <span className="insights-bar-read" style={{ height: `${readPct}%` }} />}
                      {audioPct > 0 && <span className="insights-bar-audio" style={{ height: `${audioPct}%` }} />}
                    </div>
                  );
                })}
              </div>
            </section>

            <div className="insights-two-col">
              <section>
                <h3>Top topics read (30d)</h3>
                {data.topTopics.length === 0 ? (
                  <p className="social-empty">Read stories to see your top topics.</p>
                ) : (
                  <ul className="insights-rank-list">
                    {data.topTopics.map((item) => (
                      <li key={item.name}>
                        <span>{item.name}</span>
                        <strong>{item.count}</strong>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section>
                <h3>Top publishers read (30d)</h3>
                {data.topPublishers.length === 0 ? (
                  <p className="social-empty">Read stories to see your top publishers.</p>
                ) : (
                  <ul className="insights-rank-list">
                    {data.topPublishers.map((item) => (
                      <li key={item.name}>
                        <span>{item.name}</span>
                        <strong>{item.count}</strong>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {data.staleTopics.length > 0 && (
              <section className="insights-stale-section">
                <h3>Blind-spot topics (no reads in 14 days)</h3>
                <div className="insights-stale-list">
                  {data.staleTopics.map((item) => (
                    <span key={item.topic} className="insights-stale-chip">
                      <strong>{item.topic}</strong>
                      <small>({item.unreadCount} unread)</small>
                      {onSelectTopic && (
                        <button
                          type="button"
                          className="mute-rule-remove"
                          onClick={() => {
                            onClose();
                            onSelectTopic(item.topic);
                          }}
                        >
                          Open
                        </button>
                      )}
                      {onSnoozeTopic && (
                        <button
                          type="button"
                          className="mute-rule-remove"
                          onClick={() => onSnoozeTopic(item.topic)}
                          title="Snooze this topic for 30 days"
                        >
                          Snooze
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              </section>
            )}
          </>
        ) : null}
      </section>
    </div>
  );
}
