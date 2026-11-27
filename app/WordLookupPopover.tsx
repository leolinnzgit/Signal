"use client";

import { type RefObject, useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { translationLanguages } from "./article-translation";
import {
  computePopoverPosition,
  extractHighlightSelection,
  extractLookupSelection,
  extractSelectionContext,
  fetchWordLookup,
  fetchWordPronunciationUrl,
  truncateSelectionPreview,
  type PopoverRect,
  type WordLookupMode,
  type WordLookupResponse,
} from "./word-lookup";
import "./word-lookup.css";

type PopoverState =
  | { kind: "closed" }
  | {
      kind: "pill";
      word: string;
      isWordOrPhrase: boolean;
      isPredominantlyChinese: boolean;
      context: string;
      rect: PopoverRect;
      portalTarget: HTMLElement;
    }
  | {
      kind: "result";
      word: string;
      isWordOrPhrase: boolean;
      isPredominantlyChinese: boolean;
      context: string;
      rect: PopoverRect;
      portalTarget: HTMLElement;
      mode: WordLookupMode;
      targetLanguage: string;
      loading: boolean;
      result: WordLookupResponse | null;
      error: string;
    };

const IGNORED_ANCESTOR_SELECTOR =
  '[data-word-lookup-ui="true"], input, textarea, select, [contenteditable="true"], button';
const CONTEXT_ANCESTOR_SELECTOR = "p, h1, h2, h3, h4, li, blockquote, article";

function getSelectionAnchorRect(range: Range): PopoverRect | null {
  const rect = range.getBoundingClientRect();
  if (rect.width > 0 || rect.height > 0) {
    return {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
    };
  }
  const clientRects = range.getClientRects();
  for (let i = 0; i < clientRects.length; i++) {
    const r = clientRects[i];
    if (r.width > 0 || r.height > 0) {
      return {
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
      };
    }
  }
  return null;
}

function getElementFromNode(node: Node | null): Element | null {
  if (!node) return null;
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

function getLanguageDisplayName(code: string): string {
  const entry = translationLanguages.find(([langCode]) => langCode === code);
  return entry ? entry[1] : code;
}

export default function WordLookupPopover({
  containerRef,
}: {
  containerRef?: RefObject<HTMLElement | null>;
}) {
  const [state, setState] = useState<PopoverState>({ kind: "closed" });
  const stateRef = useRef<PopoverState>(state);
  stateRef.current = state;

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const requestAbort = useRef<AbortController | null>(null);
  const audioAbort = useRef<AbortController | null>(null);
  const audioElementRef = useRef<HTMLAudioElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const [speakingLang, setSpeakingLang] = useState<"en" | "zh" | null>(null);
  const [copied, setCopied] = useState(false);
  const langSelectId = useId();
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1200,
    height: typeof window !== "undefined" ? window.innerHeight : 800,
  }));

  const stopPronunciation = useCallback(() => {
    audioAbort.current?.abort();
    audioAbort.current = null;
    if (audioElementRef.current) {
      audioElementRef.current.onended = audioElementRef.current.onerror = null;
      audioElementRef.current.pause();
      audioElementRef.current.removeAttribute("src");
      audioElementRef.current = null;
    }
    if (typeof window !== "undefined" && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* ignore */
      }
    }
    setSpeakingLang(null);
  }, []);

  const abortInFlight = useCallback(() => {
    requestAbort.current?.abort();
    requestAbort.current = null;
  }, []);

  const dismiss = useCallback(() => {
    abortInFlight();
    stopPronunciation();
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopied(false);
    setState({ kind: "closed" });
  }, [abortInFlight, stopPronunciation]);

  useEffect(() => () => {
    abortInFlight();
    stopPronunciation();
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [abortInFlight, stopPronunciation]);

  const speakWord = useCallback(
    async (text: string, lang: "en" | "zh") => {
      const clean = (text || "").trim();
      if (!clean) return;
      stopPronunciation();
      const abort = new AbortController();
      audioAbort.current = abort;
      setSpeakingLang(lang);

      const speakWithBrowser = () => {
        if (abort.signal.aborted) return;
        if (
          typeof window === "undefined" ||
          !window.speechSynthesis ||
          typeof window.SpeechSynthesisUtterance !== "function"
        ) {
          setSpeakingLang(null);
          return;
        }
        try {
          const utterance = new window.SpeechSynthesisUtterance(clean);
          utterance.lang = lang === "zh" ? "zh-CN" : "en-NZ";
          utterance.onend = () => {
            if (!abort.signal.aborted) setSpeakingLang(null);
          };
          utterance.onerror = () => {
            if (!abort.signal.aborted) setSpeakingLang(null);
          };
          window.speechSynthesis.speak(utterance);
        } catch {
          setSpeakingLang(null);
        }
      };

      const url = await fetchWordPronunciationUrl(clean, lang, abort.signal);
      if (abort.signal.aborted) return;

      if (url && typeof window !== "undefined" && typeof window.Audio === "function") {
        try {
          const audio = new window.Audio(url);
          audioElementRef.current = audio;
          audio.onended = () => {
            if (!abort.signal.aborted) setSpeakingLang(null);
          };
          audio.onerror = () => speakWithBrowser();
          await audio.play();
          return;
        } catch {
          speakWithBrowser();
          return;
        }
      }

      speakWithBrowser();
    },
    [stopPronunciation],
  );

  const inspectSelection = useCallback(() => {
    if (typeof document === "undefined") return;
    const scopeRoot = containerRef ? containerRef.current : document.body;
    if (!scopeRoot) return;

    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      if (stateRef.current.kind === "pill") {
        setState({ kind: "closed" });
      }
      return;
    }

    const anchorEl = getElementFromNode(selection.anchorNode);
    const focusEl = getElementFromNode(selection.focusNode);
    if (!anchorEl || !focusEl) return;

    if (!scopeRoot.contains(anchorEl) || !scopeRoot.contains(focusEl)) {
      if (stateRef.current.kind === "pill") {
        setState({ kind: "closed" });
      }
      return;
    }

    if (
      anchorEl.closest(IGNORED_ANCESTOR_SELECTOR) ||
      focusEl.closest(IGNORED_ANCESTOR_SELECTOR)
    ) {
      return;
    }

    const highlighted = extractHighlightSelection(selection.toString());
    if (!highlighted) {
      if (stateRef.current.kind === "pill") {
        setState({ kind: "closed" });
      }
      return;
    }

    const range = selection.getRangeAt(0);
    const rect = getSelectionAnchorRect(range);
    if (!rect) return;

    const contextNode = highlighted.isWordOrPhrase
      ? anchorEl.closest(CONTEXT_ANCESTOR_SELECTOR) ?? focusEl.closest(CONTEXT_ANCESTOR_SELECTOR)
      : null;
    const context =
      highlighted.isWordOrPhrase && contextNode?.textContent
        ? extractSelectionContext(contextNode.textContent, highlighted.text)
        : "";

    const dialogAncestor = anchorEl.closest("dialog[open]") as HTMLElement | null;
    const portalTarget = dialogAncestor ?? document.body;

    const current = stateRef.current;
    if (
      current.kind === "result" &&
      current.word === highlighted.text &&
      current.context === context
    ) {
      return;
    }

    abortInFlight();
    setCopied(false);
    setState({
      kind: "pill",
      word: highlighted.text,
      isWordOrPhrase: highlighted.isWordOrPhrase,
      isPredominantlyChinese: highlighted.isPredominantlyChinese,
      context,
      rect,
      portalTarget,
    });
  }, [abortInFlight, containerRef]);

  useEffect(() => {
    let selectionTimer: number | null = null;

    const scheduleInspect = (delayMs: number) => {
      if (selectionTimer !== null) window.clearTimeout(selectionTimer);
      selectionTimer = window.setTimeout(() => {
        selectionTimer = null;
        inspectSelection();
      }, delayMs);
    };

    const handleMouseUp = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[data-word-lookup-ui="true"]')) return;
      scheduleInspect(10);
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (stateRef.current.kind !== "closed") {
          dismiss();
        }
        return;
      }
      if (event.shiftKey || event.key.startsWith("Arrow")) {
        scheduleInspect(20);
      }
    };

    const handleSelectionChange = () => {
      scheduleInspect(180);
    };

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[data-word-lookup-ui="true"]')) return;
      if (stateRef.current.kind !== "closed") {
        dismiss();
      }
    };

    const handleResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };

    const handleScroll = () => {
      if (stateRef.current.kind === "pill") {
        setState({ kind: "closed" });
      }
    };

    document.addEventListener("mouseup", handleMouseUp);
    document.addEventListener("keyup", handleKeyUp);
    document.addEventListener("selectionchange", handleSelectionChange);
    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("resize", handleResize);
    window.addEventListener("scroll", handleScroll, true);

    return () => {
      if (selectionTimer !== null) window.clearTimeout(selectionTimer);
      document.removeEventListener("mouseup", handleMouseUp);
      document.removeEventListener("keyup", handleKeyUp);
      document.removeEventListener("selectionchange", handleSelectionChange);
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [dismiss, inspectSelection]);

  const portalTargetKey = state.kind === "closed" ? null : state.portalTarget;
  useEffect(() => {
    const el = popoverRef.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!el || state.kind === "closed") return;
    if (!state.portalTarget.isConnected) {
      dismiss();
      return;
    }
    try {
      if (typeof el.showPopover === "function" && !el.matches(":popover-open")) {
        el.showPopover();
      }
    } catch {
      // Ignore environments without Popover API support; fixed positioning still applies.
    }
    return () => {
      try {
        if (typeof el.hidePopover === "function" && el.matches(":popover-open")) {
          el.hidePopover();
        }
      } catch {
        // Ignore cleanup errors.
      }
    };
  }, [dismiss, portalTargetKey, state.kind]);

  const runLookup = useCallback(
    async (
      word: string,
      isWordOrPhrase: boolean,
      isPredominantlyChinese: boolean,
      context: string,
      rect: PopoverRect,
      portalTarget: HTMLElement,
      mode: WordLookupMode,
      targetLanguage: string,
    ) => {
      abortInFlight();
      setCopied(false);
      const abort = new AbortController();
      requestAbort.current = abort;

      setState({
        kind: "result",
        word,
        isWordOrPhrase,
        isPredominantlyChinese,
        context,
        rect,
        portalTarget,
        mode,
        targetLanguage,
        loading: true,
        result: null,
        error: "",
      });

      try {
        const result = await fetchWordLookup(
          word,
          mode,
          isWordOrPhrase ? context || undefined : undefined,
          abort.signal,
          fetch,
          mode === "english" ? undefined : targetLanguage,
        );
        if (abort.signal.aborted) return;

        if (!result.available) {
          setState({
            kind: "result",
            word,
            isWordOrPhrase,
            isPredominantlyChinese,
            context,
            rect,
            portalTarget,
            mode,
            targetLanguage,
            loading: false,
            result: null,
            error: result.reason || "No lookup or translation result is available for this selection.",
          });
          return;
        }

        setState({
          kind: "result",
          word,
          isWordOrPhrase,
          isPredominantlyChinese,
          context,
          rect,
          portalTarget,
          mode,
          targetLanguage,
          loading: false,
          result,
          error: "",
        });
      } catch (err: unknown) {
        if (abort.signal.aborted) return;
        setState({
          kind: "result",
          word,
          isWordOrPhrase,
          isPredominantlyChinese,
          context,
          rect,
          portalTarget,
          mode,
          targetLanguage,
          loading: false,
          result: null,
          error:
            err instanceof Error
              ? err.message
              : "Lookup could not be completed. Please try again.",
        });
      }
    },
    [abortInFlight],
  );

  const handleCopyText = useCallback((text: string) => {
    if (!text || typeof navigator === "undefined" || !navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true);
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null;
          setCopied(false);
        }, 1600);
      },
      () => {
        // Ignore clipboard denial.
      },
    );
  }, []);

  if (state.kind === "closed" || typeof document === "undefined" || !state.portalTarget.isConnected) {
    return null;
  }

  const defaultTranslateLang = state.isPredominantlyChinese ? "en" : "zh-Hans";
  const estimatedSize =
    state.kind === "pill"
      ? { width: 280, height: 44 }
      : {
          width: Math.min(state.isWordOrPhrase ? 360 : 420, Math.max(260, viewport.width - 24)),
          height: state.isWordOrPhrase ? 330 : 360,
        };

  const position = computePopoverPosition(state.rect, viewport, estimatedSize);

  const canPronounceSelection =
    state.kind === "result" && Boolean(extractLookupSelection(state.result?.word || state.word));
  const chineseSpeakText =
    state.kind === "result" && state.result?.chineseSimplified
      ? extractLookupSelection(state.result.chineseSimplified)
      : null;

  const isChineseTarget =
    state.kind === "result" &&
    (state.targetLanguage === "zh-Hans" || state.targetLanguage === "zh-Hant");
  const primaryTranslatedText =
    state.kind === "result" && state.result
      ? state.result.translatedText ??
        (state.targetLanguage === "zh-Hant"
          ? state.result.chineseTraditional
          : state.result.chineseSimplified) ??
        ""
      : "";
  const secondaryChineseScript =
    state.kind === "result" && state.result && isChineseTarget
      ? state.targetLanguage === "zh-Hant"
        ? state.result.chineseSimplified
        : state.result.chineseTraditional
      : null;
  const secondaryChineseLabel = state.kind === "result" && state.targetLanguage === "zh-Hant" ? "简体" : "繁體";

  const content = (
    <div
      ref={popoverRef}
      popover="manual"
      data-word-lookup-ui="true"
      className={`word-lookup-popover${state.kind === "result" ? " is-expanded" : ""}`}
      style={{ left: `${position.left}px`, top: `${position.top}px` }}
    >
      {state.kind === "pill" ? (
        <div
          className="word-lookup-pill"
          role="toolbar"
          aria-label="Highlight translation and meaning options"
        >
          {state.isWordOrPhrase ? (
            state.isPredominantlyChinese ? (
              <>
                <button
                  type="button"
                  className="word-lookup-pill-btn primary"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() =>
                    void runLookup(
                      state.word,
                      state.isWordOrPhrase,
                      state.isPredominantlyChinese,
                      state.context,
                      state.rect,
                      state.portalTarget,
                      "translate",
                      "en",
                    )
                  }
                >
                  Translate to English
                </button>
                <span className="word-lookup-pill-sep" aria-hidden="true" />
                <button
                  type="button"
                  className="word-lookup-pill-btn"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() =>
                    void runLookup(
                      state.word,
                      state.isWordOrPhrase,
                      state.isPredominantlyChinese,
                      state.context,
                      state.rect,
                      state.portalTarget,
                      "english",
                      "zh-Hans",
                    )
                  }
                >
                  English meaning
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="word-lookup-pill-btn primary"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() =>
                    void runLookup(
                      state.word,
                      state.isWordOrPhrase,
                      state.isPredominantlyChinese,
                      state.context,
                      state.rect,
                      state.portalTarget,
                      "english",
                      "zh-Hans",
                    )
                  }
                >
                  English meaning
                </button>
                <span className="word-lookup-pill-sep" aria-hidden="true" />
                <button
                  type="button"
                  className="word-lookup-pill-btn"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() =>
                    void runLookup(
                      state.word,
                      state.isWordOrPhrase,
                      state.isPredominantlyChinese,
                      state.context,
                      state.rect,
                      state.portalTarget,
                      "translate",
                      "zh-Hans",
                    )
                  }
                >
                  中文 Translate
                </button>
              </>
            )
          ) : state.isPredominantlyChinese ? (
            <>
              <button
                type="button"
                className="word-lookup-pill-btn primary"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() =>
                  void runLookup(
                    state.word,
                    state.isWordOrPhrase,
                    state.isPredominantlyChinese,
                    state.context,
                    state.rect,
                    state.portalTarget,
                    "translate",
                    "en",
                  )
                }
              >
                Translate to English
              </button>
              <span className="word-lookup-pill-sep" aria-hidden="true" />
              <button
                type="button"
                className="word-lookup-pill-btn"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() =>
                  void runLookup(
                    state.word,
                    state.isWordOrPhrase,
                    state.isPredominantlyChinese,
                    state.context,
                    state.rect,
                    state.portalTarget,
                    "translate",
                    "zh-Hant",
                  )
                }
              >
                中文 繁體
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="word-lookup-pill-btn primary"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() =>
                  void runLookup(
                    state.word,
                    state.isWordOrPhrase,
                    state.isPredominantlyChinese,
                    state.context,
                    state.rect,
                    state.portalTarget,
                    "translate",
                    "zh-Hans",
                  )
                }
              >
                中文 Translate
              </button>
              <span className="word-lookup-pill-sep" aria-hidden="true" />
              <button
                type="button"
                className="word-lookup-pill-btn"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() =>
                  void runLookup(
                    state.word,
                    state.isWordOrPhrase,
                    state.isPredominantlyChinese,
                    state.context,
                    state.rect,
                    state.portalTarget,
                    "translate",
                    "en",
                  )
                }
              >
                English
              </button>
            </>
          )}
          <button
            type="button"
            className="word-lookup-pill-close"
            onMouseDown={(event) => event.preventDefault()}
            onClick={dismiss}
            aria-label="Dismiss lookup"
            title="Dismiss"
          >
            &times;
          </button>
        </div>
      ) : (
        <section
          className={`word-lookup-card${state.isWordOrPhrase ? "" : " is-passage"}`}
          role="dialog"
          aria-label={`Lookup for ${truncateSelectionPreview(state.word, 40)}`}
        >
          <header className="word-lookup-card-header">
            <div className="word-lookup-heading">
              <h3
                className="word-lookup-word"
                title={state.word.length > 72 ? state.word : undefined}
              >
                {truncateSelectionPreview(state.result?.word || state.word, 72)}
              </h3>
              {canPronounceSelection && (
                <button
                  type="button"
                  className={`word-lookup-speak-btn${speakingLang === "en" ? " speaking" : ""}`}
                  onClick={() => void speakWord(state.result?.word || state.word, "en")}
                  aria-label={`Pronounce ${state.result?.word || state.word} in English`}
                  title="Pronounce in English"
                >
                  🔊
                </button>
              )}
              {state.mode === "english" && state.result?.phonetic && (
                <span className="word-lookup-phonetic">{state.result.phonetic}</span>
              )}
            </div>
            <button
              type="button"
              className="word-lookup-close"
              onClick={dismiss}
              aria-label="Close lookup"
              title="Close"
            >
              &times;
            </button>
          </header>

          {state.isWordOrPhrase && (
            <div className="word-lookup-tabs" role="tablist" aria-label="Lookup mode">
              <button
                type="button"
                role="tab"
                aria-selected={state.mode === "english"}
                className="word-lookup-tab"
                onClick={() => {
                  if (state.mode !== "english" || state.error) {
                    void runLookup(
                      state.word,
                      state.isWordOrPhrase,
                      state.isPredominantlyChinese,
                      state.context,
                      state.rect,
                      state.portalTarget,
                      "english",
                      state.targetLanguage || defaultTranslateLang,
                    );
                  }
                }}
              >
                English meaning
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={state.mode !== "english"}
                className="word-lookup-tab"
                onClick={() => {
                  if (state.mode === "english" || state.error) {
                    void runLookup(
                      state.word,
                      state.isWordOrPhrase,
                      state.isPredominantlyChinese,
                      state.context,
                      state.rect,
                      state.portalTarget,
                      "translate",
                      state.targetLanguage || defaultTranslateLang,
                    );
                  }
                }}
              >
                Translate
              </button>
            </div>
          )}

          {state.mode !== "english" && (
            <div className="word-lookup-lang-bar">
              <label htmlFor={langSelectId}>Translate to</label>
              <select
                id={langSelectId}
                value={state.targetLanguage}
                onChange={(event) => {
                  const nextLang = event.target.value;
                  void runLookup(
                    state.word,
                    state.isWordOrPhrase,
                    state.isPredominantlyChinese,
                    state.context,
                    state.rect,
                    state.portalTarget,
                    "translate",
                    nextLang,
                  );
                }}
              >
                {translationLanguages.map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="word-lookup-body">
            {state.loading && (
              <p className="word-lookup-status" role="status">
                {state.mode === "english"
                  ? "Looking up English meaning…"
                  : `Translating to ${getLanguageDisplayName(state.targetLanguage)}…`}
              </p>
            )}

            {!state.loading && state.error && (
              <div className="word-lookup-error" role="alert">
                <p>{state.error}</p>
                <button
                  type="button"
                  className="word-lookup-retry"
                  onClick={() =>
                    void runLookup(
                      state.word,
                      state.isWordOrPhrase,
                      state.isPredominantlyChinese,
                      state.context,
                      state.rect,
                      state.portalTarget,
                      state.mode,
                      state.targetLanguage,
                    )
                  }
                >
                  Try again
                </button>
              </div>
            )}

            {!state.loading && !state.error && state.result && state.mode === "english" && (
              <>
                {state.result.contextNote && (
                  <p className="word-lookup-context-note">{state.result.contextNote}</p>
                )}
                <div className="word-lookup-meanings">
                  {state.result.meanings.map((meaning, mIdx) => (
                    <div key={`${meaning.partOfSpeech}-${mIdx}`} className="word-lookup-meaning-group">
                      <span className="word-lookup-pos">{meaning.partOfSpeech}</span>
                      <ol className="word-lookup-defs">
                        {meaning.definitions.map((def, dIdx) => (
                          <li key={dIdx}>{def}</li>
                        ))}
                      </ol>
                      {meaning.example && (
                        <p className="word-lookup-example">“{meaning.example}”</p>
                      )}
                      {meaning.synonyms && meaning.synonyms.length > 0 && (
                        <div className="word-lookup-synonyms" aria-label="Synonyms">
                          {meaning.synonyms.map((syn) => (
                            <span key={syn} className="word-lookup-chip">
                              {syn}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                {state.result.source && (
                  <footer className="word-lookup-footer">
                    <span>Source: {state.result.source}</span>
                  </footer>
                )}
              </>
            )}

            {!state.loading && !state.error && state.result && state.mode !== "english" && (
              <>
                {isChineseTarget ? (
                  <>
                    <div className="word-lookup-zh-primary">
                      <span className="word-lookup-zh-label">
                        {state.targetLanguage === "zh-Hant"
                          ? "Traditional Chinese (繁體)"
                          : "Simplified Chinese (简体)"}
                      </span>
                      <div className="word-lookup-zh-row">
                        <div
                          className={`word-lookup-zh-main${state.isWordOrPhrase ? "" : " is-passage"}`}
                          lang={state.targetLanguage}
                        >
                          {primaryTranslatedText}
                        </div>
                        {chineseSpeakText && (
                          <button
                            type="button"
                            className={`word-lookup-speak-btn${speakingLang === "zh" ? " speaking" : ""}`}
                            onClick={() => void speakWord(chineseSpeakText, "zh")}
                            aria-label={`Pronounce ${chineseSpeakText} in Chinese`}
                            title="Pronounce in Mandarin Chinese"
                          >
                            🔊
                          </button>
                        )}
                      </div>
                      {state.result.pinyin && (
                        <div className="word-lookup-pinyin">{state.result.pinyin}</div>
                      )}
                    </div>

                    {secondaryChineseScript && secondaryChineseScript !== primaryTranslatedText && (
                      <div
                        className="word-lookup-zh-trad"
                        lang={state.targetLanguage === "zh-Hant" ? "zh-Hans" : "zh-Hant"}
                      >
                        <span className="word-lookup-zh-label">{secondaryChineseLabel}</span>
                        <span>{secondaryChineseScript}</span>
                      </div>
                    )}

                    {state.result.contextNote && (
                      <p className="word-lookup-context-note">{state.result.contextNote}</p>
                    )}

                    {state.result.chineseSenses.length > 0 && (
                      <div className="word-lookup-zh-senses">
                        {state.result.chineseSenses.map((sense, idx) => (
                          <div key={`${sense.partOfSpeech}-${idx}`} className="word-lookup-zh-sense">
                            <span className="word-lookup-pos">{sense.partOfSpeech}</span>
                            <span className="word-lookup-zh-sense-text" lang="zh-Hans">
                              {sense.translation}
                            </span>
                            {sense.backTranslations.length > 0 && (
                              <span className="word-lookup-zh-back">
                                ({sense.backTranslations.join(", ")})
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="word-lookup-zh-primary">
                      <span className="word-lookup-zh-label">
                        {getLanguageDisplayName(state.targetLanguage)}
                      </span>
                      <div
                        className="word-lookup-translated-text"
                        lang={state.targetLanguage}
                        dir="auto"
                      >
                        {primaryTranslatedText}
                      </div>
                    </div>
                    {state.result.contextNote && (
                      <p className="word-lookup-context-note">{state.result.contextNote}</p>
                    )}
                  </>
                )}

                <footer className="word-lookup-footer">
                  <span>{state.result.source ? `Source: ${state.result.source}` : ""}</span>
                  {primaryTranslatedText && (
                    <button
                      type="button"
                      className="word-lookup-copy-btn"
                      onClick={() => handleCopyText(primaryTranslatedText)}
                    >
                      {copied ? "Copied" : "Copy"}
                    </button>
                  )}
                </footer>
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );

  return createPortal(content, state.portalTarget);
}
