import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { createServer } from 'node:http';

const { chromium } = await import(process.env.SIGNAL_PLAYWRIGHT_MODULE || 'playwright');
const root = resolve('Signal.Server/wwwroot');
const publicRoot = resolve('public');

function buildFixtureMessages(now) {
  const twoDaysAgo = new Date(now.getTime() - 2 * 86_400_000);
  const yesterday = new Date(now.getTime() - 86_400_000);

  const isoAt = (base, hour, minute) => {
    const d = new Date(base);
    d.setHours(hour, minute, 0, 0);
    return d.toISOString();
  };

  const earlier = Array.from({ length: 10 }, (_, i) => ({
    id: i + 1,
    body: `Earlier note #${i + 1}`,
    createdAt: isoAt(twoDaysAgo, 9, i * 2),
    readAt: isoAt(twoDaysAgo, 9, i * 2 + 1),
    isMine: i % 2 === 0,
    sharedArticle: null,
  }));

  const initial = [
    { id: 11, body: 'Morning! Did you see the overnight markets brief?', createdAt: isoAt(twoDaysAgo, 14, 5), readAt: isoAt(twoDaysAgo, 14, 6), isMine: false, sharedArticle: null },
    { id: 12, body: 'Yes — checking the central bank commentary now.', createdAt: isoAt(twoDaysAgo, 14, 7), readAt: isoAt(twoDaysAgo, 14, 8), isMine: true, sharedArticle: null },
    { id: 13, body: 'Wait for the afternoon summary too.', createdAt: isoAt(twoDaysAgo, 14, 8), readAt: isoAt(twoDaysAgo, 14, 9), isMine: true, sharedArticle: null },
    { id: 14, body: 'Will do!', createdAt: isoAt(yesterday, 10, 15), readAt: isoAt(yesterday, 10, 16), isMine: false, sharedArticle: null },
    { id: 15, body: 'Here is the piece I mentioned earlier:', createdAt: isoAt(yesterday, 10, 17), readAt: isoAt(yesterday, 10, 18), isMine: false, sharedArticle: { title: 'Pacific Trade Corridors Shift as Port Capacity Expands', url: 'https://example.com/pacific-trade', source: 'Signal Wire' } },
    { id: 16, body: 'Great read, thanks for sending that over.', createdAt: isoAt(yesterday, 10, 20), readAt: isoAt(yesterday, 10, 22), isMine: true, sharedArticle: null },
    { id: 17, body: 'Testing audio handoff on the watch app later tonight.', createdAt: isoAt(yesterday, 18, 40), readAt: isoAt(yesterday, 18, 41), isMine: false, sharedArticle: null },
    { id: 18, body: 'Let me know how the playback queue behaves.', createdAt: isoAt(yesterday, 18, 42), readAt: isoAt(yesterday, 18, 43), isMine: true, sharedArticle: null },
    { id: 19, body: 'Just synced 12 headlines — super smooth.', createdAt: isoAt(now, 8, 10), readAt: isoAt(now, 8, 11), isMine: false, sharedArticle: null },
    { id: 20, body: 'Also tested the sunrise briefing alarm.', createdAt: isoAt(now, 8, 12), readAt: isoAt(now, 8, 13), isMine: false, sharedArticle: null },
    { id: 21, body: 'Awesome!', createdAt: isoAt(now, 8, 14), readAt: isoAt(now, 8, 15), isMine: true, sharedArticle: null },
    { id: 22, body: 'Any rough edges in dark mode?', createdAt: isoAt(now, 8, 15), readAt: isoAt(now, 8, 16), isMine: true, sharedArticle: null },
    { id: 23, body: 'Nope, looks clean.', createdAt: isoAt(now, 8, 20), readAt: isoAt(now, 8, 21), isMine: false, sharedArticle: null },
    { id: 24, body: 'testing for my watch', createdAt: isoAt(now, 9, 10), readAt: isoAt(now, 9, 11), isMine: true, sharedArticle: null },
    { id: 25, body: 'Thanks!', createdAt: isoAt(now, 9, 12), readAt: isoAt(now, 9, 13), isMine: true, sharedArticle: null },
    { id: 26, body: '😀', createdAt: isoAt(now, 9, 14), readAt: isoAt(now, 9, 15), isMine: true, sharedArticle: null },
    { id: 27, body: 'Look at the contrast in Christmas dark mode too', createdAt: isoAt(now, 9, 30), readAt: isoAt(now, 9, 31), isMine: false, sharedArticle: null },
    { id: 28, body: 'Checking it right now', createdAt: isoAt(now, 9, 32), readAt: isoAt(now, 9, 33), isMine: true, sharedArticle: null },
    { id: 29, body: 'Did the bubble spacing feel tighter?', createdAt: isoAt(now, 9, 34), readAt: isoAt(now, 9, 35), isMine: false, sharedArticle: null },
    { id: 30, body: 'Much cleaner, and date dividers keep the thread clear.', createdAt: isoAt(now, 9, 36), readAt: isoAt(now, 9, 37), isMine: true, sharedArticle: null },
    { id: 31, body: 'Let me send a quick follow-up', createdAt: isoAt(now, 9, 40), readAt: isoAt(now, 9, 41), isMine: false, sharedArticle: null },
    { id: 32, body: 'Sure, standing by', createdAt: isoAt(now, 9, 42), readAt: isoAt(now, 9, 43), isMine: true, sharedArticle: null },
    { id: 33, body: 'Last thing: does it jump straight to the bottom on open?', createdAt: isoAt(now, 9, 44), readAt: isoAt(now, 9, 45), isMine: false, sharedArticle: null },
    { id: 34, body: 'Yes — scrolled right to this latest message!', createdAt: isoAt(now, 9, 45), readAt: null, isMine: true, sharedArticle: null },
  ];

  return { earlier, initial };
}

let currentMessages = [];
let earlierMessages = [];
let nextMessageId = 100;
let unreadCount = 2;

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;

  if (path.startsWith('/api/')) {
    res.setHeader('Content-Type', 'application/json');
    if (path === '/api/social' && req.method === 'GET') {
      res.end(JSON.stringify({
        friends: [{
          relationshipId: 1,
          user: {
            userId: 'friend-jordan',
            name: 'jordanlogilvy',
            profilePhotoUrl: '',
            unreadMessages: unreadCount,
            isOnline: true,
            lastSeenAt: null,
          },
        }],
        incomingRequests: [],
        outgoingRequests: [],
        unreadMessages: unreadCount,
      }));
      return;
    }

    if (path === '/api/social/messages' && req.method === 'GET') {
      const beforeId = Number(url.searchParams.get('beforeId') || '0');
      if (beforeId > 0) {
        res.end(JSON.stringify({ messages: earlierMessages, hasMore: false }));
      } else {
        unreadCount = 0;
        res.end(JSON.stringify({ messages: currentMessages, hasMore: true }));
      }
      return;
    }

    if (path === '/api/social/messages' && req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const created = {
        id: nextMessageId++,
        body: body.body,
        createdAt: new Date('2026-12-15T10:00:00Z').toISOString(),
        readAt: null,
        isMine: true,
        sharedArticle: null,
      };
      currentMessages.push(created);
      res.end(JSON.stringify(created));
      return;
    }

    const responses = {
      '/api/auth/me': { email: 'preview@example.com', displayName: 'Signal Tester', hasPassword: true, googleConnected: false, profilePhotoUrl: null },
      '/api/auth/providers': { google: false },
      '/api/auth/csrf': { token: 'preview' },
      '/api/app-version': { version: 'preview' },
      '/api/preferences': { exists: true, preferences: { topics: ['Design'], providers: ['google'], feeds: [], limit: 10 } },
      '/api/comments/latest': { comments: [], newCount: 0 },
      '/api/articles': { articles: [], total: 0, hasMore: false },
      '/api/topic-refresh': { topics: [], articles: [] },
      '/api/news': { articles: [], provider: 'google', fetchedAt: new Date().toISOString() },
    };
    res.end(JSON.stringify(responses[path] || {}));
    return;
  }

  const pathname = path === '/' ? '/index.html' : path.endsWith('/') ? path + 'index.html' : path;
  const base = path.startsWith('/signalwatch/') || path.startsWith('/icons/') || path === '/seasonal-branding.js' ? publicRoot : root;
  const file = resolve(base, '.' + pathname);
  if (!file.startsWith(base)) { res.statusCode = 403; res.end(); return; }
  try {
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
    res.end(await readFile(file));
  } catch {
    res.statusCode = 404;
    res.end();
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, channel: 'msedge' });

try {
  await mkdir('work/messaging/screenshots', { recursive: true });

  const cases = [
    { name: 'christmas-dark-1280', date: '2026-12-15T10:00:00', theme: 'dark', width: 1280, height: 900 },
    { name: 'standard-light-1280', date: '2026-11-12T10:00:00', theme: 'light', width: 1280, height: 900 },
    { name: 'christmas-dark-390', date: '2026-12-15T10:00:00', theme: 'dark', width: 390, height: 844 },
  ];

  for (const testCase of cases) {
    const fixtureNow = new Date(testCase.date);
    const { earlier, initial } = buildFixtureMessages(fixtureNow);
    earlierMessages = earlier;
    currentMessages = [...initial];
    unreadCount = 2;
    nextMessageId = 100;

    const context = await browser.newContext({ viewport: { width: testCase.width, height: testCase.height } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.clock.install({ time: fixtureNow });
    await page.addInitScript((theme) => localStorage.setItem('signal-color-theme', theme), testCase.theme);
    await page.goto(origin, { timeout: 120000 });
    await page.locator('.site-header').waitFor();

    // 1. Open Friends & messages, verify unread pill, open conversation
    await page.locator('button[title="Friends and messages"]').click();
    await page.getByRole('heading', { name: 'Friends & messages' }).waitFor();
    await page.locator('.social-unread-pill').waitFor();
    assert.equal(await page.locator('.social-unread-pill').textContent(), '2');

    await page.locator('.social-person.friend').first().click();
    const thread = page.locator('.message-thread');
    await thread.waitFor();
    await page.locator('.message-list > li.mine').last().waitFor();

    // Wait a tick for rAF scroll settlement
    await page.waitForTimeout(100);

    // 2. Assert .message-thread is scrolled to the bottom and last message is visible inside thread
    const bottomMetrics = await thread.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const last = el.querySelector('.message-list > li:last-child');
      const lastRect = last ? last.getBoundingClientRect() : null;
      return {
        scrollHeight: el.scrollHeight,
        scrollTop: el.scrollTop,
        clientHeight: el.clientHeight,
        gap: el.scrollHeight - el.scrollTop - el.clientHeight,
        lastVisible: Boolean(lastRect && lastRect.bottom <= rect.bottom + 2 && lastRect.top >= rect.top - 2),
      };
    });
    assert.ok(bottomMetrics.scrollHeight > bottomMetrics.clientHeight, `${testCase.name}: thread should overflow to test scroll`);
    assert.ok(bottomMetrics.gap <= 2, `${testCase.name}: expected scroll at bottom on open, got gap=${bottomMetrics.gap}`);
    assert.equal(bottomMetrics.lastVisible, true, `${testCase.name}: last message should be visible inside thread`);

    // 3. Assert date dividers, emoji-only bubble, read receipt, shared article, and no horizontal overflow inside chat panel
    assert.ok((await page.locator('.message-date-divider').count()) >= 3, `${testCase.name}: expected date dividers`);
    assert.equal(await page.locator('.message-list > li.emoji-only').count(), 1, `${testCase.name}: expected 1 emoji-only message`);
    assert.ok((await page.locator('.message-receipt.read').count()) >= 1, `${testCase.name}: expected read receipt`);
    assert.equal(await page.locator('.message-shared-story').count(), 1, `${testCase.name}: expected shared story card`);
    const panelOverflow = await page.locator('.community-panel').evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(panelOverflow <= 1, `${testCase.name}: chat panel horizontal overflow ${panelOverflow}px`);

    await page.screenshot({ path: `work/messaging/screenshots/chat-${testCase.name}.png` });

    // 4. Minimize & restore -> still scrolled to bottom
    await page.locator('button[aria-label="Minimize conversation"]').click();
    await page.locator('button[aria-label^="Restore conversation"]').waitFor();
    await page.locator('button[aria-label^="Restore conversation"]').click();
    await thread.waitFor();
    await page.waitForTimeout(100);
    const restoreGap = await thread.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
    assert.ok(restoreGap <= 2, `${testCase.name}: expected scroll at bottom after restore, got gap=${restoreGap}`);

    // 5. Scroll to top, check jump-to-latest pill, load earlier messages, assert scroll preserved
    await thread.evaluate((el) => { el.scrollTop = 0; });
    await page.locator('.message-jump-latest').waitFor();
    const beforeCount = await page.locator('.message-list > li:not(.message-date-divider)').count();
    assert.equal(beforeCount, 24);
    await page.locator('.message-load-earlier').click();
    await page.waitForFunction(() => document.querySelectorAll('.message-list > li:not(.message-date-divider)').length === 34);
    await page.waitForTimeout(100);
    const afterLoadTop = await thread.evaluate((el) => el.scrollTop);
    assert.ok(afterLoadTop > 50, `${testCase.name}: expected scrollTop preserved > 50 after loading earlier messages, got ${afterLoadTop}`);

    // 6. Click Jump to latest pill -> returns to bottom
    await page.locator('.message-jump-latest').click();
    await page.waitForFunction(() => {
      const el = document.querySelector('.message-thread');
      return el ? (el.scrollHeight - el.scrollTop - el.clientHeight) <= 2 : false;
    });

    // 7. Emoji picker + Shift+Enter newline + Enter send
    await page.locator('button[aria-label="Choose an emoji"]').click();
    await page.locator('.message-emoji-picker button').first().click();
    const textarea = page.locator('.message-composer textarea');
    await textarea.type('Hello');
    await textarea.press('Shift+Enter');
    await textarea.type('Line two');
    const draftValue = await textarea.inputValue();
    assert.ok(draftValue.includes('\n'), `${testCase.name}: Shift+Enter should insert newline`);
    await textarea.press('Enter');
    await page.waitForFunction(() => {
      const last = document.querySelector('.message-list > li:last-child p');
      return last && last.textContent && last.textContent.includes('Line two');
    });
    await page.waitForTimeout(100);
    assert.equal(await textarea.inputValue(), '', `${testCase.name}: textarea should clear after send`);
    const postSendGap = await thread.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
    assert.ok(postSendGap <= 2, `${testCase.name}: expected scroll at bottom after send, got gap=${postSendGap}`);

    assert.deepEqual(errors, [], `${testCase.name}: unexpected page errors`);
    await context.close();
  }

  console.log('PASS messaging UI: auto-scroll to latest on open & restore, scroll preservation on load earlier, jump-to-latest pill, date dividers, receipts, emoji-only & composer keyboard shortcuts');
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
