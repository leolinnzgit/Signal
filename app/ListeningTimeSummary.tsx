"use client";
import { useEffect, useState } from "react";
import { flushListeningTime } from "./listening-break";
import {
  formatListeningDuration,
  listeningTime,
  monthlyListeningAllowanceMs,
  startOfLocalMonth,
  type ListeningTimeSummary,
} from "./listening-time";
import { calculateVoiceQuotaPacing, formatVoicePacingHeadline } from "./reading-insights";
import "./reading-insights.css";

export default function ListeningTimeSummaryCard({ onOpenInsights }: { onOpenInsights?: () => void }) {
  const [summary, setSummary] = useState<ListeningTimeSummary | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const load = () => {
      flushListeningTime();
      return listeningTime()
        .summary(startOfLocalMonth())
        .then((value) => {
          if (active) {
            setSummary(value);
            setError("");
          }
        })
        .catch((reason) => {
          if (active) setError(reason instanceof Error ? reason.message : "Listening time is unavailable right now.");
        });
    };
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const month = new Date().toLocaleDateString(undefined, { month: "long" });
  if (!summary)
    return (
      <section className="listening-time-card" aria-label="Listening time this month" aria-busy={!error}>
        <p className="listening-time-label">Listening in {month}</p>
        <p className="listening-time-note">{error || "Loading listening time…"}</p>
      </section>
    );

  const { period } = summary;
  const used = period.recordedMs / monthlyListeningAllowanceMs;
  const percent = Math.min(100, Math.round(used * 100));
  const level = used >= 1 ? "over" : used >= 0.8 ? "warning" : "ok";
  const left = Math.max(0, monthlyListeningAllowanceMs - period.recordedMs);
  const started = summary.trackingSince ? new Date(summary.trackingSince) : null;
  const partialMonth = !started || started > startOfLocalMonth();
  const pacing = calculateVoiceQuotaPacing(period.recordedMs, monthlyListeningAllowanceMs);

  return (
    <section className="listening-time-card" aria-label={`Listening time in ${month}`} data-level={level}>
      <div className="listening-time-heading">
        <p className="listening-time-label">Listening in {month}</p>
        <strong>{formatListeningDuration(period.totalMs)}</strong>
      </div>
      <div
        className="listening-time-meter"
        role="progressbar"
        aria-label="Signal voice time used of 5 hour monthly limit"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${formatListeningDuration(period.recordedMs)} of 5 hours`}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      <dl className="listening-time-breakdown">
        <div>
          <dt>Signal voice</dt>
          <dd>
            {formatListeningDuration(period.recordedMs)} of 5 h ·{" "}
            {used >= 1 ? "limit reached" : `${formatListeningDuration(left)} left`}
          </dd>
        </div>
        <div>
          <dt>Browser voice</dt>
          <dd>{formatListeningDuration(period.browserMs)} · not counted</dd>
        </div>
        {summary.allTime.totalMs > period.totalMs && (
          <div>
            <dt>All time</dt>
            <dd>{formatListeningDuration(summary.allTime.totalMs)}</dd>
          </div>
        )}
      </dl>
      <div className="listening-time-pacing-row">
        <span>{formatVoicePacingHeadline(pacing)}</span>
        {onOpenInsights && (
          <button type="button" className="listening-time-insights-btn" onClick={onOpenInsights}>
            Insights →
          </button>
        )}
      </div>
      {partialMonth && (
        <p className="listening-time-note">
          {started
            ? `Counting since ${started.toLocaleDateString(undefined, { day: "numeric", month: "short" })}. Earlier listening wasn't recorded.`
            : "Counting starts the next time you play audio. Earlier listening wasn't recorded."}
        </p>
      )}
    </section>
  );
}
