// Run after the IIS client build. Uses the production bundle without a dev server.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { createServer } from "node:http";

const { chromium } = await import(process.env.SIGNAL_PLAYWRIGHT_MODULE || "playwright");
const root = resolve("Signal.Server/wwwroot");
const story = { title: "Floating Play test story", url: "https://example.com/play-story", source: "Test",
  publishedAt: new Date().toISOString(), summary: "A test news story.", topics: ["Technology"], providers: ["google"] };
const stream = `/api/article-audio-stream/${"a".repeat(32)}`;
const wav = Buffer.alloc(44 + 16000 * 2 * 60);
wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(wav.length - 44, 40);
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  if (path.startsWith("/api/")) {
    if (path === stream) { res.setHeader("Content-Type", "audio/wav"); res.end(wav); return; }
    res.setHeader("Content-Type", "application/json");
    if (path === "/api/headline-audio/voices") res.setHeader("X-Signal-Article-Streaming", "true");
    const responses = {
      "/api/auth/me": { email: "preview@example.com", displayName: "Playback test", hasPassword: true },
      "/api/auth/providers": { google: false }, "/api/auth/csrf": { token: "test" },
      "/api/app-version": { version: "test" },
      "/api/preferences": { exists: true, preferences: { topics: ["Technology"], sources: { google: true, gdelt: false, rssFeeds: [] }, limit: 10 } },
      "/api/social": { friends: [], incomingRequests: [], outgoingRequests: [], unreadMessages: 0 },
      "/api/comments/latest": { comments: [], newCount: 0 },
      "/api/articles": { articles: [], historyTotal: 0, bookmarkTotal: 0, matchingTotal: 0, filterTotal: 0,
        hasMore: false, bookmarkedUrls: [], readUrls: [], topicFacets: [], providerFacets: [] },
      "/api/topic-refresh": { articles: [story], topics: [], refreshedAt: new Date().toISOString(), historyTotal: 1, bookmarkTotal: 0 },
      "/api/headline-audio/voices": [],
      "/api/article-audio-stream": { url: stream, statusUrl: `${stream}/status` },
      [`${stream}/status`]: { starts: [0], complete: false, duration: 60, error: null },
    };
    res.end(JSON.stringify(responses[path] ?? {})); return;
  }
  const file = resolve(root, "." + (path === "/" ? "/index.html" : path));
  if (!file.startsWith(root + sep)) { res.statusCode = 403; res.end(); return; }
  try {
    res.setHeader("Content-Type", ({ ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" })[extname(file)] ?? "application/octet-stream");
    res.end(await readFile(file));
  } catch { res.statusCode = 404; res.end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.SIGNAL_BROWSER_CHANNEL ? { channel: process.env.SIGNAL_BROWSER_CHANNEL } : {}) });
  for (const mobile of [true, false]) {
    const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
      ...(mobile ? { hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/128.0 Mobile Safari/537.36" } : {}) });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem("signal.weather-audio-on-open.v1", "false");
      Element.prototype.requestFullscreen = undefined;
      const matchMedia = window.matchMedia.bind(window);
      window.matchMedia = query => {
        const result = matchMedia(query);
        if (query === "(display-mode: standalone)") Object.defineProperty(result, "matches", { value: true });
        return result;
      };
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        if (window.blockNextBriefingPlay && this.getAttribute("aria-label") === "Screen-off audio briefing") {
          window.blockNextBriefingPlay = false;
          return Promise.reject(new DOMException("A tap is required", "NotAllowedError"));
        }
        return play.call(this);
      };
      window.spokenHeadlines = [];
      window.SpeechSynthesisUtterance = class extends EventTarget {
        constructor(text) { super(); this.text = text; }
      };
      const synth = window.speechSynthesis;
      let speaking = false;
      Object.defineProperty(synth, "speaking", { get: () => speaking });
      synth.getVoices = () => [{ name: "Device English", voiceURI: "device", lang: "en-NZ", localService: true }];
      synth.cancel = () => { speaking = false; };
      synth.pause = () => {};
      synth.resume = () => {};
      synth.speak = utterance => {
        window.spokenHeadlines.push(utterance.text);
        if (window.requireSpeechTap && !window.inClick) utterance.onerror({ error: "not-allowed" });
        else { speaking = true; window.activeHeadlineSpeech = utterance; utterance.onstart(); }
      };
      window.setPageHidden = hidden => {
        Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
        document.dispatchEvent(new Event("visibilitychange"));
      };
      window.finishHeadlineSpeech = () => {
        const utterance = window.activeHeadlineSpeech;
        speaking = false;
        utterance.dispatchEvent(new Event("end"));
        utterance.onend?.();
      };
      window.addEventListener("click", () => { window.inClick = true; }, true);
      window.addEventListener("click", () => { window.inClick = false; });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil: "domcontentloaded" });
    const audio = page.locator('audio[aria-label="Screen-off audio briefing"]');
    const playing = () => page.waitForFunction(() => {
      const element = document.querySelector('audio[aria-label="Screen-off audio briefing"]');
      return element && !element.paused && element.currentTime > 0;
    });
    await page.locator(".floating-play-headlines").click();
    await playing();
    await page.getByRole("button", { name: "Pause audio briefing", exact: true }).click();
    await page.getByLabel(/Speaking speed/).selectOption("1.1");
    assert.equal(await audio.evaluate(element => element.paused), true, "Settings preserve an explicit pause");
    await page.getByRole("button", { name: "Play audio briefing", exact: true }).click();
    await playing();
    await page.getByRole("button", { name: "Minimize audio player", exact: true }).click();
    await playing();
    await page.getByRole("button", { name: "Restore audio player", exact: true }).click();
    await playing();
    await page.evaluate(() => { window.setPageHidden(true); });
    await playing();
    const stoppedAt = await audio.evaluate(element => { element.pause(); return element.currentTime; });
    await page.evaluate(() => { window.setPageHidden(false); });
    await page.getByRole("button", { name: "Play audio briefing", exact: true }).click();
    await page.waitForFunction(position => {
      const element = document.querySelector('audio[aria-label="Screen-off audio briefing"]');
      return element && !element.paused && element.currentTime > position;
    }, stoppedAt);
    await page.getByRole("button", { name: "Close headline playback", exact: true }).click();
    await audio.waitFor({ state: "detached" });
    await page.evaluate(() => { window.blockNextBriefingPlay = true; });
    await page.locator(".floating-play-random").click();
    await page.getByRole("alert").filter({ hasText: "Your briefing is ready. Tap Play" }).waitFor();
    assert.equal(await audio.evaluate(element => element.paused), true);
    await page.getByRole("button", { name: "Play audio briefing", exact: true }).click();
    await playing();
    await page.getByRole("button", { name: "Close headline playback", exact: true }).click();
    await audio.waitFor({ state: "detached" });
    await page.locator(".floating-play-random").click();
    await playing();
    await page.getByRole("button", { name: "Close headline playback", exact: true }).click();
    await audio.waitFor({ state: "detached" });

    let deniedRecordings = 0;
    await page.route("**/api/article-audio-stream", route => {
      deniedRecordings++;
      const code = deniedRecordings === 1 ? "access" : "quota";
      return route.fulfill({ status: 503, json: { error: "Recorded voice unavailable", code } });
    });
    const dialog = page.getByRole("dialog", { name: "Unread headline playback" });
    await page.locator(".floating-play-random").click();
    await page.waitForFunction(() => window.spokenHeadlines.length === 1);
    await dialog.getByRole("button", { name: "Pause headline playback" }).waitFor();
    assert.match(await page.evaluate(() => window.spokenHeadlines[0]), /Floating Play test story/);
    await dialog.getByRole("button", { name: "Close headline playback", exact: true }).click();
    await dialog.waitFor({ state: "detached" });

    await page.evaluate(() => { window.requireSpeechTap = true; });
    await page.locator(".floating-play-random").click();
    await dialog.getByText("Tap Resume to start browser voice").waitFor();
    assert.equal(await page.evaluate(() => window.spokenHeadlines.length), 2);
    await dialog.getByRole("button", { name: "Resume headline playback" }).click();
    await dialog.getByRole("button", { name: "Pause headline playback" }).waitFor();
    await dialog.getByRole("button", { name: "Close headline playback", exact: true }).click();
    await dialog.waitFor({ state: "detached" });

    await page.evaluate(() => { window.requireSpeechTap = false; });
    await page.locator(".floating-play-random").click();
    await page.waitForFunction(() => window.spokenHeadlines.length === 4);
    await dialog.getByRole("button", { name: "Pause headline playback" }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.spokenHeadlines), Array(4).fill("Floating Play test story."));
    assert.equal(deniedRecordings, 2, "The next Play skips the exhausted provider");

    let speechAttempts = 4;
    if (mobile) {
      await dialog.getByRole("button", { name: "Minimize audio player", exact: true }).click();
      await page.getByRole("button", { name: "Pause audio", exact: true }).waitFor();
      await page.evaluate(() => { window.setPageHidden(true); });
      await page.getByRole("button", { name: "Play audio", exact: true }).waitFor();
      await page.evaluate(() => {
        window.activeHeadlineSpeech.onend?.();
        window.requireSpeechTap = true;
        window.setPageHidden(false);
      });
      assert.equal(await page.evaluate(() => window.spokenHeadlines.length), speechAttempts, "Returning to the app waits for Resume");
      await page.getByRole("button", { name: "Play audio", exact: true }).click();
      await page.waitForFunction(count => window.spokenHeadlines.length === count, ++speechAttempts);
      await page.getByRole("button", { name: "Pause audio", exact: true }).waitFor();
      await page.getByRole("button", { name: "Restore audio player", exact: true }).click();
    }
    await page.evaluate(() => { window.activeHeadlineSpeech.onerror({ error: "interrupted" }); });
    await dialog.getByRole("button", { name: "Resume headline playback" }).click();
    await page.waitForFunction(count => window.spokenHeadlines.length === count, ++speechAttempts);
    await dialog.getByRole("button", { name: "Pause headline playback" }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.spokenHeadlines), Array(speechAttempts).fill("Floating Play test story."));

    if (mobile) {
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.route("**/api/article-audio-stream", async route => {
        await page.evaluate(() => { window.setPageHidden(true); });
        await route.fulfill({ status: 503, json: { error: "Recording stopped", code: "access" } });
      }, { times: 1 });
      await page.locator(".floating-play-random").click();
      await dialog.getByRole("button", { name: "Resume headline playback" }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.spokenHeadlines), [], "A recording that fails in the background waits for Resume");
      await page.evaluate(() => { window.setPageHidden(false); });
      await dialog.getByRole("button", { name: "Resume headline playback" }).click();
      await page.waitForFunction(() => window.spokenHeadlines.length === 1);
    }

    const headlines = ["First bulletin", "Second bulletin", "Third bulletin", "Fourth bulletin", "Fifth bulletin"];
    const briefing = headlines.map((title, index) => ({ ...story, title, url: `${story.url}/${index}`,
      publishedAt: new Date(Date.now() - index * 60_000).toISOString() }));
    await page.unroute("**/api/article-audio-stream");
    await page.route(/\/api\/topic-refresh(?:\?.*)?$/, route => route.fulfill({ json: {
      articles: briefing, topics: [], refreshedAt: new Date().toISOString(), historyTotal: briefing.length, bookmarkTotal: 0,
    } }));
    for (const failure of ["quota", "media"]) {
      let quotaReached = false;
      await page.route(`**${stream}/status`, route => route.fulfill({ json: {
        starts: failure === "media" || quotaReached ? [0, 6, 12] : [0, 6], complete: false, duration: 0,
        error: quotaReached ? "Azure Speech quota reached" : null, code: quotaReached ? "quota" : null,
      } }));
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.locator(".floating-play-headlines").click();
      await playing();
      await dialog.getByRole("status").filter({ hasText: `${failure === "quota" ? 2 : 3} of 5 headlines generated` }).waitFor();
      await audio.evaluate(element => {
        // Streaming audio is not seekable until it buffers. Simulate the
        // native playback clock reaching the third headline instead.
        Object.defineProperty(element, "currentTime", { configurable: true, value: 12.5 });
        element.dispatchEvent(new Event("timeupdate"));
      });
      if (failure === "quota") {
        await dialog.getByRole("heading", { name: "Second bulletin", exact: true }).waitFor();
        quotaReached = true;
      } else {
        await dialog.getByRole("heading", { name: "Third bulletin", exact: true }).waitFor();
        await audio.evaluate(element => {
          Object.defineProperty(element, "currentTime", { value: 0 });
          element.dispatchEvent(new Event("error"));
        });
      }
      await page.waitForFunction(() => window.spokenHeadlines.length === 1);
      assert.equal(await page.evaluate(() => window.spokenHeadlines[0]), "Third bulletin.", `${failure} resumes at the interrupted story`);
      const quotaNotice = dialog.getByRole("status").filter({ hasText: "Azure Speech reached its usage limit" });
      if (failure === "quota") await quotaNotice.waitFor();
      else assert.equal(await quotaNotice.count(), 0, "A media error does not imply Azure quota exhaustion");
      await dialog.getByLabel("Seconds per title").selectOption("3");
      await page.evaluate(() => window.finishHeadlineSpeech());
      await page.waitForFunction(() => window.spokenHeadlines.length === 2);
      await page.evaluate(() => window.finishHeadlineSpeech());
      await page.waitForFunction(() => window.spokenHeadlines.length === 3);
      await page.evaluate(() => window.finishHeadlineSpeech());
      await dialog.getByRole("heading", { name: "All caught up." }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.spokenHeadlines.slice(0, 3)),
        headlines.slice(2).map(title => `${title}.`), "Autoplay resumes at the interrupted story and continues to the end");
      await page.unroute(`**${stream}/status`);
    }
    assert.deepEqual(errors, []);
    console.log(`PASS ${mobile ? "installed Android" : "desktop"}: floating Play and random Play autostart, pause persists, minimize/restore continues, playback recovers after backgrounding and interruptions`);
    await context.close();
  }
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
