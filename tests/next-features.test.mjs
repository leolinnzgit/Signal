import assert from "node:assert/strict";
import test from "node:test";

import {
  containsBoundedPhrase,
  extractSuggestedMuteKeywords,
  filterArticleTopicsByMuteRules,
  formatMuteRemaining,
  isArticleMutedByRules,
} from "../app/mute-rules.ts";
import {
  findHighlightSpansInParagraph,
  formatHighlightsAsMarkdown,
} from "../app/article-highlights.ts";
import {
  calculateVoiceQuotaPacing,
  formatVoicePacingHeadline,
} from "../app/reading-insights.ts";
import { buildPodcastAppLinks } from "../app/podcast-feed.ts";
import {
  extractMessageUrls,
  highlightSearchParts,
  tokenizeMessageWithLinks,
} from "../app/dm-enhancements.ts";

test("mute rules filter keywords, publishers, scoped topics, and expired snoozes", () => {
  const now = Date.parse("2026-12-15T00:00:00Z");
  const activeKeywordRule = {
    id: "r1",
    kind: "keyword",
    pattern: "crypto",
    scopeTopic: "",
    expiresAt: "2026-12-20T00:00:00Z",
    createdAt: "2026-12-14T00:00:00Z",
    isPermanent: false,
    remainingMinutes: 7200,
  };
  const scopedPublisherRule = {
    id: "r2",
    kind: "publisher",
    pattern: "dailymail.co.uk",
    scopeTopic: "Technology",
    expiresAt: null,
    createdAt: "2026-12-14T00:00:00Z",
    isPermanent: true,
    remainingMinutes: null,
  };
  const expiredTopicSnooze = {
    id: "r3",
    kind: "topic",
    pattern: "Markets",
    scopeTopic: "",
    expiresAt: "2026-12-10T00:00:00Z",
    createdAt: "2026-12-09T00:00:00Z",
    isPermanent: false,
    remainingMinutes: 0,
  };

  assert.equal(containsBoundedPhrase("Crypto rally continues", "crypto"), true);
  assert.equal(containsBoundedPhrase("Cryptography standard updated", "crypto"), false);

  assert.equal(
    isArticleMutedByRules(
      {
        title: "Major crypto token drops 15%",
        summary: "",
        source: "Reuters",
        url: "https://reuters.com/a",
        topics: ["Markets"],
      },
      [activeKeywordRule],
      now,
    ),
    true,
  );

  // Scoped publisher rule removes Technology but preserves World
  const remainingTopics = filterArticleTopicsByMuteRules(
    {
      title: "Gadget review",
      summary: "",
      source: "Daily Mail",
      url: "https://www.dailymail.co.uk/tech/gadget",
      topics: ["Technology", "World"],
    },
    [scopedPublisherRule],
    now,
  );
  assert.deepEqual(remainingTopics, ["World"]);

  // Expired snooze no longer filters Markets
  assert.equal(
    isArticleMutedByRules(
      {
        title: "NZX 50 closes higher",
        summary: "",
        source: "RNZ",
        url: "https://rnz.co.nz/nzx",
        topics: ["Markets"],
      },
      [expiredTopicSnooze],
      now,
    ),
    false,
  );

  const keywords = extractSuggestedMuteKeywords("Reserve Bank holds Official Cash Rate steady - RNZ");
  assert.ok(keywords.length > 0);
  assert.equal(formatMuteRemaining(scopedPublisherRule, now), "Permanent");
  assert.match(formatMuteRemaining(activeKeywordRule, now), /5d left/);
});

test("article highlights locate non-overlapping paragraph spans and export clean Markdown", () => {
  const paragraph = "New Zealand central bank policymakers signaled steady interest rates into early next year.";
  const highlights = [
    {
      id: "h1",
      articleUrl: "https://example.com/rbnz",
      articleTitle: "RBNZ Rate Decision",
      articleSource: "RNZ",
      quote: "central bank policymakers",
      context: paragraph,
      note: "Key signal for Q1",
      color: "yellow",
      paragraphIndex: 2,
      createdAt: "2026-12-15T00:00:00Z",
      updatedAt: "2026-12-15T00:00:00Z",
    },
    {
      id: "h2",
      articleUrl: "https://example.com/rbnz",
      articleTitle: "RBNZ Rate Decision",
      articleSource: "RNZ",
      quote: "steady interest rates",
      context: paragraph,
      note: "",
      color: "green",
      paragraphIndex: 2,
      createdAt: "2026-12-15T00:00:00Z",
      updatedAt: "2026-12-15T00:00:00Z",
    },
  ];

  const spans = findHighlightSpansInParagraph(paragraph, highlights, 2);
  assert.equal(spans.length, 2);
  assert.equal(paragraph.slice(spans[0].start, spans[0].end), "central bank policymakers");
  assert.equal(paragraph.slice(spans[1].start, spans[1].end), "steady interest rates");
  assert.equal(findHighlightSpansInParagraph(paragraph, highlights, 5).length, 0);

  const md = formatHighlightsAsMarkdown(highlights);
  assert.match(md, /## RBNZ Rate Decision/);
  assert.match(md, /> central bank policymakers/);
  assert.match(md, /\*\*Note \(yellow\):\*\* Key signal for Q1/);
});

test("reading insights voice quota pacing flags under, over_pace, and exhausted states", () => {
  const fiveHoursMs = 5 * 60 * 60_000;
  const midMonth = new Date(2026, 11, 10, 12, 0, 0); // Dec 10 noon

  const under = calculateVoiceQuotaPacing(30 * 60_000, fiveHoursMs, midMonth);
  assert.equal(under.status, "under");
  assert.equal(under.estimatedDepletionDate, null);

  const over = calculateVoiceQuotaPacing(3.5 * 60 * 60_000, fiveHoursMs, midMonth);
  assert.equal(over.status, "over_pace");
  assert.ok(over.estimatedDepletionDate);
  assert.match(formatVoicePacingHeadline(over), /High pace/);

  const exhausted = calculateVoiceQuotaPacing(fiveHoursMs, fiveHoursMs, midMonth);
  assert.equal(exhausted.status, "exhausted");
});

test("podcast feed builds Apple Podcasts, Pocket Casts, and Overcast subscribe links", () => {
  const links = buildPodcastAppLinks("https://signal.example.com/api/podcast/feed/abc123.xml");
  assert.equal(links.applePodcasts, "podcast://signal.example.com/api/podcast/feed/abc123.xml");
  assert.equal(links.pocketCasts, "pktc://subscribe/signal.example.com/api/podcast/feed/abc123.xml");
  assert.match(links.overcast, /^overcast:\/\/x-callback-url\/add\?url=/);
});

test("DM enhancements extract inline URLs, skip duplicate shared URLs, and highlight search hits", () => {
  const body = "Read https://www.rnz.co.nz/news/national/12345, and also (https://en.wikipedia.org/wiki/Signal_(software)).";
  const tokens = tokenizeMessageWithLinks(body);
  const linkTokens = tokens.filter((t) => t.type === "link");
  assert.equal(linkTokens.length, 2);
  assert.equal(linkTokens[0].href, "https://www.rnz.co.nz/news/national/12345");
  assert.equal(linkTokens[1].href, "https://en.wikipedia.org/wiki/Signal_(software)");

  // Skips URL if already attached as sharedArticleUrl
  const extracted = extractMessageUrls(body, "https://www.rnz.co.nz/news/national/12345");
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].domain, "en.wikipedia.org");

  const parts = highlightSearchParts("Checking the central bank commentary now.", "Central Bank");
  assert.deepEqual(
    parts.filter((p) => p.match).map((p) => p.text),
    ["central bank"],
  );
});
