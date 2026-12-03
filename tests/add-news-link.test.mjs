import test from "node:test";
import assert from "node:assert/strict";
import {
  extractNewsLink,
  importNewsLink,
  parseIncomingShareParams,
  parseShareInput,
  stripIncomingShareParams,
  suggestLinkTopics,
} from "../app/add-news-link.ts";

test("parseShareInput extracts bare URLs, Chinese share snippets, and normalizes http", () => {
  const bare = parseShareInput("https://udn.com/news/story/125084/9916664");
  assert.equal(bare.url, "https://udn.com/news/story/125084/9916664");
  assert.equal(bare.sharedTitle, "");
  assert.equal(bare.sharedSource, "");

  const chineseSnippet = parseShareInput(
    "股神傳奇謝幕 巴菲特雪球哲學滾出金脈人脈 | 聯合新聞網 https://udn.com/news/story/125084/9916664。",
  );
  assert.equal(chineseSnippet.url, "https://udn.com/news/story/125084/9916664");
  assert.equal(chineseSnippet.sharedTitle, "股神傳奇謝幕 巴菲特雪球哲學滾出金脈人脈");
  assert.equal(chineseSnippet.sharedSource, "聯合新聞網");

  const upgraded = parseShareInput("http://udn.com/news/story/125084/9916664)");
  assert.equal(upgraded.url, "https://udn.com/news/story/125084/9916664");

  const invalid = parseShareInput("javascript:alert(1)");
  assert.equal(invalid.url, "");
});

test("parseIncomingShareParams and stripIncomingShareParams handle PWA Web Share Target parameters", () => {
  const parsed = parseIncomingShareParams(
    "?share_title=%E8%82%A1%E7%A5%9E&share_text=Read%20this&share_url=https%3A%2F%2Fudn.com%2Fnews%2Fstory%2F125084%2F9916664&topic=Markets",
  );
  assert.deepEqual(parsed, {
    input: "Read this https://udn.com/news/story/125084/9916664",
    titleHint: "股神",
  });

  assert.equal(parseIncomingShareParams("?topic=AI"), null);

  const cleaned = stripIncomingShareParams(
    "https://signal.example/?share_title=Hello&share_url=https%3A%2F%2Fudn.com%2F1&topic=AI#top",
  );
  assert.equal(cleaned, "/?topic=AI#top");
});

test("extractNewsLink, suggestLinkTopics, and importNewsLink send CSRF tokens and surface API errors", async () => {
  const calls = [];
  const mockFetch = async (url, options = {}) => {
    calls.push({ url, options });
    if (url === "/api/auth/csrf") {
      return new Response(JSON.stringify({ token: "csrf-123" }), { status: 200 });
    }
    if (url === "/api/articles/extract-link") {
      return new Response(
        JSON.stringify({
          requestedUrl: "https://udn.com/news/story/125084/9916664",
          finalUrl: "https://udn.com/news/story/125084/9916664",
          title: "股神傳奇謝幕",
          source: "udn.com",
          summary: "",
          imageUrl: "",
          publishedAt: null,
          byline: "",
          paragraphs: [],
          fullText: "",
          keywords: [],
          status: "blocked",
          reason: "Blocked",
          paywalled: false,
          sharedTitle: "",
          sharedSource: "",
          alreadyInBriefing: false,
          existingTopics: [],
          followedTopics: ["Markets"],
          topicMatches: [],
          suggestedNewTopics: [],
          matcherUsed: "lexical",
        }),
        { status: 200 },
      );
    }
    if (url === "/api/articles/suggest-link-topics") {
      return new Response(
        JSON.stringify({
          followedTopics: ["Markets", "Warren Buffett"],
          topicMatches: [{ topic: "Warren Buffett", score: 0.9, matchType: "ai", reason: "About Buffett", selected: true }],
          suggestedNewTopics: [],
          matcherUsed: "lexical+ai",
        }),
        { status: 200 },
      );
    }
    if (url === "/api/articles/import-link") {
      return new Response(
        JSON.stringify({
          article: {
            title: "股神傳奇謝幕",
            url: "https://udn.com/news/story/125084/9916664",
            source: "聯合新聞網",
            publishedAt: "2026-12-03T00:00:00Z",
            summary: "Summary",
            topics: ["Warren Buffett"],
            providers: ["Shared link"],
          },
          created: true,
          addedTopics: [],
          followedTopics: ["Markets", "Warren Buffett"],
          historyTotal: 1,
          bookmarkTotal: 0,
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
  };

  const extracted = await extractNewsLink("https://udn.com/news/story/125084/9916664", undefined, mockFetch);
  assert.equal(extracted.status, "blocked");
  assert.equal(calls[1].options.headers["X-XSRF-TOKEN"], "csrf-123");

  const suggestions = await suggestLinkTopics(
    { url: extracted.finalUrl, title: "股神傳奇謝幕 巴菲特" },
    mockFetch,
  );
  assert.equal(suggestions.topicMatches[0].topic, "Warren Buffett");

  const imported = await importNewsLink(
    { url: extracted.finalUrl, title: "股神傳奇謝幕", source: "聯合新聞網", topics: ["Warren Buffett"] },
    mockFetch,
  );
  assert.equal(imported.created, true);
  assert.deepEqual(imported.article.providers, ["Shared link"]);

  const errorFetch = async (url) => {
    if (url === "/api/auth/csrf") return new Response(JSON.stringify({ token: "t" }), { status: 200 });
    return new Response(JSON.stringify({ error: "Choose at least one topic for this story." }), { status: 400 });
  };
  await assert.rejects(
    () => importNewsLink({ url: extracted.finalUrl, title: "Title", topics: [] }, errorFetch),
    /Choose at least one topic/,
  );
});
