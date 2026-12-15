"use client";

import React, { useEffect, useState } from "react";
import {
  buildPodcastAppLinks,
  configurePodcastFeed,
  getPodcastFeedStatus,
  revokePodcastFeed,
  type PodcastFeedStatus,
} from "./podcast-feed";
import "./podcast-feed.css";

export default function PodcastFeedPanel() {
  const [status, setStatus] = useState<PodcastFeedStatus | null>(null);
  const [includeQueue, setIncludeQueue] = useState(true);
  const [includeDailyCast, setIncludeDailyCast] = useState(true);
  const [includeBookmarks, setIncludeBookmarks] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getPodcastFeedStatus()
      .then((res) => {
        if (!active) return;
        setStatus(res);
        setIncludeQueue(res.includeQueue);
        setIncludeDailyCast(res.includeDailyCast);
        setIncludeBookmarks(res.includeBookmarks);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Could not load podcast feed.");
      });
    return () => {
      active = false;
    };
  }, []);

  async function saveConfig(rotateToken = false) {
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      const updated = await configurePodcastFeed({
        includeQueue,
        includeDailyCast,
        includeBookmarks,
        rotateToken,
      });
      setStatus(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update podcast feed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke() {
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      await revokePodcastFeed();
      setStatus((curr) =>
        curr
          ? { ...curr, enabled: false, feedUrl: null, applePodcastsUrl: null, episodeCount: 0 }
          : null,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not revoke podcast feed.");
    } finally {
      setBusy(false);
    }
  }

  async function copyUrl() {
    if (!status?.feedUrl) return;
    try {
      await navigator.clipboard.writeText(status.feedUrl);
      setCopied(true);
    } catch {
      setError("Select and copy the RSS URL manually.");
    }
  }

  const appLinks = buildPodcastAppLinks(status?.feedUrl ?? null);

  return (
    <div className="podcast-feed-panel">
      <p className="podcast-feed-intro">
        Subscribe to your private Signal audio queue and Daily Cast in Apple Podcasts, Pocket Casts, Overcast, CarPlay, or Android Auto.
      </p>

      <div className="podcast-feed-sources" role="group" aria-label="Podcast episode sources">
        <label>
          <input
            type="checkbox"
            checked={includeDailyCast}
            onChange={(e) => setIncludeDailyCast(e.target.checked)}
          />
          <span>Today’s Daily Cast briefing</span>
        </label>
        <label>
          <input
            type="checkbox"
            checked={includeQueue}
            onChange={(e) => setIncludeQueue(e.target.checked)}
          />
          <span>Listen Later queue stories</span>
        </label>
        <label>
          <input
            type="checkbox"
            checked={includeBookmarks}
            onChange={(e) => setIncludeBookmarks(e.target.checked)}
          />
          <span>Recent saved bookmarks (up to 10)</span>
        </label>
      </div>

      {error && <p className="social-error" role="alert">{error}</p>}

      {status?.enabled && status.feedUrl ? (
        <>
          <div className="podcast-feed-url-box">
            <input
              type="text"
              readOnly
              value={status.feedUrl}
              aria-label="Private podcast RSS URL"
              onFocus={(e) => e.currentTarget.select()}
            />
            <button type="button" className="mute-rules-chip active" onClick={() => void copyUrl()}>
              {copied ? "Copied" : "Copy RSS"}
            </button>
          </div>

          <div className="podcast-feed-app-links">
            {appLinks.applePodcasts && (
              <a className="podcast-feed-link-pill" href={appLinks.applePodcasts}>
                Apple Podcasts
              </a>
            )}
            {appLinks.pocketCasts && (
              <a className="podcast-feed-link-pill" href={appLinks.pocketCasts}>
                Pocket Casts
              </a>
            )}
            {appLinks.overcast && (
              <a className="podcast-feed-link-pill" href={appLinks.overcast}>
                Overcast
              </a>
            )}
          </div>

          <span className="podcast-feed-meta">
            {status.episodeCount} {status.episodeCount === 1 ? "episode" : "episodes"} ready
            {status.lastAccessedAt
              ? ` · Last synced ${new Date(status.lastAccessedAt).toLocaleString()}`
              : " · Keep this link secret"}
          </span>

          <div className="podcast-feed-actions">
            <button
              type="button"
              className="mute-rules-chip"
              disabled={busy || (!includeQueue && !includeDailyCast && !includeBookmarks)}
              onClick={() => void saveConfig(false)}
            >
              {busy ? "Saving…" : "Update sources"}
            </button>
            <button
              type="button"
              className="mute-rules-chip"
              disabled={busy}
              onClick={() => void saveConfig(true)}
            >
              Rotate secret link
            </button>
            <button type="button" className="mute-rule-remove" disabled={busy} onClick={() => void handleRevoke()}>
              Revoke feed
            </button>
          </div>
        </>
      ) : (
        <div className="podcast-feed-actions">
          <button
            type="button"
            className="mute-rules-chip active"
            disabled={busy || (!includeQueue && !includeDailyCast && !includeBookmarks)}
            onClick={() => void saveConfig(false)}
          >
            {busy ? "Creating…" : "Enable private Podcast RSS"}
          </button>
        </div>
      )}
    </div>
  );
}
