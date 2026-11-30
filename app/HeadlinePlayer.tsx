"use client";

import { type ReactNode, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import MinimizedAudioPlayer from "./MinimizedAudioPlayer";
import SmartFocalImage from "./SmartFocalImage";
import StoryBookmarkButton from "./StoryBookmarkButton";
import { useHandGestureTarget } from "./hand-gesture-actions";
import type { FollowedArticle } from "./NewsDashboard";
import ScreenOffAudioPlayer, { type ScreenOffAudioControls } from "./ScreenOffAudioPlayer";
import BriefingMarketPrice from "./BriefingMarketPrice";
import { useBriefingMarketQuote } from "./useBriefingMarketQuote";
import { BRIEFING_COMPLETE_MESSAGE, speechQuotaLimited } from "./headline-audio";
import { listeningSpeech } from "./listening-break";
import {
  browserSpeechRequiresTap,
  createHeadlinePlayback,
  DEVICE_DEFAULT_SPEECH_VOICE,
  findPreferredHeadlineVoice,
  HEADLINE_SPEECH_PREFERENCES_KEY,
  headlineSpeechLanguage,
  headlineVoiceId,
  normalizeHeadlineSpeechPreferences,
  rankHeadlineVoices,
  selectHeadlineVoice,
  shouldPauseHeadlinePlayback,
} from "./headline-playback";

type HeadlinePlayerProps = {
  articles: FollowedArticle[];
  marketTopic?: string;
  tickerOverrides?: Record<string, string>;
  startWithScreenOffAudio?: boolean;
  randomized?: boolean;
  suspended?: boolean;
  minimized?: boolean;
  onMinimize: () => void;
  onRestore: () => void;
  onArticleRead: (article: FollowedArticle) => void;
  onOpenArticle: (article: FollowedArticle) => void;
  onListenArticle: (article: FollowedArticle, mode?: "browser" | "recorded") => void;
  onClose: () => void;
  onToggleBookmark?: (article: FollowedArticle) => Promise<boolean>;
  bookmarkingUrls?: ReadonlySet<string>;
  onHandBookmark?: (article: FollowedArticle) => Promise<string>;
};

export default function HeadlinePlayer({ articles, marketTopic, tickerOverrides = {}, startWithScreenOffAudio = false, randomized = false, suspended = false, minimized = false, onMinimize, onRestore, onArticleRead, onOpenArticle, onListenArticle, onClose, onToggleBookmark, bookmarkingUrls, onHandBookmark }: HeadlinePlayerProps) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [seconds, setSeconds] = useState(6);
  const [pageVisible, setPageVisible] = useState(() => !document.hidden);
  const [speechSupported] = useState(() => "speechSynthesis" in window && "SpeechSynthesisUtterance" in window);
  const mobileSpeech = browserSpeechRequiresTap(navigator.userAgent, navigator.maxTouchPoints);
  const [readAloud, setReadAloud] = useState(speechSupported);
  const [speechError, setSpeechError] = useState(false);
  const [speechNeedsGesture, setSpeechNeedsGesture] = useState(false);
  const [recordedQuotaReached, setRecordedQuotaReached] = useState(() => startWithScreenOffAudio && speechSupported && speechQuotaLimited());
  const [screenOffAudio, setScreenOffAudio] = useState(() => startWithScreenOffAudio && !(speechSupported && speechQuotaLimited()));
  const [screenOffPaused, setScreenOffPaused] = useState(true);
  const [fullscreen, setFullscreen] = useState(() => !!document.fullscreenElement);
  const [expanded, setExpanded] = useState(false);
  const [failedBookmarkUrl, setFailedBookmarkUrl] = useState("");
  const mounted = useRef(true);
  const screenOffControls = useRef<ScreenOffAudioControls>(null);
  const [speechPreferences, setSpeechPreferences] = useState(() => {
    try { return normalizeHeadlineSpeechPreferences(JSON.parse(localStorage.getItem(HEADLINE_SPEECH_PREFERENCES_KEY) ?? "null")); }
    catch { return normalizeHeadlineSpeechPreferences(null); }
  });
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => speechSupported ? window.speechSynthesis.getVoices() : []);
  const [voicesReady, setVoicesReady] = useState(!speechSupported || voices.length > 0);
  const playback = useRef<ReturnType<typeof createHeadlinePlayback> | null>(null);
  const dialog = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const readUrls = useRef(new Set<string>());
  const completed = index >= articles.length;
  const article = articles[index];
  const marketQuote = useBriefingMarketQuote(
    article?.topics ?? [],
    article ? marketTopic : undefined,
    tickerOverrides,
    article?.title,
  );
  const title = completed && articles.length ? BRIEFING_COMPLETE_MESSAGE : article?.title;
  const speechLanguage = headlineSpeechLanguage(title ?? "", navigator.language);
  const languageKey = speechLanguage.split("-")[0].toLowerCase();
  const preferredVoiceId = speechPreferences.voices[languageKey] ?? "";
  const availableVoices = useMemo(() => rankHeadlineVoices(voices, speechLanguage), [voices, speechLanguage]);
  const automaticVoice = selectHeadlineVoice(voices, speechLanguage);
  const preferredVoice = findPreferredHeadlineVoice(availableVoices, preferredVoiceId);

  function pausePlayback() {
    screenOffControls.current?.pause();
    playback.current?.setPaused(true);
    setPaused(true);
  }

  function toggleBrowserPlayback() {
    if (paused) {
      // Resume inside the tap on browsers that require activation for speech.
      if (speechNeedsGesture) {
        playback.current?.dispose();
        playback.current = createPlayback();
        setSpeechNeedsGesture(false);
      }
      setPaused(false);
      playback.current?.setPaused(false);
    } else pausePlayback();
  }

  const toggleFromKeyboard = useEffectEvent(() => {
    if (screenOffControls.current) screenOffControls.current.toggle();
    else toggleBrowserPlayback();
  });

  function renderBookmarkAction(story: FollowedArticle): ReactNode {
    if (!onToggleBookmark) return null;
    return <>
      <StoryBookmarkButton article={story} busy={bookmarkingUrls?.has(story.url) === true} onToggle={async () => {
        setFailedBookmarkUrl("");
        if (!await onToggleBookmark(story)) setFailedBookmarkUrl(story.url);
      }} />
      {failedBookmarkUrl === story.url && <span className="headline-player-bookmark-error" role="status">Couldn’t update bookmark. Try again.</span>}
    </>;
  }

  useHandGestureTarget(20, !suspended, (action) => {
    if (action === "bookmark") return article && onHandBookmark ? onHandBookmark(article) : "No current headline to bookmark.";
    if (screenOffAudio) return undefined;
    if (action === "pause" || (action === "toggle-playback" && !paused)) {
      pausePlayback();
      return "Headline playback paused.";
    }
    if (action === "resume" || action === "toggle-playback") {
      if (speechNeedsGesture) return "Tap Resume to start browser voice.";
      setPaused(false);
      return "Headline playback resumed.";
    }
    if (action === "next" || action === "previous") {
      setIndex((current) => Math.max(0, Math.min(articles.length, current + (action === "next" ? 1 : -1))));
      return action === "next" ? "Next headline." : "Previous headline.";
    }
    return "Open the article to scroll its text.";
  });

  useEffect(() => {
    mounted.current = true;
    const element = dialog.current;
    const updateFullscreen = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () => {
      mounted.current = false;
      document.removeEventListener("fullscreenchange", updateFullscreen);
      if (element && document.fullscreenElement === element) void document.exitFullscreen().catch(() => {});
    };
  }, []);

  function toggleFullscreen() {
    if (document.fullscreenElement) { void document.exitFullscreen().catch(() => {}); return; }
    if (expanded) { setExpanded(false); return; }
    const element = dialog.current;
    if (!element?.requestFullscreen || !document.fullscreenEnabled) { setExpanded(true); return; }
    void element.requestFullscreen().then(() => {
      if (!mounted.current && document.fullscreenElement === element) void document.exitFullscreen().catch(() => {});
    }).catch(() => { if (mounted.current) setExpanded(true); });
  }

  useEffect(() => {
    // The reader lives outside this dialog, so leave its native fullscreen view.
    if (suspended && document.fullscreenElement === dialog.current) {
      void document.exitFullscreen().catch(() => {});
    }
  }, [suspended]);

  useEffect(() => {
    if (!speechSupported) return;
    const synth = window.speechSynthesis;
    const updateVoices = () => { const next = synth.getVoices(); setVoices(next); if (next.length) setVoicesReady(true); };
    synth.addEventListener("voiceschanged", updateVoices);
    // Give asynchronously loaded browser voices a chance to arrive before choosing.
    const timeout = window.setTimeout(() => { updateVoices(); setVoicesReady(true); }, 500);
    return () => { window.clearTimeout(timeout); synth.removeEventListener("voiceschanged", updateVoices); };
  }, [speechSupported]);

  useEffect(() => {
    try { localStorage.setItem(HEADLINE_SPEECH_PREFERENCES_KEY, JSON.stringify(speechPreferences)); }
    catch { /* Voice controls remain usable when device storage is unavailable. */ }
  }, [speechPreferences]);

  useEffect(() => {
    // Recorded playback owns read tracking: preparing or previewing its title
    // must not remove an unheard story from the next unread briefing.
    if (suspended || screenOffAudio || !article || readUrls.current.has(article.url)) return;
    readUrls.current.add(article.url);
    onArticleRead(article);
  }, [article, onArticleRead, screenOffAudio, suspended]);

  function createPlayback() {
    if (suspended || screenOffAudio || !title || (completed && !readAloud)) return null;
    const current = createHeadlinePlayback({
      title,
      seconds: completed ? 0 : seconds,
      readAloud,
      preferredVoiceId,
      rate: speechPreferences.rate,
      onAdvance: () => { if (!completed) setIndex((currentIndex) => currentIndex + 1); },
      onSpeechError: (reason) => {
        if (["not-allowed", "start-timeout", "interrupted", "canceled", "audio-busy", "audio-hardware"].includes(reason)) {
          current.setPaused(true);
          setSpeechNeedsGesture(true);
          setPaused(true);
        } else {
          setSpeechError(true);
          setReadAloud(false);
        }
      },
    }, {
      speech: speechSupported ? listeningSpeech(() => {
        current.setPaused(true, true);
        setPaused(true);
      }) : undefined,
      createUtterance: speechSupported ? (text) => new SpeechSynthesisUtterance(text) : undefined,
      language: navigator.language,
      preferDeviceVoice: mobileSpeech,
      restartOnResume: mobileSpeech,
      now: () => performance.now(),
      schedule: (callback, milliseconds) => window.setTimeout(callback, milliseconds),
      clear: (id) => window.clearTimeout(id),
    });
    return current;
  }

  useEffect(() => {
    playback.current = createPlayback();
    return () => { playback.current?.dispose(); playback.current = null; };
  }, [completed, index, preferredVoiceId, readAloud, screenOffAudio, speechPreferences.rate, speechSupported, title, suspended]);

  useEffect(() => {
    playback.current?.setPaused(shouldPauseHeadlinePlayback({ paused, pageVisible, readAloud, voicesReady }));
    playback.current?.setSeconds(seconds);
  }, [completed, index, preferredVoiceId, readAloud, seconds, speechPreferences.rate, paused, pageVisible, title, voicesReady, suspended, screenOffAudio]);

  const pauseMobileSpeechInBackground = useEffectEvent(() => {
    if (!mobileSpeech || !readAloud || screenOffAudio || suspended || completed) return;
    // Phones can discard speech when the app is hidden. Keep the headline and
    // start a fresh utterance from the next Resume tap.
    playback.current?.setPaused(true);
    setPaused(true);
  });

  useEffect(() => {
    const updateVisibility = () => {
      setPageVisible(!document.hidden);
      if (document.hidden) pauseMobileSpeechInBackground();
    };
    const onPageHide = () => pauseMobileSpeechInBackground();
    document.addEventListener("visibilitychange", updateVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", updateVisibility);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);

  useEffect(() => {
    if (suspended || minimized) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const scrollPosition = window.scrollY;
    const previousRootOverflow = document.documentElement.style.overflow;
    const previousBodyStyle = {
      overflow: document.body.style.overflow,
      position: document.body.style.position,
      top: document.body.style.top,
      width: document.body.style.width,
    };
    const background = Array.from(document.body.children)
      .filter((element): element is HTMLElement => element instanceof HTMLElement && element !== dialog.current)
      .map((element) => ({ element, inert: element.inert }));
    background.forEach(({ element }) => { element.inert = true; });
    document.documentElement.style.overflow = "hidden";
    Object.assign(document.body.style, { overflow: "hidden", position: "fixed", top: `-${scrollPosition}px`, width: "100%" });
    const frame = window.requestAnimationFrame(() => closeButton.current?.focus());
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // Escape first returns to the windowed player; narration keeps running.
        if (document.fullscreenElement) return;
        if (dialog.current?.classList.contains("headline-player-expanded")) {
          event.preventDefault();
          setExpanded(false);
          return;
        }
        event.preventDefault();
        onClose();
      }
      const target = event.target;
      const isControl = target instanceof HTMLElement && target.matches("button, a, select, input, textarea, audio");
      if (event.key === " " && !isControl) {
        event.preventDefault();
        toggleFromKeyboard();
      }
      if (event.key === "ArrowRight" && !(target instanceof HTMLSelectElement)) {
        event.preventDefault();
        if (screenOffControls.current) screenOffControls.current.move(1);
        else setIndex((current) => Math.min(articles.length, current + 1));
      }
      if (event.key === "ArrowLeft" && !(target instanceof HTMLSelectElement)) {
        event.preventDefault();
        if (screenOffControls.current) screenOffControls.current.move(-1);
        else setIndex((current) => Math.max(0, current - 1));
      }
      if (event.key === "Tab") {
        const controls = Array.from(dialog.current?.querySelectorAll<HTMLElement>("button:not(:disabled), a[href], select:not(:disabled), audio[controls]") ?? []);
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener("keydown", handleKey);
    // Minimizing can exit native fullscreen before visibilitychange arrives.
    // Fullscreen changes must never close the player or dispose its narration.
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", handleKey);
      background.forEach(({ element, inert }) => { element.inert = inert; });
      document.documentElement.style.overflow = previousRootOverflow;
      Object.assign(document.body.style, previousBodyStyle);
      window.scrollTo(0, scrollPosition);
      trigger?.focus();
    };
  }, [articles.length, onClose, suspended, minimized]);

  const fullscreenControl = <><button type="button" className="headline-player-fullscreen" onClick={() => {
    setExpanded(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    onMinimize();
  }} aria-label="Minimize audio player">Minimize</button><button type="button" className="headline-player-fullscreen" aria-pressed={fullscreen || expanded}
    aria-label={fullscreen || expanded ? "Exit full screen" : "Enter full screen"} onClick={toggleFullscreen}>
    {fullscreen || expanded ? "Exit full screen" : "Full screen"}
  </button></>;
  const playerClass = `headline-player${fullscreen || expanded ? " headline-player-expanded" : ""}`;
  const hiddenStyle = suspended || minimized ? { display: "none" } : undefined;
  const miniPlaying = screenOffAudio ? !screenOffPaused : !paused;
  const miniPlayer = minimized && !suspended ? <MinimizedAudioPlayer
    title={title ?? "Headline briefing"}
    statusLabel={miniPlaying ? "Playing" : "Paused"}
    playing={miniPlaying}
    onTogglePlayback={() => {
      if (screenOffAudio) screenOffControls.current?.toggle();
      else toggleBrowserPlayback();
    }}
    onRestore={onRestore}
    onClose={onClose}
  /> : null;

  if (screenOffAudio) return createPortal(
    <>{miniPlayer}<div className="headline-player-backdrop" aria-hidden="true" style={hiddenStyle} />
    <section ref={dialog} className={playerClass} style={hiddenStyle} role="dialog" aria-modal={!minimized} aria-label="Unread headline playback">
      <ScreenOffAudioPlayer ref={screenOffControls} closeButton={closeButton} articles={articles}
        marketQuote={marketQuote}
        suspended={suspended}
        fullscreenControl={fullscreenControl}
        initialIndex={Math.min(index, articles.length - 1)} seconds={seconds} rate={speechPreferences.rate}
        onRateChange={(rate) => setSpeechPreferences((current) => ({ ...current, rate }))}
        onPausedChange={setScreenOffPaused}
        onArticleRead={(item) => { if (!readUrls.current.has(item.url)) { readUrls.current.add(item.url); onArticleRead(item); } }}
        onIndexChange={setIndex} onOpenArticle={onOpenArticle} onListenArticle={onListenArticle} onClose={onClose}
        renderBookmarkAction={renderBookmarkAction}
        onUnavailable={speechSupported ? (nextIndex, resume, code) => {
          setIndex(nextIndex);
          setRecordedQuotaReached(code === "quota");
          setReadAloud(true);
          setSpeechError(false);
          setSpeechNeedsGesture(false);
          setPaused(!resume || (mobileSpeech && document.hidden));
          setScreenOffAudio(false);
        } : undefined}
        onExit={() => { pausePlayback(); setScreenOffAudio(false); }} />
    </section></>, document.body,
  );

  return createPortal(
    <>{miniPlayer}<div className="headline-player-backdrop" aria-hidden="true" style={hiddenStyle} />
    <section ref={dialog} className={playerClass} style={hiddenStyle} role="dialog" aria-modal={!minimized} aria-label="Unread headline playback">
      <div className="headline-player-content">
      <header className="headline-player-header">
        <span className="headline-player-label"><span className="pulse" aria-hidden="true" /> {randomized ? "Random headlines" : "Unread headlines"}</span>
        <div className="headline-player-header-actions">
          <span>{completed ? `${articles.length} / ${articles.length}` : `${index + 1} / ${articles.length}`}</span>
          {fullscreenControl}
          <button type="button" className="headline-player-back" onClick={onClose}>Back to news</button>
          <button ref={closeButton} type="button" onClick={onClose} aria-label="Close headline playback" title="Close (Esc)">&#215;</button>
        </div>
      </header>
      {recordedQuotaReached && <p role="status">Azure Speech reached its usage limit. This briefing is using Browser voice.</p>}
      <BriefingMarketPrice quote={marketQuote} />
      <div className="headline-player-stage" aria-live={readAloud && !speechError ? "off" : "polite"} aria-atomic="true">
        {completed ? (
          <div className="headline-player-complete">
            <span aria-hidden="true">&#10003;</span>
            <h2>All caught up.</h2>
            <p>You’ve seen all {articles.length} {randomized ? "recent" : "unread"} {articles.length === 1 ? "headline" : "headlines"} in this briefing.</p>
            <button type="button" onClick={onClose}>Back to news</button>
          </div>
        ) : (
          <div className="headline-player-story">
            {article.imageUrl && (
              <SmartFocalImage key={`${article.url}-${article.imageUrl}`} className="headline-player-image"
                src={article.imageUrl} alt="" eagerAnalysis aiAltFallback decoding="async" referrerPolicy="no-referrer"
                onError={(event) => { event.currentTarget.hidden = true; }} />
            )}
            <h2 key={article.url} className={`headline-player-title${article.title.length > 100 ? " headline-player-title-long" : ""}`}>{article.title}</h2>
            <p className="headline-player-source">{article.source}</p>
            <div className="headline-player-story-actions">
              <button type="button" onClick={() => onOpenArticle(article)}>Read article</button>
              <button type="button" onClick={() => onListenArticle(article, speechSupported ? "browser" : "recorded")}>Read full news aloud</button>
              <a href={article.url} target="_blank" rel="noreferrer" onClick={pausePlayback}>Open original <span aria-hidden="true">&#8599;</span></a>
              {renderBookmarkAction(article)}
            </div>
          </div>
        )}
      </div>
      <label className="headline-player-picker">Choose a headline
        <select
          value={index}
          onFocus={pausePlayback}
          onChange={(event) => { pausePlayback(); setIndex(Number(event.target.value)); }}
        >
          {articles.map((item, articleIndex) => (
            <option key={item.url} value={articleIndex}>{articleIndex + 1}. {item.title} — {item.source}</option>
          ))}
          {completed && <option value={articles.length} disabled>All caught up</option>}
        </select>
      </label>
      {!completed && (
        <div className="headline-player-footer">
          <div className="headline-player-progress" role="progressbar" aria-label="Briefing progress" aria-valuemin={0} aria-valuemax={articles.length} aria-valuenow={index + 1}>
            <span style={{ width: `${((index + 1) / articles.length) * 100}%` }} />
          </div>
          <div className="headline-player-controls">
            <label>Seconds per title
              <select value={seconds} onChange={(event) => setSeconds(Number(event.target.value))}>
                <option value={3}>3 seconds</option>
                <option value={6}>6 seconds</option>
                <option value={10}>10 seconds</option>
                <option value={15}>15 seconds</option>
              </select>
            </label>
            <div className="headline-player-audio">
              <button type="button" onClick={() => { pausePlayback(); setScreenOffAudio(true); }}>Screen-off audio</button>
              <button
                type="button"
                disabled={!speechSupported}
                aria-pressed={readAloud}
                aria-label={readAloud ? "Mute headline read-aloud" : "Enable headline read-aloud"}
                onClick={() => { setSpeechError(false); setSpeechNeedsGesture(false); setReadAloud((current) => !current); }}
              >
                {speechSupported ? readAloud ? "Voice on" : "Voice off" : "Voice unavailable"}
              </button>
              <span className="headline-player-status" role="status">
                {speechNeedsGesture ? "Tap Resume to start browser voice" : paused ? "Paused" : speechError ? "Voice unavailable · continuing silently" : readAloud && !voicesReady ? "Preparing voice" : readAloud ? "Reading aloud" : "Auto-playing"}
              </span>
            </div>
          </div>
          <details className="reading-voice-disclosure">
            <summary>Reading voice <span className="reading-voice-show">Show</span><span className="reading-voice-hide">Hide</span></summary>
            <div className="headline-player-voice-settings">
              <label>Reading voice
                <select
                  value={preferredVoiceId === DEVICE_DEFAULT_SPEECH_VOICE ? DEVICE_DEFAULT_SPEECH_VOICE : preferredVoice ? headlineVoiceId(preferredVoice) : ""}
                  disabled={!speechSupported || !voicesReady}
                  onChange={(event) => {
                    const voiceId = event.target.value;
                    setSpeechError(false);
                    setSpeechPreferences((current) => ({ ...current, voices: { ...current.voices, [languageKey]: voiceId } }));
                  }}
                >
                  <option value="">Automatic{automaticVoice ? ` — ${automaticVoice.name}` : " — browser default"}</option>
                  <option value={DEVICE_DEFAULT_SPEECH_VOICE}>Device default — compatibility</option>
                  {availableVoices.map((voice) => <option key={headlineVoiceId(voice)} value={headlineVoiceId(voice)}>{voice.name} ({voice.lang})</option>)}
                </select>
              </label>
              <label>Speaking speed
                <select
                  value={speechPreferences.rate}
                  disabled={!speechSupported}
                  onChange={(event) => setSpeechPreferences((current) => ({ ...current, rate: Number(event.target.value) }))}
                >
                  {Array.from(new Set([0.8, 0.95, 1, 1.1, 1.2, speechPreferences.rate])).sort((left, right) => left - right)
                    .map((rate) => <option key={rate} value={rate}>{rate}×{rate === 0.95 ? " — relaxed" : rate === 1 ? " — normal" : ""}</option>)}
                </select>
              </label>
            </div>
          </details>
        </div>
      )}
      </div>
      {!completed && <div className="headline-player-transport" role="group" aria-label="Headline playback controls">
        <button type="button" disabled={index === 0} onClick={() => setIndex((current) => current - 1)} aria-label="Previous headline" title="Previous (←)">&#8592;</button>
        <button type="button" className="headline-player-toggle" onClick={toggleBrowserPlayback} aria-label={paused ? "Resume headline playback" : "Pause headline playback"}>{paused ? "Resume" : "Pause"}</button>
        <button type="button" onClick={() => setIndex((current) => current + 1)} aria-label={index === articles.length - 1 ? "Finish headline playback" : "Next headline"} title="Next (→)">&#8594;</button>
      </div>}
    </section></>,
    document.body,
  );
}
