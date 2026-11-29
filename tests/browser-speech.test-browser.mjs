// Set SIGNAL_PLAYWRIGHT_MODULE to a Playwright module URL when it is supplied by the host.
import assert from "node:assert/strict";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
const { chromium } = await import(process.env.SIGNAL_PLAYWRIGHT_MODULE || "playwright");
const server = await createServer({ configFile: false, root: process.cwd(), plugins: [react(), {
  name: "speech-test-page",
  configureServer(server) {
    server.middlewares.use("/speech-test", async (_req, res) => {
      res.setHeader("Content-Type", "text/html");
      res.end(await server.transformIndexHtml('/speech-test', '<!doctype html><html><body><div id="root"></div><script type="module" src="/tests/browser-speech.fixture.tsx"></script></body></html>'));
    });
  },
}], optimizeDeps: { entries: ["tests/browser-speech.fixture.tsx"] },
server: { host: "127.0.0.1", port: 3014, strictPort: true, watch: { ignored: ["**/work/**", "**/iis-publish/**", "**/Signal.Server/wwwroot/**"] } } });
await server.listen();
const browser = await chromium.launch({ headless: true, ...(process.env.SIGNAL_BROWSER_CHANNEL ? { channel: process.env.SIGNAL_BROWSER_CHANNEL } : {}) });
try {
  for (const device of ["android", "iphone", "ipad", "desktop"]) {
    const mobile = device !== "desktop";
    const userAgent = {
      android: "Mozilla/5.0 (Linux; Android 14) Chrome/128.0 Mobile Safari/537.36",
      iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1",
      ipad: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Version/18.0 Safari/605.1.15",
      desktop: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/128.0 Safari/537.36",
    }[device];
    const page = await browser.newPage({ userAgent, hasTouch: mobile, viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(15000);
    page.setDefaultNavigationTimeout(60000);
    const errors = [];
    page.on("pageerror", error => { errors.push(error.message); console.error(error.message); });
    await page.addInitScript(({ mobile, device }) => {
      Object.defineProperty(navigator, "maxTouchPoints", { value: mobile ? 5 : 0 });
      Object.defineProperty(navigator, "standalone", { value: mobile });
      Object.defineProperty(navigator, "clipboard", { value: { async writeText(text) { window.copiedVoiceDetails = text; } }, configurable: true });
      let inGesture = false;
      let unlocked = !mobile;
      let voicesLoaded = !mobile;
      const voice = { name: "Device English", voiceURI: "device", lang: "en-US", default: true };
      window.speechCalls = [];
      window.failNextSpeech = false;
      window.loadVoices = () => { voicesLoaded = true; };
      document.addEventListener("click", () => { inGesture = true; }, true);
      document.addEventListener("click", () => { inGesture = false; });
      const synth = {
        speaking: false, pending: false, getVoices: () => voicesLoaded ? [voice] : [],
        addEventListener() {}, removeEventListener() {},
        cancel() { synth.speaking = false; },
        pause() { if (device === "android") { synth.speaking = false; window.activeUtterance.onend?.(); } },
        resume() {},
        speak(utterance) {
          // Model WebKit's silent rejection until speech starts within a tap.
          if (mobile && !unlocked && !inGesture) { window.speechCalls.push({ blocked: true }); return; }
          if (inGesture) unlocked = true;
          window.speechCalls.push({ text: utterance.text, inGesture, rate: utterance.rate, voice: utterance.voice?.name });
          window.activeUtterance = utterance;
          if (window.failNextSpeech) { const reason = typeof window.failNextSpeech === "string" ? window.failNextSpeech : "synthesis-failed"; window.failNextSpeech = false; utterance.onerror?.({ error: reason }); return; }
          synth.speaking = true;
          utterance.onstart?.();
        },
      };
      Object.defineProperty(window, "speechSynthesis", { value: synth });
      window.SpeechSynthesisUtterance = class extends EventTarget { constructor(text) { super(); this.text = text; } };
    }, { mobile, device });
    await page.goto("http://127.0.0.1:3014/speech-test");
    await page.getByRole("button", { name: mobile ? "Play" : "Pause", exact: true }).waitFor();
    if (mobile) {
      assert.equal(await page.evaluate(() => window.speechCalls.length), 0, "Phone waits for Play instead of silently blocked autoplay");
      // Tap while the voice catalog is still empty; it must not wait for the 500ms voice timer.
      await page.getByRole("button", { name: "Play", exact: true }).click();
    }
    await page.getByText("Reading article. Section 1 of 3.", { exact: true }).waitFor().catch(async error => { console.error(await page.locator("body").innerText(), await page.evaluate(() => window.speechCalls)); throw error; });
    let calls = await page.evaluate(() => window.speechCalls);
    assert.equal(calls.length, 1, "Effects must not cancel and restart the speech started by a tap");
    assert.ok(calls[0].text.startsWith("Clean energy news"));
    if (mobile) assert.equal(calls[0].inGesture, true);
    await page.evaluate(() => { window.speechSynthesis.speaking = false; window.activeUtterance.onend(); });
    await page.getByText("Reading article. Section 2 of 3.", { exact: true }).waitFor();
    await page.evaluate(() => window.activeUtterance.onerror());
    await page.getByRole("alert").waitFor();
    await page.getByLabel("Speaking speed", { exact: true }).selectOption("1.1");
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await page.getByText("Reading article. Section 2 of 3.", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.speechCalls.at(-1).inGesture), true, "Error retry invokes speak directly from Play");
    assert.equal(await page.evaluate(() => window.speechCalls.at(-1).rate), 1.1, "Voice setting changes after an error still allow a fresh retry");
    await page.evaluate(() => { window.failNextSpeech = true; });
    await page.getByRole("button", { name: "Next section", exact: true }).click();
    await page.getByRole("alert").waitFor();
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await page.getByText("Reading article. Section 3 of 3.", { exact: true }).waitFor();
    await page.evaluate(() => { window.speechSynthesis.speaking = false; window.activeUtterance.onend(); });
    await page.getByText("Finished reading.", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Read again", exact: true }).click();
    assert.equal(await page.evaluate(() => window.speechCalls.at(-1).inGesture), true, "Replay invokes speak directly from the tap");
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await page.getByRole("button", { name: "Play", exact: true }).click();
    assert.equal(await page.evaluate(() => window.speechCalls.at(-1).inGesture), true);
    assert.equal(await page.evaluate(() => window.speechCalls.some(call => call.blocked)), false);
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    const beforeResume = await page.evaluate(() => window.speechCalls.length);
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await page.getByText("Reading article. Section 1 of 3.", { exact: true }).waitFor();
    if (device === "android") assert.equal(await page.evaluate(() => window.speechCalls.length), beforeResume + 1, "Android resume restarts the current section");
    await page.evaluate(() => window.activeUtterance.onerror({ error: "voice-unavailable" }));
    await page.getByRole("alert").waitFor();
    assert.match(await page.getByRole("alert").innerText(), /selected voice is unavailable/);
    await page.getByText("Voice details", { exact: true }).click();
    assert.match(await page.locator("details").filter({ has: page.getByText("Voice details", { exact: true }) }).innerText(), /voice-unavailable/);
    await page.getByRole("button", { name: "Copy voice details", exact: true }).click();
    await page.getByRole("button", { name: "Voice details copied", exact: true }).waitFor();
    const diagnostics = await page.evaluate(() => JSON.parse(window.copiedVoiceDetails));
    assert.equal(diagnostics.error, "voice-unavailable");
    assert.equal(diagnostics.mode, mobile ? "installed app" : "browser");
    assert.equal(diagnostics.browser, userAgent);
    await page.getByRole("button", { name: "Try Device default", exact: true }).click();
    await page.getByText("Reading article. Section 1 of 3.", { exact: true }).waitFor();
    const fallbackCall = await page.evaluate(() => window.speechCalls.at(-1));
    assert.equal(fallbackCall.voice, undefined, "Compatibility mode lets the system choose its voice");
    assert.equal(fallbackCall.inGesture, true);
    assert.equal(await page.getByRole("alert").count(), 0);
    if (device === "desktop" || device === "iphone") {
      const streaming = device === "desktop";
      let preparations = 0;
      const quota = { error: "Speech allowance reached", code: "quota" };
      const url = "/api/article-audio-stream/" + "a".repeat(32);
      await page.route("**/api/headline-audio/voices", route => route.fulfill({
        json: [], headers: { "X-Signal-Article-Streaming": String(streaming) },
      }));
      await page.route("**/api/auth/csrf", route => route.fulfill({ json: { token: "test" } }));
      await page.route("**/api/headline-audio", route => {
        preparations++;
        return route.fulfill({ status: 503, json: quota });
      });
      await page.route("**/api/article-audio-stream", route => {
        preparations++;
        return route.fulfill({ json: { url, statusUrl: url + "/status" } });
      });
      await page.route("**" + url, route => route.fulfill({ status: 503, json: quota }));
      await page.route("**" + url + "/status", route => route.fulfill({
        json: { ...quota, complete: false, starts: [], duration: 0 },
      }));
      await page.goto("http://127.0.0.1:3014/speech-test?fallback");
      await page.getByText("Recorded audio is unavailable. Using browser voice.").waitFor();
      for (const story of [1, 2]) {
        if (story === 2) await page.getByRole("button", { name: "Next story" }).click();
        if (mobile) await page.getByRole("button", { name: "Play", exact: true }).click();
        await page.getByText("Reading article. Section 1 of 3.").waitFor();
        for (const part of [2, 3]) {
          await page.evaluate(() => { window.speechSynthesis.speaking = false; window.activeUtterance.onend(); });
          await page.getByText(`Reading article. Section ${part} of 3.`).waitFor();
        }
        assert.deepEqual(await page.evaluate(() => window.speechCalls.slice(-3).map(call => call.text)),
          [`Article ${story}.`, "The full opening paragraph.", "The last paragraph is included."]);
      }
      assert.equal(preparations, 1, "The next story should skip the exhausted provider");
      console.log(`PASS ${device}: quota fallback reads both full stories with one recording attempt`);
    }
    assert.deepEqual(errors, []);
    console.log(`PASS ${device}: start with unloaded voices, automatic sections, error retry, replay, Android resume and device-default recovery`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
