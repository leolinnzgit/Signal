"use client";
import SeasonalBrand, { SeasonalEdition } from "./SeasonalBrand";
import { ListenLaterButton } from "./ListenLater";
import ListeningLibrary from "./ListeningLibrary";
import WatchListeningHandoff from "./WatchListeningHandoff";
import { clearPendingWatchHandoff, pendingWatchHandoff } from "./listening-handoff";

import { type CSSProperties, type ReactNode, FormEvent, Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./feed-performance.css";

import { startWeatherLocationRefresh } from "./weather-location";
import { resolveWeatherLocationName } from "./weather-location-name";
import { updateInstalledAppBadge } from "./app-badge";
import { createHostedArticleShare, shareArticle } from "./article-share";
import type { SignalArticleLink } from "./article-link";
import HeadlinePlayer from "./HeadlinePlayer";
import StoryBookmarkButton from "./StoryBookmarkButton";
import MinimizedAudioPlayer from "./MinimizedAudioPlayer";
import { usePlayerBackNavigation } from "./usePlayerBackNavigation";
import { createRandomHeadlineQueue, createUnreadHeadlineQueue } from "./headline-queue";
import HandGestureControls from "./HandGestureControls";
import { useHandGestureTarget } from "./hand-gesture-actions";
import { handGestureTopic } from "./hand-gestures";
import ArticleAudioPlayer, { type ArticleAudioPlaybackState } from "./ArticleAudioPlayer";
import ArticleSummaryPlayer from "./ArticleSummaryPlayer";
import ArticleTranslationControls from "./ArticleTranslationControls";
import type { ArticleTranslation } from "./article-translation";
import WordLookupPopover from "./WordLookupPopover";
import { useWeatherAudio } from "./WeatherAudio";
import { useEarthquakeAlerts } from "./EarthquakeAlerts";
import AppSettings from "./AppSettings";
import {
  attributeMarketMoversToStories,
  formatMarketPrice,
  getExtendedMarketSessionLabel,
  hasExtendedMarketQuote,
  loadMarketPortfolio,
  loadMarketWatchlist,
  type MarketPortfolioQuoteItem,
  type MarketQuote,
} from "./market-quote";
import { MarketSparkline } from "./MarketSparkline";
import { enrichArticlesWithMarketQuotes, type ArticleMarketQuote } from "./stock-news-graph";
const StockNewsGraphModal = lazy(() => import("./StockNewsGraphModal"));
import { describeWeather, formatMinuteRainHeadline, weatherBriefing, weatherConditionKey, type ClientMinuteForecast, type ClientWeatherAlert, type ClientWeatherConditions, type LocalWeather, type WeatherForecastDay } from "./weather-briefing";
import WeatherAlertBanner from "./WeatherAlertBanner";
import ArticleEntities from "./ArticleEntities";
import ArticleKeyPhrases from "./ArticleKeyPhrases";
import RelatedStoriesModal from "./RelatedStoriesModal";
import EntityPulseModal from "./EntityPulseModal";
import CompareCoverageModal from "./CompareCoverageModal";
import ExecutiveSuitesHost from "./ExecutiveSuitesHost";
import { ExecutiveCommandCenter } from "./ExecutiveCommandCenter.tsx";
import {
  fetchKeywordRules,
  isArticleMuted,
  isArticleWatchMatch,
  loadLocalKeywordRules,
  syncKeywordRulesToServer,
  type KeywordRules,
} from "./noise-cancellation";
import type { OfflinePackDownloadStatus } from "./DailyBriefingModal";
const DailyBriefingModal = lazy(() => import("./DailyBriefingModal"));
const SignalBotModal = lazy(() => import("./SignalBotModal"));
const ProductWatchModal = lazy(() => import("./ProductWatchModal"));
const AddNewsLinkModal = lazy(() => import("./AddNewsLinkModal"));
import MuteRulesModal, { MuteRulesSettingsSection } from "./MuteRulesModal";
import {
  createMuteRule,
  filterArticleTopicsByMuteRules,
  isArticleMutedByRules,
  listMuteRules,
  normalizeTopicKey,
  type MuteRule,
  type MuteTargetArticle,
} from "./mute-rules";
import ClippingVaultModal from "./ClippingVaultModal";
import { listHighlights, type ArticleHighlightItem } from "./article-highlights";
import ReadingInsightsModal from "./ReadingInsightsModal";
import ReadingCollectionsModal from "./ReadingCollectionsModal";
import { type CollectionItem, type StagedCollectionStory } from "./reading-collections";
import {
  parseIncomingShareParams,
  stripIncomingShareParams,
  type ImportNewsLinkResponse,
} from "./add-news-link";
import ErrorBoundary from "./ErrorBoundary";
import {
  buildDailyBriefing,
  dispatchWakeUpBriefingNotification,
  formatLocalDateKey,
  formatScheduleTimeDisplay,
  loadBriefingSchedule,
  loadPriorityTopics,
  markScheduledBriefingTriggered,
  normalizeBriefingSchedule,
  normalizePriorityTopics,
  savePriorityTopics,
  updateBriefingSchedule,
  shouldTriggerScheduledBriefing,
  type BriefingSchedulePrefs,
  type DailyBriefingData,
} from "./daily-briefing";
import {
  clearOfflineBriefingPack,
  computeBriefingPackId,
  loadAutoOfflineBriefingPref,
  loadOfflineBriefingPackMeta,
  saveOfflineBriefingPack,
  type OfflineBriefingPackMeta,
} from "./daily-briefing-offline";
import { buildEntityPulse } from "./entity-pulse";
import {
  loadBriefingLanguage,
  normalizeBriefingLanguage,
  saveBriefingLanguage,
} from "./daily-briefing-translation";
import {
  computeCatchUpDelta,
  createVisitCheckpoint,
  loadSituationRadarFeed,
  loadVisitCheckpoint,
  saveVisitCheckpoint,
  type BriefingVisitCheckpoint,
  type SituationRadarSummary,
} from "./daily-briefing-radar";
import { areArticlesSimilar, clusterArticles, type StoryCluster } from "./story-clustering";
import {
  fetchOpenCoverage,
  isPaywallReason,
  type OpenCoverageArticle,
  type OpenCoverageState,
} from "./open-coverage";
import { getEntityIcon } from "./article-entities";
import { getSuggestedTopics, type SuggestedTopic } from "./suggested-topics";
import ArticleReadingText from "./ArticleReadingText";
import { scrollReadingSectionIntoView } from "./article-reading-follow";
import { preferScreenOffAudio, resolveUserReadingVoice, type ArticleNarrationSection } from "./headline-audio";
import {
  normalizeSecondaryTimeZone,
  type SecondaryTimeZonePreference,
} from "./secondary-time-zone";
import { suggestNewsSources } from "./source-suggestions";
import ArticleImageCaption from "./ArticleImageCaption";
import SmartFocalImage from "./SmartFocalImage";
import VoiceMicButton from "./VoiceMicButton";
import {
  getCachedOfflineArticle,
  saveOfflineArticleContent,
  clearOfflineArticleContent,
  prewarmBookmarkedArticle,
} from "./offline-prewarm";

type Article = {
  title: string;
  url: string;
  source: string;
  publishedAt: string;
  summary: string;
  imageUrl?: string;
  matchedTopics?: string[];
};

export type FollowedArticle = Article & {
  topics: string[];
  providers: string[];
  isBookmarked?: boolean;
  isRead?: boolean;
  marketQuotes?: ArticleMarketQuote[];
  audioThreadId?: string | null;
};

type ExtractedReaderArticle = {
  finalUrl: string;
  byline: string;
  siteName: string;
  publishedAt: string;
  paragraphs: string[];
};

type ReaderContent =
  | { status: "idle" | "loading" }
  | { status: "unavailable"; reason: string; paywalled?: boolean }
  | { status: "ready"; article: ExtractedReaderArticle };

type ArticleReaderResponse = {
  available: boolean;
  reason?: string;
  paywalled?: boolean;
  article?: ExtractedReaderArticle;
};

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

export type StoredArticle = FollowedArticle & {
  firstSeenAt: string;
  lastSeenAt: string;
  isBookmarked: boolean;
  bookmarkedAt: string | null;
  isRead: boolean;
  readAt: string | null;
};

type FeedResponse = {
  topic: string;
  provider: string;
  fetchedAt: string;
  articles: Article[];
  error?: string;
};

type GoogleTrendTerm = {
  keyword: string;
  traffic: string;
  region: string;
};

type GoogleTrendRegion = {
  code: string;
  name: string;
};

type GoogleTrendsResponse = {
  geo: string;
  fetchedAt: string;
  terms: GoogleTrendTerm[];
  availableRegions: GoogleTrendRegion[];
  selectedRegions: string[];
  trendsPerRegion: number;
  error?: string;
};

type OpenMeteoResponse = {
  timezone?: string;
  current?: {
    time?: string;
    temperature_2m?: number;
    apparent_temperature?: number;
    relative_humidity_2m?: number;
    weather_code?: number;
    wind_speed_10m?: number;
    is_day?: number;
  };
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_probability_max?: number[];
    wind_speed_10m_max?: number[];
  };
};

type WeatherLocationSearchResult = {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  timezone?: string;
  country?: string;
  admin1?: string;
};

type OpenMeteoGeocodingResponse = {
  results?: WeatherLocationSearchResult[];
};

type WeatherStatus = "locating" | "ready" | "denied" | "error" | "unsupported";

type MarketNotice = {
  topic: string;
  status: "not-found";
  message: string;
};

type NewsRequest = {
  topics: string[];
  provider: "google" | "gdelt" | "rss";
  feed?: string;
  sourceKey: string;
  sourceLabel: string;
};

type NewsDateRange = { from: string; to: string };

export type SourcePreferences = {
  google: boolean;
  gdelt: boolean;
  rssFeeds: string[];
};

export type StoryTitleSize = "small" | "medium" | "large";

export type WeatherLocationPreference = {
  name: string;
  latitude: number;
  longitude: number;
  timezone: string;
};

export type SyncedBriefingPreferences = {
  priorityTopics: string[];
  language: string;
  scheduleEnabled: boolean;
  scheduleTime: string;
  timeZone: string;
  notifyPush: boolean;
  deliverEmail: boolean;
  prewarmOfflinePack: boolean;
  autoContinueStories: boolean;
  lastServerDeliveredDate?: string;
};

export type NewsPreferences = {
  topics: string[];
  limit: number;
  storyTitleSize: StoryTitleSize;
  topicHeaderSize: StoryTitleSize;
  showTopicFiltersWhenPinned: boolean;
  showSourceFiltersWhenPinned: boolean;
  refreshMinutes: number;
  emailSummaryEnabled: boolean;
  pushNewsTitlesEnabled: boolean;
  articleRetentionDays: number;
  tickerOverrides: Record<string, string>;
  weatherLocation: WeatherLocationPreference | null;
  secondaryTimeZone: SecondaryTimeZonePreference | null;
  trendRegions: string[];
  trendsPerRegion: number;
  sources: SourcePreferences;
  briefingPreferences?: SyncedBriefingPreferences;
};

export type NewsSummary = {
  refreshedAt: string;
  topics: string[];
  articles: FollowedArticle[];
};

export type PreferencesStore = {
  load: () => Promise<{ exists: boolean; preferences: NewsPreferences }>;
  save: (preferences: NewsPreferences) => Promise<NewsPreferences>;
  resolveFeed?: (
    feed: string,
    existingFeeds: string[],
  ) => Promise<{ feed: string; added: boolean; duplicateOf: string | null; feeds: string[] }>;
};

export type ArticleHistoryPage = {
  articles: StoredArticle[];
  historyTotal: number;
  bookmarkTotal: number;
  matchingTotal: number;
  filterTotal: number;
  hasMore: boolean;
  bookmarkedUrls: string[];
  readUrls: string[];
  topicFacets: ArticleHistoryFacet[];
  providerFacets: ArticleHistoryFacet[];
};

export type ArticleHistoryFacet = { value: string; count: number };

export type TopicRefreshStatus = {
  topic: string;
  lastAttemptedAt: string | null;
  lastSuccessfulAt: string | null;
  nextRefreshAt: string | null;
  lastViewedAt: string | null;
  hasUnread: boolean;
  lastError: string;
};

export type TopicBriefing = {
  articles: FollowedArticle[];
  topics: TopicRefreshStatus[];
  refreshedAt: string | null;
  historyTotal: number;
  bookmarkTotal: number;
};

export type ArticleHistoryQuery = {
  offset?: number;
  limit?: number;
  search?: string;
  bookmarksOnly?: boolean;
  topic?: string;
  provider?: string;
};

export type ArticleStore = {
  load: (query?: ArticleHistoryQuery) => Promise<ArticleHistoryPage>;
  sync: (articles: FollowedArticle[]) => Promise<ArticleHistoryPage>;
  setBookmark: (url: string, bookmarked: boolean) => Promise<void>;
  setRead: (url: string) => Promise<void>;
  setReadBatch?: (urls: string[]) => Promise<void>;
};

export type TopicRefreshStore = {
  load: (topic?: string) => Promise<TopicBriefing>;
  refresh: (topic?: string) => Promise<TopicBriefing>;
  markViewed?: (topic: string) => Promise<void>;
};

export type PushSubscriptionPayload = {
  endpoint: string;
  keys: {
    p256Dh: string;
    auth: string;
  };
};

export type PushNotificationStore = {
  getPublicKey: () => Promise<string>;
  subscribe: (subscription: PushSubscriptionPayload) => Promise<void>;
  unsubscribe: (endpoint: string) => Promise<void>;
  sendTest: () => Promise<string>;
};

export type SignalFriend = {
  userId: string;
  name: string;
  profilePhotoUrl: string;
  isOnline: boolean;
  lastSeenAt: string | null;
};

export type FriendShareResult = {
  recipientOnline: boolean;
  emailNotificationSent: boolean;
  emailNotificationAttempted: boolean;
  emailNotificationError: string | null;
};

export type FriendShareStore = {
  loadFriends: () => Promise<SignalFriend[]>;
  share: (
    recipientUserId: string,
    article: { title: string; url: string; source: string },
  ) => Promise<FriendShareResult>;
};

const GOOGLE_TREND_REGIONS: GoogleTrendRegion[] = [
  { code: "US", name: "United States" },
  { code: "CA", name: "Canada" },
  { code: "JM", name: "Jamaica" },
  { code: "GY", name: "Guyana" },
  { code: "GB", name: "United Kingdom" },
  { code: "IE", name: "Ireland" },
  { code: "NG", name: "Nigeria" },
  { code: "ZA", name: "South Africa" },
  { code: "KE", name: "Kenya" },
  { code: "AE", name: "United Arab Emirates" },
  { code: "IN", name: "India" },
  { code: "PH", name: "Philippines" },
  { code: "MY", name: "Malaysia" },
  { code: "SG", name: "Singapore" },
  { code: "CN", name: "China" },
  { code: "TW", name: "Taiwan" },
  { code: "HK", name: "Hong Kong" },
  { code: "AU", name: "Australia" },
  { code: "NZ", name: "New Zealand" },
  { code: "FJ", name: "Fiji" },
];
const GOOGLE_TREND_REGION_CODES = new Set(GOOGLE_TREND_REGIONS.map((region) => region.code));

const DEFAULTS: NewsPreferences = {
  topics: ["Artificial intelligence"],
  limit: 20,
  storyTitleSize: "large",
  topicHeaderSize: "large",
  showTopicFiltersWhenPinned: true,
  showSourceFiltersWhenPinned: true,
  refreshMinutes: 15,
  emailSummaryEnabled: false,
  pushNewsTitlesEnabled: true,
  articleRetentionDays: 30,
  tickerOverrides: {},
  weatherLocation: null,
  secondaryTimeZone: null,
  trendRegions: GOOGLE_TREND_REGIONS.map((region) => region.code),
  trendsPerRegion: 5,
  sources: { google: true, gdelt: true, rssFeeds: [] },
  briefingPreferences: {
    priorityTopics: [],
    language: "en",
    scheduleEnabled: false,
    scheduleTime: "07:00",
    timeZone: "UTC",
    notifyPush: true,
    deliverEmail: false,
    prewarmOfflinePack: true,
    autoContinueStories: false,
    lastServerDeliveredDate: "",
  },
};
const STORY_LIMIT_OPTIONS = [10, ...Array.from({ length: 25 }, (_, index) => (index + 1) * 20)];

const STORAGE_KEY = "signal-news-preferences";
const PENDING_STORAGE_KEY = "signal-news-preferences-pending";
const CONTROLS_STORAGE_KEY = "signal-briefing-controls-expanded";
const FLOATING_NAVIGATION_SIDE_KEY = "signal-floating-navigation-side";
const CONTROLS_HIDDEN_STORAGE_KEY = "signal-briefing-controls-hidden";
const THEME_STORAGE_KEY = "signal-color-theme";
const ALL_TOPICS = "all";
const ALL_PROVIDERS = "all";
const HISTORY_PAGE_SIZE = 50;
const VISIBLE_TOPIC_FILTERS = 6;
const VISIBLE_SOURCE_FILTERS = 4;
const MAX_RSS_FEEDS = 100;
const TOPICS_PER_PROVIDER_BATCH = 8;

type ColorTheme = "light" | "dark";

function timestampValue(value: string) {
  const normalized = value.trim().replace(" ", "T");
  const hasTimeZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized);
  return new Date(hasTimeZone ? normalized : `${normalized}Z`).getTime();
}

function ArrowIcon() {
  return <span aria-hidden="true" className="arrow">&#8599;</span>;
}

function SpeakerIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z" /><path d="M15 8a6 6 0 0 1 0 8M18 5a10 10 0 0 1 0 14" /></svg>;
}

function ShareIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <circle cx="18" cy="5" r="2.5" />
      <circle cx="6" cy="12" r="2.5" />
      <circle cx="18" cy="19" r="2.5" />
      <path d="m8.2 10.8 7.6-4.5M8.2 13.2l7.6 4.5" />
    </svg>
  );
}

function CommentIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="M5 5.5h14v10H10l-4.5 3v-3H5z" />
    </svg>
  );
}

function CommunityIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <circle cx="9" cy="8" r="3" />
      <circle cx="17" cy="9" r="2.3" />
      <path d="M3.5 19c.5-3.3 2.3-5 5.5-5s5 1.7 5.5 5M14 14.5c3.5-.7 5.7.8 6.3 4.5" />
    </svg>
  );
}

function RefreshIcon({ spinning = false }: { spinning?: boolean }) {
  return <span aria-hidden="true" className={spinning ? "refresh-icon spinning" : "refresh-icon"}>&#8635;</span>;
}

function formatAge(value: string) {
  const then = timestampValue(value);
  const diffMinutes = Math.max(1, Math.round((Date.now() - then) / 60000));
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const hours = Math.round(diffMinutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

const FEED_BATCH_SIZE = 60;

function areArticlesSnapshotEqual(a: readonly FollowedArticle[], b: readonly FollowedArticle[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (
      left.url !== right.url
      || left.isRead !== right.isRead
      || left.isBookmarked !== right.isBookmarked
      || left.title !== right.title
      || left.publishedAt !== right.publishedAt
      || left.providers.length !== right.providers.length
      || left.topics.length !== right.topics.length
      || (left.marketQuotes?.length ?? 0) !== (right.marketQuotes?.length ?? 0)
      || (left.audioThreadId ?? null) !== (right.audioThreadId ?? null)
    ) {
      return false;
    }
  }
  return true;
}

function areTopicStatesEqual(a: readonly TopicRefreshStatus[], b: readonly TopicRefreshStatus[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (
      left.topic !== right.topic
      || left.hasUnread !== right.hasUnread
      || left.lastError !== right.lastError
      || left.lastSuccessfulAt !== right.lastSuccessfulAt
      || left.nextRefreshAt !== right.nextRefreshAt
      || left.lastViewedAt !== right.lastViewedAt
    ) {
      return false;
    }
  }
  return true;
}

const HeroClocks = memo(function HeroClocks({
  clockTimeZone,
  secondaryTimeZone,
  onEditSecondaryTimeZone,
}: {
  clockTimeZone: string;
  secondaryTimeZone: SecondaryTimeZonePreference | null;
  onEditSecondaryTimeZone: () => void;
}) {
  const [minuteBucket, setMinuteBucket] = useState<number>(() => Math.floor(Date.now() / 60_000));

  useEffect(() => {
    const updateMinute = () => {
      const next = Math.floor(Date.now() / 60_000);
      setMinuteBucket((prev) => (prev === next ? prev : next));
    };
    updateMinute();
    const clock = window.setInterval(updateMinute, 30_000);
    return () => window.clearInterval(clock);
  }, []);

  const currentTime = useMemo(() => new Date(minuteBucket * 60_000), [minuteBucket]);
  const currentTimeLabel = currentTime.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: clockTimeZone,
  });
  const currentDateLabel = currentTime.toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: clockTimeZone,
  });
  const secondaryTimeLabel = secondaryTimeZone
    ? currentTime.toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
      timeZone: secondaryTimeZone.timeZone,
    })
    : "--:--";
  const secondaryDateLabel = secondaryTimeZone
    ? currentTime.toLocaleDateString(undefined, {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: secondaryTimeZone.timeZone,
    })
    : "";

  return (
    <div className="hero-clocks">
      <div className="hero-clock">
        <div className="hero-local-time-row">
          <time className="hero-time" dateTime={currentTime.toISOString()}>{currentTimeLabel}</time>
          <span className="hero-clock-label">Local</span>
        </div>
        <span className="hero-date">{currentDateLabel}</span>
      </div>
      {secondaryTimeZone ? (
        <button
          type="button"
          className="hero-secondary-clock"
          onClick={onEditSecondaryTimeZone}
          aria-label={`Additional clock for ${secondaryTimeZone.name}. Change or remove time zone.`}
        >
          <time dateTime={currentTime.toISOString()}>{secondaryTimeLabel}</time>
          <span>{secondaryTimeZone.name}<small>{secondaryDateLabel}</small></span>
        </button>
      ) : (
        <button type="button" className="hero-time-zone-add" onClick={onEditSecondaryTimeZone}>
          <span aria-hidden="true">+</span> Time zone
        </button>
      )}
    </div>
  );
});

const FloatingBackToTopLink = memo(function FloatingBackToTopLink() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const updateVisibility = () => {
      const next = window.scrollY > 80;
      setVisible((prev) => (prev === next ? prev : next));
    };
    updateVisibility();
    window.addEventListener("scroll", updateVisibility, { passive: true });
    return () => window.removeEventListener("scroll", updateVisibility);
  }, []);

  if (!visible) return null;
  return (
    <a
      className="floating-back-to-top"
      href="#top"
      aria-label="Back to top"
      title="Back to top"
    >
      <span aria-hidden="true">&#8593;</span>
    </a>
  );
});

type StoryFeedItemProps = {
  article: FollowedArticle;
  cluster?: StoryCluster;
  index: number;
  watchMatch: boolean;
  isStaged: boolean;
  isSharing: boolean;
  isBookmarking: boolean;
  canDiscuss: boolean;
  canBookmark: boolean;
  onOpenReader: (article: FollowedArticle, trigger: HTMLElement, listen: boolean) => void;
  onInterrogate: (article: FollowedArticle) => void;
  onOpenAudiogram: (article: FollowedArticle) => void;
  onToggleDossier: (article: FollowedArticle) => void;
  onOpenDiscussion: (article: FollowedArticle) => void;
  onOpenShare: (article: FollowedArticle, trigger: HTMLButtonElement) => void;
  onCompareCluster: (cluster: StoryCluster) => void;
  onToggleBookmark: (article: FollowedArticle) => void;
  onOpenStockGraph: (options: { symbol?: string; topic?: string; highlightUrl?: string }) => void;
  onMuteStory?: (article: FollowedArticle) => void;
  onSaveToCollection?: (article: FollowedArticle) => void;
};

const StoryFeedItem = memo(function StoryFeedItem({
  article,
  cluster,
  index,
  watchMatch,
  isStaged,
  isSharing,
  isBookmarking,
  canDiscuss,
  canBookmark,
  onOpenReader,
  onInterrogate,
  onOpenAudiogram,
  onToggleDossier,
  onOpenDiscussion,
  onOpenShare,
  onCompareCluster,
  onToggleBookmark,
  onOpenStockGraph,
  onMuteStory,
  onSaveToCollection,
}: StoryFeedItemProps) {
  return (
    <li>
      <a
        href={article.url}
        draggable={false}
        className={article.imageUrl ? "story-link has-image" : "story-link"}
        onClick={(event) => {
          event.preventDefault();
          const selected = window.getSelection()?.toString().trim() ?? "";
          if (selected.length > 0) return;
          onOpenReader(article, event.currentTarget, false);
        }}
      >
        <span className="story-number">{String(index + 1).padStart(2, "0")}</span>
        <article>
          <div className="story-meta">
            <span className="story-topic">{article.topics.join(" + ")}</span>
            <span className="story-provider">
              {Array.from(
                new Set(
                  article.providers.map((provider) => {
                    if (
                      provider.toLowerCase().startsWith("rss / ") &&
                      provider.slice(6).trim().toLowerCase() === article.source.trim().toLowerCase()
                    ) {
                      return "RSS";
                    }
                    return provider;
                  }),
                ),
              ).join(" + ")}
            </span>
            <span>{article.source}</span>
            <span>{formatAge(article.publishedAt)}</span>
            {watchMatch && (
              <span className="story-watchlist-match-badge" title="Watchlist keyword match">
                ⭐ Watchlist
              </span>
            )}
            {article.marketQuotes && article.marketQuotes.slice(0, 2).map((q) => {
              const dir = q.percentChange > 0 ? "positive" : q.percentChange < 0 ? "negative" : "neutral";
              return (
                <button
                  key={`${q.symbol}:${q.exchange}`}
                  type="button"
                  className={`story-market-quote-badge ${dir}`}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onOpenStockGraph({
                      symbol: q.exchange ? `${q.symbol}:${q.exchange}` : q.symbol,
                      topic: q.topic || article.topics[0],
                      highlightUrl: article.url,
                    });
                  }}
                  title={`Stock price at story time: ${q.name || q.symbol} ${formatMarketPrice(q.price, q.currency)} (${q.percentChange > 0 ? "+" : ""}${q.percentChange.toFixed(2)}%)${hasExtendedMarketQuote(q) ? ` · ${getExtendedMarketSessionLabel(q.extendedSession, "short")} ${formatMarketPrice(q.extendedPrice, q.currency)}` : ""} — View Price vs. News graph`}
                >
                  📈 {q.symbol} {formatMarketPrice(q.price, q.currency)} ({q.percentChange > 0 ? "+" : ""}{q.percentChange.toFixed(2)}%)
                  {hasExtendedMarketQuote(q) && (
                    <> · {q.extendedSession === "pre-market" ? "PM" : "AH"} {formatMarketPrice(q.extendedPrice, q.currency)}</>
                  )}
                </button>
              );
            })}
            {cluster && cluster.articles.length > 1 && (
              <button
                type="button"
                className="story-cluster-badge"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onCompareCluster(cluster);
                }}
                title={`Compare coverage from ${cluster.articles.length} sources: ${cluster.sources.join(", ")}`}
              >
                +{cluster.articles.length - 1} {cluster.articles.length - 1 === 1 ? "source" : "sources"} ⚖️
              </button>
            )}
          </div>
          <h3>{article.title}</h3>{article.summary && <p>{article.summary}</p>}
        </article>
        {article.imageUrl && (
          <SmartFocalImage
            className="story-image"
            src={article.imageUrl}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={(event) => { event.currentTarget.hidden = true; }}
          />
        )}
      </a>
      <div className="story-actions">
        {canBookmark && (
          <StoryBookmarkButton article={article} busy={isBookmarking} onToggle={() => onToggleBookmark(article)} />
        )}
        <button
          type="button"
          className="open-story-button"
          onClick={(event) => onOpenReader(article, event.currentTarget, false)}
          aria-label={`Read ${article.title} in Signal`}
          title="Read in Signal"
        >
          <ArrowIcon />
        </button>
        <button
          type="button"
          className="listen-story-button"
          onClick={(event) => onOpenReader(article, event.currentTarget, true)}
          aria-label={`Listen to ${article.title}`}
          title="Listen to this news"
        >
          <SpeakerIcon />
        </button>
        <button
          type="button"
          className="interrogate-story-button"
          onClick={() => onInterrogate(article)}
          aria-label={`Interrogate story: ${article.title}`}
          title="Socratic Fact-Check & Interrogation"
        >
          ⚖️
        </button>
        <button
          type="button"
          className="audiogram-story-button"
          onClick={() => onOpenAudiogram(article)}
          aria-label={`Clip soundbite audiogram for ${article.title}`}
          title="Clip Social Soundbite & Audiogram"
        >
          🎙️
        </button>
        <button
          type="button"
          className={`dossier-stage-button ${isStaged ? "is-staged" : ""}`}
          onClick={() => onToggleDossier(article)}
          aria-label={`Toggle staging ${article.title} for executive dossier`}
          title={isStaged ? "Remove from Executive Dossier" : "Add to Executive Dossier Binder"}
        >
          📁
        </button>
        {onSaveToCollection && (
          <button
            type="button"
            className="dossier-stage-button"
            onClick={() => onSaveToCollection(article)}
            aria-label={`Save ${article.title} to reading list`}
            title="Save to reading list"
          >
            📚
          </button>
        )}
        {onMuteStory && (
          <button
            type="button"
            className="mute-story-button"
            onClick={() => onMuteStory(article)}
            aria-label={`Mute stories like ${article.title}`}
            title="Mute keyword, publisher, or snooze topic"
          >
            🔕
          </button>
        )}
        {canDiscuss && (
          <button
            type="button"
            className="comment-button"
            onClick={() => onOpenDiscussion(article)}
            aria-label={`Discuss ${article.title}`}
            title="Comments"
          >
            <CommentIcon />
          </button>
        )}
        <button
          type="button"
          className="share-button"
          onClick={(event) => onOpenShare(article, event.currentTarget)}
          disabled={isSharing}
          aria-busy={isSharing}
          aria-label={`Share ${article.title}`}
          title={isSharing ? "Resolving publisher link" : "Share story"}
        >
          <ShareIcon />
        </button>
        {cluster && cluster.articles.length > 1 && (
          <button
            type="button"
            className="compare-coverage-action-btn"
            onClick={() => onCompareCluster(cluster)}
            aria-label={`Compare coverage across ${cluster.articles.length} sources for ${article.title}`}
            title="Compare Coverage ⚖️"
          >
            ⚖️
          </button>
        )}
        <ListenLaterButton compact url={article.url} title={article.title} source={article.source} imageUrl={article.imageUrl} />
      </div>
    </li>
  );
});

function formatUntil(value: string) {
  const difference = timestampValue(value) - Date.now();
  if (difference <= 0) return "due now";
  const minutes = Math.max(1, Math.ceil(difference / 60000));
  if (minutes < 60) return `in ${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `in ${hours}h` : `in ${Math.round(hours / 24)}d`;
}

function topicRefreshLabel(status: TopicRefreshStatus | undefined, refreshMinutes: number) {
  if (!status) return refreshMinutes === 0 ? "Manual refresh only" : "Waiting for first refresh";
  if (!status.lastSuccessfulAt) {
    if (status.lastError) {
      return status.nextRefreshAt
        ? `Refresh failed · retry ${formatUntil(status.nextRefreshAt)}`
        : "Refresh failed · manual retry";
    }
    return status.nextRefreshAt ? `First refresh ${formatUntil(status.nextRefreshAt)}` : "Manual refresh only";
  }

  const lastAttemptedAt = status.lastAttemptedAt ? timestampValue(status.lastAttemptedAt) : 0;
  const lastSuccessfulAt = timestampValue(status.lastSuccessfulAt);
  const latestAttemptFailed = Boolean(status.lastError) && lastAttemptedAt > lastSuccessfulAt;
  if (latestAttemptFailed) {
    const retry = status.nextRefreshAt
      ? ` · retry ${formatUntil(status.nextRefreshAt)}`
      : " · manual retry";
    return `Updated ${formatAge(status.lastSuccessfulAt)} · refresh failed${retry}`;
  }

  const next = status.nextRefreshAt ? ` · next ${formatUntil(status.nextRefreshAt)}` : " · manual";
  return `Updated ${formatAge(status.lastSuccessfulAt)}${next}${status.lastError ? " · some sources failed" : ""}`;
}

function trendTrafficValue(value: string) {
  const match = value.toUpperCase().replace(/,/g, "").match(/([\d.]+)\s*([KMB])?/);
  if (!match) return 0;
  const multiplier = match[2] === "B" ? 1_000_000_000 : match[2] === "M" ? 1_000_000 : match[2] === "K" ? 1_000 : 1;
  return Number(match[1]) * multiplier;
}

function trendBubbleSize(value: string, minimum: number, maximum: number) {
  const traffic = trendTrafficValue(value);
  if (traffic <= 0 || maximum <= minimum) return 5.6;
  const normalized = (Math.log10(traffic) - Math.log10(minimum)) / (Math.log10(maximum) - Math.log10(minimum));
  return 5.4 + (Math.max(0, Math.min(1, normalized)) * 4.6);
}

function feedName(value: string) {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return value;
  }
}

function canonicalFeedKey(value: string) {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password) return null;
    url.hash = "";
    for (const name of Array.from(url.searchParams.keys())) {
      if (/^utm_/i.test(name) || /^(fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|_hsenc|_hsmi)$/i.test(name)) {
        url.searchParams.delete(name);
      }
    }
    url.searchParams.sort();
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
    return url.toString();
  } catch {
    return null;
  }
}

function articleKey(article: Article) {
  return article.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() || article.url;
}

function mergeTopicBriefingArticles(
  current: FollowedArticle[],
  incoming: FollowedArticle[],
  topic: string,
) {
  const topicKey = topic.toLowerCase();
  const byUrl = new Map<string, FollowedArticle>();

  current.forEach((article) => {
    const remainingTopics = article.topics.filter((candidate) => candidate.toLowerCase() !== topicKey);
    if (remainingTopics.length > 0) byUrl.set(article.url, { ...article, topics: remainingTopics });
  });

  incoming.forEach((article) => {
    const existing = byUrl.get(article.url);
    byUrl.set(article.url, existing
      ? {
          ...article,
          topics: Array.from(new Set([...existing.topics, ...article.topics])),
          providers: Array.from(new Set([...existing.providers, ...article.providers])),
          isBookmarked: article.isBookmarked ?? existing.isBookmarked,
          isRead: article.isRead ?? existing.isRead,
          imageUrl: article.imageUrl || existing.imageUrl,
          marketQuotes: article.marketQuotes?.length ? article.marketQuotes : existing.marketQuotes,
          audioThreadId: article.audioThreadId ?? existing.audioThreadId,
        }
      : article);
  });

  return Array.from(byUrl.values()).sort(
    (left, right) => timestampValue(right.publishedAt) - timestampValue(left.publishedAt),
  );
}

function providerPriority(provider: string) {
  if (provider === "Shared link" || provider.startsWith("RSS / ")) return 0;
  if (provider === "GDELT") return 1;
  return 2;
}

function selectBalancedArticles(candidates: FollowedArticle[], limit: number) {
  const providers = Array.from(new Set(candidates.flatMap((article) => article.providers)))
    .sort((left, right) => providerPriority(left) - providerPriority(right));
  const selected = new Set<string>();

  // Give every available source a turn before taking another story from it.
  // Direct publisher feeds go first so aggregators cannot crowd them out.
  let addedInRound = true;
  while (selected.size < limit && addedInRound) {
    addedInRound = false;
    for (const provider of providers) {
      const next = candidates.find(
        (article) => article.providers.includes(provider) && !selected.has(articleKey(article)),
      );
      if (!next) continue;
      selected.add(articleKey(next));
      addedInRound = true;
      if (selected.size === limit) break;
    }
  }

  for (const article of candidates) {
    if (selected.size === limit) break;
    selected.add(articleKey(article));
  }
  return candidates.filter((article) => selected.has(articleKey(article)));
}

function summarizeSources(labels: string[]) {
  if (labels.length <= 3) return labels.join(", ");
  return `${labels.slice(0, 3).join(", ")} and ${labels.length - 3} more`;
}

function topicBatches(topics: string[]) {
  return Array.from(
    { length: Math.ceil(topics.length / TOPICS_PER_PROVIDER_BATCH) },
    (_, index) => topics.slice(
      index * TOPICS_PER_PROVIDER_BATCH,
      (index + 1) * TOPICS_PER_PROVIDER_BATCH,
    ),
  );
}

function buildNewsRequests(topics: string[], sources: SourcePreferences): NewsRequest[] {
  const requests: NewsRequest[] = topics.flatMap((topic) => [
    ...(sources.google ? [{ topics: [topic], provider: "google" as const, sourceKey: "google", sourceLabel: "Google News" }] : []),
    ...sources.rssFeeds.map((feed) => ({
      topics: [topic],
      provider: "rss" as const,
      feed,
      sourceKey: `rss:${feed}`,
      sourceLabel: feedName(feed),
    })),
  ]);
  if (sources.gdelt) {
    requests.push(...topicBatches(topics).map((topics) => ({
      topics,
      provider: "gdelt" as const,
      sourceKey: "gdelt",
      sourceLabel: "GDELT",
    })));
  }
  return requests;
}

async function fetchNewsRequest(
  { topics, provider, feed }: NewsRequest,
  limit: number,
  range?: NewsDateRange,
  signal?: AbortSignal,
): Promise<FeedResponse> {
  const params = new URLSearchParams({ provider, limit: String(limit), ...range });
  topics.forEach((topic) => params.append("topic", topic));
  if (feed) params.set("feed", feed);
  const response = await fetch(`/api/news?${params}`, { cache: "no-store", signal });
  const data = (await response.json()) as FeedResponse;
  if (!response.ok) throw new Error(data.error || `Could not load ${topics.join(", ")}.`);
  return data;
}

function mergeNewsFeeds(feeds: FeedResponse[]) {
  const merged = new Map<string, FollowedArticle>();
  for (const feed of feeds) {
    for (const article of feed.articles) {
      const key = articleKey(article);
      const matchedTopics = article.matchedTopics?.length ? article.matchedTopics : [feed.topic];
      const existing = merged.get(key);
      if (existing) {
        existing.topics = Array.from(new Set([...existing.topics, ...matchedTopics]));
        existing.providers = Array.from(new Set([...existing.providers, feed.provider]));
        if (!existing.imageUrl && article.imageUrl) existing.imageUrl = article.imageUrl;
      } else {
        merged.set(key, { ...article, topics: matchedTopics, providers: [feed.provider] });
      }
    }
  }
  return Array.from(merged.values()).sort(
    (left, right) => new Date(right.publishedAt).getTime() - new Date(left.publishedAt).getTime(),
  );
}

function normalizePreferences(saved: Partial<NewsPreferences> & { topic?: string }): NewsPreferences {
  const savedTopics = Array.isArray(saved.topics)
    ? saved.topics
      .filter((topic): topic is string => typeof topic === "string" && Boolean(topic.trim()))
      .map((topic) => topic.trim().replace(/\s+/g, " ").slice(0, 80))
    : typeof saved.topic === "string" && saved.topic.trim()
      ? [saved.topic.trim()]
      : DEFAULTS.topics;
  const topics = savedTopics
    .filter((topic, index) => savedTopics.findIndex((candidate) => candidate.toLowerCase() === topic.toLowerCase()) === index);
  const rssFeeds = Array.isArray(saved.sources?.rssFeeds)
    ? saved.sources.rssFeeds.filter((feed): feed is string => typeof feed === "string" && feed.startsWith("https://"))
    : [];
  const feedKeys = new Set<string>();
  const rawTickerOverrides = saved.tickerOverrides
    && typeof saved.tickerOverrides === "object"
    && !Array.isArray(saved.tickerOverrides)
      ? saved.tickerOverrides
      : {};
  const tickerOverrides = topics.reduce<Record<string, string>>((result, topic) => {
    const entry = Object.entries(rawTickerOverrides)
      .find(([candidate]) => candidate.toLowerCase() === topic.toLowerCase());
    const symbol = typeof entry?.[1] === "string"
      ? entry[1].trim().replace(/^\$/, "").toUpperCase()
      : "";
    if (/^[A-Z0-9][A-Z0-9.^-]{0,14}$/.test(symbol)) result[topic] = symbol;
    return result;
  }, {});
  const savedWeatherLocation = saved.weatherLocation;
  const weatherLocation = savedWeatherLocation
    && typeof savedWeatherLocation === "object"
    && typeof savedWeatherLocation.name === "string"
    && savedWeatherLocation.name.trim()
    && Number.isFinite(Number(savedWeatherLocation.latitude))
    && Number(savedWeatherLocation.latitude) >= -90
    && Number(savedWeatherLocation.latitude) <= 90
    && Number.isFinite(Number(savedWeatherLocation.longitude))
    && Number(savedWeatherLocation.longitude) >= -180
    && Number(savedWeatherLocation.longitude) <= 180
      ? {
          name: savedWeatherLocation.name.trim().replace(/\s+/g, " ").slice(0, 120),
          latitude: Number(savedWeatherLocation.latitude),
          longitude: Number(savedWeatherLocation.longitude),
          timezone: typeof savedWeatherLocation.timezone === "string"
            ? savedWeatherLocation.timezone.trim().slice(0, 80)
            : "",
        }
      : null;
  const savedTrendRegions = Array.isArray(saved.trendRegions)
    ? saved.trendRegions
      .filter((code): code is string => typeof code === "string")
      .map((code) => code.trim().toUpperCase())
      .filter((code, index, codes) => GOOGLE_TREND_REGION_CODES.has(code) && codes.indexOf(code) === index)
    : [];
  const selectedTrendRegions = savedTrendRegions.length > 0
    ? GOOGLE_TREND_REGIONS.filter((region) => savedTrendRegions.includes(region.code)).map((region) => region.code)
    : DEFAULTS.trendRegions;

  return {
    topics,
    limit: Number(saved.limit) === 10
      ? 10
      : Math.min(500, Math.max(20, Math.round((Number(saved.limit) || DEFAULTS.limit) / 20) * 20)),
    storyTitleSize: saved.storyTitleSize === "small" || saved.storyTitleSize === "medium" || saved.storyTitleSize === "large"
      ? saved.storyTitleSize
      : DEFAULTS.storyTitleSize,
    topicHeaderSize: saved.topicHeaderSize === "small" || saved.topicHeaderSize === "medium" || saved.topicHeaderSize === "large"
      ? saved.topicHeaderSize
      : DEFAULTS.topicHeaderSize,
    showTopicFiltersWhenPinned: typeof saved.showTopicFiltersWhenPinned === "boolean"
      ? saved.showTopicFiltersWhenPinned
      : DEFAULTS.showTopicFiltersWhenPinned,
    showSourceFiltersWhenPinned: typeof saved.showSourceFiltersWhenPinned === "boolean"
      ? saved.showSourceFiltersWhenPinned
      : DEFAULTS.showSourceFiltersWhenPinned,
    refreshMinutes: [0, 5, 15, 30, 60, 120, 180, 240, 300, 360, 420, 480].includes(Number(saved.refreshMinutes))
      ? Number(saved.refreshMinutes)
      : DEFAULTS.refreshMinutes,
    emailSummaryEnabled: saved.emailSummaryEnabled === true,
    pushNewsTitlesEnabled: saved.pushNewsTitlesEnabled !== false,
    articleRetentionDays: [1, 7, 14, 30, 90, 180, 365].includes(Number(saved.articleRetentionDays))
      ? Number(saved.articleRetentionDays)
      : DEFAULTS.articleRetentionDays,
    tickerOverrides,
    weatherLocation,
    secondaryTimeZone: normalizeSecondaryTimeZone(saved.secondaryTimeZone),
    trendRegions: selectedTrendRegions,
    trendsPerRegion: Math.min(10, Math.max(1, Math.round(Number(saved.trendsPerRegion) || DEFAULTS.trendsPerRegion))),
    briefingPreferences: saved.briefingPreferences && typeof saved.briefingPreferences === "object"
      ? {
          priorityTopics: normalizePriorityTopics(saved.briefingPreferences.priorityTopics),
          language: normalizeBriefingLanguage(saved.briefingPreferences.language),
          scheduleEnabled: Boolean(saved.briefingPreferences.scheduleEnabled),
          scheduleTime: normalizeBriefingSchedule({ time: saved.briefingPreferences.scheduleTime }).time,
          timeZone:
            typeof saved.briefingPreferences.timeZone === "string" && saved.briefingPreferences.timeZone.trim()
              ? saved.briefingPreferences.timeZone.trim().slice(0, 80)
              : "UTC",
          notifyPush:
            typeof saved.briefingPreferences.notifyPush === "boolean"
              ? saved.briefingPreferences.notifyPush
              : true,
          deliverEmail: Boolean(saved.briefingPreferences.deliverEmail),
          prewarmOfflinePack:
            typeof saved.briefingPreferences.prewarmOfflinePack === "boolean"
              ? saved.briefingPreferences.prewarmOfflinePack
              : true,
          autoContinueStories: Boolean(saved.briefingPreferences.autoContinueStories),
          lastServerDeliveredDate:
            typeof saved.briefingPreferences.lastServerDeliveredDate === "string"
              ? saved.briefingPreferences.lastServerDeliveredDate
              : "",
        }
      : DEFAULTS.briefingPreferences,
    sources: {
      google: typeof saved.sources?.google === "boolean" ? saved.sources.google : true,
      gdelt: typeof saved.sources?.gdelt === "boolean" ? saved.sources.gdelt : true,
      rssFeeds: rssFeeds.filter((feed) => {
        const key = canonicalFeedKey(feed);
        return key !== null && !feedKeys.has(key) && Boolean(feedKeys.add(key));
      }).slice(0, MAX_RSS_FEEDS),
    },
  };
}

function readStoredPreferences(key: string) {
  if (typeof window === "undefined") return { exists: false, preferences: DEFAULTS };
  const raw = localStorage.getItem(key);
  if (raw === null) return { exists: false, preferences: DEFAULTS };
  try {
    return {
      exists: true,
      preferences: normalizePreferences(JSON.parse(raw) as Partial<NewsPreferences> & { topic?: string }),
    };
  } catch {
    return { exists: true, preferences: DEFAULTS };
  }
}

function weatherGlyph(code: number, isDay: boolean) {
  if (code === 0) return isDay ? "\u2600" : "\u263E";
  if (code <= 3) return "\u26C5";
  if (code === 45 || code === 48) return "\u224B";
  if ((code >= 71 && code <= 77) || (code >= 85 && code <= 86)) return "\u2744";
  if (code >= 95) return "\u26A1";
  return "\u2614";
}

function forecastDayLabel(date: string, index: number) {
  if (index === 0) return "Today";
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" });
}

function weatherLocationLabel(location: Pick<WeatherLocationSearchResult, "name" | "admin1" | "country">) {
  return [location.name, location.admin1, location.country]
    .filter((part, index, values): part is string => Boolean(part) && values.indexOf(part) === index)
    .join(", ");
}

function decodeBase64Url(value: string) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const decoded = window.atob(`${value}${padding}`.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(decoded, (character) => character.charCodeAt(0));
}

type NewsDashboardProps = {
  user: {
    displayName: string;
    email: string;
    fullName: string | null;
    isLocalPreview: boolean;
    profilePhotoUrl?: string | null;
  };
  articleToOpen?: SignalArticleLink | null;
  renderArticleComments?: (article: FollowedArticle, closeReader: () => void, options?: { onTotalChange?: (total: number) => void }) => ReactNode;
  signOutPath?: string | null;
  onSignOut?: () => void;
  onManageAccount?: () => void;
  onOpenCommunity?: () => void;
  onOpenLatestComments?: () => void;
  onOpenDiscussion?: (article: FollowedArticle) => void;
  communityUnreadCount?: number;
  latestCommentUnreadCount?: number;
  preferencesStore?: PreferencesStore;
  articleStore?: ArticleStore;
  summarySender?: (summary: NewsSummary) => Promise<string>;
  refreshStore?: TopicRefreshStore;
  pushNotificationStore?: PushNotificationStore;
  friendShareStore?: FriendShareStore;
};

type PushNotificationStatus = "checking" | "unsupported" | "off" | "enabling" | "on" | "disabling" | "denied" | "error";

export default function NewsDashboard({ user, articleToOpen, renderArticleComments, signOutPath, onSignOut, onManageAccount, onOpenCommunity, onOpenLatestComments, onOpenDiscussion, communityUnreadCount = 0, latestCommentUnreadCount = 0, preferencesStore, articleStore, summarySender, refreshStore, pushNotificationStore, friendShareStore }: NewsDashboardProps) {
  const [preferences, setPreferences] = useState<NewsPreferences>(DEFAULTS);
  const [topicInput, setTopicInput] = useState("");
  const [rssInput, setRssInput] = useState("");
  const [selectedTopic, setSelectedTopic] = useState(ALL_TOPICS);
  const [recentTopicFilters, setRecentTopicFilters] = useState<string[]>([]);
  const [selectedProvider, setSelectedProvider] = useState(ALL_PROVIDERS);
  const [topicsExpanded, setTopicsExpanded] = useState(false);
  const [topicPickerOpen, setTopicPickerOpen] = useState(false);
  const [topicPickerQuery, setTopicPickerQuery] = useState("");
  const [quickTopicSearchOpen, setQuickTopicSearchOpen] = useState(false);
  const [quickSearchMode, setQuickSearchMode] = useState<"topics" | "text">("topics");
  const [quickTextQuery, setQuickTextQuery] = useState("");
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false);
  const [sourcePickerQuery, setSourcePickerQuery] = useState("");
  const [sourcesExpanded, setSourcesExpanded] = useState(false);
  const [articles, setArticles] = useState<FollowedArticle[]>([]);
  const [historyArticles, setHistoryArticles] = useState<StoredArticle[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [bookmarkTotal, setBookmarkTotal] = useState(0);
  const [historyMatchingTotal, setHistoryMatchingTotal] = useState(0);
  const [historyFilterTotal, setHistoryFilterTotal] = useState(0);
  const [historyTopicFacets, setHistoryTopicFacets] = useState<ArticleHistoryFacet[]>([]);
  const [historyProviderFacets, setHistoryProviderFacets] = useState<ArticleHistoryFacet[]>([]);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [historySearchInput, setHistorySearchInput] = useState("");
  const [historySearch, setHistorySearch] = useState("");
  const [feedView, setFeedView] = useState<"latest" | "history" | "bookmarks">("latest");
  const [dateFilterOpen, setDateFilterOpen] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [dateInputError, setDateInputError] = useState("");
  const [dateRange, setDateRange] = useState<NewsDateRange | null>(null);
  const [dateSearchResult, setDateSearchResult] = useState<{
    topic: string;
    range: NewsDateRange;
    articles: FollowedArticle[];
    error?: string;
    notice?: string;
  } | null>(null);
  const [bookmarkingUrls, setBookmarkingUrls] = useState<Set<string>>(() => new Set());
  const [sharingUrls, setSharingUrls] = useState<Set<string>>(() => new Set());
  const [friendShareArticle, setFriendShareArticle] = useState<FollowedArticle | null>(null);
  const [keywordRules, setKeywordRules] = useState<KeywordRules>(() => loadLocalKeywordRules());
  const [interrogateArticle, setInterrogateArticle] = useState<(FollowedArticle & { paragraphs?: string[] }) | null>(null);
  const [clockRadioOpen, setClockRadioOpen] = useState(false);
  const [marketHeatmapOpen, setMarketHeatmapOpen] = useState(false);
  const [audiogramTarget, setAudiogramTarget] = useState<{ title: string; excerpt?: string; source: string; url?: string } | null>(null);
  const [stagedDossierArticles, setStagedDossierArticles] = useState<FollowedArticle[]>([]);
  const [dossierOpen, setDossierOpen] = useState(false);
  const [commuteOpen, setCommuteOpen] = useState(false);
  const [radarOpen, setRadarOpen] = useState(false);
  const [csuiteReportOpen, setCSuiteReportOpen] = useState(false);
  const [meetingPrepOpen, setMeetingPrepOpen] = useState(false);
  const [scenarioSimOpen, setScenarioSimOpen] = useState(false);
  const [quoteExtractorOpen, setQuoteExtractorOpen] = useState(false);
  const [quietHoursOpen, setQuietHoursOpen] = useState(false);
  const [competitorRadarOpen, setCompetitorRadarOpen] = useState(false);
  const [crisisWarRoomOpen, setCrisisWarRoomOpen] = useState(false);
  const [regulatoryRadarOpen, setRegulatoryRadarOpen] = useState(false);
  const [claimsArbiterOpen, setClaimsArbiterOpen] = useState(false);
  const [supplyChainOpen, setSupplyChainOpen] = useState(false);
  const [cyberIncidentOpen, setCyberIncidentOpen] = useState(false);
  const [sanctionsRadarOpen, setSanctionsRadarOpen] = useState(false);
  const [knowledgeGraphOpen, setKnowledgeGraphOpen] = useState(false);
  const [horizonScannerOpen, setHorizonScannerOpen] = useState(false);
  const [voiceDebriefOpen, setVoiceDebriefOpen] = useState(false);
  const [geopoliticalTransitOpen, setGeopoliticalTransitOpen] = useState(false);
  const [boardSparringOpen, setBoardSparringOpen] = useState(false);
  const [tariffMatrixOpen, setTariffMatrixOpen] = useState(false);
  const [briefingStudioOpen, setBriefingStudioOpen] = useState(false);
  const [signalCortexOpen, setSignalCortexOpen] = useState(false);
  const [signalBotOpen, setSignalBotOpen] = useState(false);
  const [signalBotTopic, setSignalBotTopic] = useState("");
  const [signalBotAutoPrompt, setSignalBotAutoPrompt] = useState("");
  const [productWatchOpen, setProductWatchOpen] = useState(false);
  const [productWatchCount, setProductWatchCount] = useState(0);
  const closeProductWatch = useCallback(() => setProductWatchOpen(false), []);
  const [addNewsLinkOpen, setAddNewsLinkOpen] = useState(false);
  const [pendingShareInput, setPendingShareInput] = useState<{ input: string; titleHint: string } | null>(null);
  const [userMuteRules, setUserMuteRules] = useState<MuteRule[]>([]);
  const [muteRulesOpen, setMuteRulesOpen] = useState(false);
  const [muteTargetArticle, setMuteTargetArticle] = useState<MuteTargetArticle | null>(null);
  const [clippingVaultOpen, setClippingVaultOpen] = useState(false);
  const [clippingVaultArticleUrl, setClippingVaultArticleUrl] = useState<string | undefined>(undefined);
  const [readerHighlights, setReaderHighlights] = useState<ArticleHighlightItem[]>([]);
  const [readingInsightsOpen, setReadingInsightsOpen] = useState(false);
  const [collectionsOpen, setCollectionsOpen] = useState(false);
  const [stagedCollectionStory, setStagedCollectionStory] = useState<StagedCollectionStory | null>(null);
  const [dailyCastOpen, setDailyCastOpen] = useState(false);
  const [sovereignRiskOpen, setSovereignRiskOpen] = useState(false);
  const [preMortemOpen, setPreMortemOpen] = useState(false);
  const [tripwiresOpen, setTripwiresOpen] = useState(false);
  const [suiteFocusEntityId, setSuiteFocusEntityId] = useState("");

  const openSuiteById = useCallback((suiteId: string, focusId?: string) => {
    const normalized = (suiteId || "").trim().toLowerCase();
    setSuiteFocusEntityId((focusId || "").trim());
    if (normalized === "radar") setRadarOpen(true);
    else if (normalized === "crisis-war-room") setCrisisWarRoomOpen(true);
    else if (normalized === "cyber-incident") setCyberIncidentOpen(true);
    else if (normalized === "sanctions-radar") setSanctionsRadarOpen(true);
    else if (normalized === "supply-chain") setSupplyChainOpen(true);
    else if (normalized === "regulatory-radar") setRegulatoryRadarOpen(true);
    else if (normalized === "geopolitical-transit") setGeopoliticalTransitOpen(true);
    else if (normalized === "sovereign-risk") setSovereignRiskOpen(true);
    else if (normalized === "knowledge-graph") setKnowledgeGraphOpen(true);
    else if (normalized === "horizon-scanner") setHorizonScannerOpen(true);
    else if (normalized === "competitor-radar") setCompetitorRadarOpen(true);
    else if (normalized === "market-heatmap") setMarketHeatmapOpen(true);
    else if (normalized === "scenario-simulator") setScenarioSimOpen(true);
    else if (normalized === "claims-arbiter") setClaimsArbiterOpen(true);
    else if (normalized === "board-sparring") setBoardSparringOpen(true);
    else if (normalized === "tariff-matrix") setTariffMatrixOpen(true);
    else if (normalized === "pre-mortem") setPreMortemOpen(true);
    else if (normalized === "csuite-report") setCSuiteReportOpen(true);
    else if (normalized === "meeting-prep") setMeetingPrepOpen(true);
    else if (normalized === "quote-extractor") setQuoteExtractorOpen(true);
    else if (normalized === "commute-playlist") setCommuteOpen(true);
    else if (normalized === "clock-radio") setClockRadioOpen(true);
    else if (normalized === "voice-debrief") setVoiceDebriefOpen(true);
    else if (normalized === "quiet-hours") setQuietHoursOpen(true);
    else if (normalized === "briefing-studio") setBriefingStudioOpen(true);
    else if (normalized === "signal-cortex") setSignalCortexOpen(true);
    else if (normalized === "daily-cast") setDailyCastOpen(true);
    else if (normalized === "tripwires") setTripwiresOpen(true);
    else if (normalized === "product-watch") setProductWatchOpen(true);
  }, []);

  useEffect(() => {
    const handleGlobalShortcuts = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
          return;
        }
        e.preventDefault();
        setSignalCortexOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleGlobalShortcuts);
    return () => window.removeEventListener("keydown", handleGlobalShortcuts);
  }, []);

  useEffect(() => {
    void fetchKeywordRules().then((rules) => {
      setKeywordRules(rules);
    });
  }, []);
  const [friendShareUrl, setFriendShareUrl] = useState("");
  const [friendShareFriends, setFriendShareFriends] = useState<SignalFriend[]>([]);
  const [friendShareLoading, setFriendShareLoading] = useState(false);
  const [friendShareBusy, setFriendShareBusy] = useState("");
  const [friendShareError, setFriendShareError] = useState("");
  const [friendShareSummaryOnly, setFriendShareSummaryOnly] = useState(false);
  const [friendShareCopied, setFriendShareCopied] = useState(false);
  const friendShareRequest = useRef(0);
  const [fetchedAt, setFetchedAt] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [trendsOpen, setTrendsOpen] = useState(false);
  const [trendingTerms, setTrendingTerms] = useState<GoogleTrendTerm[]>([]);
  const [trendsFetchedAt, setTrendsFetchedAt] = useState("");
  const [trendsLoading, setTrendsLoading] = useState(false);
  const [trendsError, setTrendsError] = useState("");
  const [trendsView, setTrendsView] = useState<"bubbles" | "list">("bubbles");
  const [availableTrendRegions, setAvailableTrendRegions] = useState<GoogleTrendRegion[]>(GOOGLE_TREND_REGIONS);
  const [topicRefreshStates, setTopicRefreshStates] = useState<TopicRefreshStatus[]>([]);
  const [ready, setReady] = useState(false);
  const [heroCompact, setHeroCompact] = useState(false);
  const [currentTime, setCurrentTime] = useState<Date | null>(null);
  const [localWeather, setLocalWeather] = useState<LocalWeather | null>(null);
  const [weatherAlerts, setWeatherAlerts] = useState<ClientWeatherAlert[]>([]);
  const [weatherConditions, setWeatherConditions] = useState<ClientWeatherConditions | null>(null);
  const [minuteForecast, setMinuteForecast] = useState<ClientMinuteForecast | null>(null);
  const [weatherCoords, setWeatherCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [relatedStoriesEntity, setRelatedStoriesEntity] = useState<string | null>(null);
  const [moreCoverageOpen, setMoreCoverageOpen] = useState(false);
  const [entityPulseOpen, setEntityPulseOpen] = useState(false);
  const [dailyBriefingOpen, setDailyBriefingOpen] = useState(false);
  const [dailyBriefingMinimized, setDailyBriefingMinimized] = useState(false);
  const [briefingLanguage, setBriefingLanguage] = useState<string>(() => loadBriefingLanguage());
  const [situationRadar, setSituationRadar] = useState<SituationRadarSummary | null>(null);
  const [previousVisitCheckpoint] = useState<BriefingVisitCheckpoint | null>(() => loadVisitCheckpoint());
  const [dailyBriefingAutoPlay, setDailyBriefingAutoPlay] = useState(false);
  const [wakeUpBannerReady, setWakeUpBannerReady] = useState(false);
  const [briefingPriorityTopics, setBriefingPriorityTopics] = useState<string[]>(() => loadPriorityTopics());
  const [briefingSchedule, setBriefingSchedule] = useState<BriefingSchedulePrefs>(() => loadBriefingSchedule());
  const [offlineBriefingMeta, setOfflineBriefingMeta] = useState<OfflineBriefingPackMeta | null>(() => loadOfflineBriefingPackMeta());
  const [autoOfflineBriefing, setAutoOfflineBriefing] = useState<boolean>(() => loadAutoOfflineBriefingPref());
  const [offlineBriefingDownload, setOfflineBriefingDownload] = useState<OfflinePackDownloadStatus>({ busy: false, progress: 0, stage: "", error: null });
  const offlinePackAbortRef = useRef<AbortController | null>(null);
  const autoPackedSignatureRef = useRef<string>("");
  const [activeCompareCluster, setActiveCompareCluster] = useState<StoryCluster | null>(null);
  const [dismissedWeatherAlertIds, setDismissedWeatherAlertIds] = useState<Set<string>>(new Set());
  const [weatherForecast, setWeatherForecast] = useState<WeatherForecastDay[]>([]);
  const [weatherStatus, setWeatherStatus] = useState<WeatherStatus>("locating");
  const [weatherRetryKey, setWeatherRetryKey] = useState(0);
  const [forecastOpen, setForecastOpen] = useState(false);
  const [weatherLocationOpen, setWeatherLocationOpen] = useState(false);
  const [weatherLocationQuery, setWeatherLocationQuery] = useState("");
  const [weatherLocationResults, setWeatherLocationResults] = useState<WeatherLocationSearchResult[]>([]);
  const [weatherLocationSearching, setWeatherLocationSearching] = useState(false);
  const [weatherLocationError, setWeatherLocationError] = useState("");
  const [secondaryTimeZoneOpen, setSecondaryTimeZoneOpen] = useState(false);
  const [secondaryTimeZoneQuery, setSecondaryTimeZoneQuery] = useState("");
  const [secondaryTimeZoneResults, setSecondaryTimeZoneResults] = useState<WeatherLocationSearchResult[]>([]);
  const [secondaryTimeZoneSearching, setSecondaryTimeZoneSearching] = useState(false);
  const [secondaryTimeZoneError, setSecondaryTimeZoneError] = useState("");
  const [marketQuote, setMarketQuote] = useState<MarketQuote | null>(null);
  const [marketWatchlist, setMarketWatchlist] = useState<MarketQuote[]>([]);
  const [portfolioAlerts, setPortfolioAlerts] = useState<MarketPortfolioQuoteItem[]>([]);
  const [stockGraphModal, setStockGraphModal] = useState<{ open: boolean; symbol?: string; topic?: string; highlightUrl?: string }>({ open: false });
  const liveMarketQuotes = useMemo(
    () => [...marketWatchlist, ...(marketQuote ? [marketQuote] : [])],
    [marketWatchlist, marketQuote],
  );
  const latestLiveQuotesRef = useRef<MarketQuote[]>(liveMarketQuotes);
  latestLiveQuotesRef.current = liveMarketQuotes;
  const [dailyBriefingCarMode, setDailyBriefingCarMode] = useState(false);
  const [marketNotice, setMarketNotice] = useState<MarketNotice | null>(null);
  const [tickerEditorOpen, setTickerEditorOpen] = useState(false);
  const [tickerInput, setTickerInput] = useState("");
  const [tickerValidating, setTickerValidating] = useState(false);
  const [tickerValidationMessage, setTickerValidationMessage] = useState("");
  const [controlsExpanded, setControlsExpanded] = useState(false);
  const [controlsHidden, setControlsHidden] = useState(false);
  const [followingTopicsExpanded, setFollowingTopicsExpanded] = useState(false);
  const [visibleFeedCount, setVisibleFeedCount] = useState(FEED_BATCH_SIZE);
  const feedSentinelElement = useRef<HTMLDivElement>(null);
  const latestArticlesRef = useRef<FollowedArticle[]>(articles);
  const latestTopicStatesRef = useRef<TopicRefreshStatus[]>(topicRefreshStates);
  const latestTotalsRef = useRef({ historyTotal, bookmarkTotal });
  latestArticlesRef.current = articles;
  latestTopicStatesRef.current = topicRefreshStates;
  latestTotalsRef.current = { historyTotal, bookmarkTotal };
  const [floatingNavigationSide, setFloatingNavigationSide] = useState<"left" | "right">("left");
  const [watchHandoffId, setWatchHandoffId] = useState(() => typeof window === "undefined" ? null : pendingWatchHandoff(window.location.search));
  const [readerArticle, setReaderArticle] = useState<FollowedArticle | null>(null);
  const [suggestedTopics, setSuggestedTopics] = useState<SuggestedTopic[]>([]);

  useEffect(() => {
    setSuggestedTopics(getSuggestedTopics(preferences.topics));
  }, [preferences.topics, readerArticle]);
  const [readerMinimized, setReaderMinimized] = useState(false);
  const [readerVoiceMode, setReaderVoiceMode] = useState<"browser" | "recorded">();
  const [readerAudioRequested, setReaderAudioRequested] = useState(false);
  const [readerTranslation, setReaderTranslation] = useState<ArticleTranslation | null>(null);
  const [readerReading, setReaderReading] = useState<{ section: ArticleNarrationSection | null; playing: boolean }>({ section: null, playing: false });
  const [readerAudioControl, setReaderAudioControl] = useState<ArticleAudioPlaybackState | null>(null);
  const [followReading, setFollowReading] = useState(true);
  const readerScrollBody = useRef<HTMLDivElement>(null);
  const readerCommentsSection = useRef<HTMLElement>(null);
  const [readerCommentTotal, setReaderCommentTotal] = useState(0);
  const [readerCommentsInView, setReaderCommentsInView] = useState(false);
  const updateReaderReading = useCallback((section: ArticleNarrationSection | null, playing: boolean) => {
    setReaderReading((current) => current.section === section && current.playing === playing ? current : { section, playing });
  }, []);
  const updateReaderAudioControl = useCallback((state: ArticleAudioPlaybackState | null) => {
    setReaderAudioControl(state);
  }, []);
  const updateReaderTranslation = useCallback((translation: ArticleTranslation | null) => {
    setReaderTranslation(translation);
    setReaderReading({ section: null, playing: false });
    setReaderAudioControl(null);
  }, []);
  const readerArticleUrl = readerArticle?.url;
  useEffect(() => {
    setReaderCommentsInView(false);
    const section = readerCommentsSection.current;
    const root = readerScrollBody.current;
    if (!readerArticleUrl || !section || !root || typeof IntersectionObserver === "undefined") return;
    // Hide the quick-access button once the discussion itself is on screen.
    const observer = new IntersectionObserver(([entry]) => setReaderCommentsInView(entry.isIntersecting), { root, threshold: 0.05 });
    observer.observe(section);
    return () => observer.disconnect();
  }, [readerArticleUrl, readerMinimized]);
  const jumpToReaderComments = useCallback(() => {
    const section = readerCommentsSection.current;
    if (!section) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    section.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    const composer = section.querySelector<HTMLTextAreaElement>(".comment-composer textarea");
    // With no discussion yet, take the reader straight to the composer.
    if (readerCommentTotal === 0 && composer) composer.focus({ preventScroll: true });
    else section.querySelector<HTMLElement>("#reader-comments-title")?.focus({ preventScroll: true });
  }, [readerCommentTotal]);
  const [headlineQueue, setHeadlineQueue] = useState<FollowedArticle[] | null>(null);
  const [headlinesMinimized, setHeadlinesMinimized] = useState(false);
  const [headlineQueueRandomized, setHeadlineQueueRandomized] = useState(false);
  const headlineDuplicates = useRef(new Map<string, FollowedArticle[]>());
  const pendingHeadlineReads = useRef(new Map<string, FollowedArticle>());
  const flushHeadlineReads = useRef<() => void>(() => {});
  const foregroundHeadlinePlayback = useRef(false);
  const headlineFullscreenRequested = useRef(false);
  const [readerContent, setReaderContent] = useState<ReaderContent>({ status: "idle" });
  const [openCoverage, setOpenCoverage] = useState<OpenCoverageState>({ status: "idle" });
  const openCoverageAbort = useRef<AbortController | null>(null);
  const openCoverageSequence = useRef(0);
  const [topicPendingRemoval, setTopicPendingRemoval] = useState<string | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installHelpOpen, setInstallHelpOpen] = useState(false);
  const [appInstalled, setAppInstalled] = useState(false);
  const [iosInstall, setIosInstall] = useState(false);
  const [pushNotificationStatus, setPushNotificationStatus] = useState<PushNotificationStatus>(
    pushNotificationStore ? "checking" : "unsupported",
  );
  const [theme, setTheme] = useState<ColorTheme | null>(null);
  const [rssResolvingFeed, setRssResolvingFeed] = useState<string | null>(null);
  const [rssMessage, setRssMessage] = useState("");
  const [copiedRssFeed, setCopiedRssFeed] = useState<string | null>(null);
  const [opmlBusy, setOpmlBusy] = useState(false);
  const [opmlFeedback, setOpmlFeedback] = useState<string | null>(null);
  const [diagnosticsRunning, setDiagnosticsRunning] = useState(false);
  const [feedDiagnostics, setFeedDiagnostics] = useState<
    Record<
      string,
      {
        status: string;
        statusCode: number;
        latencyMs: number;
        feedTitle?: string | null;
        redirectedUrl?: string | null;
        isPermanentRedirect?: boolean;
        message?: string;
      }
    >
  >({});
  const opmlFileInputRef = useRef<HTMLInputElement>(null);
  const [storageStatus, setStorageStatus] = useState<"loading" | "saving" | "saved" | "error" | "local">(
    preferencesStore ? "loading" : "local",
  );
  const requestSequence = useRef(0);
  const historyRequestSequence = useRef(0);
  const openedArticleRequest = useRef<SignalArticleLink | null>(null);
  const headerElement = useRef<HTMLElement>(null);
  const heroElement = useRef<HTMLElement>(null);
  const controlPanelElement = useRef<HTMLDivElement>(null);
  const quickTopicSearchDialog = useRef<HTMLDialogElement>(null);
  const quickTopicSearchInput = useRef<HTMLInputElement>(null);
  const quickTopicSearchButton = useRef<HTMLButtonElement>(null);
  const filterStackElement = useRef<HTMLDivElement>(null);
  const filterStackSentinelElement = useRef<HTMLDivElement>(null);
  const filterStackSpacerElement = useRef<HTMLDivElement>(null);
  const storyListElement = useRef<HTMLOListElement>(null);
  const pendingPinnedTopicScroll = useRef<string | null>(null);
  const readerCloseButton = useRef<HTMLButtonElement>(null);
  const readerTrigger = useRef<HTMLElement | null>(null);
  const readerRequestSequence = useRef(0);
  const topicRemovalCancelButton = useRef<HTMLButtonElement>(null);
  const topicRemovalTrigger = useRef<HTMLElement | null>(null);
  const installHelpCloseButton = useRef<HTMLButtonElement>(null);
  const friendShareCloseButton = useRef<HTMLButtonElement>(null);
  const friendShareTrigger = useRef<HTMLButtonElement | null>(null);
  const installTrigger = useRef<HTMLButtonElement | null>(null);
  const weatherLocationInput = useRef<HTMLInputElement>(null);
  const weatherLocationTrigger = useRef<HTMLElement | null>(null);
  const weatherLocationRequestSequence = useRef(0);
  const secondaryTimeZoneInput = useRef<HTMLInputElement>(null);
  const secondaryTimeZoneTrigger = useRef<HTMLElement | null>(null);
  const secondaryTimeZoneRequestSequence = useRef(0);
  const lastSavedPreferences = useRef("");
  const latestPreferences = useRef(preferences);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());

  const enabledSourceCount = Number(preferences.sources.google)
    + Number(preferences.sources.gdelt)
    + preferences.sources.rssFeeds.length;
  const rssResolving = rssResolvingFeed !== null;
  const selectedTickerOverride = selectedTopic === ALL_TOPICS
    ? ""
    : Object.entries(preferences.tickerOverrides)
        .find(([topic]) => topic.toLowerCase() === selectedTopic.toLowerCase())?.[1] ?? "";

  const activeWeatherAlerts = useMemo(() => {
    return weatherAlerts.filter((alert) => !dismissedWeatherAlertIds.has(alert.id));
  }, [weatherAlerts, dismissedWeatherAlertIds]);

  const weatherAudio = useWeatherAudio(
    weatherBriefing(weatherStatus === "ready" ? localWeather : null, weatherForecast, activeWeatherAlerts, weatherConditions, minuteForecast),
    !!headlineQueue || !!readerArticle || !!watchHandoffId,
    weatherConditionKey(weatherStatus === "ready" ? localWeather : null, undefined, minuteForecast),
  );
  foregroundHeadlinePlayback.current = Boolean(headlineQueue && !headlinesMinimized && !readerArticle && !watchHandoffId);
  const earthquakes = useEarthquakeAlerts(user.email, !!pushNotificationStore, {
    onOpenArticle: (mapArticle) => {
      const existing =
        articles.find((item) => item.url === mapArticle.url) ??
        historyArticles.find((item) => item.url === mapArticle.url);
      const target: FollowedArticle = existing ?? {
        title: mapArticle.place,
        url: mapArticle.url,
        source: mapArticle.source,
        publishedAt: mapArticle.timeUtc,
        summary: mapArticle.description ?? "",
        imageUrl: mapArticle.imageUrl,
        topics: mapArticle.topics ?? [],
        providers: ["News map"],
        isRead: mapArticle.isRead,
        isBookmarked: mapArticle.isBookmarked,
      };
      openArticleReader(target, document.body, false, true);
    },
  });
  const watchlistCatalysts = useMemo(
    () =>
      attributeMarketMoversToStories(
        [...marketWatchlist, ...(marketQuote ? [marketQuote] : [])],
        articles,
        1.0,
      ),
    [articles, marketQuote, marketWatchlist],
  );
  const syncBriefingPreferencesToServer = useCallback(
    (patch: {
      priorityTopics?: string[];
      language?: string;
      schedule?: BriefingSchedulePrefs;
    }) => {
      const nextPriority = patch.priorityTopics ?? briefingPriorityTopics;
      const nextLanguage = patch.language ?? briefingLanguage;
      const nextSchedule = patch.schedule ?? briefingSchedule;
      const resolvedTz =
        preferences.weatherLocation?.timezone ||
        (typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "") ||
        "UTC";
      setPreferences((current) => ({
        ...current,
        briefingPreferences: {
          priorityTopics: nextPriority,
          language: nextLanguage,
          scheduleEnabled: nextSchedule.enabled,
          scheduleTime: nextSchedule.time,
          timeZone: resolvedTz,
          notifyPush: nextSchedule.notify,
          deliverEmail: Boolean(nextSchedule.deliverEmail),
          prewarmOfflinePack: nextSchedule.prewarmOfflinePack,
          autoContinueStories: Boolean(nextSchedule.autoContinueStories),
          lastServerDeliveredDate:
            current.briefingPreferences?.lastServerDeliveredDate ?? "",
        },
      }));
    },
    [briefingLanguage, briefingPriorityTopics, briefingSchedule, preferences.weatherLocation?.timezone],
  );
  const pulse = useMemo(() => {
    if (preferences.topics.length === 0) return null;
    return buildEntityPulse(preferences.topics, articles);
  }, [preferences.topics, articles]);

  const catchUpDelta = useMemo(
    () =>
      computeCatchUpDelta(previousVisitCheckpoint, {
        articles,
        pulse,
        marketWatchlist,
        now: currentTime ?? undefined,
      }),
    [articles, currentTime, marketWatchlist, previousVisitCheckpoint, pulse],
  );

  const dashboardBriefing = useMemo(
    () =>
      buildDailyBriefing({
        weather: weatherStatus === "ready" ? localWeather : null,
        forecast: weatherForecast,
        alerts: activeWeatherAlerts,
        conditions: weatherConditions,
        marketQuote,
        marketWatchlist,
        pulse,
        articles,
        priorityTopics: briefingPriorityTopics,
      }),
    [
      activeWeatherAlerts,
      articles,
      briefingPriorityTopics,
      localWeather,
      marketQuote,
      marketWatchlist,
      pulse,
      weatherConditions,
      weatherForecast,
      weatherStatus,
    ],
  );

  useEffect(() => {
    if (!ready || articles.length === 0) return;
    const persistCheckpoint = () => {
      saveVisitCheckpoint(
        createVisitCheckpoint({
          articles,
          pulse,
          marketWatchlist,
        }),
      );
    };
    window.addEventListener("pagehide", persistCheckpoint);
    return () => {
      window.removeEventListener("pagehide", persistCheckpoint);
    };
  }, [articles, marketWatchlist, pulse, ready]);

  useEffect(() => {
    if (!dailyBriefingOpen) return;
    const controller = new AbortController();
    void loadSituationRadarFeed(
      preferences.weatherLocation?.latitude ?? null,
      preferences.weatherLocation?.longitude ?? null,
      controller.signal,
    ).then((radar) => {
      if (!controller.signal.aborted) {
        setSituationRadar(radar);
      }
    });
    return () => controller.abort();
  }, [
    dailyBriefingOpen,
    preferences.weatherLocation?.latitude,
    preferences.weatherLocation?.longitude,
  ]);

  const runSaveOfflineBriefingPack = useCallback(async (targetBriefing: DailyBriefingData, language?: string) => {
    offlinePackAbortRef.current?.abort();
    const abort = new AbortController();
    offlinePackAbortRef.current = abort;
    setOfflineBriefingDownload({ busy: true, progress: 5, stage: "Preparing offline pack...", error: null });
    try {
      const meta = await saveOfflineBriefingPack({
        briefing: targetBriefing,
        language,
        signal: abort.signal,
        onProgress: (progress, stage) => {
          if (!abort.signal.aborted) {
            setOfflineBriefingDownload({ busy: true, progress, stage, error: null });
          }
        },
      });
      if (!abort.signal.aborted) {
        setOfflineBriefingMeta(meta);
        setOfflineBriefingDownload({ busy: false, progress: 100, stage: "Offline pack ready", error: null });
      }
      return meta;
    } catch (err) {
      if (!abort.signal.aborted) {
        setOfflineBriefingDownload({
          busy: false,
          progress: 0,
          stage: "",
          error: err instanceof Error ? err.message : "Could not save offline briefing pack.",
        });
      }
      return null;
    }
  }, []);

  const handleClearOfflinePack = useCallback(async () => {
    offlinePackAbortRef.current?.abort();
    offlinePackAbortRef.current = null;
    await clearOfflineBriefingPack();
    setOfflineBriefingMeta(null);
    setOfflineBriefingDownload({ busy: false, progress: 0, stage: "", error: null });
  }, []);

  const triggerWakeUpBriefing = useCallback(async (
    targetBriefing: DailyBriefingData,
    shouldPrewarm: boolean,
    shouldNotify: boolean,
  ) => {
    if (shouldPrewarm && typeof navigator !== "undefined" && navigator.onLine) {
      await runSaveOfflineBriefingPack(targetBriefing);
    }
    setWakeUpBannerReady(true);
    if (shouldNotify) {
      await dispatchWakeUpBriefingNotification(targetBriefing);
    }
  }, [runSaveOfflineBriefingPack]);

  // Open Daily Briefing or a specific Executive Suite directly from deep-link query params (?briefing=1, ?suite=..., ?focus=...)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const hasBriefing = url.searchParams.get("briefing") === "1";
    const hasAutoPlay = url.searchParams.get("autoPlayBriefing") === "1";
    const hasCarMode = url.searchParams.get("carMode") === "1";
    const requestedSuite = url.searchParams.get("suite")?.trim() || "";
    const requestedFocus = url.searchParams.get("focus")?.trim() || "";

    if (hasBriefing || hasAutoPlay || hasCarMode || requestedSuite) {
      if (hasBriefing) url.searchParams.delete("briefing");
      if (hasAutoPlay) url.searchParams.delete("autoPlayBriefing");
      if (hasCarMode) url.searchParams.delete("carMode");
      if (requestedSuite) url.searchParams.delete("suite");
      if (requestedFocus || url.searchParams.has("focus")) url.searchParams.delete("focus");
      window.history.replaceState(window.history.state, "", url);

      if (hasBriefing || hasAutoPlay || hasCarMode) {
        if (hasCarMode) setDailyBriefingCarMode(true);
        if (hasAutoPlay) setDailyBriefingAutoPlay(true);
        setDailyBriefingOpen(true);
      }
      if (requestedSuite) {
        openSuiteById(requestedSuite, requestedFocus);
      }
    }
  }, [openSuiteById]);

  // Listen for background service worker alarm snooze events
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const handleServiceWorkerMessage = (event: MessageEvent) => {
      if (event.data?.type === "signal:briefing-snooze") {
        const mins = Number(event.data.minutes) || 10;
        window.setTimeout(() => {
          setDailyBriefingAutoPlay(true);
          setDailyBriefingOpen(true);
        }, mins * 60 * 1000);
      }
    };
    navigator.serviceWorker.addEventListener("message", handleServiceWorkerMessage);
    return () => {
      navigator.serviceWorker.removeEventListener("message", handleServiceWorkerMessage);
    };
  }, []);

  // Background Wake-up Briefing Scheduler
  useEffect(() => {
    if (!ready || !briefingSchedule.enabled) return;
    const checkSchedule = () => {
      const now = new Date();
      if (!shouldTriggerScheduledBriefing(briefingSchedule, now)) return;
      const marked = markScheduledBriefingTriggered(briefingSchedule, now);
      setBriefingSchedule(marked);
      const scheduledBriefing = buildDailyBriefing({
        weather: weatherStatus === "ready" ? localWeather : null,
        forecast: weatherForecast,
        alerts: activeWeatherAlerts,
        conditions: weatherConditions,
        marketQuote,
        marketWatchlist,
        pulse,
        articles,
        priorityTopics: briefingPriorityTopics,
        userTime: now,
        maxLeadStories: 4,
      });
      void triggerWakeUpBriefing(
        scheduledBriefing,
        briefingSchedule.prewarmOfflinePack,
        briefingSchedule.notify,
      );
    };
    const initialDelay = window.setTimeout(checkSchedule, articles.length > 0 ? 800 : 4000);
    const interval = window.setInterval(checkSchedule, 20_000);
    return () => {
      window.clearTimeout(initialDelay);
      window.clearInterval(interval);
    };
  }, [
    activeWeatherAlerts,
    articles,
    briefingPriorityTopics,
    briefingSchedule,
    localWeather,
    marketQuote,
    marketWatchlist,
    pulse,
    ready,
    triggerWakeUpBriefing,
    weatherConditions,
    weatherForecast,
    weatherStatus,
  ]);

  // Automatic Offline Commute Briefing Pack Prewarmer
  useEffect(() => {
    if (!ready || !autoOfflineBriefing || articles.length === 0 || offlineBriefingDownload.busy) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    const now = new Date();
    const candidate = buildDailyBriefing({
      weather: weatherStatus === "ready" ? localWeather : null,
      forecast: weatherForecast,
      alerts: activeWeatherAlerts,
      conditions: weatherConditions,
      marketQuote,
      marketWatchlist,
      pulse,
      articles,
      priorityTopics: briefingPriorityTopics,
      userTime: now,
      maxLeadStories: 4,
    });
    const lang = typeof navigator !== "undefined" && navigator.language.startsWith("en") ? navigator.language : "en-NZ";
    const packId = computeBriefingPackId(candidate, lang);
    const editionKey = `${formatLocalDateKey(now)}:${candidate.edition}`;
    if (offlineBriefingMeta?.id === packId || autoPackedSignatureRef.current === editionKey) return;
    const timer = window.setTimeout(() => {
      autoPackedSignatureRef.current = editionKey;
      void runSaveOfflineBriefingPack(candidate);
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [
    activeWeatherAlerts,
    articles,
    autoOfflineBriefing,
    briefingPriorityTopics,
    localWeather,
    marketQuote,
    marketWatchlist,
    offlineBriefingDownload.busy,
    offlineBriefingMeta?.id,
    pulse,
    ready,
    runSaveOfflineBriefingPack,
    weatherConditions,
    weatherForecast,
    weatherStatus,
  ]);

  const trendTrafficRange = useMemo(() => {
    const values = trendingTerms.map((term) => trendTrafficValue(term.traffic)).filter((value) => value > 0);
    return {
      minimum: values.length > 0 ? Math.min(...values) : 0,
      maximum: values.length > 0 ? Math.max(...values) : 0,
    };
  }, [trendingTerms]);

  const displayedTrendingTerms = useMemo(
    () => trendsView === "bubbles"
      ? [...trendingTerms].sort((left, right) => trendTrafficValue(right.traffic) - trendTrafficValue(left.traffic))
      : trendingTerms,
    [trendingTerms, trendsView],
  );

  const topicRefreshByKey = useMemo(
    () => new Map(topicRefreshStates.map((state) => [state.topic.toLowerCase(), state])),
    [topicRefreshStates],
  );

  useEffect(() => {
    let cancelled = false;

    async function hydratePreferences() {
      const local = readStoredPreferences(STORAGE_KEY);
      if (!preferencesStore) {
        if (!cancelled) {
          setPreferences(local.preferences);
          lastSavedPreferences.current = JSON.stringify(local.preferences);
          setReady(true);
        }
        return;
      }

      const pending = readStoredPreferences(PENDING_STORAGE_KEY);
      try {
        const remote = await preferencesStore.load();
        let next = normalizePreferences(remote.preferences);
        if (pending.exists) {
          next = normalizePreferences(await preferencesStore.save(pending.preferences));
        } else if (!remote.exists && local.exists) {
          next = normalizePreferences(await preferencesStore.save(local.preferences));
        } else if (!remote.exists) {
          next = normalizePreferences(await preferencesStore.save(DEFAULTS));
        }
        if (cancelled) return;
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(PENDING_STORAGE_KEY);
        setPreferences(next);
        const bp = next.briefingPreferences;
        const serverHasCustomBriefing = Boolean(
          bp &&
          (bp.priorityTopics.length > 0 ||
            bp.language !== "en" ||
            bp.scheduleEnabled ||
            bp.deliverEmail ||
            bp.autoContinueStories ||
            bp.scheduleTime !== "07:00"),
        );
        if (bp && serverHasCustomBriefing) {
          const syncedTopics = savePriorityTopics(bp.priorityTopics);
          setBriefingPriorityTopics(syncedTopics);
          const syncedLang = saveBriefingLanguage(bp.language);
          setBriefingLanguage(syncedLang);
          const syncedSched = updateBriefingSchedule(loadBriefingSchedule(), {
            enabled: bp.scheduleEnabled,
            time: bp.scheduleTime,
            notify: bp.notifyPush,
            deliverEmail: bp.deliverEmail,
            prewarmOfflinePack: bp.prewarmOfflinePack,
            autoContinueStories: bp.autoContinueStories,
          });
          setBriefingSchedule(syncedSched);
        }
        lastSavedPreferences.current = JSON.stringify(next);
        setStorageStatus("saved");
      } catch {
        if (cancelled) return;
        const fallback = pending.exists ? pending.preferences : local.preferences;
        setPreferences(fallback);
        lastSavedPreferences.current = JSON.stringify(fallback);
        setStorageStatus("error");
      } finally {
        if (!cancelled) setReady(true);
      }
    }

    void hydratePreferences();
    return () => { cancelled = true; };
  }, [preferencesStore]);

  useEffect(() => {
    latestPreferences.current = preferences;
  }, [preferences]);

  const loadHistoryPage = useCallback(async (
    view: "history" | "bookmarks",
    search: string,
    offset = 0,
    topic = ALL_TOPICS,
    provider = ALL_PROVIDERS,
  ) => {
    if (!articleStore) return;
    const runId = ++historyRequestSequence.current;
    setHistoryLoading(true);
    setHistoryError("");
    if (offset === 0) setHistoryArticles([]);
    try {
      const page = await articleStore.load({
        offset,
        limit: HISTORY_PAGE_SIZE,
        search,
        bookmarksOnly: view === "bookmarks",
        topic: topic === ALL_TOPICS ? undefined : topic,
        provider: provider === ALL_PROVIDERS ? undefined : provider,
      });
      if (runId !== historyRequestSequence.current) return;
      setHistoryArticles((current) => {
        if (offset === 0) return page.articles;
        const existing = new Set(current.map((article) => article.url));
        return [...current, ...page.articles.filter((article) => !existing.has(article.url))];
      });
      setHistoryTotal(page.historyTotal);
      setBookmarkTotal(page.bookmarkTotal);
      setHistoryMatchingTotal(page.matchingTotal);
      setHistoryFilterTotal(page.filterTotal);
      setHistoryTopicFacets(page.topicFacets);
      setHistoryProviderFacets(page.providerFacets);
      setHistoryHasMore(page.hasMore);
    } catch (caught) {
      if (runId === historyRequestSequence.current) {
        setHistoryError(caught instanceof Error ? caught.message : "Could not load article history.");
      }
    } finally {
      if (runId === historyRequestSequence.current) setHistoryLoading(false);
    }
  }, [articleStore]);

  useEffect(() => {
    if (!articleStore) return;
    void loadHistoryPage("history", "", 0);
  }, [articleStore, loadHistoryPage]);

  useEffect(() => {
    setControlsExpanded(localStorage.getItem(CONTROLS_STORAGE_KEY) === "true");
    setControlsHidden(localStorage.getItem(CONTROLS_HIDDEN_STORAGE_KEY) === "true");

  }, []);

  useEffect(() => {
    try {
      setFloatingNavigationSide(localStorage.getItem(FLOATING_NAVIGATION_SIDE_KEY) === "right" ? "right" : "left");
    } catch {
      // The controls still work when browser storage is unavailable.
    }
  }, []);

  function switchFloatingNavigationSide() {
    const next = floatingNavigationSide === "left" ? "right" : "left";
    setFloatingNavigationSide(next);
    try {
      localStorage.setItem(FLOATING_NAVIGATION_SIDE_KEY, next);
    } catch {
      // Keep the chosen side for this session even if it cannot be saved.
    }
  }

  useEffect(() => {
    if (!pushNotificationStore) return;
    if (
      !("serviceWorker" in navigator)
      || !("PushManager" in window)
      || !("Notification" in window)
    ) {
      setPushNotificationStatus("unsupported");
      return;
    }

    let cancelled = false;
    void navigator.serviceWorker.ready
      .then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => {
        if (cancelled) return;
        setPushNotificationStatus(
          Notification.permission === "denied"
            ? "denied"
            : subscription && Notification.permission === "granted"
              ? "on"
              : "off",
        );
      })
      .catch(() => {
        if (!cancelled) setPushNotificationStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [pushNotificationStore]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    const initialTheme: ColorTheme = saved === "light" || saved === "dark"
      ? saved
      : media.matches ? "dark" : "light";

    document.documentElement.dataset.theme = initialTheme;
    document.documentElement.style.colorScheme = initialTheme;
    setTheme(initialTheme);

    const followSystemTheme = (event: MediaQueryListEvent) => {
      const currentSaved = localStorage.getItem(THEME_STORAGE_KEY);
      if (currentSaved === "light" || currentSaved === "dark") return;
      const nextTheme: ColorTheme = event.matches ? "dark" : "light";
      document.documentElement.dataset.theme = nextTheme;
      document.documentElement.style.colorScheme = nextTheme;
      setTheme(nextTheme);
    };
    media.addEventListener("change", followSystemTheme);
    return () => media.removeEventListener("change", followSystemTheme);
  }, []);

  useEffect(() => {
    const navigatorWithStandalone = navigator as Navigator & { standalone?: boolean };
    const runningStandalone = window.matchMedia("(display-mode: standalone)").matches
      || navigatorWithStandalone.standalone === true;
    const initializeFrame = window.requestAnimationFrame(() => {
      setAppInstalled(runningStandalone);
      setIosInstall(
        /iphone|ipad|ipod/i.test(navigator.userAgent)
        || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1),
      );
    });

    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/service-worker.js").catch(() => {
        // Installation remains available through the browser even if registration
        // is temporarily blocked by a local browser policy.
      });
    }

    const captureInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const confirmInstallation = () => {
      setInstallPrompt(null);
      setInstallHelpOpen(false);
      setAppInstalled(true);
      setNotice("Signal is installed and ready to open from your device.");
    };

    window.addEventListener("beforeinstallprompt", captureInstallPrompt);
    window.addEventListener("appinstalled", confirmInstallation);
    return () => {
      window.cancelAnimationFrame(initializeFrame);
      window.removeEventListener("beforeinstallprompt", captureInstallPrompt);
      window.removeEventListener("appinstalled", confirmInstallation);
    };
  }, []);

  useEffect(() => {
    if (!ready || loading || heroCompact) return;
    const timeout = window.setTimeout(() => setHeroCompact(true), 300);
    return () => window.clearTimeout(timeout);
  }, [ready, loading, heroCompact]);

  useEffect(() => {
    setCurrentTime(new Date());
    const clock = window.setInterval(() => {
      if (document.visibilityState === "visible") setCurrentTime(new Date());
    }, 5 * 60_000);
    return () => window.clearInterval(clock);
  }, []);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const request = new AbortController();

    setWeatherStatus("locating");
    setLocalWeather(null);
    setWeatherForecast([]);
    setWeatherAlerts([]);
    setWeatherConditions(null);
    setMinuteForecast(null);
    const fetchWeatherAlerts = async (lat: number, lon: number) => {
      try {
        const res = await fetch(`/api/weather/alerts?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}`, {
          credentials: "same-origin",
          cache: "no-store",
          signal: request.signal,
        });
        if (!res.ok) return;
        const alertData = (await res.json()) as { available?: boolean; alerts?: ClientWeatherAlert[] };
        if (!cancelled && alertData?.alerts && Array.isArray(alertData.alerts)) {
          setWeatherAlerts(alertData.alerts);
        }
      } catch {
        if (!cancelled) setWeatherAlerts([]);
      }
    };
    const fetchWeatherConditions = async (lat: number, lon: number) => {
      try {
        const res = await fetch(`/api/weather/conditions?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}`, {
          credentials: "same-origin",
          cache: "no-store",
          signal: request.signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as ClientWeatherConditions;
        if (!cancelled && data?.available) {
          setWeatherConditions(data);
        }
      } catch {
        if (!cancelled) setWeatherConditions(null);
      }
    };
    const fetchMinuteForecast = async (lat: number, lon: number) => {
      try {
        const res = await fetch(`/api/weather/minute-forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}`, {
          credentials: "same-origin",
          cache: "no-store",
          signal: request.signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as ClientMinuteForecast;
        if (!cancelled) {
          setMinuteForecast(data?.available ? data : null);
        }
      } catch {
        if (!cancelled) setMinuteForecast(null);
      }
    };
    const fetchWeather = async (latitude: number, longitude: number, locationName: string) => {
      try {
        const nameRequest = locationName ? Promise.resolve(locationName)
          : resolveWeatherLocationName(latitude, longitude, { signal: request.signal });
        const params = new URLSearchParams({
          latitude: latitude.toFixed(4),
          longitude: longitude.toFixed(4),
          current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day",
          daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max",
          temperature_unit: "celsius",
          wind_speed_unit: "kmh",
          timezone: "auto",
          forecast_days: "7",
        });
        const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params.toString()}`, {
          cache: "no-store", signal: request.signal,
        });
        if (!response.ok) throw new Error("Weather unavailable");
        const data = (await response.json()) as OpenMeteoResponse;
        const current = data.current;
        if (
          !current
          || typeof current.temperature_2m !== "number"
          || typeof current.apparent_temperature !== "number"
          || typeof current.relative_humidity_2m !== "number"
          || typeof current.weather_code !== "number"
          || typeof current.wind_speed_10m !== "number"
        ) {
          throw new Error("Weather unavailable");
        }
        const resolvedLocationName = await nameRequest;
        if (!cancelled) setWeatherCoords({ latitude, longitude });
        void fetchWeatherAlerts(latitude, longitude);
        void fetchWeatherConditions(latitude, longitude);
        void fetchMinuteForecast(latitude, longitude);
        if (cancelled) return;
        const daily = data.daily;
        const forecast = (daily?.time ?? []).slice(0, 7).flatMap((date, index) => {
          const weatherCode = daily?.weather_code?.[index];
          const temperatureMax = daily?.temperature_2m_max?.[index];
          const temperatureMin = daily?.temperature_2m_min?.[index];
          if (
            typeof weatherCode !== "number"
            || typeof temperatureMax !== "number"
            || typeof temperatureMin !== "number"
          ) return [];
          return [{
            date,
            weatherCode,
            temperatureMax,
            temperatureMin,
            precipitationProbability: daily?.precipitation_probability_max?.[index] ?? 0,
            windSpeed: daily?.wind_speed_10m_max?.[index] ?? 0,
          }];
        });
        setLocalWeather({
          observedAt: typeof current.time === "string" ? current.time : "",
          temperature: current.temperature_2m,
          apparentTemperature: current.apparent_temperature,
          humidity: current.relative_humidity_2m,
          weatherCode: current.weather_code,
          windSpeed: current.wind_speed_10m,
          isDay: current.is_day !== 0,
          timezone: data.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
          locationName: resolvedLocationName || "Current location",
        });
        setWeatherForecast(forecast);
        setWeatherStatus("ready");
      } catch {
        if (!cancelled) {
          setWeatherForecast([]);
          setWeatherAlerts([]);
          setWeatherConditions(null);
          setMinuteForecast(null);
          setWeatherStatus("error");
        }
      }
    };
    const stopRefresh = startWeatherLocationRefresh({
      location: preferences.weatherLocation,
      geolocation: navigator.geolocation,
      load: fetchWeather,
      failed: setWeatherStatus,
      visible: () => document.visibilityState === "visible",
      interval: (callback, milliseconds) => window.setInterval(callback, milliseconds),
      clearInterval: id => window.clearInterval(id),
    });
    return () => {
      cancelled = true;
      request.abort();
      stopRefresh();
    };
  }, [
    preferences.weatherLocation?.latitude,
    preferences.weatherLocation?.longitude,
    preferences.weatherLocation?.name,
    ready,
    weatherRetryKey,
  ]);

  useEffect(() => {
    if (!forecastOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setForecastOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [forecastOpen]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    if (!ready || selectedTopic === ALL_TOPICS) {
      setMarketQuote(null);
      setMarketNotice(null);
      return;
    }

    let loading = false;
    const loadMarketQuote = async () => {
      if (loading) return;
      loading = true;
      try {
        const params = new URLSearchParams({ topic: selectedTopic, sparkline: "true" });
        if (selectedTickerOverride) params.set("symbol", selectedTickerOverride);
        const response = await fetch(`/api/market?${params.toString()}`, {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) {
          if (!cancelled) {
            setMarketQuote(null);
            setMarketNotice(null);
          }
          return;
        }
        const data = await response.json() as {
          matched: boolean;
          quote?: MarketQuote;
          topic?: string;
          status?: string;
          message?: string;
        };
        if (!cancelled) {
          setMarketQuote(data.matched && data.quote ? data.quote : null);
          setMarketNotice(
            !data.matched && data.status === "not-found" && data.message
              ? { topic: data.topic || selectedTopic, status: "not-found", message: data.message }
              : null,
          );
        }
      } catch {
        if (!cancelled) {
          setMarketQuote(null);
          setMarketNotice(null);
        }
      } finally {
        loading = false;
      }
    };

    setMarketQuote(null);
    setMarketNotice(null);
    void loadMarketQuote();
    const refresh = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadMarketQuote();
    }, 5 * 60 * 1_000);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(refresh);
    };
  }, [ready, selectedTopic, selectedTickerOverride]);

  useEffect(() => {
    if (!ready) return;
    if (preferences.topics.length === 0) {
      setMarketWatchlist([]);
      return;
    }
    let controller = new AbortController();
    const refreshWatchlist = () => {
      controller.abort();
      controller = new AbortController();
      const signal = controller.signal;
      void loadMarketWatchlist(preferences.topics, preferences.tickerOverrides, signal, fetch, 5)
        .then((res) => {
          if (!signal.aborted) {
            setMarketWatchlist(res.quotes);
          }
        })
        .catch(() => {});
      void loadMarketPortfolio(signal, fetch)
        .then((res) => {
          if (!signal.aborted) {
            setPortfolioAlerts(res.items);
          }
        })
        .catch(() => {});
    };
    refreshWatchlist();
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") refreshWatchlist();
    }, 5 * 60 * 1_000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [ready, preferences.topics, preferences.tickerOverrides]);

  useEffect(() => {
    setTickerEditorOpen(false);
    setTickerValidationMessage("");
  }, [selectedTopic]);

  const loadNews = useCallback(async (
    next: NewsPreferences,
    options: { quiet?: boolean; emailSummary?: boolean; forceRefresh?: boolean; topic?: string } = {},
  ) => {
    const runId = ++requestSequence.current;
    if (!options.quiet) setLoading(true);
    setError("");
    setNotice("");

    if (refreshStore) {
      try {
        const briefing = options.forceRefresh
          ? await refreshStore.refresh()
          : await refreshStore.load(options.topic);
        if (runId !== requestSequence.current) return;
        const snapshotUnchanged = !options.topic
          && !options.forceRefresh
          && areArticlesSnapshotEqual(latestArticlesRef.current, briefing.articles)
          && areTopicStatesEqual(latestTopicStatesRef.current, briefing.topics)
          && latestTotalsRef.current.historyTotal === briefing.historyTotal
          && latestTotalsRef.current.bookmarkTotal === briefing.bookmarkTotal;
        if (!snapshotUnchanged) {
          setArticles((current) => options.topic
            ? mergeTopicBriefingArticles(current, briefing.articles, options.topic)
            : briefing.articles);
          setTopicRefreshStates(briefing.topics);
          setFetchedAt(briefing.refreshedAt ?? "");
          setHistoryTotal(briefing.historyTotal);
          setBookmarkTotal(briefing.bookmarkTotal);
        }
        if (options.forceRefresh) {
          const partialCount = briefing.topics.filter((state) => state.lastError).length;
          setNotice(partialCount > 0
            ? `Topics refreshed. ${partialCount} ${partialCount === 1 ? "topic has" : "topics have"} a partial source error.`
            : "All topics refreshed and their individual schedules were reset.");
        }
      } catch (caught) {
        if (runId === requestSequence.current) {
          setError(caught instanceof Error ? caught.message : "The briefing could not be refreshed.");
        }
      } finally {
        if (runId === requestSequence.current) setLoading(false);
      }
      return;
    }

    const requests = buildNewsRequests(next.topics, next.sources);

    if (next.topics.length === 0 || requests.length === 0) {
      setArticles([]);
      setFetchedAt("");
      setLoading(false);
      return;
    }

    try {
      const results = await Promise.allSettled(requests.map((request) => fetchNewsRequest(request, next.limit)));

      if (runId !== requestSequence.current) return;
      const successful = results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
      if (successful.length === 0) throw new Error("The selected news sources could not be reached.");

      const sorted = mergeNewsFeeds(successful);
      const included = new Set<string>();
      next.topics.forEach((topic) => {
        selectBalancedArticles(
          sorted.filter((article) => article.topics.includes(topic)),
          next.limit,
        ).forEach((article) => included.add(articleKey(article)));
      });
      const refreshedArticles = sorted.filter((article) => included.has(articleKey(article)));
      const refreshedAt = successful.map((feed) => feed.fetchedAt).sort((left, right) => right.localeCompare(left))[0] ?? "";
      setArticles(refreshedArticles);
      setFetchedAt(refreshedAt);

      let historyNotice = "";
      if (articleStore) {
        try {
          const historyPage = await articleStore.sync(refreshedArticles);
          const bookmarkedUrls = new Set(historyPage.bookmarkedUrls);
          const readUrls = new Set(historyPage.readUrls);
          const syncedQuotesByUrl = new Map(
            historyPage.articles
              .filter((item) => Array.isArray(item.marketQuotes) && item.marketQuotes.length > 0)
              .map((item) => [item.url, item.marketQuotes!]),
          );
          setHistoryTotal(historyPage.historyTotal);
          setBookmarkTotal(historyPage.bookmarkTotal);
          setArticles(refreshedArticles.map((article) => ({
            ...article,
            isBookmarked: bookmarkedUrls.has(article.url),
            isRead: readUrls.has(article.url),
            marketQuotes: syncedQuotesByUrl.get(article.url) ?? article.marketQuotes,
          })));
        } catch {
          historyNotice = "Stories refreshed, but article history could not be saved.";
        }
      }

      const sourceOutcomes = new Map<string, { label: string; successes: number; articles: number }>();
      requests.forEach((request, index) => {
        const current = sourceOutcomes.get(request.sourceKey) ?? {
          label: request.sourceLabel,
          successes: 0,
          articles: 0,
        };
        const result = results[index];
        if (result.status === "fulfilled") {
          current.successes += 1;
          current.articles += result.value.articles.length;
        }
        sourceOutcomes.set(request.sourceKey, current);
      });
      const failedSources = Array.from(sourceOutcomes.values())
        .filter((source) => source.successes === 0)
        .map((source) => source.label);
      const emptySources = Array.from(sourceOutcomes.values())
        .filter((source) => source.successes > 0 && source.articles === 0)
        .map((source) => source.label);
      const notices = [
        failedSources.length > 0 ? `Could not refresh ${summarizeSources(failedSources)}.` : "",
        emptySources.length > 0 ? `No followed-topic matches from ${summarizeSources(emptySources)}.` : "",
        historyNotice,
      ].filter(Boolean);
      if (options.emailSummary && next.emailSummaryEnabled && summarySender) {
        try {
          notices.push(await summarySender({ refreshedAt, topics: next.topics, articles: refreshedArticles }));
        } catch (caught) {
          notices.push(caught instanceof Error
            ? caught.message
            : "The briefing refreshed, but its email summary could not be delivered.");
        }
      }
      if (runId === requestSequence.current && notices.length > 0) setNotice(notices.join(" "));
    } catch (caught) {
      if (runId === requestSequence.current) {
        setError(caught instanceof Error ? caught.message : "The news sources could not be reached.");
      }
    } finally {
      if (runId === requestSequence.current) setLoading(false);
    }
  }, [articleStore, refreshStore, summarySender]);

  const loadTrendingTerms = useCallback(async () => {
    setTrendsLoading(true);
    setTrendsError("");
    try {
      const query = new URLSearchParams({
        regions: preferences.trendRegions.join(","),
        count: String(preferences.trendsPerRegion),
      });
      const response = await fetch(`/api/trends?${query}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      const data = await response.json().catch(() => ({})) as GoogleTrendsResponse;
      if (!response.ok) throw new Error(data.error || "Could not load Google Trends.");
      setTrendingTerms(data.terms);
      setTrendsFetchedAt(data.fetchedAt);
      if (Array.isArray(data.availableRegions) && data.availableRegions.length > 0) {
        setAvailableTrendRegions(data.availableRegions);
      }
    } catch (caught) {
      setTrendsError(caught instanceof Error ? caught.message : "Could not load Google Trends.");
    } finally {
      setTrendsLoading(false);
    }
  }, [preferences.trendRegions, preferences.trendsPerRegion]);

  useEffect(() => {
    if (!ready || !trendsOpen) return;
    const timeout = window.setTimeout(() => void loadTrendingTerms(), 300);
    return () => window.clearTimeout(timeout);
  }, [loadTrendingTerms, ready, trendsOpen]);

  useEffect(() => {
    if (!ready) return;
    const serialized = JSON.stringify(preferences);
    if (serialized === lastSavedPreferences.current) return;

    if (!preferencesStore) {
      localStorage.setItem(STORAGE_KEY, serialized);
      lastSavedPreferences.current = serialized;
      setStorageStatus("local");
      return;
    }

    // Keep an immediate browser backup until the ordered SQLite save completes.
    localStorage.setItem(PENDING_STORAGE_KEY, serialized);
    setStorageStatus("saving");
    const requested = preferences;
    const timeout = window.setTimeout(() => {
      saveQueue.current = saveQueue.current.then(async () => {
        try {
          const saved = normalizePreferences(await preferencesStore.save(requested));
          const savedSerialized = JSON.stringify(saved);
          lastSavedPreferences.current = savedSerialized;
          if (localStorage.getItem(PENDING_STORAGE_KEY) === serialized) {
            localStorage.removeItem(PENDING_STORAGE_KEY);
          }
          localStorage.removeItem(STORAGE_KEY);
          if (JSON.stringify(latestPreferences.current) === serialized) {
            if (savedSerialized !== serialized) setPreferences(saved);
            setStorageStatus("saved");
          }
        } catch {
          localStorage.setItem(PENDING_STORAGE_KEY, serialized);
          if (JSON.stringify(latestPreferences.current) === serialized) setStorageStatus("error");
        }
      });
    }, 400);
    return () => window.clearTimeout(timeout);
  }, [preferences, ready, preferencesStore]);

  const handleArticleImported = useCallback((result: ImportNewsLinkResponse) => {
    const imported = result.article;
    setArticles((current) => {
      const existingIndex = current.findIndex((item) => item.url === imported.url);
      if (existingIndex >= 0) {
        const existing = current[existingIndex];
        const updated: FollowedArticle = {
          ...existing,
          ...imported,
          topics: Array.from(new Set([...existing.topics, ...imported.topics])),
          providers: Array.from(new Set([...existing.providers, ...imported.providers])),
          isBookmarked: imported.isBookmarked ?? existing.isBookmarked,
          isRead: imported.isRead ?? existing.isRead,
        };
        const copy = [...current];
        copy[existingIndex] = updated;
        return copy;
      }
      return [imported, ...current];
    });
    setHistoryTotal(result.historyTotal);
    setBookmarkTotal(result.bookmarkTotal);

    let nextPrefs = latestPreferences.current;
    if (result.addedTopics.length > 0) {
      setPreferences((current) => {
        const currentLower = new Set(current.topics.map((t) => t.toLowerCase()));
        const additions = result.addedTopics.filter((t) => !currentLower.has(t.toLowerCase()));
        if (additions.length === 0) return current;
        const next = { ...current, topics: [...current.topics, ...additions] };
        if (JSON.stringify(current) === lastSavedPreferences.current) {
          lastSavedPreferences.current = JSON.stringify(next);
        }
        nextPrefs = next;
        return next;
      });
    }

    setNotice(`Added "${imported.title}" to ${imported.topics.join(", ")}.`);
    if (refreshStore) {
      void loadNews(nextPrefs, { quiet: true });
    }
  }, [loadNews, refreshStore]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const incoming = parseIncomingShareParams(window.location.search);
    if (incoming) {
      setPendingShareInput(incoming);
      setAddNewsLinkOpen(true);
      const cleaned = stripIncomingShareParams(window.location.href);
      if (cleaned !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
        window.history.replaceState(null, "", cleaned);
      }
    }
    const onExternalImport = (event: Event) => {
      const detail = (event as CustomEvent<{ url?: string; title?: string }>).detail;
      if (!detail?.url) return;
      setPendingShareInput({ input: detail.url, titleHint: detail.title ?? "" });
      setAddNewsLinkOpen(true);
    };
    window.addEventListener("signal:open-import-link", onExternalImport);
    return () => window.removeEventListener("signal:open-import-link", onExternalImport);
  }, []);

  useEffect(() => {
    if (user.isLocalPreview) return;
    let active = true;
    listMuteRules()
      .then((res) => {
        if (active && Array.isArray(res.rules)) setUserMuteRules(res.rules);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user.isLocalPreview]);

  useEffect(() => {
    if (!readerArticle || user.isLocalPreview) {
      setReaderHighlights([]);
      return;
    }
    let active = true;
    listHighlights({ articleUrl: readerArticle.url })
      .then((res) => {
        if (active && Array.isArray(res.highlights)) setReaderHighlights(res.highlights);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [readerArticle, user.isLocalPreview]);

  useEffect(() => {
    if (!ready) return;
    void loadNews(preferences);
  }, [preferences.topics, preferences.limit, preferences.sources, ready, loadNews]);

  useEffect(() => {
    if (!ready || preferences.topics.length === 0 || enabledSourceCount === 0) return;
    if (refreshStore) {
      const interval = window.setInterval(
        () => {
          if (document.visibilityState === "visible" && !foregroundHeadlinePlayback.current) {
            void loadNews(preferences, { quiet: true });
          }
        },
        30_000,
      );
      return () => window.clearInterval(interval);
    }
    if (preferences.refreshMinutes === 0) return;
    const interval = window.setInterval(
      () => { if (!foregroundHeadlinePlayback.current) void loadNews(preferences, { quiet: true, emailSummary: true }); },
      preferences.refreshMinutes * 60_000,
    );
    return () => window.clearInterval(interval);
  }, [preferences, ready, enabledSourceCount, loadNews, refreshStore]);

  useEffect(() => {
    if (!ready || !refreshStore) return;
    let lastSyncAt = 0;
    const syncCrossDeviceState = () => {
      if (document.visibilityState !== "visible" || foregroundHeadlinePlayback.current) return;
      const now = Date.now();
      if (now - lastSyncAt < 1_000) return;
      lastSyncAt = now;
      void loadNews(latestPreferences.current, { quiet: true });
    };

    window.addEventListener("focus", syncCrossDeviceState);
    document.addEventListener("visibilitychange", syncCrossDeviceState);
    return () => {
      window.removeEventListener("focus", syncCrossDeviceState);
      document.removeEventListener("visibilitychange", syncCrossDeviceState);
    };
  }, [loadNews, ready, refreshStore]);

  const activeDateRange = feedView === "latest" && selectedTopic !== ALL_TOPICS ? dateRange : null;
  const currentDateResult = dateSearchResult?.topic === selectedTopic && dateSearchResult.range === activeDateRange
    ? dateSearchResult
    : null;
  const dateSearchLoading = Boolean(activeDateRange && !currentDateResult);

  useEffect(() => {
    if (!activeDateRange) return;
    const controller = new AbortController();
    const { signal } = controller;
    const requests = buildNewsRequests([selectedTopic], preferences.sources);
    const scope = { topic: selectedTopic, range: activeDateRange };

    async function search() {
      const results = await Promise.allSettled(requests.map((request) =>
        fetchNewsRequest(request, preferences.limit, activeDateRange ?? undefined, signal),
      ));
      if (signal.aborted) return;
      const feeds = results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
      if (!feeds.length) {
        const firstFailure = results[0];
        setDateSearchResult({
          ...scope,
          articles: [],
          error: firstFailure?.status === "rejected" && firstFailure.reason instanceof Error
            ? firstFailure.reason.message
            : "Choose a news source to search.",
        });
        return;
      }

      let matches = selectBalancedArticles(mergeNewsFeeds(feeds), preferences.limit);
      const failedSources = requests.flatMap((request, index) =>
        results[index].status === "rejected" ? [request.sourceLabel] : [],
      );
      const notices = failedSources.length ? [`Could not search ${summarizeSources(failedSources)}.`] : [];
      if (articleStore && matches.length > 0) {
        try {
          const history = await articleStore.sync(matches);
          if (signal.aborted) return;
          const bookmarks = new Set(history.bookmarkedUrls);
          const read = new Set(history.readUrls);
          setHistoryTotal(history.historyTotal);
          setBookmarkTotal(history.bookmarkTotal);
          matches = matches.map((article) => ({
            ...article,
            isBookmarked: bookmarks.has(article.url),
            isRead: read.has(article.url),
          }));
        } catch {
          notices.push("Signal could not save these results to Article history.");
        }
      }
      if (!signal.aborted) setDateSearchResult({ ...scope, articles: matches, notice: notices.join(" ") });
    }

    void search();
    return () => controller.abort();
  }, [activeDateRange, articleStore, preferences.limit, preferences.sources, selectedTopic]);

  const viewedArticles = useMemo(
    () =>
      enrichArticlesWithMarketQuotes(
        activeDateRange ? currentDateResult?.articles ?? [] : feedView === "latest" ? articles : historyArticles,
        liveMarketQuotes,
      ),
    [activeDateRange, articles, currentDateResult, feedView, historyArticles, liveMarketQuotes],
  );

  const recentlyReadArticles = useMemo(
    () => historyArticles.filter((article) => article.isRead),
    [historyArticles],
  );

  const unreadHeadlineQueue = useMemo(
    () => createUnreadHeadlineQueue(articles, recentlyReadArticles),
    [articles, recentlyReadArticles],
  );
  const unreadArticles = unreadHeadlineQueue.articles;

  const randomHeadlinePool = useMemo(
    () => createRandomHeadlineQueue(articles, undefined, recentlyReadArticles),
    [articles, recentlyReadArticles],
  );
  const randomArticles = randomHeadlinePool.articles;

  useEffect(() => {
    // The player saves reads immediately, but the hidden feed need not rebuild
    // on every title. Apply its display updates once the dashboard is visible.
    if (!headlineQueue || headlinesMinimized || readerArticle || watchHandoffId)
      flushHeadlineReads.current();
  }, [headlineQueue, headlinesMinimized, readerArticle, watchHandoffId]);

  const closeHeadlinePlayer = useCallback(() => {
    setHeadlineQueue(null);
    setHeadlinesMinimized(false);
    setHeadlineQueueRandomized(false);
    if (headlineFullscreenRequested.current && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    headlineFullscreenRequested.current = false;
  }, []);

  usePlayerBackNavigation([
    ...(headlineQueue && !headlinesMinimized ? ["headlines" as const] : []),
    ...(readerArticle && !readerMinimized ? ["reader" as const] : []),
  ], (remaining) => {
    if (!remaining.includes("reader") && readerArticle && !readerMinimized) closeArticleReader();
    if (!remaining.includes("headlines") && headlineQueue && !headlinesMinimized) closeHeadlinePlayer();
  });

  function startHeadlinePlayback() {
    if (readerArticle) closeArticleReader();
    setHeadlinesMinimized(false);
    if (headlineQueue) return;
    if (unreadArticles.length === 0) return;
    weatherAudio.stop();
    // Snapshot the queue so refreshes and read-status updates cannot skip titles.
    headlineDuplicates.current = unreadHeadlineQueue.duplicates;
    setHeadlineQueueRandomized(false);
    setHeadlineQueue([...unreadArticles]);
    if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) && !document.fullscreenElement && document.documentElement.requestFullscreen) {
      headlineFullscreenRequested.current = true;
      void document.documentElement.requestFullscreen().then(() => {
        if (!headlineFullscreenRequested.current && document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        }
      }).catch(() => {
        // The player still fills the viewport when native full screen is unavailable.
        headlineFullscreenRequested.current = false;
      });
    }
  }

  function startRandomHeadlinePlayback() {
    if (readerArticle) closeArticleReader();
    setHeadlinesMinimized(false);
    const queue = createRandomHeadlineQueue(
      articles,
      undefined,
      typeof recentlyReadArticles !== "undefined" ? recentlyReadArticles : [],
    );
    if (queue.articles.length === 0) return;
    weatherAudio.stop();
    headlineDuplicates.current = queue.duplicates;
    setHeadlineQueueRandomized(true);
    setHeadlineQueue(queue.articles);
    if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) && !document.fullscreenElement && document.documentElement.requestFullscreen) {
      headlineFullscreenRequested.current = true;
      void document.documentElement.requestFullscreen().then(() => {
        if (!headlineFullscreenRequested.current && document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        }
      }).catch(() => {
        headlineFullscreenRequested.current = false;
      });
    }
  }

  const topicFilteredArticles = useMemo(
    () => selectedTopic === ALL_TOPICS
      ? viewedArticles
      : viewedArticles.filter((article) => article.topics.includes(selectedTopic)),
    [selectedTopic, viewedArticles],
  );

  const filteredArticles = useMemo(
    () => selectedProvider === ALL_PROVIDERS
      ? topicFilteredArticles
      : topicFilteredArticles.filter((article) => article.providers.includes(selectedProvider)),
    [topicFilteredArticles, selectedProvider],
  );

  const handleMuteStory = useCallback((article: FollowedArticle) => {
    setMuteTargetArticle({
      title: article.title,
      summary: article.summary,
      source: article.source,
      url: article.url,
      topics: article.topics,
    });
    setMuteRulesOpen(true);
  }, []);

  const handleSaveToCollection = useCallback((article: FollowedArticle) => {
    setStagedCollectionStory({
      url: article.url,
      title: article.title,
      source: article.source,
      summary: article.summary,
      imageUrl: article.imageUrl,
    });
    setCollectionsOpen(true);
  }, []);

  const noiseFilteredArticles = useMemo(
    () =>
      filteredArticles.filter(
        (article) =>
          !isArticleMuted(article, keywordRules) &&
          !isArticleMutedByRules(article, userMuteRules) &&
          (selectedTopic === ALL_TOPICS ||
            filterArticleTopicsByMuteRules(article, userMuteRules).some(
              (t) => normalizeTopicKey(t) === normalizeTopicKey(selectedTopic),
            )),
      ),
    [filteredArticles, keywordRules, userMuteRules, selectedTopic],
  );

  const clusteredFeedItems = useMemo(
    () => clusterArticles(noiseFilteredArticles),
    [noiseFilteredArticles],
  );

  useEffect(() => {
    setVisibleFeedCount(FEED_BATCH_SIZE);
  }, [selectedTopic, selectedProvider, feedView, historySearch, activeDateRange]);

  const visibleFeedItems = useMemo(
    () => clusteredFeedItems.slice(0, visibleFeedCount),
    [clusteredFeedItems, visibleFeedCount],
  );

  const hasMoreFeedItems = visibleFeedItems.length < clusteredFeedItems.length;

  useEffect(() => {
    if (!hasMoreFeedItems || typeof IntersectionObserver === "undefined") return;
    const sentinel = feedSentinelElement.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleFeedCount((count) => Math.min(clusteredFeedItems.length, count + FEED_BATCH_SIZE));
        }
      },
      { rootMargin: "900px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreFeedItems, clusteredFeedItems.length]);

  const stagedUrlSet = useMemo(
    () => new Set(stagedDossierArticles.map((article) => article.url)),
    [stagedDossierArticles],
  );

  const watchMatchUrlSet = useMemo(() => {
    const matched = new Set<string>();
    for (const { article } of visibleFeedItems) {
      if (isArticleWatchMatch(article, keywordRules)) {
        matched.add(article.url);
      }
    }
    return matched;
  }, [visibleFeedItems, keywordRules]);

  const storyActionsRef = useRef<{
    openArticleReader: (article: FollowedArticle, trigger: HTMLElement, listen?: boolean) => void;
    openStoryShare: (article: FollowedArticle, trigger: HTMLButtonElement) => Promise<void>;
    toggleBookmark: (article: FollowedArticle) => Promise<boolean>;
    onOpenDiscussion?: (article: FollowedArticle) => void;
    openSecondaryTimeZoneEditor: () => void;
  }>({
    openArticleReader: () => {},
    openStoryShare: async () => {},
    toggleBookmark: async () => false,
    onOpenDiscussion,
    openSecondaryTimeZoneEditor: () => {},
  });

  const handleOpenStoryReader = useCallback((article: FollowedArticle, trigger: HTMLElement, listen: boolean) => {
    storyActionsRef.current.openArticleReader(article, trigger, listen);
  }, []);
  const handleInterrogateStory = useCallback((article: FollowedArticle) => {
    setInterrogateArticle(article);
  }, []);
  const handleOpenAudiogram = useCallback((article: FollowedArticle) => {
    setAudiogramTarget({
      title: article.title,
      excerpt: article.summary,
      source: article.source,
      url: article.url,
    });
  }, []);
  const handleToggleDossier = useCallback((article: FollowedArticle) => {
    setStagedDossierArticles((prev) => {
      const exists = prev.some((a) => a.url === article.url);
      return exists ? prev.filter((a) => a.url !== article.url) : [...prev, article];
    });
  }, []);
  const handleOpenStoryDiscussion = useCallback((article: FollowedArticle) => {
    storyActionsRef.current.onOpenDiscussion?.(article);
  }, []);
  const handleOpenStoryShare = useCallback((article: FollowedArticle, trigger: HTMLButtonElement) => {
    void storyActionsRef.current.openStoryShare(article, trigger);
  }, []);
  const handleCompareCluster = useCallback((cluster: StoryCluster) => {
    setActiveCompareCluster(cluster);
  }, []);
  const handleToggleStoryBookmark = useCallback((article: FollowedArticle) => {
    void storyActionsRef.current.toggleBookmark(article);
  }, []);
  const handleEditSecondaryTimeZone = useCallback(() => {
    storyActionsRef.current.openSecondaryTimeZoneEditor();
  }, []);
  const handleOpenStockGraph = useCallback(
    (options: { symbol?: string; topic?: string; highlightUrl?: string }) => {
      setStockGraphModal({
        open: true,
        symbol: options.symbol,
        topic: options.topic,
        highlightUrl: options.highlightUrl,
      });
    },
    [],
  );

  const topicCounts = useMemo(
    () => feedView === "latest"
      ? Object.fromEntries(
        preferences.topics.map((topic) => [topic, viewedArticles.filter((article) => article.topics.includes(topic)).length]),
      )
      : Object.fromEntries(historyTopicFacets.map((facet) => [facet.value, facet.count])),
    [feedView, historyTopicFacets, preferences.topics, viewedArticles],
  );

  const topicHasUnread = useMemo(
    () => Object.fromEntries(
      preferences.topics.map((topic) => [
        topic,
        topicRefreshByKey.get(topic.toLowerCase())?.hasUnread
          ?? articles.some((article) =>
            !article.isRead
            && article.topics.some((candidate) => candidate.toLowerCase() === topic.toLowerCase()),
          ),
      ]),
    ),
    [articles, preferences.topics, topicRefreshByKey],
  );

  const unreadTopicCount = useMemo(
    () => preferences.topics.reduce(
      (count, topic) => count + Number(topicHasUnread[topic] === true),
      0,
    ),
    [preferences.topics, topicHasUnread],
  );

  useEffect(() => {
    void updateInstalledAppBadge(unreadTopicCount);
  }, [unreadTopicCount]);

  const visibleTopicFilters = useMemo(() => {
    const topicsByKey = new Map(preferences.topics.map((topic) => [topic.toLowerCase(), topic]));
    const stacked = recentTopicFilters
      .map((topic) => topicsByKey.get(topic.toLowerCase()))
      .filter((topic): topic is string => Boolean(topic));
    const initial = preferences.topics.slice(0, VISIBLE_TOPIC_FILTERS);
    return [...stacked, ...initial].filter(
      (topic, index, topics) =>
        topics.findIndex((candidate) => candidate.toLowerCase() === topic.toLowerCase()) === index,
    );
  }, [preferences.topics, recentTopicFilters]);

  const nextUnreadTopic = useMemo(() => {
    if (feedView !== "latest" || preferences.topics.length === 0) return "";
    const currentIndex = selectedTopic === ALL_TOPICS
      ? -1
      : preferences.topics.findIndex(
          (topic) => topic.toLowerCase() === selectedTopic.toLowerCase(),
        );
    for (let step = 1; step <= preferences.topics.length; step += 1) {
      const topic = preferences.topics[(currentIndex + step) % preferences.topics.length];
      if (topic.toLowerCase() === selectedTopic.toLowerCase()) continue;
      if (topicHasUnread[topic]) return topic;
    }
    return "";
  }, [feedView, preferences.topics, selectedTopic, topicHasUnread]);

  const nextFloatingTopic = useMemo(() => {
    if (nextUnreadTopic) return nextUnreadTopic;
    if (feedView !== "latest" || preferences.topics.length === 0) return "";
    const currentIndex = selectedTopic === ALL_TOPICS
      ? -1
      : preferences.topics.findIndex(
          (topic) => topic.toLowerCase() === selectedTopic.toLowerCase(),
        );
    const topic = preferences.topics[(currentIndex + 1) % preferences.topics.length];
    return topic.toLowerCase() === selectedTopic.toLowerCase() ? "" : topic;
  }, [feedView, nextUnreadTopic, preferences.topics, selectedTopic]);

  const previousTopic = useMemo(() => {
    if (feedView !== "latest" || selectedTopic === ALL_TOPICS || preferences.topics.length < 2) return "";
    const currentIndex = preferences.topics.findIndex(
      (topic) => topic.toLowerCase() === selectedTopic.toLowerCase(),
    );
    if (currentIndex < 0) return "";
    return preferences.topics[
      (currentIndex - 1 + preferences.topics.length) % preferences.topics.length
    ];
  }, [feedView, preferences.topics, selectedTopic]);

  const pickerTopics = useMemo(() => {
    const query = topicPickerQuery.trim().toLowerCase();
    return query
      ? preferences.topics.filter((topic) => topic.toLowerCase().includes(query))
      : preferences.topics;
  }, [preferences.topics, topicPickerQuery]);

  const availableProviders = useMemo(
    () => feedView === "latest"
      ? Array.from(new Set(topicFilteredArticles.flatMap((article) => article.providers))).sort()
      : historyProviderFacets.map((facet) => facet.value),
    [feedView, historyProviderFacets, topicFilteredArticles],
  );

  const providerCounts = useMemo(
    () => feedView === "latest"
      ? Object.fromEntries(
        availableProviders.map((provider) => [
          provider,
          topicFilteredArticles.filter((article) => article.providers.includes(provider)).length,
        ]),
      )
      : Object.fromEntries(historyProviderFacets.map((facet) => [facet.value, facet.count])),
    [availableProviders, feedView, historyProviderFacets, topicFilteredArticles],
  );

  const visibleSourceFilters = useMemo(() => {
    const selected = selectedProvider === ALL_PROVIDERS ? [] : [selectedProvider];
    return [
      ...selected,
      ...availableProviders.filter((provider) => provider !== selectedProvider),
    ].slice(0, VISIBLE_SOURCE_FILTERS);
  }, [availableProviders, selectedProvider]);

  const pickerProviders = useMemo(() => {
    const query = sourcePickerQuery.trim().toLowerCase();
    return query
      ? availableProviders.filter((provider) => provider.toLowerCase().includes(query))
      : availableProviders;
  }, [availableProviders, sourcePickerQuery]);

  const publisherCount = useMemo(
    () => new Set(filteredArticles.map((article) => article.source)).size,
    [filteredArticles],
  );

  const suggestedSources = useMemo(
    () => suggestNewsSources(
      preferences.topics,
      articles.map((article) => article.source),
      preferences.sources.rssFeeds,
    ),
    [articles, preferences.sources.rssFeeds, preferences.topics],
  );

  useEffect(() => {
    if (selectedProvider !== ALL_PROVIDERS && !availableProviders.includes(selectedProvider)) {
      setSelectedProvider(ALL_PROVIDERS);
    }
  }, [availableProviders, selectedProvider]);

  useEffect(() => {
    const header = headerElement.current;
    const dashboard = header?.parentElement;
    if (!header || !dashboard) return;
    let lastHeaderHeight = -1;
    const updateHeaderOffset = () => {
      const nextHeight = Math.ceil(header.getBoundingClientRect().height);
      if (nextHeight !== lastHeaderHeight) {
        lastHeaderHeight = nextHeight;
        dashboard.style.setProperty("--site-header-offset", `${nextHeight}px`);
      }
    };
    updateHeaderOffset();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateHeaderOffset);
    observer?.observe(header);
    window.addEventListener("resize", updateHeaderOffset);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updateHeaderOffset);
      dashboard.style.removeProperty("--site-header-offset");
    };
  }, []);

  useEffect(() => {
    let frame = 0;
    let lastStickyTop = -1;
    let lastPinned: boolean | null = null;
    const updatePinnedFilters = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        if (document.body.style.position === "fixed") return;
        const filterStack = filterStackElement.current;
        if (!filterStack) return;
        const sentinel = filterStackSentinelElement.current;
        const spacer = filterStackSpacerElement.current;
        const heroBottom = Math.max(0, heroElement.current?.getBoundingClientRect().bottom ?? 0);
        const anchorTop = sentinel ? sentinel.getBoundingClientRect().top : filterStack.getBoundingClientRect().top;
        const scrollY = window.scrollY;
        const nextStickyTop = Math.round(heroBottom);
        const threshold = lastPinned ? heroBottom + 3 : heroBottom + 1;
        const pinned = anchorTop <= threshold && scrollY > 0;
        if (nextStickyTop !== lastStickyTop) {
          lastStickyTop = nextStickyTop;
          filterStack.style.setProperty("--filter-sticky-top", `${nextStickyTop}px`);
        }
        if (pinned !== lastPinned) {
          lastPinned = pinned;
          if (pinned) {
            const unpinnedHeight = filterStack.offsetHeight;
            filterStack.classList.add("pinned");
            if (spacer) {
              const heightDelta = Math.max(0, unpinnedHeight - filterStack.offsetHeight);
              spacer.style.height = heightDelta > 0 ? `${heightDelta}px` : "";
            }
          } else {
            filterStack.classList.remove("pinned");
            if (spacer) spacer.style.height = "";
          }
        }
      });
    };

    updatePinnedFilters();
    window.addEventListener("scroll", updatePinnedFilters, { passive: true });
    window.addEventListener("resize", updatePinnedFilters);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updatePinnedFilters);
    if (heroElement.current) observer?.observe(heroElement.current);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", updatePinnedFilters);
      window.removeEventListener("resize", updatePinnedFilters);
      observer?.disconnect();
      filterStackElement.current?.classList.remove("pinned");
      if (filterStackSpacerElement.current) filterStackSpacerElement.current.style.height = "";
    };
  }, [preferences.topics.length]);

  useEffect(() => {
    if (pendingPinnedTopicScroll.current?.toLowerCase() !== selectedTopic.toLowerCase()
        || filteredArticles.length === 0) return;

    let secondFrame = 0;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        const filterStack = filterStackElement.current;
        const storyList = storyListElement.current;
        if (!filterStack || !storyList) return;

        const filterBottom = filterStack.getBoundingClientRect().bottom;
        const storyTop = window.scrollY + storyList.getBoundingClientRect().top;
        pendingPinnedTopicScroll.current = null;
        window.scrollTo({
          // Stay just beyond the sticky threshold so the filters remain pinned
          // while the first story aligns directly beneath them.
          top: Math.max(0, storyTop - filterBottom + 2),
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        });
      });
    });

    return () => {
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
    };
  }, [filteredArticles.length, selectedTopic]);

  useEffect(() => {
    if (!readerArticle || readerMinimized) return;
    const scrollPosition = window.scrollY;
    const previousRootOverflow = document.documentElement.style.overflow;
    const previousOverflow = document.body.style.overflow;
    const previousPosition = document.body.style.position;
    const previousTop = document.body.style.top;
    const previousWidth = document.body.style.width;
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    document.body.style.position = "fixed";
    document.body.style.top = `-${scrollPosition}px`;
    document.body.style.width = "100%";
    const focusFrame = window.requestAnimationFrame(() => readerCloseButton.current?.focus());
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.documentElement.style.overflow = previousRootOverflow;
      document.body.style.overflow = previousOverflow;
      document.body.style.position = previousPosition;
      document.body.style.top = previousTop;
      document.body.style.width = previousWidth;
      window.scrollTo({ top: scrollPosition, left: 0, behavior: "instant" as ScrollBehavior });
    };
  }, [readerArticle, readerMinimized]);

  useEffect(() => {
    if (!readerArticle || readerMinimized || friendShareArticle) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeArticleReader();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [readerArticle, readerMinimized, friendShareArticle]);

  useEffect(() => {
    if (!followReading || !readerReading.playing || !readerReading.section) return;
    const container = readerScrollBody.current;
    const highlight = container?.querySelector<HTMLElement>(".article-reading-highlight");
    if (container && highlight) {
      scrollReadingSectionIntoView(container, highlight, window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    }
  }, [followReading, readerReading]);

  useEffect(() => {
    if (!quickTopicSearchOpen) return;
    const dialog = quickTopicSearchDialog.current;
    if (!dialog) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.showModal();
    quickTopicSearchInput.current?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
    };
  }, [quickTopicSearchOpen]);

  useEffect(() => {
    if (quickTopicSearchOpen) quickTopicSearchInput.current?.focus({ preventScroll: true });
  }, [quickSearchMode, quickTopicSearchOpen]);

  useEffect(() => {
    if (!topicPendingRemoval) return;
    const focusFrame = window.requestAnimationFrame(() => topicRemovalCancelButton.current?.focus());
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeTopicRemovalConfirmation();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [topicPendingRemoval]);

  useEffect(() => {
    if (!installHelpOpen) return;
    const focusFrame = window.requestAnimationFrame(() => installHelpCloseButton.current?.focus());
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeInstallHelp();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [installHelpOpen]);

  useEffect(() => {
    if (!friendShareArticle) return;
    const focusFrame = window.requestAnimationFrame(() => friendShareCloseButton.current?.focus());
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !friendShareBusy) closeFriendShare();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [friendShareArticle, friendShareBusy]);

  useEffect(() => {
    if (!weatherLocationOpen) return;
    const focusFrame = window.requestAnimationFrame(() => weatherLocationInput.current?.focus());
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeWeatherLocationEditor();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [weatherLocationOpen]);

  useEffect(() => {
    if (!secondaryTimeZoneOpen) return;
    const focusFrame = window.requestAnimationFrame(() => secondaryTimeZoneInput.current?.focus());
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeSecondaryTimeZoneEditor();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [secondaryTimeZoneOpen]);

  function addTopic(value: string, { select = true }: { select?: boolean } = {}) {
    const topic = value.trim().replace(/\s+/g, " ").slice(0, 80);
    if (!topic) return false;
    const existing = preferences.topics.find((followed) => followed.toLowerCase() === topic.toLowerCase());
    if (existing) {
      if (select) setSelectedTopic(existing);
      promoteTopicFilter(existing);
      setNotice(`You already follow ${existing}.`);
      return false;
    }
    setPreferences((current) => ({ ...current, topics: [...current.topics, topic] }));
    if (select) setSelectedTopic(topic);
    promoteTopicFilter(topic);
    setNotice(`Now following ${topic}.`);
    return true;
  }

  function submitTopic(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    addTopic(topicInput);
    setTopicInput("");
  }

  function removeTopic(topic: string) {
    setPreferences((current) => ({
      ...current,
      topics: current.topics.filter((followed) => followed !== topic),
      tickerOverrides: Object.fromEntries(
        Object.entries(current.tickerOverrides)
          .filter(([followed]) => followed.toLowerCase() !== topic.toLowerCase()),
      ),
    }));
    setRecentTopicFilters((current) => current.filter((followed) => followed.toLowerCase() !== topic.toLowerCase()));
    if (selectedTopic === topic) {
      setSelectedTopic(ALL_TOPICS);
      clearDateRange();
      setDateFilterOpen(false);
    }
  }

  function requestTopicRemoval(topic: string) {
    topicRemovalTrigger.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    setTopicPendingRemoval(topic);
  }

  function closeTopicRemovalConfirmation() {
    setTopicPendingRemoval(null);
    window.requestAnimationFrame(() => topicRemovalTrigger.current?.focus());
  }

  function confirmTopicRemoval() {
    if (!topicPendingRemoval) return;
    const topic = topicPendingRemoval;
    removeTopic(topic);
    setTopicPendingRemoval(null);
    setNotice(`Unfollowed ${topic}. Its saved history remains available.`);
  }

  function unfollowSelectedTopic() {
    if (selectedTopic === ALL_TOPICS) return;
    requestTopicRemoval(selectedTopic);
  }

  function openTickerEditor() {
    if (selectedTopic === ALL_TOPICS) return;
    setTickerInput(selectedTickerOverride || (
      marketQuote?.topic.toLowerCase() === selectedTopic.toLowerCase() ? marketQuote.symbol : ""
    ));
    setTickerValidationMessage("");
    setTickerEditorOpen(true);
  }

  function closeTickerEditor() {
    if (tickerValidating) return;
    setTickerEditorOpen(false);
    setTickerValidationMessage("");
  }

  async function saveTickerOverride(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selectedTopic === ALL_TOPICS || tickerValidating) return;
    const symbol = tickerInput.trim().replace(/^\$/, "").toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9.^-]{0,14}(?::[A-Z0-9][A-Z0-9._-]{1,11})?$/.test(symbol)) {
      setTickerValidationMessage("Use SYMBOL or SYMBOL:EXCHANGE, for example AIR:NZX.");
      return;
    }

    setTickerValidating(true);
    setTickerValidationMessage(`Checking ${symbol}…`);
    try {
      const params = new URLSearchParams({ topic: selectedTopic, symbol });
      const response = await fetch(`/api/market?${params.toString()}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      const data = await response.json() as {
        matched?: boolean;
        quote?: MarketQuote;
        error?: string;
      };
      if (!response.ok || !data.matched || !data.quote) {
        throw new Error(data.error || "That ticker could not be verified.");
      }

      setPreferences((current) => ({
        ...current,
        tickerOverrides: {
          ...Object.fromEntries(
            Object.entries(current.tickerOverrides)
              .filter(([topic]) => topic.toLowerCase() !== selectedTopic.toLowerCase()),
          ),
          [selectedTopic]: symbol,
        },
      }));
      setMarketQuote(data.quote);
      setMarketNotice(null);
      setTickerEditorOpen(false);
      setTickerValidationMessage("");
      setNotice(`${symbol} is now the saved stock ticker for ${selectedTopic}.`);
    } catch (caught) {
      setTickerValidationMessage(caught instanceof Error ? caught.message : "That ticker could not be verified.");
    } finally {
      setTickerValidating(false);
    }
  }

  function clearTickerOverride() {
    if (selectedTopic === ALL_TOPICS || !selectedTickerOverride || tickerValidating) return;
    const clearedSymbol = selectedTickerOverride;
    setPreferences((current) => ({
      ...current,
      tickerOverrides: Object.fromEntries(
        Object.entries(current.tickerOverrides)
          .filter(([topic]) => topic.toLowerCase() !== selectedTopic.toLowerCase()),
      ),
    }));
    setTickerEditorOpen(false);
    setTickerValidationMessage("");
    setNotice(`Cleared ${clearedSymbol}. Signal will match ${selectedTopic} automatically.`);
  }

  function promoteTopicFilter(topic: string) {
    if (topic === ALL_TOPICS) return;
    setRecentTopicFilters((current) => [
      topic,
      ...current.filter((followed) => followed.toLowerCase() !== topic.toLowerCase()),
    ]);
  }

  async function addRssFeed(feed: string, displayName = feedName(feed)) {
    try {
      setRssMessage("");
      const url = new URL(feed.trim());
      if (url.protocol !== "https:" || url.username || url.password) throw new Error();
      const value = url.toString();
      const key = canonicalFeedKey(value);
      const existing = preferences.sources.rssFeeds.find((item) => canonicalFeedKey(item) === key);
      if (existing) {
        const message = `You already use ${feedName(value)}.`;
        setRssMessage(message);
        setNotice(message);
        return false;
      }
      if (preferences.sources.rssFeeds.length >= MAX_RSS_FEEDS) {
        const message = `You can add up to ${MAX_RSS_FEEDS} publisher feeds.`;
        setRssMessage(message);
        setNotice(message);
        return false;
      }

      setRssResolvingFeed(value);
      setRssMessage(`Checking ${displayName}…`);
      if (preferencesStore?.resolveFeed) {
        const result = await preferencesStore.resolveFeed(value, preferences.sources.rssFeeds);
        setPreferences((current) => ({
          ...current,
          sources: { ...current.sources, rssFeeds: result.feeds },
        }));
        if (!result.added) {
          const message = `You already use ${feedName(result.duplicateOf ?? result.feed)}.`;
          setRssMessage(message);
          setNotice(message);
          return false;
        }
      } else {
        setPreferences((current) => ({
          ...current,
          sources: { ...current.sources, rssFeeds: [...current.sources.rssFeeds, value] },
        }));
      }
      const message = `${displayName} added to your news sources.`;
      setRssMessage(message);
      setNotice(message);
      return true;
    } catch (caught) {
      const message = caught instanceof Error && caught.message
        ? caught.message
        : "Enter a complete public HTTPS RSS or Atom feed URL.";
      setRssMessage(message);
      setNotice(message);
      return false;
    } finally {
      setRssResolvingFeed(null);
    }
  }

  function submitRssFeed(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void addRssFeed(rssInput).then((added) => {
      if (added) setRssInput("");
    });
  }

  async function copyRssFeedLink(feed: string) {
    const result = await shareArticle({ title: feedName(feed), text: "", url: feed }, { clipboard: navigator.clipboard });
    setCopiedRssFeed(result === "copied" ? feed : null);
    setRssMessage(result === "copied"
      ? "RSS feed link copied."
      : "Could not copy the RSS link. Select the full link below and copy it manually.");
  }

  function removeRssFeed(feed: string) {
    if (copiedRssFeed === feed) setCopiedRssFeed(null);
    setPreferences((current) => ({
      ...current,
      sources: { ...current.sources, rssFeeds: current.sources.rssFeeds.filter((item) => item !== feed) },
    }));
  }

  async function handleImportOpmlFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setOpmlBusy(true);
    setOpmlFeedback("Importing feeds from OPML...");
    try {
      const text = await file.text();
      let csrfToken = "";
      try {
        const csrfRes = await fetch("/api/auth/csrf", { credentials: "same-origin" });
        if (csrfRes.ok) {
          const csrfData = await csrfRes.json();
          csrfToken = csrfData?.token || "";
        }
      } catch {}

      const res = await fetch("/api/preferences/opml/import", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          ...(csrfToken ? { "X-XSRF-TOKEN": csrfToken } : {}),
        },
        body: JSON.stringify({ opmlXml: text }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setOpmlFeedback(err?.error || "Failed to import OPML.");
        return;
      }

      const data = await res.json();
      if (Array.isArray(data.feeds)) {
        setPreferences((current) => ({
          ...current,
          sources: { ...current.sources, rssFeeds: data.feeds },
        }));
      }
      setOpmlFeedback(
        `Imported ${data.imported} feeds (${data.duplicates} duplicates skipped, ${data.totalFeeds}/${MAX_RSS_FEEDS} total).`,
      );
    } catch {
      setOpmlFeedback("Could not read or upload OPML file.");
    } finally {
      setOpmlBusy(false);
      if (opmlFileInputRef.current) opmlFileInputRef.current.value = "";
      window.setTimeout(() => setOpmlFeedback(null), 5000);
    }
  }

  function handleExportOpml() {
    window.open("/api/preferences/opml/export", "_blank");
  }

  async function handleRunFeedDiagnostics() {
    if (preferences.sources.rssFeeds.length === 0) return;
    setDiagnosticsRunning(true);
    try {
      let csrfToken = "";
      try {
        const csrfRes = await fetch("/api/auth/csrf", { credentials: "same-origin" });
        if (csrfRes.ok) {
          const csrfData = await csrfRes.json();
          csrfToken = csrfData?.token || "";
        }
      } catch {}

      const res = await fetch("/api/news/sources/diagnostics", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          ...(csrfToken ? { "X-XSRF-TOKEN": csrfToken } : {}),
        },
        body: JSON.stringify({ feeds: preferences.sources.rssFeeds }),
      });

      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.results)) {
          const map: Record<string, any> = {};
          for (const item of data.results) {
            map[item.url] = item;
          }
          setFeedDiagnostics(map);
        }
      }
    } catch {
    } finally {
      setDiagnosticsRunning(false);
    }
  }

  function handleUpdateToCanonicalFeed(oldUrl: string, newUrl: string) {
    setPreferences((current) => {
      const updatedFeeds = current.sources.rssFeeds.map((f) => (f === oldUrl ? newUrl : f));
      return {
        ...current,
        sources: { ...current.sources, rssFeeds: updatedFeeds },
      };
    });
    setFeedDiagnostics((prev) => {
      const next = { ...prev };
      delete next[oldUrl];
      return next;
    });
  }

  function toggleControls() {
    if (controlsExpanded) setFollowingTopicsExpanded(false);
    setControlsExpanded((current) => {
      const next = !current;
      localStorage.setItem(CONTROLS_STORAGE_KEY, String(next));
      return next;
    });
  }

  function hideControls() {
    localStorage.setItem(CONTROLS_HIDDEN_STORAGE_KEY, "true");
    setFollowingTopicsExpanded(false);
    setControlsHidden(true);
  }

  function showControls() {
    localStorage.setItem(CONTROLS_HIDDEN_STORAGE_KEY, "false");
    setForecastOpen(false);
    setControlsHidden(false);
    if (window.matchMedia("(max-width: 900px)").matches) {
      window.requestAnimationFrame(() => {
        controlPanelElement.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }

  function toggleTheme() {
    const currentTheme = theme ?? (document.documentElement.dataset.theme === "dark" ? "dark" : "light");
    const nextTheme: ColorTheme = currentTheme === "dark" ? "light" : "dark";
    localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    document.documentElement.dataset.theme = nextTheme;
    document.documentElement.style.colorScheme = nextTheme;
    setTheme(nextTheme);
  }

  async function installSignalApp() {
    installTrigger.current = document.activeElement instanceof HTMLButtonElement
      ? document.activeElement
      : null;

    if (!installPrompt) {
      setInstallHelpOpen(true);
      return;
    }

    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    setInstallPrompt(null);
    if (choice.outcome === "dismissed") {
      setNotice("Installation cancelled. You can install Signal whenever you are ready.");
    }
  }

  async function enablePushNotifications() {
    if (!pushNotificationStore) return;
    if (
      !("serviceWorker" in navigator)
      || !("PushManager" in window)
      || !("Notification" in window)
    ) {
      setPushNotificationStatus("unsupported");
      setNotice("This browser does not support installed-app push notifications.");
      return;
    }

    setPushNotificationStatus("enabling");
    setNotice("");
    let subscription: PushSubscription | null = null;
    let savedOnServer = false;
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setPushNotificationStatus(permission === "denied" ? "denied" : "off");
        setNotice(permission === "denied"
          ? "Notifications are blocked. Allow Signal in your phone notification settings, then try again."
          : "Notification permission was not enabled.");
        return;
      }

      await navigator.serviceWorker.register("/service-worker.js");
      const registration = await navigator.serviceWorker.ready;
      subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        const publicKey = await pushNotificationStore.getPublicKey();
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeBase64Url(publicKey),
        });
      }
      const serialized = subscription.toJSON();
      const p256Dh = serialized.keys?.p256dh;
      const auth = serialized.keys?.auth;
      if (!serialized.endpoint || !p256Dh || !auth)
        throw new Error("The phone did not return a complete notification subscription.");
      await pushNotificationStore.subscribe({
        endpoint: serialized.endpoint,
        keys: { p256Dh, auth },
      });
      savedOnServer = true;
      setPushNotificationStatus("on");
      try {
        const testMessage = await pushNotificationStore.sendTest();
        setNotice(testMessage);
      } catch {
        setNotice("Phone notifications are enabled, but the immediate test could not be delivered.");
      }
    } catch (caught) {
      if (subscription && !savedOnServer) {
        void subscription.unsubscribe().catch(() => {
          // A failed local cleanup will be replaced the next time the user enables push.
        });
      }
      setPushNotificationStatus("error");
      setNotice(caught instanceof Error
        ? caught.message
        : "Phone notifications could not be enabled.");
    }
  }

  async function disablePushNotifications() {
    if (!pushNotificationStore || !("serviceWorker" in navigator)) return;
    setPushNotificationStatus("disabling");
    setNotice("");
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await pushNotificationStore.unsubscribe(subscription.endpoint);
        await subscription.unsubscribe();
      }
      await updateInstalledAppBadge(0);
      setPushNotificationStatus("off");
      setNotice("Phone notifications are off on this device.");
    } catch (caught) {
      setPushNotificationStatus("error");
      setNotice(caught instanceof Error
        ? caught.message
        : "Phone notifications could not be disabled.");
    }
  }

  function closeInstallHelp() {
    setInstallHelpOpen(false);
    window.requestAnimationFrame(() => installTrigger.current?.focus());
  }

  function openWeatherLocationEditor() {
    weatherLocationTrigger.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    setWeatherLocationQuery(preferences.weatherLocation?.name ?? "");
    setWeatherLocationResults([]);
    setWeatherLocationError("");
    setWeatherLocationOpen(true);
  }

  function closeWeatherLocationEditor() {
    weatherLocationRequestSequence.current += 1;
    setWeatherLocationOpen(false);
    setWeatherLocationSearching(false);
    window.requestAnimationFrame(() => weatherLocationTrigger.current?.focus());
  }

  async function searchWeatherLocations(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = weatherLocationQuery.trim().replace(/\s+/g, " ");
    if (query.length < 2) {
      setWeatherLocationError("Enter at least two characters.");
      return;
    }

    const runId = ++weatherLocationRequestSequence.current;
    setWeatherLocationSearching(true);
    setWeatherLocationError("");
    setWeatherLocationResults([]);
    try {
      const params = new URLSearchParams({
        name: query,
        count: "8",
        language: navigator.language.split("-")[0] || "en",
        format: "json",
      });
      const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${params.toString()}`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Location search unavailable");
      const data = (await response.json()) as OpenMeteoGeocodingResponse;
      if (runId !== weatherLocationRequestSequence.current) return;
      const results = (data.results ?? []).filter((result) =>
        typeof result.name === "string"
        && Number.isFinite(result.latitude)
        && Number.isFinite(result.longitude));
      setWeatherLocationResults(results);
      if (results.length === 0) setWeatherLocationError("No matching locations found. Try a nearby city or region.");
    } catch {
      if (runId === weatherLocationRequestSequence.current) {
        setWeatherLocationError("Location search is unavailable right now. Please try again.");
      }
    } finally {
      if (runId === weatherLocationRequestSequence.current) setWeatherLocationSearching(false);
    }
  }

  function chooseWeatherLocation(location: WeatherLocationSearchResult) {
    const name = weatherLocationLabel(location);
    setPreferences((current) => ({
      ...current,
      weatherLocation: {
        name,
        latitude: location.latitude,
        longitude: location.longitude,
        timezone: location.timezone ?? "",
      },
    }));
    setWeatherRetryKey((value) => value + 1);
    setWeatherLocationOpen(false);
    setForecastOpen(false);
    setNotice(`Weather location set to ${name}.`);
  }

  function useDeviceWeatherLocation() {
    setPreferences((current) => ({ ...current, weatherLocation: null }));
    setWeatherRetryKey((value) => value + 1);
    setWeatherLocationOpen(false);
    setForecastOpen(false);
    setNotice("Weather will use this device's current location.");
  }

  function openSecondaryTimeZoneEditor() {
    secondaryTimeZoneTrigger.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    setSecondaryTimeZoneQuery(preferences.secondaryTimeZone?.name ?? "");
    setSecondaryTimeZoneResults([]);
    setSecondaryTimeZoneError("");
    setSecondaryTimeZoneOpen(true);
  }

  function closeSecondaryTimeZoneEditor() {
    secondaryTimeZoneRequestSequence.current += 1;
    setSecondaryTimeZoneOpen(false);
    setSecondaryTimeZoneSearching(false);
    window.requestAnimationFrame(() => secondaryTimeZoneTrigger.current?.focus());
  }

  async function searchSecondaryTimeZones(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = secondaryTimeZoneQuery.trim().replace(/\s+/g, " ");
    if (query.length < 2) {
      setSecondaryTimeZoneError("Enter at least two characters.");
      return;
    }

    const runId = ++secondaryTimeZoneRequestSequence.current;
    setSecondaryTimeZoneSearching(true);
    setSecondaryTimeZoneError("");
    setSecondaryTimeZoneResults([]);
    try {
      const params = new URLSearchParams({
        name: query,
        count: "8",
        language: navigator.language.split("-")[0] || "en",
        format: "json",
      });
      const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${params.toString()}`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Time zone search unavailable");
      const data = (await response.json()) as OpenMeteoGeocodingResponse;
      if (runId !== secondaryTimeZoneRequestSequence.current) return;
      const results = (data.results ?? []).filter((result) =>
        typeof result.name === "string"
        && typeof result.timezone === "string"
        && normalizeSecondaryTimeZone({
          name: result.name,
          timeZone: result.timezone,
        }) !== null);
      setSecondaryTimeZoneResults(results);
      if (results.length === 0) setSecondaryTimeZoneError("No matching time zones found. Try a nearby city.");
    } catch {
      if (runId === secondaryTimeZoneRequestSequence.current) {
        setSecondaryTimeZoneError("Time zone search is unavailable right now. Please try again.");
      }
    } finally {
      if (runId === secondaryTimeZoneRequestSequence.current) setSecondaryTimeZoneSearching(false);
    }
  }

  function chooseSecondaryTimeZone(location: WeatherLocationSearchResult) {
    const selected = normalizeSecondaryTimeZone({
      name: location.name,
      timeZone: location.timezone,
    });
    if (!selected) {
      setSecondaryTimeZoneError("That location did not provide a supported time zone.");
      return;
    }
    setPreferences((current) => ({ ...current, secondaryTimeZone: selected }));
    setSecondaryTimeZoneOpen(false);
    setNotice(`Additional clock set to ${selected.name}.`);
  }

  function removeSecondaryTimeZone() {
    setPreferences((current) => ({ ...current, secondaryTimeZone: null }));
    setSecondaryTimeZoneOpen(false);
    setNotice("The additional clock has been removed.");
  }

  function changeFeedView(next: "latest" | "history" | "bookmarks", search = "") {
    clearDateRange();
    setDateFilterOpen(false);
    setFeedView(next);
    setSelectedTopic(ALL_TOPICS);
    setSelectedProvider(ALL_PROVIDERS);
    setTopicsExpanded(false);
    setTopicPickerOpen(false);
    setTopicPickerQuery("");
    setSourcePickerOpen(false);
    setSourcePickerQuery("");
    setSourcesExpanded(false);
    setHistorySearchInput(search);
    setHistorySearch(search);
    setHistoryError("");
    if (next !== "latest") void loadHistoryPage(next, search, 0);
  }

  function markTopicViewed(topic: string) {
    if (topic === ALL_TOPICS || !refreshStore?.markViewed) return null;
    const viewedAt = new Date().toISOString();
    setTopicRefreshStates((current) => current.map((state) =>
      state.topic.toLowerCase() === topic.toLowerCase()
        ? { ...state, hasUnread: false, lastViewedAt: viewedAt }
        : state));
    return refreshStore.markViewed(topic);
  }

  function openQuickTopicSearch() {
    setTopicPickerOpen(false);
    setTopicPickerQuery("");
    setSourcePickerOpen(false);
    setSourcePickerQuery("");
    setQuickTextQuery(historySearch);
    setQuickTopicSearchOpen(true);
  }

  function submitQuickTextSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const search = quickTextQuery.trim().replace(/\s+/g, " ").slice(0, 100);
    if (!search || !articleStore) return;
    closeQuickTopicSearch();
    changeFeedView(feedView === "bookmarks" ? "bookmarks" : "history", search);
    window.requestAnimationFrame(() => document.getElementById("history-search")?.focus());
  }

  function closeQuickTopicSearch() {
    setQuickTopicSearchOpen(false);
    setTopicPickerQuery("");
    window.requestAnimationFrame(() => quickTopicSearchButton.current?.focus({ preventScroll: true }));
  }

  function selectQuickTopic(topic: string) {
    closeQuickTopicSearch();
    selectTopicFilter(topic);
  }

  function selectTopicFilter(topic: string) {
    if (topic === ALL_TOPICS) {
      clearDateRange();
      setDateFilterOpen(false);
    }
    const viewedRequest = markTopicViewed(topic);
    if (topic !== selectedTopic && filterStackElement.current?.classList.contains("pinned")) {
      pendingPinnedTopicScroll.current = topic;
    }
    setSelectedTopic(topic);
    promoteTopicFilter(topic);
    setTopicPickerOpen(false);
    setTopicPickerQuery("");
    setSourcePickerOpen(false);
    setSourcePickerQuery("");
    if (feedView === "latest") {
      setSelectedProvider(ALL_PROVIDERS);
      if (refreshStore) {
        const loadSelectedTopic = () => loadNews(preferences, {
          quiet: true,
          topic: topic === ALL_TOPICS ? undefined : topic,
        });
        if (viewedRequest) {
          void viewedRequest.then(
            loadSelectedTopic,
            async (caught) => {
              await loadSelectedTopic();
              setNotice(caught instanceof Error ? caught.message : "The topic unread status could not be saved.");
            },
          );
        } else {
          void loadSelectedTopic();
        }
      }
    } else {
      if (viewedRequest) {
        void viewedRequest.catch((caught) => {
          setNotice(caught instanceof Error ? caught.message : "The topic unread status could not be saved.");
        });
      }
      void loadHistoryPage(feedView, historySearch, 0, topic, selectedProvider);
    }
  }

  function selectProviderFilter(provider: string) {
    setSelectedProvider(provider);
    setSourcePickerOpen(false);
    setSourcePickerQuery("");
    if (feedView !== "latest") {
      void loadHistoryPage(feedView, historySearch, 0, selectedTopic, provider);
    }
  }

  function submitDateRange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const from = new Date(`${dateFrom}T00:00:00`);
    const to = new Date(`${dateTo}T23:59:59.999`);
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || dateFrom > dateTo) {
      setDateInputError("Choose an end date on or after the start date.");
      return;
    }
    setDateInputError("");
    setDateRange({ from: new Date(Math.max(+from, Date.UTC(2000, 0, 1))).toISOString(), to: to.toISOString() });
  }

  function clearDateRange() {
    setDateFrom("");
    setDateTo("");
    setDateInputError("");
    setDateRange(null);
    setDateSearchResult(null);
  }

  function submitHistorySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (feedView === "latest") return;
    const search = historySearchInput.trim().replace(/\s+/g, " ").slice(0, 100);
    setHistorySearch(search);
    void loadHistoryPage(feedView, search, 0, selectedTopic, selectedProvider);
  }

  function clearHistorySearch() {
    if (feedView === "latest") return;
    setHistorySearchInput("");
    setHistorySearch("");
    void loadHistoryPage(feedView, "", 0, selectedTopic, selectedProvider);
  }

  function clearHistoryFiltersAndSearch() {
    if (feedView === "latest") return;
    setSelectedTopic(ALL_TOPICS);
    setSelectedProvider(ALL_PROVIDERS);
    setTopicPickerOpen(false);
    setTopicPickerQuery("");
    setSourcePickerOpen(false);
    setSourcePickerQuery("");
    setHistorySearchInput("");
    setHistorySearch("");
    void loadHistoryPage(feedView, "", 0);
  }

  const readerSummaryParagraphs = useMemo(() => [readerArticle?.summary || readerArticle?.title || ""],
    [readerArticle?.summary, readerArticle?.title]);

  const localSimilarArticles = useMemo(() => {
    if (readerContent.status !== "unavailable" || !readerArticle) return [];
    const seenUrls = new Set<string>([readerArticle.url]);
    if (openCoverage.status === "ready") {
      for (const item of openCoverage.articles) seenUrls.add(item.url);
    }
    const matches: FollowedArticle[] = [];
    for (const candidate of [...articles, ...historyArticles]) {
      if (!candidate.url || seenUrls.has(candidate.url)) continue;
      if (!areArticlesSimilar(readerArticle, candidate)) continue;
      seenUrls.add(candidate.url);
      matches.push(candidate);
      if (matches.length >= 3) break;
    }
    return matches;
  }, [articles, historyArticles, openCoverage, readerArticle, readerContent.status]);

  function resetOpenCoverage() {
    openCoverageSequence.current += 1;
    openCoverageAbort.current?.abort();
    openCoverageAbort.current = null;
    setOpenCoverage({ status: "idle" });
  }

  async function searchOpenCoverage(article: FollowedArticle) {
    const requestId = ++openCoverageSequence.current;
    openCoverageAbort.current?.abort();
    const controller = new AbortController();
    openCoverageAbort.current = controller;
    setOpenCoverage({ status: "loading" });
    try {
      const result = await fetchOpenCoverage(
        { url: article.url, title: article.title, source: article.source },
        fetch,
        controller.signal,
      );
      if (requestId !== openCoverageSequence.current) return;
      if (result.available && result.articles.length > 0) {
        setOpenCoverage({
          status: "ready",
          queryUsed: result.queryUsed ?? "",
          message: result.message,
          articles: result.articles,
        });
      } else {
        setOpenCoverage({
          status: "empty",
          queryUsed: result.queryUsed ?? "",
          message: result.message,
        });
      }
    } catch (error) {
      if (controller.signal.aborted || requestId !== openCoverageSequence.current) return;
      setOpenCoverage({
        status: "error",
        message: error instanceof Error ? error.message : "Could not search open news sources right now.",
      });
    }
  }

  function openCoverageArticleInReader(candidate: OpenCoverageArticle, listen = false) {
    readerRequestSequence.current += 1;
    resetOpenCoverage();
    const replacement: FollowedArticle = {
      title: candidate.title,
      url: candidate.url,
      source: candidate.source,
      publishedAt: candidate.publishedAt,
      summary: candidate.snippet,
      topics: readerArticle?.topics ?? [],
      providers: ["Open coverage"],
    };
    const knownBookmarked = articles.some((item) => item.url === replacement.url && item.isBookmarked)
      || historyArticles.some((item) => item.url === replacement.url && item.isBookmarked);
    setReaderMinimized(false);
    setReaderArticle({ ...replacement, isBookmarked: knownBookmarked });
    setReaderTranslation(null);
    setReaderAudioRequested(listen);
    setReaderReading({ section: null, playing: false });
    setReaderAudioControl(null);
    setFollowReading(true);
    setReaderContent({ status: "ready", article: candidate.readerArticle });
    saveOfflineArticleContent(replacement.url, {
      title: replacement.title,
      byline: candidate.readerArticle.byline,
      siteName: candidate.readerArticle.siteName,
      publishedAt: candidate.readerArticle.publishedAt,
      paragraphs: candidate.readerArticle.paragraphs,
      finalUrl: candidate.readerArticle.finalUrl,
    });
    readerScrollBody.current?.scrollTo({ top: 0, behavior: "instant" });
  }

  function openArticleReader(article: FollowedArticle, trigger: HTMLElement, listen = false, stayInSignal = false, voiceMode?: "browser" | "recorded") {
    setReaderVoiceMode(voiceMode);
    setMoreCoverageOpen(false);
    weatherAudio.stop();
    resetOpenCoverage();
    setReaderMinimized(false);
    readerTrigger.current = trigger;
    if (!stayInSignal || articles.some((item) => item.url === article.url) || historyArticles.some((item) => item.url === article.url)) markArticleRead(article);
    const knownBookmarked = article.isBookmarked === true
      || articles.some((item) => item.url === article.url && item.isBookmarked)
      || historyArticles.some((item) => item.url === article.url && item.isBookmarked);
    setReaderArticle({ ...article, isBookmarked: knownBookmarked });
    setReaderTranslation(null);
    setReaderAudioRequested(listen);
    setReaderReading({ section: null, playing: false });
    setReaderAudioControl(null);
    setFollowReading(true);
    const cached = getCachedOfflineArticle(article.url);
    if (cached && cached.paragraphs && cached.paragraphs.length > 0) {
      setReaderContent({
        status: "ready",
        article: {
          finalUrl: cached.finalUrl || article.url,
          byline: cached.byline,
          siteName: cached.siteName,
          publishedAt: cached.publishedAt,
          paragraphs: cached.paragraphs,
        },
      });
    } else {
      setReaderContent({ status: "loading" });
    }
    const requestId = ++readerRequestSequence.current;
    const params = new URLSearchParams({ url: article.url });
    void fetch(`/api/article-reader?${params.toString()}`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json() as ArticleReaderResponse;
        if (requestId !== readerRequestSequence.current) return;
        if (data.available && data.article?.paragraphs.length) {
          setReaderContent({ status: "ready", article: data.article });
          saveOfflineArticleContent(article.url, {
            title: article.title,
            byline: data.article.byline,
            siteName: data.article.siteName,
            publishedAt: data.article.publishedAt,
            paragraphs: data.article.paragraphs,
            finalUrl: data.article.finalUrl,
          });
          return;
        }
        const offline = getCachedOfflineArticle(article.url);
        if (offline && offline.paragraphs && offline.paragraphs.length > 0) {
          setReaderContent({
            status: "ready",
            article: {
              finalUrl: offline.finalUrl || article.url,
              byline: offline.byline,
              siteName: offline.siteName,
              publishedAt: offline.publishedAt,
              paragraphs: offline.paragraphs,
            },
          });
          return;
        }
        const paywalled = isPaywallReason(data.reason, data.paywalled);
        if (listen || stayInSignal || paywalled) {
          setReaderContent({
            status: "unavailable",
            reason: data.reason || "The publisher did not provide the full article text to Signal.",
            paywalled,
          });
          if (paywalled) void searchOpenCoverage(article);
        }
        else openOriginalAfterReaderFailure(article.url, requestId);
      })
      .catch(() => {
        if (requestId !== readerRequestSequence.current) return;
        const offline = getCachedOfflineArticle(article.url);
        if (offline && offline.paragraphs && offline.paragraphs.length > 0) {
          setReaderContent({
            status: "ready",
            article: {
              finalUrl: offline.finalUrl || article.url,
              byline: offline.byline,
              siteName: offline.siteName,
              publishedAt: offline.publishedAt,
              paragraphs: offline.paragraphs,
            },
          });
          return;
        }
        if (listen || stayInSignal) setReaderContent({ status: "unavailable", reason: "The full article could not be loaded. You can read it on the publisher’s website." });
        else openOriginalAfterReaderFailure(article.url, requestId);
      });
  }

  useEffect(() => {
    if (!articleToOpen || openedArticleRequest.current === articleToOpen) return;
    openedArticleRequest.current = articleToOpen;
    const article = articles.find((item) => item.url === articleToOpen.url)
      ?? historyArticles.find((item) => item.url === articleToOpen.url)
      ?? { ...articleToOpen, publishedAt: "", summary: "", topics: [], providers: [] };
    openArticleReader(article, headerElement.current?.querySelector<HTMLButtonElement>(".latest-comments-button") ?? document.body, false, true);
  }, [articleToOpen, articles, historyArticles]);

  function markArticleRead(article: FollowedArticle, fromLatest = feedView === "latest" && !activeDateRange, copies = [article]) {
    markArticlesRead(copies, fromLatest);
  }

  function persistArticleReads(urls: Iterable<string>) {
    if (!articleStore) return;
    const list = Array.from(urls);
    if (list.length === 0) return;
    if (list.length > 1 && articleStore.setReadBatch) {
      void articleStore.setReadBatch(list).catch(() => {
        setNotice("The story opened, but its read status could not be saved.");
      });
      return;
    }
    for (const url of list) {
      void articleStore.setRead(url).catch(() => {
        setNotice("The story opened, but its read status could not be saved.");
      });
    }
  }

  function markHeadlineRead(article: FollowedArticle) {
    const copies = headlineDuplicates.current.get(article.url) ?? [article];
    if (headlinesMinimized || readerArticle || watchHandoffId) {
      markArticlesRead(copies, true);
      return;
    }
    const urls: string[] = [];
    for (const copy of copies) {
      if (copy.isRead || pendingHeadlineReads.current.has(copy.url)) continue;
      pendingHeadlineReads.current.set(copy.url, copy);
      urls.push(copy.url);
    }
    persistArticleReads(urls);
  }

  flushHeadlineReads.current = () => {
    const copies = Array.from(pendingHeadlineReads.current.values());
    pendingHeadlineReads.current.clear();
    if (copies.length) markArticlesRead(copies, true, false);
  };

  function markArticlesRead(copies: FollowedArticle[], fromLatest: boolean, persist = true) {
    const unread = copies.filter((copy) => !copy.isRead);
    if (unread.length === 0) return;
    const readUrls = new Set(unread.map((copy) => copy.url));
    const readAt = new Date().toISOString();
    const caughtUpTopics = fromLatest
      ? Array.from(new Set(unread.flatMap((copy) => copy.topics))).filter((topic) => !articles.some((candidate) =>
          !readUrls.has(candidate.url)
          && !candidate.isRead
          && candidate.topics.some((candidateTopic) =>
            candidateTopic.toLowerCase() === topic.toLowerCase())))
      : [];
    setArticles((current) => current.map((item) => readUrls.has(item.url)
      ? { ...item, isRead: true }
      : item));
    setHistoryArticles((current) => current.map((item) => readUrls.has(item.url)
      ? { ...item, isRead: true, readAt }
      : item));
    setDateSearchResult((current) => current && {
      ...current,
      articles: current.articles.map((item) => readUrls.has(item.url) ? { ...item, isRead: true } : item),
    });
    if (persist) persistArticleReads(readUrls);
    if (caughtUpTopics.length > 0) {
      const viewedAt = new Date().toISOString();
      const caughtUpKeys = new Set(caughtUpTopics.map((topic) => topic.toLowerCase()));
      setTopicRefreshStates((current) => current.map((state) =>
        caughtUpKeys.has(state.topic.toLowerCase())
          ? { ...state, hasUnread: false, lastViewedAt: viewedAt }
          : state));
      const markViewed = refreshStore?.markViewed;
      if (markViewed) {
        void Promise.allSettled(
          caughtUpTopics.map((topic) => markViewed(topic)),
        ).then((results) => {
          if (results.some((result) => result.status === "rejected")) {
            setNotice("The stories were read, but one topic's unread status could not be saved.");
          }
        });
      }
    }
  }

  function openOriginalAfterReaderFailure(url: string, requestId: number) {
    if (requestId !== readerRequestSequence.current) return;
    resetOpenCoverage();
    const opened = window.open(url, "_blank");
    if (opened) opened.opener = null;
    readerRequestSequence.current += 1;
    setReaderArticle(null);
    setReaderContent({ status: "idle" });
    setReaderAudioControl(null);
    if (!opened) window.location.assign(url);
  }

  function closeArticleReader() {
    setMoreCoverageOpen(false);
    setReaderMinimized(false);
    resetOpenCoverage();
    readerRequestSequence.current += 1;
    setReaderArticle(null);
    setReaderTranslation(null);
    setReaderContent({ status: "idle" });
    setReaderReading({ section: null, playing: false });
    setReaderAudioControl(null);
    window.requestAnimationFrame(() => readerTrigger.current?.focus());
  }

  async function toggleBookmark(article: FollowedArticle) {
    if (!articleStore || bookmarkingUrls.has(article.url)) return false;
    const bookmarked = !article.isBookmarked;
    setBookmarkingUrls((current) => new Set(current).add(article.url));
    try {
      const inKnownList = articles.some((item) => item.url === article.url)
        || historyArticles.some((item) => item.url === article.url);
      if (!inKnownList) {
        const parsedPublishedAt = article.publishedAt && !Number.isNaN(Date.parse(article.publishedAt))
          ? article.publishedAt
          : new Date().toISOString();
        await articleStore.sync([{
          ...article,
          source: article.source?.trim() || "Signal",
          publishedAt: parsedPublishedAt,
          summary: article.summary ?? "",
          topics: Array.isArray(article.topics) ? article.topics : [],
          providers: article.providers?.length ? article.providers : ["Signal reader"],
        }]);
      }
      await articleStore.setBookmark(article.url, bookmarked);
      setArticles((current) => current.map((item) => item.url === article.url
        ? { ...item, isBookmarked: bookmarked }
        : item));
      setHistoryArticles((current) => current.map((item) => item.url === article.url
        ? { ...item, isBookmarked: bookmarked, bookmarkedAt: bookmarked ? new Date().toISOString() : null }
        : item));
      setDateSearchResult((current) => current && {
        ...current,
        articles: current.articles.map((item) => item.url === article.url ? { ...item, isBookmarked: bookmarked } : item),
      });
      setReaderArticle((current) => current?.url === article.url ? { ...current, isBookmarked: bookmarked } : current);
      setHeadlineQueue((current) => current?.map((item) => item.url === article.url ? { ...item, isBookmarked: bookmarked } : item) ?? null);
      setBookmarkTotal((current) => Math.max(0, current + (bookmarked ? 1 : -1)));
      if (feedView === "bookmarks") {
        setHistoryArticles((current) => current.filter((item) => item.url !== article.url || bookmarked));
        setHistoryMatchingTotal((current) => Math.max(0, current + (bookmarked ? 1 : -1)));
      }
      setNotice(bookmarked
        ? "Story bookmarked. It will be kept until you remove the bookmark."
        : "Bookmark removed. The normal history cleanup setting now applies.");
      if (bookmarked) {
        void prewarmBookmarkedArticle(article);
      } else {
        clearOfflineArticleContent(article.url);
      }
      return true;
    } catch (caught) {
      setNotice(caught instanceof Error ? caught.message : "That bookmark could not be updated.");
      return false;
    } finally {
      setBookmarkingUrls((current) => {
        const next = new Set(current);
        next.delete(article.url);
        return next;
      });
    }
  }

  function closeFriendShare() {
    if (friendShareBusy) return;
    friendShareRequest.current++;
    setFriendShareArticle(null);
    setFriendShareUrl("");
    setFriendShareFriends([]);
    setFriendShareError("");
    window.requestAnimationFrame(() => friendShareTrigger.current?.focus());
  }

  async function openStoryShare(article: FollowedArticle, trigger: HTMLButtonElement) {
    const requestId = ++friendShareRequest.current;
    const snapshot = readerArticle?.url === article.url && readerContent.status === "ready"
      ? { title: readerTranslation?.title ?? article.title,
          paragraphs: [...(readerTranslation?.paragraphs ?? readerContent.article.paragraphs)],
          language: readerTranslation?.language ?? "", byline: readerContent.article.byline }
      : undefined;
    friendShareTrigger.current = trigger;
    setFriendShareArticle({ ...article, title: snapshot?.title ?? article.title });
    setFriendShareUrl("");
    setFriendShareSummaryOnly(false);
    setFriendShareCopied(false);
    setFriendShareFriends([]);
    setFriendShareError("");
    setFriendShareLoading(true);
    setSharingUrls((current) => new Set(current).add(article.url));
    try {
      const [saved, friendsResult] = await Promise.all([
        createHostedArticleShare({ ...article, discussionUrl: article.url, url: snapshot && readerContent.status === "ready"
          ? readerContent.article.finalUrl : article.url }, snapshot),
        friendShareStore?.loadFriends().then((friends) => ({ friends, error: "" }))
          .catch(() => ({ friends: [], error: "Your friends could not be loaded. You can still copy or share the link." }))
          ?? Promise.resolve({ friends: [], error: "" }),
      ]);
      if (friendShareRequest.current !== requestId) return;
      setFriendShareUrl(new URL(saved.path, window.location.origin).href);
      setFriendShareArticle({ ...article, title: saved.title });
      setFriendShareSummaryOnly(saved.summaryOnly);
      setFriendShareFriends(friendsResult.friends);
      setFriendShareError(friendsResult.error);
    } catch (caught) {
      if (friendShareRequest.current !== requestId) return;
      setFriendShareError(caught instanceof Error
        ? caught.message
        : "Signal could not prepare this story for sharing.");
    } finally {
      if (friendShareRequest.current === requestId) setFriendShareLoading(false);
      setSharingUrls((current) => {
        const next = new Set(current);
        next.delete(article.url);
        return next;
      });
    }
  }

  async function shareStoryExternally(article: FollowedArticle, preparedUrl = "") {
    if (!preparedUrl || sharingUrls.has(article.url)) return;
    setSharingUrls((current) => new Set(current).add(article.url));
    try {
      const result = await shareArticle({
        title: article.title,
        text: `${article.title} — ${article.source}`,
        url: preparedUrl,
      });
      if (result === "copied") {
        setNotice("Signal story link copied. It is ready to paste.");
        closeFriendShare();
      } else if (result === "shared") {
        closeFriendShare();
      } else if (result === "failed") {
        setFriendShareError("This browser could not open sharing or copy the story link.");
      }
    } finally {
      setSharingUrls((current) => {
        const next = new Set(current);
        next.delete(article.url);
        return next;
      });
    }
  }

  async function copyStoryLink() {
    if (!friendShareUrl || friendShareBusy) return;
    const result = await shareArticle({ title: friendShareArticle?.title ?? "Signal story",
      text: "", url: friendShareUrl }, { clipboard: navigator.clipboard });
    if (result === "copied") setFriendShareCopied(true);
    else setFriendShareError("Select the link below and copy it to share this story.");
  }

  async function shareStoryWithFriend(friend: SignalFriend) {
    if (!friendShareStore || !friendShareArticle || !friendShareUrl || friendShareBusy) return;
    setFriendShareBusy(friend.userId);
    setFriendShareError("");
    try {
      const result = await friendShareStore.share(friend.userId, {
        title: friendShareArticle.title,
        url: friendShareUrl,
        source: friendShareArticle.source,
      });
      setFriendShareBusy("");
      setFriendShareArticle(null);
      setFriendShareUrl("");
      setFriendShareFriends([]);
      setNotice(result.emailNotificationSent
        ? `Shared with ${friend.name}. Signal also emailed them because they are offline.`
        : result.recipientOnline
          ? `Shared with ${friend.name}. They are online, so no email was needed.`
          : result.emailNotificationError
            ? `Shared with ${friend.name}, but the email notification failed. ${result.emailNotificationError}`
          : `Shared with ${friend.name}. The story is waiting in their Signal messages.`);
      window.requestAnimationFrame(() => friendShareTrigger.current?.focus());
    } catch (caught) {
      setFriendShareError(caught instanceof Error ? caught.message : "The story could not be shared.");
      setFriendShareBusy("");
    }
  }

  const feedTitle = feedView === "bookmarks"
    ? "Bookmarked stories"
    : feedView === "history"
      ? "Article history"
      : selectedTopic === ALL_TOPICS ? "All followed topics" : selectedTopic;
  const clockTimeZone = localWeather?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const readerOriginalUrl = readerContent.status === "ready"
    ? readerContent.article.finalUrl
    : readerArticle?.url ?? "";
  storyActionsRef.current = {
    openArticleReader,
    openStoryShare,
    toggleBookmark,
    onOpenDiscussion,
    openSecondaryTimeZoneEditor,
  };

  async function bookmarkWithHand(article: FollowedArticle) {
    const current = articles.find((item) => item.url === article.url)
      ?? historyArticles.find((item) => item.url === article.url) ?? article;
    if (current.isBookmarked) return "Article already bookmarked.";
    return await toggleBookmark(current) ? "Article bookmarked." : "Could not save the bookmark. Please try its on-screen control.";
  }

  useHandGestureTarget(10, true, async (action) => {
    if (headlineQueue && !readerArticle) return "Use the headline player's controls for this action.";
    // The feed has no narration to pause, so an eye long blink moves on a topic.
    if (!readerArticle && (action === "next" || action === "previous" || action === "toggle-playback")) {
      const topic = handGestureTopic(preferences.topics, selectedTopic, action === "previous" ? -1 : 1);
      if (!topic) return "Follow a topic first to switch topics with your hand.";
      selectTopicFilter(topic);
      return `Topic: ${topic}`;
    }
    if (action === "scroll-up" || action === "scroll-down") {
      const direction = action === "scroll-down" ? 1 : -1;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const container = readerArticle ? readerScrollBody.current : null;
      if (container) { setFollowReading(false); container.scrollBy({ top: direction * container.clientHeight * 0.65, behavior: reduced ? "instant" : "smooth" }); }
      else window.scrollBy({ top: direction * innerHeight * 0.65, behavior: reduced ? "instant" : "smooth" });
      return action === "scroll-down" ? "Scrolled down." : "Scrolled up.";
    }
    const list = readerArticle && headlineQueue ? headlineQueue : filteredArticles;
    const visibleIndex = [...(storyListElement.current?.querySelectorAll("li") ?? [])]
      .findIndex((element) => element.getBoundingClientRect().bottom > innerHeight * 0.3);
    const selectedIndex = list.findIndex((item) => item.url === readerArticle?.url);
    const index = selectedIndex >= 0 ? selectedIndex : Math.max(0, visibleIndex);
    if (action === "next" || action === "previous") {
      if (!list.length) return "There are no stories in this view.";
      const nextIndex = Math.max(0, Math.min(list.length - 1, index + (action === "next" ? 1 : -1)));
      const next = list[nextIndex];
      openArticleReader(next, readerCloseButton.current ?? document.body);
      return `Opened: ${next.title}`;
    }
    if (action === "bookmark") {
      const current = readerArticle ?? list[index];
      return current ? bookmarkWithHand(current) : "There is no article to bookmark.";
    }
    return readerArticle ? "Tap an article's Play control first to start narration." : "Open a story or start headline playback first.";
  });

  return (
    <main className="signal-dashboard" id="top">
      {watchHandoffId && <WatchListeningHandoff key={`${user.email}:${watchHandoffId}`} id={watchHandoffId} onClose={() => {
        clearPendingWatchHandoff(watchHandoffId);
        setWatchHandoffId(null);
        const url = new URL(window.location.href); url.searchParams.delete("watchHandoff");
        window.history.replaceState(window.history.state, "", url);
      }} />}
      <WeatherAlertBanner alerts={activeWeatherAlerts} onDismiss={(id) => setDismissedWeatherAlertIds((prev) => new Set(prev).add(id))} />
      {earthquakes.banner}
      {earthquakes.map}
      <HandGestureControls />
      {wakeUpBannerReady && (
        <aside className="wake-up-briefing-banner" role="status" aria-live="polite">
          <div className="wake-up-banner-copy">
            <span aria-hidden="true">⏰</span>
            <span>
              <strong>Wake-up Briefing Ready</strong> &mdash; Your {formatScheduleTimeDisplay(briefingSchedule.time)} executive digest{offlineBriefingMeta?.hasNeuralAudio ? " and offline neural audio pack are" : " is"} ready.
            </span>
          </div>
          <div className="wake-up-banner-actions">
            <button
              type="button"
              className="wake-up-banner-btn"
              onClick={() => {
                setWakeUpBannerReady(false);
                setDailyBriefingAutoPlay(true);
                setDailyBriefingMinimized(false);
                setDailyBriefingMinimized(false);
              setDailyBriefingOpen(true);
              }}
            >
              🔊 Play Briefing
            </button>
            <button
              type="button"
              className="wake-up-banner-btn secondary"
              onClick={() => {
                setWakeUpBannerReady(false);
                setDailyBriefingMinimized(false);
                setDailyBriefingMinimized(false);
              setDailyBriefingOpen(true);
              }}
            >
              🗞️ Open Digest
            </button>
            <button
              type="button"
              className="wake-up-banner-dismiss"
              onClick={() => setWakeUpBannerReady(false)}
              aria-label="Dismiss wake-up briefing banner"
            >
              &times;
            </button>
          </div>
        </aside>
      )}
      <header ref={headerElement} className="site-header">
        <a className="brand" href="#top" aria-label="Signal home">
          <SeasonalBrand />
          <span>SIGNAL</span>
        </a>
        <div className="header-actions">
          <button
            type="button"
            className={`daily-briefing-trigger${wakeUpBannerReady ? " wake-up-ready" : ""}`}
            onClick={() => {
              setWakeUpBannerReady(false);
              setDailyBriefingMinimized(false);
              setDailyBriefingOpen(true);
            }}
            title="Personal Executive Daily Briefing (Weather, Markets, Momentum & News)"
            aria-label="Open Personal Executive Daily Briefing"
          >
            {wakeUpBannerReady && <span className="daily-briefing-ready-dot" aria-hidden="true" />}
            🗞️ Daily Briefing
          </button>
          <button
            type="button"
            className="signal-bot-trigger"
            onClick={() => {
              setSignalBotTopic(selectedTopic === ALL_TOPICS ? (preferences.topics[0] ?? "All Topics") : selectedTopic);
              setSignalBotAutoPrompt("");
              setSignalBotOpen(true);
            }}
            title="Analyze news topics on demand with Signal Bot (Microsoft Foundry)"
            aria-label="Open Signal Bot Topic Analyst"
          >
            🤖 Signal Bot
          </button>
          <button
            type="button"
            className="product-watch-trigger"
            onClick={() => setProductWatchOpen(true)}
            title="Watch product models & SKUs and check best prices with gpt-6.1-sol"
            aria-label="Open Product Watch Best Price Monitor"
          >
            🏷️ Product Watch
            {productWatchCount > 0 && <span className="product-watch-count-badge">{productWatchCount}</span>}
          </button>
          <button
            type="button"
            className="add-news-link-trigger"
            onClick={() => setAddNewsLinkOpen(true)}
            title="Extract a news article from a share link and add it to a relevant topic"
            aria-label="Add news from share link"
          >
            🔗 Add News
          </button>
          <button
            type="button"
            className="news-map-trigger"
            onClick={() => earthquakes.openMap()}
            title="View news stories and disaster reports on the map"
            aria-label="Open News & Disaster Map"
          >
            🗺️ Map
          </button>
          <ExecutiveCommandCenter
            onOpenRadar={() => openSuiteById("radar")}
            onOpenCrisisWarRoom={() => openSuiteById("crisis-war-room")}
            onOpenCyberIncident={() => openSuiteById("cyber-incident")}
            onOpenSanctionsRadar={() => openSuiteById("sanctions-radar")}
            onOpenSupplyChain={() => openSuiteById("supply-chain")}
            onOpenRegulatoryRadar={() => openSuiteById("regulatory-radar")}
            onOpenKnowledgeGraph={() => openSuiteById("knowledge-graph")}
            onOpenHorizonScanner={() => openSuiteById("horizon-scanner")}
            onOpenCompetitorRadar={() => openSuiteById("competitor-radar")}
            onOpenMarketHeatmap={() => openSuiteById("market-heatmap")}
            onOpenScenarioSim={() => openSuiteById("scenario-simulator")}
            onOpenClaimsArbiter={() => openSuiteById("claims-arbiter")}
            onOpenCSuiteReport={() => openSuiteById("csuite-report")}
            onOpenMeetingPrep={() => openSuiteById("meeting-prep")}
            onOpenQuoteExtractor={() => openSuiteById("quote-extractor")}
            onOpenCommute={() => openSuiteById("commute-playlist")}
            onOpenClockRadio={() => openSuiteById("clock-radio")}
            onOpenQuietHours={() => openSuiteById("quiet-hours")}
            onOpenVoiceDebrief={() => openSuiteById("voice-debrief")}
            onOpenGeopoliticalTransit={() => openSuiteById("geopolitical-transit")}
            onOpenBoardSparring={() => openSuiteById("board-sparring")}
            onOpenTariffMatrix={() => openSuiteById("tariff-matrix")}
            onOpenBriefingStudio={() => openSuiteById("briefing-studio")}
            onOpenSignalCortex={() => openSuiteById("signal-cortex")}
            onOpenDailyCast={() => openSuiteById("daily-cast")}
            onOpenSovereignRisk={() => openSuiteById("sovereign-risk")}
            onOpenPreMortem={() => openSuiteById("pre-mortem")}
            onOpenTripwires={() => openSuiteById("tripwires")}
          />
          <div className="live-status"><span className="pulse" aria-hidden="true" />Live web briefing</div>
          {!appInstalled && (
            <button
              type="button"
              className="app-install-button"
              onClick={() => void installSignalApp()}
              aria-label="Install Signal on this device"
              title="Install Signal on this device"
            >
              <span className="app-install-icon" aria-hidden="true">↓</span>
              <span className="app-install-label">Install app</span>
            </button>
          )}
          {onOpenCommunity && (
            <button
              type="button"
              className={communityUnreadCount > 0 ? "community-button has-new-messages" : "community-button"}
              onClick={onOpenCommunity}
              aria-label={communityUnreadCount > 0 ? `Friends and messages, ${communityUnreadCount} unread` : "Friends and messages"}
              title="Friends and messages"
            >
              <CommunityIcon />
              <span className="community-button-label">Friends</span>
              {communityUnreadCount > 0 && <span className="community-unread">{Math.min(communityUnreadCount, 99)}</span>}
            </button>
          )}
          {onOpenLatestComments && (
            <button
              type="button"
              className={latestCommentUnreadCount > 0
                ? "community-button latest-comments-button has-new-comments"
                : "community-button latest-comments-button"}
              onClick={onOpenLatestComments}
              aria-label={latestCommentUnreadCount > 0 ? `Latest comments, ${latestCommentUnreadCount} new` : "Latest comments"}
              title="Latest comments"
            >
              <CommentIcon />
              <span className="latest-comments-button-label">Comments</span>
              {latestCommentUnreadCount > 0 && <span className="community-unread">{Math.min(latestCommentUnreadCount, 99)}</span>}
            </button>
          )}
          <button
            type="button"
            className="theme-toggle"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          >
            <span className="theme-toggle-icon" aria-hidden="true">{theme === "dark" ? "\u263E" : "\u2600"}</span>
            <span className="theme-toggle-label">{theme === "dark" ? "Dark" : theme === "light" ? "Light" : "Theme"}</span>
          </button>
          <ListeningLibrary
            beforePlay={() => { weatherAudio.stop(); if (readerArticle) closeArticleReader(); if (headlineQueue) closeHeadlinePlayer(); }}
            onOpenInsights={() => setReadingInsightsOpen(true)}
          />
          <AppSettings
            briefing={<>
          <div className="settings-row">
            <div className="field compact-field">
              <label htmlFor="story-limit">Stories per topic</label>
              <select id="story-limit" value={preferences.limit} onChange={(event) => setPreferences((current) => ({ ...current, limit: Number(event.target.value) }))}>
                {STORY_LIMIT_OPTIONS.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </div>
            <div className="field compact-field">
              <label htmlFor="refresh-rate">Refresh</label>
              <select id="refresh-rate" value={preferences.refreshMinutes} onChange={(event) => setPreferences((current) => ({ ...current, refreshMinutes: Number(event.target.value) }))}>
                <option value={0}>Manual</option><option value={5}>Every 5 min</option><option value={15}>Every 15 min</option><option value={30}>Every 30 min</option><option value={60}>Every hour</option><option value={120}>Every 2 hours</option><option value={180}>Every 3 hours</option><option value={240}>Every 4 hours</option><option value={300}>Every 5 hours</option><option value={360}>Every 6 hours</option><option value={420}>Every 7 hours</option><option value={480}>Every 8 hours</option>
              </select>
              {refreshStore && <small className="refresh-setting-note">Each topic keeps its own saved schedule, even while Signal is closed.</small>}
            </div>
          </div>
          {articleStore && (
            <div className="history-retention-setting">
              <label htmlFor="article-retention">Delete unbookmarked stories after</label>
              <select
                id="article-retention"
                value={preferences.articleRetentionDays}
                onChange={(event) => setPreferences((current) => ({
                  ...current,
                  articleRetentionDays: Number(event.target.value),
                }))}
              >
                <option value={1}>1 day</option>
                <option value={7}>1 week</option>
                <option value={14}>2 weeks</option>
                <option value={30}>1 month</option>
                <option value={90}>3 months</option>
                <option value={180}>6 months</option>
                <option value={365}>1 year</option>
              </select>
              <small>Bookmarks are excluded from cleanup and stay saved until you remove them.</small>
            </div>
          )}
          {preferencesStore && summarySender && (
            <label className="email-summary-toggle">
              <input
                type="checkbox"
                checked={preferences.emailSummaryEnabled}
                onChange={(event) => setPreferences((current) => ({
                  ...current,
                  emailSummaryEnabled: event.target.checked,
                }))}
              />
              <span>
                <strong>Email refreshed briefing</strong>
                <small>Send a polished summary to {user.email} after scheduled and manual refreshes.</small>
              </span>
            </label>
          )}
          <MuteRulesSettingsSection
            rules={userMuteRules}
            onOpenManager={() => {
              setMuteTargetArticle(null);
              setMuteRulesOpen(true);
            }}
          />
          <div className="noise-cancellation-settings">
            <h4>Executive Noise Cancellation &amp; Keywords</h4>
            <div className="settings-row">
              <div className="field compact-field">
                <label htmlFor="noise-level">Noise Cancellation</label>
                <select
                  id="noise-level"
                  value={keywordRules.noiseCancellationLevel}
                  onChange={(e) => {
                    const next = { ...keywordRules, noiseCancellationLevel: e.target.value as "off" | "moderate" | "strict" };
                    setKeywordRules(next);
                    void syncKeywordRulesToServer(next);
                  }}
                >
                  <option value="off">Off (Show all)</option>
                  <option value="moderate">Moderate (Mute gossip &amp; rumors)</option>
                  <option value="strict">Strict (High-signal executive filter)</option>
                </select>
              </div>
            </div>
            <div className="field">
              <label htmlFor="watch-keywords">Watch Keywords (Highlighted with ⭐)</label>
              <input
                id="watch-keywords"
                type="text"
                placeholder="e.g. AI, RBNZ, Inflation, Quantum"
                value={keywordRules.watchKeywords.join(", ")}
                onChange={(e) => {
                  const parts = e.target.value.split(",").map((s) => s.trim()).filter(Boolean);
                  const next = { ...keywordRules, watchKeywords: parts };
                  setKeywordRules(next);
                  void syncKeywordRulesToServer(next);
                }}
              />
            </div>
            <div className="field">
              <label htmlFor="muted-keywords">Muted Keywords (Filtered out)</label>
              <input
                id="muted-keywords"
                type="text"
                placeholder="e.g. celebrity, scandal, royal, gossip"
                value={keywordRules.mutedKeywords.join(", ")}
                onChange={(e) => {
                  const parts = e.target.value.split(",").map((s) => s.trim()).filter(Boolean);
                  const next = { ...keywordRules, mutedKeywords: parts };
                  setKeywordRules(next);
                  void syncKeywordRulesToServer(next);
                }}
              />
            </div>
          </div>
            </>}
            display={<>
          <div className="title-size-setting">
            <span>News title size</span>
            <div role="group" aria-label="Choose news title font size">
              {(["small", "medium", "large"] as StoryTitleSize[]).map((size) => (
                <button
                  type="button"
                  key={size}
                  className={preferences.storyTitleSize === size ? "active" : ""}
                  aria-pressed={preferences.storyTitleSize === size}
                  onClick={() => setPreferences((current) => ({ ...current, storyTitleSize: size }))}
                >
                  {size}
                </button>
              ))}
            </div>
          </div>
          <div className="title-size-setting">
            <span>Topic header size</span>
            <div role="group" aria-label="Choose topic header font size">
              {(["small", "medium", "large"] as StoryTitleSize[]).map((size) => (
                <button
                  type="button"
                  key={size}
                  className={preferences.topicHeaderSize === size ? "active" : ""}
                  aria-pressed={preferences.topicHeaderSize === size}
                  onClick={() => setPreferences((current) => ({ ...current, topicHeaderSize: size }))}
                >
                  {size}
                </button>
              ))}
            </div>
          </div>
          <div className="pinned-filter-settings" role="group" aria-labelledby="pinned-filter-settings-label">
            <span id="pinned-filter-settings-label">Pinned filters while scrolling</span>
            <div>
              <label>
                <input
                  type="checkbox"
                  checked={preferences.showTopicFiltersWhenPinned}
                  onChange={(event) => setPreferences((current) => ({
                    ...current,
                    showTopicFiltersWhenPinned: event.target.checked,
                  }))}
                />
                <span><strong>Topics</strong><small>Keep the topic selector in the pinned area.</small></span>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={preferences.showSourceFiltersWhenPinned}
                  onChange={(event) => setPreferences((current) => ({
                    ...current,
                    showSourceFiltersWhenPinned: event.target.checked,
                  }))}
                />
                <span><strong>Sources</strong><small>Keep the source selector in the pinned area.</small></span>
              </label>
            </div>
          </div>
            </>}
            notifications={<>
          {pushNotificationStore && (
            <div className={`push-notification-setting status-${pushNotificationStatus}`}>
              <span>
                <strong>Phone notifications &amp; app badge</strong>
                <small>
                  {pushNotificationStatus === "on"
                    ? "Enabled on this device. Signal will notify you when scheduled refreshes find new stories."
                    : pushNotificationStatus === "denied"
                      ? "Blocked by your phone. Allow Signal under the phone's notification settings."
                      : pushNotificationStatus === "unsupported"
                        ? "Install Signal as an app using a browser that supports Web Push."
                        : pushNotificationStatus === "checking"
                          ? "Checking notification support on this device..."
                          : pushNotificationStatus === "enabling"
                            ? "Registering this device and sending a test..."
                            : pushNotificationStatus === "disabling"
                              ? "Removing this device..."
                              : "Enable this to receive a notification dot or badge while Signal is closed."}
                </small>
              </span>
              <button
                type="button"
                onClick={() => void (
                  pushNotificationStatus === "on"
                    ? disablePushNotifications()
                    : enablePushNotifications()
                )}
                disabled={[
                  "checking",
                  "unsupported",
                  "enabling",
                  "disabling",
                  "denied",
                ].includes(pushNotificationStatus)}
              >
                {pushNotificationStatus === "on"
                  ? "Turn off"
                  : pushNotificationStatus === "enabling"
                    ? "Enabling..."
                    : pushNotificationStatus === "disabling"
                      ? "Turning off..."
                      : pushNotificationStatus === "denied"
                        ? "Blocked"
                        : pushNotificationStatus === "unsupported"
                          ? "Unavailable"
                          : "Enable"}
              </button>
            </div>
          )}
          {pushNotificationStore && (
            <label className="email-summary-toggle">
              <input
                type="checkbox"
                checked={preferences.pushNewsTitlesEnabled}
                onChange={(event) => setPreferences((current) => ({
                  ...current,
                  pushNewsTitlesEnabled: event.target.checked,
                }))}
              />
              <span>
                <strong>Show each news title</strong>
                <small>Send a separate phone notification for each new story, showing its title, publisher and a short summary when available. Turn off for topic summaries. Applies to all your devices with notifications enabled.</small>
              </span>
            </label>
          )}
          {earthquakes.controls}
            </>}
            footer={
          <p className="settings-note" aria-live="polite">
            {!preferencesStore
              ? "Your topics, sources and settings are saved on this device."
              : storageStatus === "loading"
                ? "Loading your saved account settings..."
                : storageStatus === "saving"
                  ? "Saving settings to your account..."
                  : storageStatus === "error"
                    ? "Could not sync settings. Changes are backed up in this browser and will retry next time."
                    : "Your topics, sources and settings are saved to your account."}
          </p>            }
          />
          <div className="current-user">
            <span className="user-avatar" aria-hidden="true">
              {user.profilePhotoUrl
                ? <img src={user.profilePhotoUrl} alt="" />
                : user.displayName.charAt(0).toUpperCase()}
            </span>
            <span className="user-identity">
              <strong>{user.displayName}</strong>
              {user.fullName && <small>{user.email}</small>}
            </span>
            {onManageAccount && <button type="button" onClick={onManageAccount}>Account</button>}
            {onSignOut
              ? <button type="button" onClick={onSignOut}>Sign out</button>
              : signOutPath
                ? <a href={signOutPath}>Sign out</a>
                : <span className="preview-session">Preview</span>}
          </div>
        </div>
      </header>
      <section ref={heroElement} className={`hero${controlsHidden ? " controls-hidden" : ""}${heroCompact ? " compact" : ""}`} id="top">
        <div className="hero-copy">
          <SeasonalEdition />
          <p className="eyebrow">Your interests, continuously monitored</p>
          <h1>Stay current on<br />{" "}<em>what matters.</em></h1>
          <p className="lede">One focused briefing across multiple news networks and the publishers you trust.</p>
        </div>
        <aside className="hero-context" aria-label="Topics, local date, time, and weather" aria-live="polite">
          <HeroClocks
            clockTimeZone={clockTimeZone}
            secondaryTimeZone={preferences.secondaryTimeZone}
            onEditSecondaryTimeZone={handleEditSecondaryTimeZone}
          />
          {weatherStatus === "ready" && localWeather ? (
            <button
              type="button"
              className="local-weather weather-summary-button"
              aria-expanded={forecastOpen}
              aria-controls="seven-day-weather"
              onClick={() => setForecastOpen((current) => !current)}
            >
              <span className="weather-glyph" aria-hidden="true">
                {weatherGlyph(localWeather.weatherCode, localWeather.isDay)}
              </span>
              <div className="weather-reading">
                <div>
                  <strong>{Math.round(localWeather.temperature)}°C</strong>
                  <span>{describeWeather(localWeather.weatherCode)}</span>
                </div>
                <small>
                  <span className="weather-place">{localWeather.locationName}</span>
                  <span className="weather-details">
                    <span aria-hidden="true"> · </span>
                    Feels {Math.round(localWeather.apparentTemperature)}°
                    <span aria-hidden="true"> · </span>
                    Humidity {Math.round(localWeather.humidity)}%
                    <span aria-hidden="true"> · </span>
                    Wind {Math.round(localWeather.windSpeed)} km/h
                    {weatherConditions?.uvIndex !== undefined && weatherConditions?.uvIndex !== null && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span className={`weather-uv-pill uv-${(weatherConditions.uvCategory || "low").toLowerCase().replace(/\s+/g, "-")}`} title={`UV Index: ${weatherConditions.uvIndex} (${weatherConditions.uvCategory})`}>
                          UV {weatherConditions.uvIndex}
                        </span>
                      </>
                    )}
                    {weatherConditions?.airQualityIndex !== undefined && weatherConditions?.airQualityIndex !== null && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span className="weather-aqi-pill" title={`Air Quality: AQI ${weatherConditions.airQualityIndex} (${weatherConditions.airQualityCategory || ""})${weatherConditions.dominantPollutant ? ` · Dominant: ${weatherConditions.dominantPollutant}` : ""}`}>
                          AQI {weatherConditions.airQualityIndex}
                        </span>
                      </>
                    )}
                    {minuteForecast?.available && minuteForecast.hasPrecipitation && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span
                          className={`weather-rain-pill ${minuteForecast.alertState || ""}`}
                          title={minuteForecast.longPhrase || minuteForecast.summary}
                        >
                          {formatMinuteRainHeadline(minuteForecast)}
                        </span>
                      </>
                    )}
                  </span>
                </small>
              </div>
              <span className="weather-forecast-trigger">
                7 days <b aria-hidden="true">{forecastOpen ? "\u2191" : "\u2193"}</b>
              </span>
            </button>
          ) : weatherStatus === "locating" ? (
            <div className="weather-message">
              <span className="weather-locating" aria-hidden="true" />
              <span><strong>Finding local weather</strong><small>Allow location access when prompted</small></span>
              <button type="button" className="weather-location-set" onClick={openWeatherLocationEditor}>Set location</button>
            </div>
          ) : (
            <div className="weather-message">
              <span className="weather-glyph" aria-hidden="true">{"\u2316"}</span>
              <span>
                <strong>{weatherStatus === "denied" ? "Local weather is off" : "Weather unavailable"}</strong>
                <small>{weatherStatus === "denied" ? "Choose a place or allow location access" : "Your clock is still live"}</small>
              </span>
              <button type="button" className="weather-location-set" onClick={openWeatherLocationEditor}>Set location</button>
              {weatherStatus !== "unsupported" && (
                <button type="button" onClick={() => setWeatherRetryKey((value) => value + 1)}>
                  Try again
                </button>
              )}
            </div>
          )}
        </aside>
        {forecastOpen && weatherForecast.length > 0 && localWeather && (
          <section className="weather-forecast-panel" id="seven-day-weather" aria-label="Seven day weather forecast">
            <div className="weather-forecast-heading">
              <div>
                <span>Seven-day forecast</span>
                <strong>{localWeather.locationName}</strong>
                {((weatherConditions?.uvIndex !== undefined && weatherConditions?.uvIndex !== null) || (weatherConditions?.airQualityIndex !== undefined && weatherConditions?.airQualityIndex !== null)) && (
                  <div className="weather-forecast-conditions">
                    {weatherConditions.uvIndex !== undefined && weatherConditions.uvIndex !== null && (
                      <span className={`weather-uv-badge uv-${(weatherConditions.uvCategory || "low").toLowerCase().replace(/\s+/g, "-")}`}>
                        UV: {weatherConditions.uvIndex} ({weatherConditions.uvCategory})
                      </span>
                    )}
                    {weatherConditions.airQualityIndex !== undefined && weatherConditions.airQualityIndex !== null && (
                      <span className="weather-aqi-badge">
                        Air Quality: AQI {weatherConditions.airQualityIndex} ({weatherConditions.airQualityCategory || "Moderate"}){weatherConditions.dominantPollutant ? ` · ${weatherConditions.dominantPollutant}` : ""}
                      </span>
                    )}
                  </div>
                )}
              </div>
              <div className="weather-forecast-heading-actions">
                <button
                  type="button"
                  className="weather-change-location"
                  onClick={() => {
                    setForecastOpen(false);
                    earthquakes.openMap({
                      weatherOverlays: ["radar"],
                      center: weatherCoords ? { ...weatherCoords, zoom: 7 } : undefined,
                    });
                  }}
                >
                  Live radar
                </button>
                <button type="button" className="weather-change-location" onClick={() => setWeatherRetryKey(current => current + 1)}>
                  Refresh weather
                </button>
                <button type="button" className="weather-change-location" onClick={openWeatherLocationEditor}>
                  Change location
                </button>
                <button type="button" onClick={() => setForecastOpen(false)} aria-label="Close seven-day forecast">
                  &#215;
                </button>
              </div>
            </div>
            {minuteForecast?.available && (
              <div className="weather-minute-panel" aria-label="Next two hours precipitation forecast">
                <div className="weather-minute-header">
                  <div>
                    <span className="weather-minute-eyebrow">Next 2 hours</span>
                    <strong>{minuteForecast.briefPhrase60 || minuteForecast.summary}</strong>
                  </div>
                  {minuteForecast.hasPrecipitation && (
                    <span className="weather-minute-intensity">
                      {(minuteForecast.maxDbz ?? 0) >= 40 ? "Heavy" : (minuteForecast.maxDbz ?? 0) >= 25 ? "Moderate" : "Light"}
                    </span>
                  )}
                </div>
                {minuteForecast.intervals && minuteForecast.intervals.length > 0 && (
                  <>
                    <div className="weather-minute-bars" role="img" aria-label={minuteForecast.longPhrase || minuteForecast.summary || "Minute-by-minute precipitation timeline"}>
                      {minuteForecast.intervals.map((interval) => {
                        const heightPct = interval.dbz > 0 ? Math.max(14, Math.min(100, Math.round((interval.dbz / 60) * 100))) : 6;
                        const color = interval.dbz <= 0
                          ? "var(--line)"
                          : interval.colorHex || (interval.dbz >= 40 ? "#ef4444" : interval.dbz >= 25 ? "#facc15" : "#38bdf8");
                        return (
                          <span
                            key={interval.minute}
                            className="weather-minute-bar"
                            title={`+${interval.minute} min: ${interval.shortPhrase || (interval.dbz > 0 ? `${interval.dbz} dBZ` : "Dry")}`}
                            style={{ height: `${heightPct}%`, backgroundColor: color }}
                          />
                        );
                      })}
                    </div>
                    <div className="weather-minute-axis" aria-hidden="true">
                      <span>Now</span>
                      <span>+30m</span>
                      <span>+60m</span>
                      <span>+90m</span>
                      <span>+2h</span>
                    </div>
                  </>
                )}
              </div>
            )}
            <div className="weather-forecast-days">
              {weatherForecast.map((day, index) => (
                <article className="weather-forecast-day" key={day.date}>
                  <time dateTime={day.date}>{forecastDayLabel(day.date, index)}</time>
                  <span className="weather-forecast-glyph" aria-hidden="true">
                    {weatherGlyph(day.weatherCode, true)}
                  </span>
                  <strong>
                    {Math.round(day.temperatureMax)}°
                    <span>{Math.round(day.temperatureMin)}°</span>
                  </strong>
                  <small>{describeWeather(day.weatherCode)}</small>
                  <p>
                    <span>Rain {Math.round(day.precipitationProbability)}%</span>
                    <span>Wind {Math.round(day.windSpeed)} km/h</span>
                  </p>
                </article>
              ))}
            </div>
          </section>
        )}
      </section>

      <div className={controlsHidden ? "content-layout controls-hidden" : "content-layout"}>

        {!controlsHidden && <div ref={controlPanelElement} className={controlsExpanded ? "control-panel expanded" : "control-panel"}>
          <div className="control-panel-header">
            <div className="control-panel-heading">
              <h2>Add a topic to follow</h2>
              <p>{preferences.topics.length} followed <span aria-hidden="true">/</span> {enabledSourceCount} sources</p>
            </div>
            <div className="control-panel-actions">
              <button
                type="button"
                className="control-panel-toggle"
                aria-expanded={controlsExpanded}
                aria-controls="briefing-controls"
                onClick={toggleControls}
              >
                {controlsExpanded ? "Collapse" : "Manage"}
                <span className="control-panel-chevron" aria-hidden="true">&#8595;</span>
              </button>
              <button
                type="button"
                className="control-panel-dismiss"
                onClick={hideControls}
                aria-label="Hide topic controls on the right side"
              >
                &#215;
              </button>
            </div>
          </div>

          <div id="briefing-controls" className="control-panel-body" hidden={!controlsExpanded}>
          <form onSubmit={submitTopic}>
            <div className="field topic-field">
              <label htmlFor="topic">Topic</label>
              <div className="topic-input-wrap">
                <input id="topic" maxLength={80} value={topicInput} onChange={(event) => setTopicInput(event.target.value)} placeholder="e.g. renewable energy" autoComplete="off" />
                <VoiceMicButton
                  label="Speak a topic to follow"
                  onVoiceCommand={(cmd) => {
                    const next = cmd.query.slice(0, 80);
                    if (!next) return;
                    if (cmd.intent === "follow") {
                      addTopic(next);
                      setTopicInput("");
                    } else {
                      setTopicInput(next);
                    }
                  }}
                  onError={setNotice}
                />
                <button type="submit" aria-label="Add topic">Add <span aria-hidden="true">&#43;</span></button>
              </div>
            </div>
          </form>

          <div className="trends-picker">
            <button
              type="button"
              className="trends-picker-toggle"
              onClick={() => setAddNewsLinkOpen(true)}
            >
              <span>
                <strong>Add news from share link</strong>
                <small>Extract a story URL &amp; match to a topic</small>
              </span>
              <span className="trends-picker-action">Add link</span>
            </button>
          </div>

          <div
            className="signal-personal-tools-bar"
            role="toolbar"
            aria-label="Reading lists, clippings, insights, and mute rules"
            style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", margin: "0.5rem 0 0.75rem" }}
          >
            <button
              type="button"
              className="mute-rules-chip"
              onClick={() => {
                setStagedCollectionStory(null);
                setCollectionsOpen(true);
              }}
            >
              📚 Reading lists
            </button>
            <button
              type="button"
              className="mute-rules-chip"
              onClick={() => {
                setClippingVaultArticleUrl(undefined);
                setClippingVaultOpen(true);
              }}
            >
              📝 Clippings &amp; notes
            </button>
            <button
              type="button"
              className="mute-rules-chip"
              onClick={() => setReadingInsightsOpen(true)}
            >
              📊 Insights &amp; pacing
            </button>
            <button
              type="button"
              className="mute-rules-chip"
              onClick={() => {
                setMuteTargetArticle(null);
                setMuteRulesOpen(true);
              }}
            >
              🔕 Mutes{userMuteRules.length > 0 ? ` (${userMuteRules.length})` : ""}
            </button>
          </div>

          {preferencesStore && (
            <div className={trendsOpen ? "trends-picker open" : "trends-picker"}>
              <button
                type="button"
                className="trends-picker-toggle"
                aria-expanded={trendsOpen}
                aria-controls="google-trending-terms"
                onClick={() => {
                  const next = !trendsOpen;
                  setTrendsOpen(next);
                }}
              >
                <span>
                  <strong>Trending now</strong>
                  <small>{preferences.trendRegions.length} regions · up to {preferences.trendsPerRegion} per region</small>
                </span>
                <span className="trends-picker-action">{trendsOpen ? "Hide" : "Browse"}</span>
              </button>
              {trendsOpen && (
                <div className="trends-picker-content" id="google-trending-terms">
                  <div className="trends-picker-meta">
                    <span>{trendsFetchedAt ? `Updated ${formatAge(trendsFetchedAt)}` : "Google Trends"}</span>
                    <button type="button" onClick={() => void loadTrendingTerms()} disabled={trendsLoading}>Refresh</button>
                  </div>
                  <div className="trends-settings">
                    <label className="trends-count-setting">
                      <span>Trends per region</span>
                      <select
                        value={preferences.trendsPerRegion}
                        onChange={(event) => setPreferences((current) => ({
                          ...current,
                          trendsPerRegion: Number(event.target.value),
                        }))}
                      >
                        {Array.from({ length: 10 }, (_, index) => index + 1).map((count) => (
                          <option value={count} key={count}>{count}</option>
                        ))}
                      </select>
                    </label>
                    <details className="trends-region-setting">
                      <summary>
                        <span>Regions</span>
                        <small>{preferences.trendRegions.length} selected</small>
                      </summary>
                      <div className="trends-region-panel">
                        <div className="trends-region-actions">
                          <span>English and Mandarin-speaking regions</span>
                          <button
                            type="button"
                            onClick={() => setPreferences((current) => ({
                              ...current,
                              trendRegions: availableTrendRegions.map((region) => region.code),
                            }))}
                          >
                            Select all
                          </button>
                        </div>
                        <div className="trends-region-grid">
                          {availableTrendRegions.map((region) => {
                            const checked = preferences.trendRegions.includes(region.code);
                            return (
                              <label key={region.code}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={checked && preferences.trendRegions.length === 1}
                                  onChange={() => setPreferences((current) => {
                                    const selected = new Set(current.trendRegions);
                                    if (selected.has(region.code)) {
                                      if (selected.size === 1) return current;
                                      selected.delete(region.code);
                                    } else {
                                      selected.add(region.code);
                                    }
                                    return {
                                      ...current,
                                      trendRegions: availableTrendRegions
                                        .filter((candidate) => selected.has(candidate.code))
                                        .map((candidate) => candidate.code),
                                    };
                                  })}
                                />
                                <span>{region.name}</span>
                              </label>
                            );
                          })}
                        </div>
                        <small className="trends-region-note">Keep at least one region selected.</small>
                      </div>
                    </details>
                  </div>
                  <div className="trends-view-controls">
                    {trendsView === "bubbles" ? (
                      <span className="trend-size-key">
                        <span className="trend-size-dots" aria-hidden="true"><i /><i /></span>
                        Circle size = search traffic
                      </span>
                    ) : <span />}
                    <div role="group" aria-label="Choose Google Trends view">
                      <button
                        type="button"
                        className={trendsView === "bubbles" ? "active" : ""}
                        aria-pressed={trendsView === "bubbles"}
                        onClick={() => setTrendsView("bubbles")}
                      >
                        Bubbles
                      </button>
                      <button
                        type="button"
                        className={trendsView === "list" ? "active" : ""}
                        aria-pressed={trendsView === "list"}
                        onClick={() => setTrendsView("list")}
                      >
                        List
                      </button>
                    </div>
                  </div>
                  {trendsLoading && trendingTerms.length === 0 ? (
                    <p className="trends-message">Loading current searches...</p>
                  ) : trendsError ? (
                    <p className="trends-message error">{trendsError}</p>
                  ) : (
                    <div className={`trend-terms ${trendsView}`} aria-label="Current Google trending searches">
                      {displayedTrendingTerms.map((term) => {
                        const followed = preferences.topics.some((topic) => topic.toLowerCase() === term.keyword.toLowerCase());
                        return (
                          <button
                            type="button"
                            key={`${term.region}:${term.keyword}`}
                            disabled={followed}
                            onClick={() => addTopic(term.keyword)}
                            aria-label={`${followed ? "Already following" : "Follow"} ${term.keyword}${term.region ? ` from ${term.region}` : ""}${term.traffic ? `, ${term.traffic} searches` : ""}`}
                            style={trendsView === "bubbles"
                              ? ({ "--trend-size": `${trendBubbleSize(term.traffic, trendTrafficRange.minimum, trendTrafficRange.maximum)}rem` } as CSSProperties)
                              : undefined}
                          >
                            <span>{term.keyword}</span>
                            <small>{[term.region, term.traffic].filter(Boolean).join(" · ")}</small>
                            <b aria-hidden="true">{followed ? "✓" : "+"}</b>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {suggestedTopics.length > 0 && (
            <div className="suggested-topics" aria-label="Suggested topics from stories you've read">
              <div className="suggested-topics-heading">
                <p className="panel-label">Suggested from stories you've read</p>
              </div>
              <div className="suggested-topic-list">
                {suggestedTopics.map((item) => (
                  <button
                    type="button"
                    key={item.text}
                    className="suggested-topic-chip"
                    onClick={() => addTopic(item.text)}
                    aria-label={`Follow ${item.text}, mentioned in ${item.count} ${item.count === 1 ? "story" : "stories"}`}
                    title={`${item.category}: mentioned in ${item.count} ${item.count === 1 ? "story" : "stories"} — tap to follow`}
                  >
                    <span className="entity-icon" aria-hidden="true">{getEntityIcon(item.category)}</span>
                    <span className="entity-name">{item.text}</span>
                    <small className="entity-count">{item.count} {item.count === 1 ? "story" : "stories"}</small>
                    <b aria-hidden="true">+</b>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="followed-topics">
            <div className="followed-topics-heading">
              <p className="panel-label">Following <strong>{preferences.topics.length}</strong></p>
              {preferences.topics.length > 0 && (
                <button
                  type="button"
                  className="followed-topics-toggle"
                  aria-expanded={followingTopicsExpanded}
                  aria-controls="followed-topics-list"
                  onClick={() => setFollowingTopicsExpanded((current) => !current)}
                >
                  {followingTopicsExpanded ? "Hide" : "Show"}
                  <span aria-hidden="true">&#8595;</span>
                </button>
              )}
            </div>
            {preferences.topics.length > 0 ? (
              <ul id="followed-topics-list" hidden={!followingTopicsExpanded}>
                {preferences.topics.map((topic) => (
                  <li key={topic}>
                    <span className="followed-topic-copy">
                      <strong>{topic}</strong>
                      {refreshStore && (
                        <small
                          className={topicRefreshByKey.get(topic.toLowerCase())?.lastError ? "warning" : ""}
                          title={topicRefreshByKey.get(topic.toLowerCase())?.lastError || undefined}
                        >
                          {topicRefreshLabel(topicRefreshByKey.get(topic.toLowerCase()), preferences.refreshMinutes)}
                        </small>
                      )}
                    </span>
                    <button type="button" onClick={() => requestTopicRemoval(topic)} aria-label={`Stop following ${topic}`}>&#215;</button>
                  </li>
                ))}
              </ul>
            ) : <p className="no-topics">Add your first topic to start the briefing.</p>}
          </div>

          <div className="source-settings">
            <p className="panel-label">News sources {enabledSourceCount}</p>
            <div className="source-toggles">
              <label className="source-toggle">
                <input type="checkbox" checked={preferences.sources.google} onChange={(event) => setPreferences((current) => ({ ...current, sources: { ...current.sources, google: event.target.checked } }))} />
                <span><strong>Google News</strong><small>Broad publisher coverage</small></span>
              </label>
              <label className="source-toggle">
                <input type="checkbox" checked={preferences.sources.gdelt} onChange={(event) => setPreferences((current) => ({ ...current, sources: { ...current.sources, gdelt: event.target.checked } }))} />
                <span><strong>GDELT</strong><small>Global news monitoring</small></span>
              </label>
            </div>

            {suggestedSources.length > 0 && (
              <div className="source-suggestions">
                <div className="source-suggestions-heading">
                  <strong>Suggested publishers</strong>
                  <span>Based on topics you follow</span>
                </div>
                <div className="source-suggestion-list">
                  {suggestedSources.map((source) => (
                    <button
                      type="button"
                      key={source.feed}
                      onClick={() => void addRssFeed(source.feed, source.name)}
                      disabled={rssResolving}
                      aria-label={`Add ${source.name} to news sources`}
                    >
                      <span>
                        <strong>{source.name}</strong>
                        <small>{rssResolvingFeed === source.feed ? `Checking ${source.name}…` : source.description}</small>
                      </span>
                      <b aria-hidden="true">{rssResolvingFeed === source.feed ? "…" : "+"}</b>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {rssMessage && <p className="rss-feedback" role="status">{rssMessage}</p>}

            <form className="rss-form" onSubmit={submitRssFeed}>
              <label htmlFor="rss-feed">Add a publisher RSS or Atom feed ({preferences.sources.rssFeeds.length}/{MAX_RSS_FEEDS})</label>
              <div className="rss-input-wrap">
                 <input id="rss-feed" type="url" inputMode="url" value={rssInput} onChange={(event) => setRssInput(event.target.value)} placeholder="https://publisher.com/feed.xml" disabled={rssResolving} />
                 <button type="submit" disabled={rssResolving}>{rssResolving ? "Checking..." : "Add feed"}</button>
              </div>
            </form>

            {/* OPML Import / Export & Feed Health Toolbar */}
            <div className="rss-opml-toolbar">
              <input
                type="file"
                ref={opmlFileInputRef}
                accept=".opml,.xml"
                style={{ display: "none" }}
                onChange={(e) => void handleImportOpmlFile(e)}
              />
              <button
                type="button"
                className="rss-opml-btn"
                onClick={() => opmlFileInputRef.current?.click()}
                disabled={opmlBusy}
                title="Import RSS feeds from an OPML subscription file (Feedly, Inoreader, etc.)"
              >
                📥 {opmlBusy ? "Importing..." : "Import OPML"}
              </button>
              <button
                type="button"
                className="rss-opml-btn"
                onClick={handleExportOpml}
                title="Export your Signal RSS feeds to an OPML 2.0 file"
              >
                📤 Export OPML
              </button>
              {preferences.sources.rssFeeds.length > 0 && (
                <button
                  type="button"
                  className="rss-opml-btn"
                  onClick={() => void handleRunFeedDiagnostics()}
                  disabled={diagnosticsRunning}
                  title="Check reachability, latency, status and canonical redirects for all feeds"
                >
                  🩺 {diagnosticsRunning ? "Checking Health..." : "Check Feed Health"}
                </button>
              )}
            </div>
            {opmlFeedback && (
              <p className="rss-feedback opml-feedback" role="status">
                {opmlFeedback}
              </p>
            )}

            {preferences.sources.rssFeeds.length > 0 && (
              <ul className="rss-feeds">
                {preferences.sources.rssFeeds.map((feed) => {
                  const diag = feedDiagnostics[feed];
                  return (
                    <li key={feed}>
                      <div className="rss-feed-details">
                        <div className="rss-feed-header-line">
                          <strong>{feedName(feed)}</strong>
                          {diag && (
                            <span
                              className={`feed-health-badge health-${diag.status.toLowerCase()}`}
                              title={diag.message || diag.status}
                            >
                              {diag.status === "Healthy" && `🟢 Healthy (${diag.latencyMs}ms)`}
                              {diag.status === "Redirected" && `🟡 Redirected`}
                              {diag.status === "Degraded" && `🟠 Degraded (${diag.latencyMs}ms)`}
                              {diag.status === "Unreachable" && `🔴 Unreachable`}
                            </span>
                          )}
                        </div>
                        <a href={feed} target="_blank" rel="noopener noreferrer">{feed}</a>
                        {diag?.status === "Redirected" && diag.redirectedUrl && (
                          <div className="feed-redirect-notice">
                            <span>Redirects to: {diag.redirectedUrl}</span>
                            <button
                              type="button"
                              className="feed-update-canonical-btn"
                              onClick={() => handleUpdateToCanonicalFeed(feed, diag.redirectedUrl!)}
                            >
                              Update to Canonical URL
                            </button>
                          </div>
                        )}
                      </div>
                      <button type="button" className="rss-feed-copy" onClick={() => void copyRssFeedLink(feed)}
                        aria-label={`Copy RSS feed link: ${feed}`}>
                        {copiedRssFeed === feed ? "Copied" : "Copy link"}
                      </button>
                      <button type="button" onClick={() => removeRssFeed(feed)} aria-label={`Remove RSS feed: ${feed}`}>&#215;</button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>


          </div>
        </div>}

      <section className={`feed story-title-${preferences.storyTitleSize} topic-header-${preferences.topicHeaderSize}`} aria-labelledby="feed-title">
        <div className="feed-heading">
          <div><p className="eyebrow">{activeDateRange ? "Date-range results" : "Latest signal"}</p><h2 id="feed-title">{feedTitle}</h2></div>
          <div className="feed-actions">
            <div className="feed-meta" aria-live="polite">
              {activeDateRange
                ? dateSearchLoading ? "Searching selected dates…" : `${filteredArticles.length} stories / ${publisherCount} publishers`
                : feedView === "latest"
                ? fetchedAt ? `${filteredArticles.length} stories / ${publisherCount} publishers / updated ${formatAge(fetchedAt)}` : preferences.topics.length > 0 && enabledSourceCount > 0 ? "Gathering recent coverage" : "Add a topic and source to begin"
                : historyLoading && historyArticles.length === 0
                  ? historySearch || selectedTopic !== ALL_TOPICS || selectedProvider !== ALL_PROVIDERS ? "Filtering saved stories" : "Loading saved stories"
                  : historySearch || selectedTopic !== ALL_TOPICS || selectedProvider !== ALL_PROVIDERS
                    ? `${filteredArticles.length} loaded / ${historyMatchingTotal} matching`
                    : feedView === "bookmarks"
                      ? `${filteredArticles.length} loaded / ${bookmarkTotal} bookmarked`
                      : `${filteredArticles.length} loaded / ${historyTotal} stored`}
            </div>
            <div className="feed-action-buttons">
              {feedView === "latest" && selectedTopic !== ALL_TOPICS && (
                <button
                  type="button"
                  className={`ticker-config-button${activeDateRange ? " active" : ""}`}
                  aria-expanded={dateFilterOpen}
                  aria-controls="topic-date-range"
                  onClick={() => setDateFilterOpen((open) => !open)}
                >
                  Date range
                </button>
              )}
              <button
                type="button"
                className="signal-bot-feed-button"
                onClick={() => {
                  const targetTopic = selectedTopic === ALL_TOPICS ? "All Topics" : selectedTopic;
                  setSignalBotTopic(targetTopic);
                  setSignalBotAutoPrompt(
                    selectedTopic === ALL_TOPICS
                      ? "Analyze the biggest developments across my followed news topics right now."
                      : `Analyze the latest developments, key drivers, and risks for ${selectedTopic}.`,
                  );
                  setSignalBotOpen(true);
                }}
                title={selectedTopic === ALL_TOPICS ? "Ask Signal Bot to analyze your news feed" : `Analyze ${selectedTopic} with Signal Bot`}
              >
                <span aria-hidden="true">🤖</span>{" "}
                {selectedTopic === ALL_TOPICS ? "Ask Signal Bot" : <>Analyze <strong>{selectedTopic}</strong></>}
              </button>
              {selectedTopic !== ALL_TOPICS && (
                <button
                  type="button"
                  className={selectedTickerOverride ? "ticker-config-button active" : "ticker-config-button"}
                  onClick={openTickerEditor}
                  title={`Set the stock ticker for ${selectedTopic}`}
                >
                  <span aria-hidden="true">$</span>
                  {selectedTickerOverride || "Set ticker"}
                </button>
              )}
              {selectedTopic !== ALL_TOPICS && (
                <button
                  type="button"
                  className="unfollow-topic-button"
                  onClick={unfollowSelectedTopic}
                  title={`Unfollow ${selectedTopic}`}
                  aria-label={`Unfollow ${selectedTopic}`}
                >
                  <span aria-hidden="true">&#8722;</span> Unfollow <strong>{selectedTopic}</strong>
                </button>
              )}
              {!activeDateRange && <button className="refresh-button" onClick={() => void loadNews(preferences, { emailSummary: true, forceRefresh: true })} disabled={loading || preferences.topics.length === 0 || enabledSourceCount === 0}><RefreshIcon spinning={loading} /> Refresh</button>}
            </div>
          </div>
        </div>

        {dateFilterOpen && feedView === "latest" && selectedTopic !== ALL_TOPICS && (
          <form id="topic-date-range" className="topic-date-range" aria-label="Search topic by date" onSubmit={submitDateRange}>
            <label className="ticker-editor-field">
              <span>From date</span>
              <input type="date" required min="2000-01-01" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
            </label>
            <label className="ticker-editor-field">
              <span>To date</span>
              <input type="date" required min="2000-01-01" value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
            </label>
            <div className="ticker-editor-actions">
              <button type="submit">Search dates</button>
              {activeDateRange && <button type="button" className="secondary" onClick={clearDateRange}>Clear dates</button>}
            </div>
            {dateInputError && <p role="alert" className="ticker-editor-message error">{dateInputError}</p>}
          </form>
        )}

        {tickerEditorOpen && selectedTopic !== ALL_TOPICS && (
          <form className="ticker-editor" onSubmit={saveTickerOverride}>
            <div className="ticker-editor-copy">
              <span>Stock ticker override</span>
              <strong>{selectedTopic}</strong>
              <small>Manual tickers take priority over Signal’s automatic company matching.</small>
            </div>
            <div className="ticker-editor-field">
              <label htmlFor="ticker-override">Ticker symbol</label>
              <input
                id="ticker-override"
                value={tickerInput}
                onChange={(event) => {
                  setTickerInput(event.target.value.toUpperCase().replace(/[^A-Z0-9.^$:_-]/g, "").slice(0, 28));
                  setTickerValidationMessage("");
                }}
                placeholder="e.g. AIR:NZX"
                maxLength={28}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                disabled={tickerValidating}
              />
            </div>
            <div className="ticker-editor-actions">
              <button type="submit" disabled={tickerValidating}>
                {tickerValidating ? "Checking…" : "Verify & save"}
              </button>
              {selectedTickerOverride && (
                <button type="button" className="secondary" onClick={clearTickerOverride} disabled={tickerValidating}>
                  Clear override
                </button>
              )}
              <button type="button" className="secondary" onClick={closeTickerEditor} disabled={tickerValidating}>
                Cancel
              </button>
            </div>
            <p className={tickerValidationMessage && !tickerValidating ? "ticker-editor-message error" : "ticker-editor-message"} aria-live="polite">
              {tickerValidationMessage || "Use AIR:NZX for an NZX listing. Signal verifies the latest quote before saving."}
            </p>
          </form>
        )}

        {selectedTopic === ALL_TOPICS && marketWatchlist.length > 0 && (
          <section className="dashboard-market-watchlist" aria-label="Watched market movers">
            <span className="dashboard-watchlist-label">📈 Watchlist</span>
            {marketWatchlist.map((item) => {
              const extSuffix = hasExtendedMarketQuote(item)
                ? ` · ${getExtendedMarketSessionLabel(item.extendedSession, "short")} ${formatMarketPrice(item.extendedPrice, item.currency)} (${(item.extendedPercentChange ?? 0) > 0 ? "+" : ""}${(item.extendedPercentChange ?? 0).toFixed(2)}%)`
                : "";
              return (
              <button
                key={`${item.symbol}:${item.exchange}`}
                type="button"
                className="dashboard-watchlist-pill"
                onClick={() => setSelectedTopic(item.topic)}
                title={
                  watchlistCatalysts[item.symbol.toUpperCase()]
                    ? `${item.name} (${item.topic})${extSuffix} — Why it's moving: ${watchlistCatalysts[item.symbol.toUpperCase()].story.title}`
                    : `${item.name} (${item.topic})${extSuffix} — click to filter stories`
                }
              >
                <strong>{item.symbol}</strong>
                <MarketSparkline
                  points={item.sparkline}
                  isPositive={item.percentChange >= 0}
                  width={42}
                  height={15}
                />
                <span className="dashboard-watchlist-price">
                  {formatMarketPrice(item.price, item.currency)}
                </span>
                <span
                  className={`dashboard-watchlist-change ${
                    item.percentChange > 0
                      ? "positive"
                      : item.percentChange < 0
                        ? "negative"
                        : "neutral"
                  }`}
                >
                  {item.percentChange > 0 ? "+" : ""}
                  {(item.percentChange ?? 0).toFixed(2)}%
                </span>
                {hasExtendedMarketQuote(item) && (
                  <span
                    className={`dashboard-watchlist-extended ${
                      (item.extendedPercentChange ?? 0) > 0
                        ? "positive"
                        : (item.extendedPercentChange ?? 0) < 0
                          ? "negative"
                          : "neutral"
                    }`}
                  >
                    {item.extendedSession === "pre-market" ? "PM" : "AH"}{" "}
                    {formatMarketPrice(item.extendedPrice, item.currency)} (
                    {(item.extendedPercentChange ?? 0) > 0 ? "+" : ""}
                    {(item.extendedPercentChange ?? 0).toFixed(2)}%)
                  </span>
                )}
              </button>
              );
            })}
            {portfolioAlerts && portfolioAlerts.some((a) => a.isAlertTriggered) && (
              <span className="dashboard-watchlist-alerts" role="status" aria-label="Personal portfolio alerts">
                {portfolioAlerts
                  .filter((a) => a.isAlertTriggered)
                  .map((alert) => (
                    <span
                      key={alert.symbol}
                      className={`portfolio-alert-badge ${alert.alertDirection ?? "up"}`}
                      title={`${alert.displayName || alert.symbol} moved ${(alert.quote?.percentChange ?? 0).toFixed(2)}%, exceeding your threshold of ±${alert.alertThresholdPercent}%`}
                    >
                      🚨 {alert.displayName || alert.symbol} {alert.quote ? `${(alert.quote.percentChange ?? 0) >= 0 ? "+" : ""}${(alert.quote.percentChange ?? 0).toFixed(1)}%` : ""} (&plusmn;{alert.alertThresholdPercent}%)
                    </span>
                  ))}
              </span>
            )}
            <button
              type="button"
              className="dashboard-watchlist-graph-btn"
              onClick={() => handleOpenStockGraph({
                symbol: marketWatchlist[0]?.exchange
                  ? `${marketWatchlist[0].symbol}:${marketWatchlist[0].exchange}`
                  : marketWatchlist[0]?.symbol,
                topic: marketWatchlist[0]?.topic,
              })}
              title="Open Stock Price vs. News timeline graph"
            >
              📊 Price vs. News
            </button>
          </section>
        )}

        {marketQuote && marketQuote.topic.toLowerCase() === selectedTopic.toLowerCase() && (
          <section className="market-snapshot" aria-label={`Market price for ${marketQuote.name}`}>
            <div className="market-match">
              <span className="market-pulse" aria-hidden="true" />
              <div>
                <small>{selectedTickerOverride ? "Manual ticker" : "Market match"}</small>
                <strong>{marketQuote.symbol}</strong>
              </div>
            </div>
            <div className="market-company">
              <strong>{marketQuote.name}</strong>
              <span>{[marketQuote.exchange, marketQuote.currency].filter(Boolean).join(" / ")}</span>
            </div>
            <div className="market-price">
              <MarketSparkline
                points={marketQuote.sparkline}
                isPositive={marketQuote.percentChange >= 0}
                width={68}
                height={22}
              />
              <strong>{formatMarketPrice(marketQuote.price, marketQuote.currency)}</strong>
              <span className={marketQuote.change > 0 ? "positive" : marketQuote.change < 0 ? "negative" : "unchanged"}>
                {marketQuote.change > 0 ? "+" : ""}
                {marketQuote.change.toFixed(2)}
                <b aria-hidden="true"> / </b>
                {marketQuote.percentChange > 0 ? "+" : ""}
                {marketQuote.percentChange.toFixed(2)}%
              </span>
            </div>
            {hasExtendedMarketQuote(marketQuote) && (
              <div className="market-extended-price">
                <span className="market-extended-badge">
                  {getExtendedMarketSessionLabel(marketQuote.extendedSession, "full")}
                </span>
                <strong>{formatMarketPrice(marketQuote.extendedPrice, marketQuote.currency)}</strong>
                {(() => {
                  const extChange = typeof marketQuote.extendedChange === "number" && Number.isFinite(marketQuote.extendedChange)
                    ? marketQuote.extendedChange
                    : 0;
                  const extPercent = typeof marketQuote.extendedPercentChange === "number" && Number.isFinite(marketQuote.extendedPercentChange)
                    ? marketQuote.extendedPercentChange
                    : 0;
                  const cls = extChange > 0 ? "positive" : extChange < 0 ? "negative" : "unchanged";
                  return (
                    <span className={cls}>
                      {extChange > 0 ? "+" : ""}
                      {extChange.toFixed(2)}
                      <b aria-hidden="true"> / </b>
                      {extPercent > 0 ? "+" : ""}
                      {extPercent.toFixed(2)}%
                    </span>
                  );
                })()}
                {marketQuote.extendedQuoteTime && <small>{marketQuote.extendedQuoteTime}</small>}
              </div>
            )}
            <p>
              {marketQuote.isMarketOpen === null
                ? "Latest available quote"
                : marketQuote.isMarketOpen ? "Market open" : "Market closed"}
              {marketQuote.quoteTime && <><span aria-hidden="true"> · </span>Quote {marketQuote.quoteTime}</>}
              <span aria-hidden="true"> · </span>{marketQuote.provider}
              <span aria-hidden="true"> · </span>For information only
            </p>
            <div className="market-snapshot-actions">
              <button
                type="button"
                className="market-snapshot-graph-btn"
                onClick={() => handleOpenStockGraph({
                  symbol: marketQuote.exchange ? `${marketQuote.symbol}:${marketQuote.exchange}` : marketQuote.symbol,
                  topic: marketQuote.topic || selectedTopic,
                })}
                title={`View ${marketQuote.symbol} stock price vs. news graph`}
              >
                📊 Price vs. News
              </button>
            </div>
          </section>
        )}
        {marketNotice && marketNotice.topic.toLowerCase() === selectedTopic.toLowerCase() && (
          <section className="market-snapshot market-snapshot-unmatched" aria-label={`Market status for ${selectedTopic}`}>
            <div className="market-match">
              <span className="market-unmatched-mark" aria-hidden="true">?</span>
              <div>
                <small>Market status</small>
                <strong>No match</strong>
              </div>
            </div>
            <div className="market-company">
              <strong>{selectedTopic}</strong>
              <span>{marketNotice.message}</span>
            </div>
            <button type="button" className="market-set-ticker" onClick={openTickerEditor}>Set ticker</button>
          </section>
        )}

        {articleStore && (
          <nav className="history-tabs" aria-label="Choose latest, history, or bookmarked stories">
            <button type="button" className={feedView === "latest" ? "active" : ""} aria-pressed={feedView === "latest"} onClick={() => changeFeedView("latest")}>Latest <span>{articles.length}</span></button>
            <button type="button" className={feedView === "history" ? "active" : ""} aria-pressed={feedView === "history"} onClick={() => changeFeedView("history")}>History <span>{historyTotal}</span></button>
            <button type="button" className={feedView === "bookmarks" ? "active" : ""} aria-pressed={feedView === "bookmarks"} onClick={() => changeFeedView("bookmarks")}>Bookmarks <span>{bookmarkTotal}</span></button>
          </nav>
        )}

        {articleStore && feedView !== "latest" && (
          <form className="history-search" role="search" onSubmit={submitHistorySearch}>
            <label htmlFor="history-search">Search {feedView === "bookmarks" ? "bookmarks" : "history"}</label>
            <div>
              <input
                id="history-search"
                type="search"
                value={historySearchInput}
                onChange={(event) => setHistorySearchInput(event.target.value)}
                placeholder="Article text, titles, summaries, publishers or topics"
                maxLength={100}
              />
              {historySearch && <button type="button" className="history-search-clear" onClick={clearHistorySearch}>Clear</button>}
              <VoiceMicButton
                label={`Voice search ${feedView === "bookmarks" ? "bookmarks" : "history"}`}
                disabled={historyLoading}
                onVoiceCommand={(cmd) => {
                  const q = cmd.query.slice(0, 100);
                  setHistorySearchInput(q);
                  setHistorySearch(q);
                  void loadHistoryPage(feedView, q, 0, selectedTopic, selectedProvider);
                }}
                onError={setNotice}
              />
              <button type="submit" disabled={historyLoading}>Search</button>
            </div>
          </form>
        )}

        {preferences.topics.length > 0 && (
          <>
          <div className="filter-stack-sentinel" ref={filterStackSentinelElement} aria-hidden="true" />
          <div
            className={[
              "filter-stack",
              preferences.showTopicFiltersWhenPinned ? "" : "hide-topic-filters-when-pinned",
              preferences.showSourceFiltersWhenPinned ? "" : "hide-source-filters-when-pinned",
            ].filter(Boolean).join(" ")}
            ref={filterStackElement}
          >
            <div className="filter-sticky-heading">
              <div className="filter-sticky-title">
                <span>{feedView === "latest" ? "Current topic" : feedView}</span>
                <strong>{selectedTopic === ALL_TOPICS ? feedTitle : selectedTopic}</strong>
              </div>
              <div className="filter-sticky-summary">
                {marketQuote && marketQuote.topic.toLowerCase() === selectedTopic.toLowerCase() && (
                  <span
                    className="filter-sticky-market"
                    aria-label={`${marketQuote.symbol} ${formatMarketPrice(marketQuote.price, marketQuote.currency)}, ${marketQuote.percentChange >= 0 ? "up" : "down"} ${Math.abs(marketQuote.percentChange).toFixed(2)} percent${hasExtendedMarketQuote(marketQuote) ? `, ${getExtendedMarketSessionLabel(marketQuote.extendedSession, "short")} ${formatMarketPrice(marketQuote.extendedPrice, marketQuote.currency)}` : ""}`}
                  >
                    <b>{marketQuote.symbol}</b>
                    <MarketSparkline
                points={marketQuote.sparkline}
                isPositive={marketQuote.percentChange >= 0}
                width={68}
                height={22}
              />
              <strong>{formatMarketPrice(marketQuote.price, marketQuote.currency)}</strong>
                    <em className={marketQuote.percentChange > 0 ? "positive" : marketQuote.percentChange < 0 ? "negative" : "unchanged"}>
                      {marketQuote.percentChange > 0 ? "+" : ""}{marketQuote.percentChange.toFixed(2)}%
                    </em>
                    {hasExtendedMarketQuote(marketQuote) && (
                      <span className="filter-sticky-market-extended">
                        {marketQuote.extendedSession === "pre-market" ? "PM" : "AH"} {formatMarketPrice(marketQuote.extendedPrice, marketQuote.currency)}
                      </span>
                    )}
                  </span>
                )}
                {marketNotice && marketNotice.topic.toLowerCase() === selectedTopic.toLowerCase() && (
                  <button type="button" className="filter-sticky-market unresolved" title={marketNotice.message} onClick={openTickerEditor}>
                    <b>No stock match</b>
                    <strong>Set ticker</strong>
                  </button>
                )}
                <small>{filteredArticles.length} {filteredArticles.length === 1 ? "story" : "stories"}</small>
              </div>
            </div>
            <div className="topic-filter-section">
              <button
                type="button"
                className="source-filters-toggle topic-filters-toggle"
                aria-expanded={topicsExpanded}
                aria-controls="topic-filter-content"
                onClick={() => {
                  if (topicsExpanded) {
                    setTopicPickerOpen(false);
                    setTopicPickerQuery("");
                  }
                  setTopicsExpanded((current) => !current);
                }}
              >
                <span className="filter-label">Topics</span>
                <span className="source-filter-summary">
                  <span>{selectedTopic === ALL_TOPICS ? "All topics" : selectedTopic}</span>
                  <b>{filteredArticles.length} {filteredArticles.length === 1 ? "story" : "stories"}</b>
                </span>
                <span className="source-filter-toggle-action">{topicsExpanded ? "Hide" : "Change"} <b aria-hidden="true">{topicsExpanded ? "\u2212" : "+"}</b></span>
              </button>
              {topicsExpanded && (
                <div id="topic-filter-content">
            <nav className="topic-filters" aria-label="Filter stories by followed topic">
              <span className="filter-label">Topics</span>
              <button type="button" className={selectedTopic === ALL_TOPICS ? "active" : ""} aria-pressed={selectedTopic === ALL_TOPICS} onClick={() => selectTopicFilter(ALL_TOPICS)}>All <span>{feedView === "latest" ? viewedArticles.length : historyFilterTotal}</span></button>
              {feedView === "latest" && (
                <button
                  type="button"
                  className="topic-next topic-next-unread"
                  disabled={!nextUnreadTopic}
                  onClick={() => nextUnreadTopic && selectTopicFilter(nextUnreadTopic)}
                  title={nextUnreadTopic
                    ? `Go to the next topic with unread stories: ${nextUnreadTopic}`
                    : selectedTopic === ALL_TOPICS ? "All topics are caught up" : "No other topic has unread stories"}
                >
                  {nextUnreadTopic
                    ? <>Next unread: <strong>{nextUnreadTopic}</strong></>
                    : selectedTopic === ALL_TOPICS ? "All caught up" : "No other unread"}
                </button>
              )}
              {visibleTopicFilters.map((topic) => (
                <button
                  type="button"
                  key={topic}
                  className={selectedTopic === topic ? "active" : ""}
                  aria-pressed={selectedTopic === topic}
                  aria-label={`${topic}, ${topicCounts[topic] ?? 0} stories${topicHasUnread[topic] ? ", unread news" : ""}`}
                  onClick={() => selectTopicFilter(topic)}
                >
                  {topic}
                  {topicHasUnread[topic] && <i className="topic-unread-indicator" aria-hidden="true" />}
                  <span>{topicCounts[topic] ?? 0}</span>
                </button>
              ))}
              {preferences.topics.length > visibleTopicFilters.length && (
                <button
                  type="button"
                  className={topicPickerOpen ? "topic-more active" : "topic-more"}
                  aria-expanded={topicPickerOpen}
                  aria-controls="topic-filter-picker"
                  onClick={() => {
                    setSourcePickerOpen(false);
                    setSourcePickerQuery("");
                    setTopicPickerOpen((current) => !current);
                  }}
                >
                  More topics <span>{preferences.topics.length - visibleTopicFilters.length}</span>
                </button>
              )}
              {preferences.topics.length > 0 && (
                <button
                  type="button"
                  className="topic-pulse-trigger"
                  onClick={() => setEntityPulseOpen(true)}
                  title="View followed topics pulse and momentum"
                  aria-label="View followed topics pulse and momentum"
                >
                  📊 Pulse
                </button>
              )}
            </nav>
            {topicPickerOpen && (
              <div className="topic-filter-picker" id="topic-filter-picker">
                <div className="topic-filter-picker-heading">
                  <div><strong>Choose a topic</strong><span>{preferences.topics.length} followed</span></div>
                  <button type="button" onClick={() => setTopicPickerOpen(false)} aria-label="Close topic picker">&#215;</button>
                </div>
                <div className="voice-input-row">
                  <input
                    type="search"
                    value={topicPickerQuery}
                    onChange={(event) => setTopicPickerQuery(event.target.value)}
                    placeholder="Find a followed topic"
                    aria-label="Find a followed topic"
                  />
                  <VoiceMicButton
                    label="Speak a followed topic"
                    onVoiceCommand={(cmd) => {
                      if (cmd.intent === "all-topics") {
                        selectTopicFilter(ALL_TOPICS);
                        return;
                      }
                      if (cmd.intent === "follow" && cmd.query) {
                        addTopic(cmd.query);
                        setTopicPickerOpen(false);
                        return;
                      }
                      const exact = preferences.topics.find((t) => t.toLowerCase() === cmd.query.toLowerCase());
                      if (exact) {
                        selectTopicFilter(exact);
                      } else {
                        setTopicPickerQuery(cmd.query);
                      }
                    }}
                    onError={setNotice}
                  />
                </div>
                <div className="topic-filter-picker-grid">
                  {pickerTopics.map((topic) => (
                    <button
                      type="button"
                      key={topic}
                      className={selectedTopic === topic ? "active" : ""}
                      aria-pressed={selectedTopic === topic}
                      aria-label={`${topic}, ${topicCounts[topic] ?? 0} stories${topicHasUnread[topic] ? ", unread news" : ""}`}
                      onClick={() => selectTopicFilter(topic)}
                    >
                      <span>
                        {topic}
                        {topicHasUnread[topic] && <i className="topic-unread-indicator" aria-hidden="true" />}
                      </span>
                      <b>{topicCounts[topic] ?? 0}</b>
                    </button>
                  ))}
                  {pickerTopics.length === 0 && <p>No followed topics match that search.</p>}
                </div>
              </div>
            )}
                </div>
              )}
            </div>
            {availableProviders.length > 0 && (
              <div className="source-filter-section">
                <button
                  type="button"
                  className="source-filters-toggle"
                  aria-expanded={sourcesExpanded}
                  aria-controls="source-filter-content"
                  onClick={() => {
                    if (sourcesExpanded) {
                      setSourcePickerOpen(false);
                      setSourcePickerQuery("");
                    }
                    setSourcesExpanded((current) => !current);
                  }}
                >
                  <span className="filter-label">Sources</span>
                  <span className="source-filter-summary">
                    <span>{selectedProvider === ALL_PROVIDERS ? "All sources" : selectedProvider}</span>
                    <b>{filteredArticles.length} {filteredArticles.length === 1 ? "story" : "stories"}</b>
                  </span>
                  <span className="source-filter-toggle-action">{sourcesExpanded ? "Hide" : "Change"} <b aria-hidden="true">{sourcesExpanded ? "\u2212" : "+"}</b></span>
                </button>
                {sourcesExpanded && (
                  <div id="source-filter-content">
                    <nav className="source-filters" aria-label="Filter stories by news source">
                      <button type="button" className={selectedProvider === ALL_PROVIDERS ? "active" : ""} aria-pressed={selectedProvider === ALL_PROVIDERS} onClick={() => selectProviderFilter(ALL_PROVIDERS)}>All sources <span>{feedView === "latest" ? topicFilteredArticles.length : historyFilterTotal}</span></button>
                      {visibleSourceFilters.map((provider) => (
                        <button type="button" key={provider} className={selectedProvider === provider ? "active" : ""} aria-pressed={selectedProvider === provider} onClick={() => selectProviderFilter(provider)}>{provider} <span>{providerCounts[provider] ?? 0}</span></button>
                      ))}
                      {availableProviders.length > VISIBLE_SOURCE_FILTERS && (
                        <button
                          type="button"
                          className={sourcePickerOpen ? "source-more active" : "source-more"}
                          aria-expanded={sourcePickerOpen}
                          aria-controls="source-filter-picker"
                          onClick={() => {
                            setTopicPickerOpen(false);
                            setTopicPickerQuery("");
                            setSourcePickerOpen((current) => !current);
                          }}
                        >
                          More sources <span>{availableProviders.length - visibleSourceFilters.length}</span>
                        </button>
                      )}
                    </nav>
                    {sourcePickerOpen && (
                      <div className="topic-filter-picker source-filter-picker" id="source-filter-picker">
                        <div className="topic-filter-picker-heading">
                          <div><strong>Choose a source</strong><span>{availableProviders.length} available</span></div>
                          <button type="button" onClick={() => setSourcePickerOpen(false)} aria-label="Close source picker">&#215;</button>
                        </div>
                        <input
                          type="search"
                          value={sourcePickerQuery}
                          onChange={(event) => setSourcePickerQuery(event.target.value)}
                          placeholder="Find a news source"
                          aria-label="Find a news source"
                        />
                        <div className="topic-filter-picker-grid">
                          {pickerProviders.map((provider) => (
                            <button
                              type="button"
                              key={provider}
                              className={selectedProvider === provider ? "active" : ""}
                              aria-pressed={selectedProvider === provider}
                              onClick={() => selectProviderFilter(provider)}
                            >
                              <span>{provider}</span><b>{providerCounts[provider] ?? 0}</b>
                            </button>
                          ))}
                          {pickerProviders.length === 0 && <p>No sources match that search.</p>}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="filter-stack-spacer" ref={filterStackSpacerElement} aria-hidden="true" />
          </>
        )}

        {notice && <p className="feed-notice" role="status">{notice}</p>}
        {currentDateResult?.notice && <p className="feed-notice" role="status">{currentDateResult.notice}</p>}

        {dateSearchLoading ? (
          <div className="loading-list" aria-label="Loading stories in date range">{Array.from({ length: 4 }, (_, index) => <div className="loading-row" key={index} />)}</div>
        ) : currentDateResult?.error ? (
          <div className="message-card" role="alert"><h3>Couldn&apos;t search these dates.</h3><p>{currentDateResult.error}</p><button type="button" onClick={() => setDateRange({ ...currentDateResult.range })}>Try again</button></div>
        ) : activeDateRange && filteredArticles.length === 0 ? (
          <div className="message-card"><h3>No stories found in this date range.</h3><p>Try a wider date range or choose All sources.</p><button type="button" onClick={clearDateRange}>Clear dates</button></div>
        ) : feedView !== "latest" && historyError ? (
          <div className="message-card" role="alert"><p className="message-kicker">History unavailable</p><h3>We couldn&apos;t load your saved stories.</h3><p>{historyError}</p><button onClick={() => void loadHistoryPage(feedView, historySearch, 0, selectedTopic, selectedProvider)}>Try again</button></div>
        ) : feedView !== "latest" && historyLoading && historyArticles.length === 0 ? (
          <div className="loading-list" aria-label="Loading saved stories">{Array.from({ length: 4 }, (_, index) => <div className="loading-row" key={index} />)}</div>
        ) : feedView !== "latest" && filteredArticles.length === 0 ? (
          historySearch || selectedTopic !== ALL_TOPICS || selectedProvider !== ALL_PROVIDERS ? (
            <div className="message-card"><p className="message-kicker">No matches</p><h3>Try broader filters.</h3><p>No saved stories match the current search and filters. Search checks available article text, titles, summaries, publishers and topics.</p><button onClick={clearHistoryFiltersAndSearch}>Clear search and filters</button></div>
          ) : (
            <div className="message-card"><p className="message-kicker">Nothing saved here yet</p><h3>{feedView === "bookmarks" ? "Bookmark a story to keep it." : "Refresh your briefing to build history."}</h3><p>{feedView === "bookmarks" ? "Use the bookmark button beside any story. Bookmarks are never removed by automatic cleanup." : "Signal stores refreshed stories in your account and removes old unbookmarked items using your cleanup setting."}</p></div>
          )
        ) : preferences.topics.length === 0 && feedView === "latest" ? (
          <div className="message-card"><p className="message-kicker">Your briefing is empty</p><h3>Add a topic to begin.</h3><p>Your followed topics will appear here as filters, with everything combined under All.</p></div>
        ) : enabledSourceCount === 0 && feedView === "latest" ? (
          <div className="message-card"><p className="message-kicker">No sources selected</p><h3>Choose where Signal should look.</h3><p>Turn on Google News or GDELT, or add a publisher RSS feed.</p></div>
        ) : error && feedView === "latest" && !activeDateRange ? (
          <div className="message-card" role="alert"><p className="message-kicker">The signal dropped</p><h3>We couldn&apos;t gather the latest stories.</h3><p>{error}</p><button onClick={() => void loadNews(preferences, { emailSummary: true })}>Try again</button></div>
        ) : loading && articles.length === 0 && feedView === "latest" && !activeDateRange ? (
          <div className="loading-list" aria-label="Loading recent stories">{Array.from({ length: 4 }, (_, index) => <div className="loading-row" key={index} />)}</div>
        ) : filteredArticles.length === 0 ? (
          <div className="message-card"><p className="message-kicker">No coverage found</p><h3>Try a broader filter.</h3><p>Choose All sources or use a more general topic to widen the signal.</p></div>
        ) : (
          <>
            <ol className="story-list" ref={storyListElement}>
              {visibleFeedItems.map(({ article, cluster }, index) => (
                <StoryFeedItem
                  key={article.url}
                  article={article}
                  cluster={cluster}
                  index={index}
                  watchMatch={watchMatchUrlSet.has(article.url)}
                  isStaged={stagedUrlSet.has(article.url)}
                  isSharing={sharingUrls.has(article.url)}
                  isBookmarking={bookmarkingUrls.has(article.url)}
                  canDiscuss={Boolean(onOpenDiscussion)}
                  canBookmark={Boolean(articleStore)}
                  onOpenReader={handleOpenStoryReader}
                  onInterrogate={handleInterrogateStory}
                  onOpenAudiogram={handleOpenAudiogram}
                  onToggleDossier={handleToggleDossier}
                  onOpenDiscussion={handleOpenStoryDiscussion}
                  onOpenShare={handleOpenStoryShare}
                  onCompareCluster={handleCompareCluster}
                  onToggleBookmark={handleToggleStoryBookmark}
                  onOpenStockGraph={handleOpenStockGraph}
                  onMuteStory={handleMuteStory}
                  onSaveToCollection={handleSaveToCollection}
                />
              ))}
            </ol>
            {hasMoreFeedItems && (
              <div ref={feedSentinelElement} className="feed-load-more">
                <button
                  type="button"
                  onClick={() => setVisibleFeedCount((count) => Math.min(clusteredFeedItems.length, count + FEED_BATCH_SIZE))}
                >
                  Show {Math.min(FEED_BATCH_SIZE, clusteredFeedItems.length - visibleFeedItems.length)} more ({clusteredFeedItems.length - visibleFeedItems.length} remaining)
                </button>
              </div>
            )}
            {feedView !== "latest" && historyHasMore && (
              <div className="history-load-more">
                <button
                  type="button"
                  disabled={historyLoading}
                  onClick={() => void loadHistoryPage(feedView, historySearch, historyArticles.length, selectedTopic, selectedProvider)}
                >
                  {historyLoading ? "Loading…" : `Load ${Math.min(HISTORY_PAGE_SIZE, historyMatchingTotal - historyArticles.length)} more`}
                </button>
                <span>{historyArticles.length} of {historyMatchingTotal} loaded</span>
              </div>
            )}
          </>
        )}
      </section>
      </div>

      {friendShareArticle && (
        <div
          className="topic-confirmation-backdrop friend-share-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeFriendShare();
          }}
        >
          <section
            className="topic-confirmation friend-share-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="friend-share-title"
            aria-describedby="friend-share-description"
          >
            <p className="topic-confirmation-kicker">Share in Signal</p>
            <h2 id="friend-share-title">Share this story.</h2>
            <p id="friend-share-description">
              Signal saves the version you are viewing, including its translation. Anyone with the link can read it without signing in.
            </p>
            <div className="friend-share-story">
              <small>{friendShareArticle.source}</small>
              <strong>{friendShareArticle.title}</strong>
            </div>
            {friendShareLoading ? (
              <p className="friend-share-status" role="status">Saving your Signal story page…</p>
            ) : friendShareFriends.length > 0 ? (
              <div className="friend-share-list" role="list" aria-label="Signal friends">
                {friendShareFriends.map((friend) => (
                  <button
                    type="button"
                    role="listitem"
                    key={friend.userId}
                    disabled={Boolean(friendShareBusy)}
                    onClick={() => void shareStoryWithFriend(friend)}
                  >
                    <span className="friend-share-avatar" aria-hidden="true">
                      <b>{friend.name.trim().charAt(0).toUpperCase()}</b>
                      <img
                        src={friend.profilePhotoUrl}
                        alt=""
                        onError={(event) => { event.currentTarget.hidden = true; }}
                      />
                    </span>
                    <span>
                      <strong>{friend.name}</strong>
                      <small>{friend.isOnline ? "Online now" : "Offline · email notification"}</small>
                    </span>
                    <b>{friendShareBusy === friend.userId ? "Sending…" : "Send"}</b>
                  </button>
                ))}
              </div>
            ) : friendShareStore ? (
              <div className="friend-share-empty">
                <p>You do not have any accepted Signal friends yet.</p>
                {onOpenCommunity && (
                  <button type="button" onClick={() => {
                    closeFriendShare();
                    onOpenCommunity();
                  }}>
                    Find friends
                  </button>
                )}
              </div>
            ) : null}
            {friendShareError && <p className="friend-share-status error" role="alert">{friendShareError}</p>}
            {friendShareUrl && <div className="friend-share-link">
              <label htmlFor="hosted-story-link">Your Signal story link</label>
              <div className="friend-share-link-row">
                <input id="hosted-story-link" value={friendShareUrl} readOnly onFocus={(event) => event.currentTarget.select()} />
                <button type="button" disabled={friendShareLoading || Boolean(friendShareBusy)}
                  onClick={() => void copyStoryLink()}>{friendShareCopied ? "Copied" : "Copy link"}</button>
              </div>
              <a href={friendShareUrl} target="_blank" rel="noreferrer">Preview shared page ↗</a>
              {friendShareCopied && <p role="status">Link copied. It is ready to paste.</p>}
              {friendShareSummaryOnly && <p>Only the headline and feed summary are available for this story. The shared page links to the full article.</p>}
            </div>}
            <div className="topic-confirmation-actions friend-share-actions">
              <button
                type="button"
                disabled={!friendShareUrl || friendShareLoading || Boolean(friendShareBusy)}
                onClick={() => void shareStoryExternally(friendShareArticle, friendShareUrl)}
              >
                More sharing options
              </button>
              <button
                ref={friendShareCloseButton}
                type="button"
                disabled={Boolean(friendShareBusy)}
                onClick={closeFriendShare}
              >
                Close
              </button>
            </div>
          </section>
        </div>
      )}

      {topicPendingRemoval && (
        <div
          className="topic-confirmation-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeTopicRemovalConfirmation();
          }}
        >
          <section
            className="topic-confirmation"
            role="dialog"
            aria-modal="true"
            aria-labelledby="topic-confirmation-title"
            aria-describedby="topic-confirmation-description"
          >
            <p className="topic-confirmation-kicker">Confirm unfollow</p>
            <h2 id="topic-confirmation-title">Stop following {topicPendingRemoval}?</h2>
            <p id="topic-confirmation-description">
              Signal will stop gathering new coverage for this topic. Its existing History and Bookmarks will remain available.
            </p>
            <div className="topic-confirmation-actions">
              <button ref={topicRemovalCancelButton} type="button" onClick={closeTopicRemovalConfirmation}>
                Keep following
              </button>
              <button type="button" className="danger" onClick={confirmTopicRemoval}>
                Unfollow {topicPendingRemoval}
              </button>
            </div>
          </section>
        </div>
      )}

      {weatherLocationOpen && (
        <div
          className="topic-confirmation-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeWeatherLocationEditor();
          }}
        >
          <section
            className="topic-confirmation weather-location-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="weather-location-title"
            aria-describedby="weather-location-description"
          >
            <p className="topic-confirmation-kicker">Weather location</p>
            <h2 id="weather-location-title">Choose your forecast location.</h2>
            <p id="weather-location-description">
              Search for a city, town, or region. Signal will remember your choice for future visits.
              Device location shows your town when it can be identified.
            </p>
            <form className="weather-location-search" onSubmit={(event) => void searchWeatherLocations(event)}>
              <input
                ref={weatherLocationInput}
                type="search"
                value={weatherLocationQuery}
                onChange={(event) => setWeatherLocationQuery(event.target.value)}
                placeholder="For example, Auckland or Taipei"
                aria-label="Search for a weather location"
                maxLength={120}
              />
              <button type="submit" disabled={weatherLocationSearching}>
                {weatherLocationSearching ? "Searching…" : "Search"}
              </button>
            </form>
            {weatherLocationError && <p className="weather-location-error" role="alert">{weatherLocationError}</p>}
            {weatherLocationResults.length > 0 && (
              <div className="weather-location-results" role="list" aria-label="Matching weather locations">
                {weatherLocationResults.map((location) => (
                  <button
                    type="button"
                    role="listitem"
                    key={`${location.id}:${location.latitude}:${location.longitude}`}
                    onClick={() => chooseWeatherLocation(location)}
                  >
                    <strong>{location.name}</strong>
                    <small>{[location.admin1, location.country].filter(Boolean).join(", ")}</small>
                  </button>
                ))}
              </div>
            )}
            <div className="weather-speech-settings">
              <label><input type="checkbox" checked={weatherAudio.enabled} onChange={(event) => weatherAudio.changeEnabled(event.target.checked)} />Read weather on opening</label>
              <p>Reads once per day and again when the weather condition changes.</p>
              <div className="topic-confirmation-actions">
                <button type="button" disabled={!weatherAudio.available} onClick={weatherAudio.read}>Read weather now</button>
                <button type="button" disabled={weatherAudio.status !== "playing" && weatherAudio.status !== "starting" && weatherAudio.status !== "paused"} onClick={weatherAudio.stop}>Stop reading</button>
              </div>
              {weatherAudio.status === "blocked" && <p role="status">Tap Read weather now to allow audio playback.</p>}
              {weatherAudio.status === "unavailable" && <p role="status">Weather audio is unavailable. Try Read weather now again.</p>}
            </div>
            <div className="topic-confirmation-actions weather-location-actions">
              <button type="button" onClick={useDeviceWeatherLocation}>
                Use my device location
              </button>
              <button type="button" onClick={closeWeatherLocationEditor}>
                Close
              </button>
            </div>
          </section>
        </div>
      )}

      {secondaryTimeZoneOpen && (
        <div
          className="topic-confirmation-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeSecondaryTimeZoneEditor();
          }}
        >
          <section
            className="topic-confirmation weather-location-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="secondary-time-zone-title"
            aria-describedby="secondary-time-zone-description"
          >
            <p className="topic-confirmation-kicker">Additional clock</p>
            <h2 id="secondary-time-zone-title">Add another time zone.</h2>
            <p id="secondary-time-zone-description">
              Search for a city or region. Its current time will appear beside your local clock.
            </p>
            <form className="weather-location-search" onSubmit={(event) => void searchSecondaryTimeZones(event)}>
              <input
                ref={secondaryTimeZoneInput}
                type="search"
                value={secondaryTimeZoneQuery}
                onChange={(event) => setSecondaryTimeZoneQuery(event.target.value)}
                placeholder="For example, London or Taipei"
                aria-label="Search for an additional time zone"
                maxLength={120}
              />
              <button type="submit" disabled={secondaryTimeZoneSearching}>
                {secondaryTimeZoneSearching ? "Searching…" : "Search"}
              </button>
            </form>
            {secondaryTimeZoneError && <p className="weather-location-error" role="alert">{secondaryTimeZoneError}</p>}
            {secondaryTimeZoneResults.length > 0 && (
              <div className="weather-location-results" role="list" aria-label="Matching time zones">
                {secondaryTimeZoneResults.map((location) => (
                  <button
                    type="button"
                    role="listitem"
                    key={`${location.id}:${location.timezone}`}
                    onClick={() => chooseSecondaryTimeZone(location)}
                  >
                    <strong>{location.name}</strong>
                    <small>
                      {[location.admin1, location.country].filter(Boolean).join(", ")}
                      {location.timezone ? ` · ${location.timezone.replaceAll("_", " ")}` : ""}
                    </small>
                  </button>
                ))}
              </div>
            )}
            <div className="topic-confirmation-actions weather-location-actions">
              {preferences.secondaryTimeZone && (
                <button type="button" className="danger" onClick={removeSecondaryTimeZone}>
                  Remove clock
                </button>
              )}
              <button type="button" onClick={closeSecondaryTimeZoneEditor}>
                Close
              </button>
            </div>
          </section>
        </div>
      )}

      {installHelpOpen && (
        <div
          className="topic-confirmation-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeInstallHelp();
          }}
        >
          <section
            className="topic-confirmation app-install-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="app-install-title"
            aria-describedby="app-install-description"
          >
            <p className="topic-confirmation-kicker">Install Signal</p>
            <h2 id="app-install-title">Keep your briefing one tap away.</h2>
            <p id="app-install-description">
              Your browser does not currently offer its one-tap install prompt. You can still add Signal to this device.
            </p>
            {iosInstall ? (
              <ol className="app-install-steps">
                <li>Open Signal in Safari.</li>
                <li>Tap the Share button.</li>
                <li>Choose <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</li>
              </ol>
            ) : (
              <ul className="app-install-steps">
                <li>Chrome or Edge: open the browser menu and choose <strong>Install Signal</strong> or <strong>Install app</strong>.</li>
                <li>Android: open the browser menu and choose <strong>Add to Home screen</strong>.</li>
                <li>Safari on Mac: choose <strong>File → Add to Dock</strong>.</li>
              </ul>
            )}
            <div className="topic-confirmation-actions">
              <button ref={installHelpCloseButton} type="button" onClick={closeInstallHelp}>
                Got it
              </button>
            </div>
          </section>
        </div>
      )}

      {!(readerArticle && readerMinimized) && !(headlineQueue && headlinesMinimized) && !dailyBriefingMinimized
        && (weatherAudio.status === "playing" || weatherAudio.status === "starting" || weatherAudio.status === "paused") && (
          <MinimizedAudioPlayer
            title="Local weather briefing"
            statusLabel={weatherAudio.status === "starting" ? "Starting audio…" : weatherAudio.status === "paused" ? "Paused" : "Playing"}
            playing={weatherAudio.status === "playing"}
            playbackDisabled={weatherAudio.status === "starting"}
            onTogglePlayback={weatherAudio.togglePause}
            onClose={weatherAudio.stop}
          />
        )}
      {readerArticle && readerMinimized && (
        <MinimizedAudioPlayer
          title={readerTranslation?.title ?? readerArticle.title}
          statusLabel={readerAudioControl?.active ? readerAudioControl.label : undefined}
          playing={readerAudioControl?.playing}
          playbackDisabled={readerAudioControl?.disabled}
          onTogglePlayback={readerAudioControl?.active ? readerAudioControl.toggle : undefined}
          onRestore={() => setReaderMinimized(false)}
          onClose={closeArticleReader}
        />
      )}
      {readerArticle && (
        <div
          className="article-reader-backdrop"
          style={readerMinimized ? { display: "none" } : undefined}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeArticleReader();
          }}
        >
          <section
            className={`article-reader${readerAudioControl?.active ? " has-audio-bar" : ""}`}
            role="dialog"
            aria-modal={!readerMinimized}
            aria-labelledby="article-reader-title"
            data-highlight-article-url={readerArticle.url}
            data-highlight-article-title={readerArticle.title}
            data-highlight-article-source={readerArticle.source}
          >
            <header className="article-reader-header">
              <div className="article-reader-toolbar">
                <div className="article-reader-toolbar-top">
                  <span className="article-reader-kicker"><span className="pulse" /> Signal reader</span>
                  <button
                    ref={readerCloseButton}
                    type="button"
                    className="article-reader-close"
                    onClick={closeArticleReader}
                    aria-label="Close article reader"
                  >
                    &#215;
                  </button>
                </div>
                <div className="article-reader-actions">
                  <button type="button" className="article-reader-share" aria-label="Minimize audio player" onClick={() => {
                    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
                    if (headlineQueue) { headlineFullscreenRequested.current = false; setHeadlinesMinimized(true); }
                    setReaderMinimized(true);
                  }}>Minimize</button>
                  {articleStore && (
                    <StoryBookmarkButton
                      article={readerArticle}
                      busy={bookmarkingUrls.has(readerArticle.url)}
                      onToggle={() => void toggleBookmark(readerArticle)}
                    />
                  )}
                  <button type="button" className="article-reader-share" disabled={readerContent.status === "loading" || sharingUrls.has(readerArticle.url)}
                    onClick={(event) => void openStoryShare(readerArticle, event.currentTarget)}>
                    <ShareIcon /> Share
                  </button>
                  <button type="button" className="article-reader-follow" aria-pressed={followReading}
                    onClick={() => setFollowReading((current) => !current)} title="Keep the spoken section in view">
                    Follow reading
                  </button>
                  <button
                    type="button"
                    className="article-reader-share"
                    onClick={() => {
                      setInterrogateArticle({
                        ...readerArticle,
                        paragraphs: readerContent.status === "ready" ? readerContent.article.paragraphs : undefined,
                      });
                    }}
                    title="Socratic Fact-Check & Interrogation"
                  >
                    ⚖️ Interrogate
                  </button>
                  <button
                    type="button"
                    className="article-reader-share"
                    onClick={() => setAudiogramTarget({
                      title: readerArticle.title,
                      excerpt:
                        readerArticle.summary ||
                        (readerContent.status === "ready" ? readerContent.article.paragraphs[0] : undefined),
                      source: readerArticle.source,
                      url: readerArticle.url,
                    })}
                    title="Clip Social Soundbite & Audiogram"
                  >
                    🎙️ Soundbite
                  </button>
                  <button
                    type="button"
                    className="article-reader-share"
                    onClick={() => handleSaveToCollection(readerArticle)}
                    title="Save to a private or shared reading list"
                  >
                    📚 List
                  </button>
                  <button
                    type="button"
                    className="article-reader-share"
                    onClick={() => {
                      setClippingVaultArticleUrl(readerArticle.url);
                      setClippingVaultOpen(true);
                    }}
                    title="View saved highlights and margin notes"
                  >
                    📝 Notes{readerHighlights.length > 0 ? ` (${readerHighlights.length})` : ""}
                  </button>
                  <button
                    type="button"
                    className="article-reader-share"
                    onClick={() => handleMuteStory(readerArticle)}
                    title="Mute keyword, publisher, or snooze topic"
                  >
                    🔕 Mute
                  </button>
                  <a href={readerOriginalUrl} target="_blank" rel="noreferrer">
                    Open original <span aria-hidden="true">&#8599;</span>
                  </a>
                </div>
              </div>
              <div className="article-reader-meta">
                <span>{readerArticle.source}</span>
                {readerArticle.publishedAt && <span>{formatAge(readerArticle.publishedAt)}</span>}
                <button
                  type="button"
                  className="article-reader-meta-coverage-btn"
                  aria-haspopup="dialog"
                  onClick={() => setMoreCoverageOpen(true)}
                >
                  More coverage
                </button>
                {readerArticle.marketQuotes && readerArticle.marketQuotes.slice(0, 2).map((q) => {
                  const dir = q.percentChange > 0 ? "positive" : q.percentChange < 0 ? "negative" : "neutral";
                  return (
                    <button
                      key={`${q.symbol}:${q.exchange}`}
                      type="button"
                      className={`story-market-quote-badge ${dir}`}
                      onClick={() => handleOpenStockGraph({
                        symbol: q.exchange ? `${q.symbol}:${q.exchange}` : q.symbol,
                        topic: q.topic || readerArticle.topics[0],
                        highlightUrl: readerArticle.url,
                      })}
                      title={`Stock price recorded for story: ${q.name || q.symbol} ${formatMarketPrice(q.price, q.currency)}${hasExtendedMarketQuote(q) ? ` · ${getExtendedMarketSessionLabel(q.extendedSession, "short")} ${formatMarketPrice(q.extendedPrice, q.currency)}` : ""}`}
                    >
                      📈 {q.symbol} {formatMarketPrice(q.price, q.currency)} ({q.percentChange > 0 ? "+" : ""}{q.percentChange.toFixed(2)}%)
                      {hasExtendedMarketQuote(q) && (
                        <> · {q.extendedSession === "pre-market" ? "PM" : "AH"} {formatMarketPrice(q.extendedPrice, q.currency)}</>
                      )}
                    </button>
                  );
                })}
              </div>
              <h2 id="article-reader-title" lang={readerTranslation?.language} dir="auto"><ArticleReadingText text={readerTranslation?.title ?? readerArticle.title} paragraphIndex={-1} section={readerReading.section} /></h2>
              <p>
                {readerContent.status === "loading"
                  ? "Preparing a clean reading view…"
                  : readerContent.status === "unavailable" ? "Full article text unavailable."
                    : "Reader view prepared from the publisher’s public article."}
              </p>
            </header>
            {readerAudioControl?.active && (
              <div className="article-reader-audio-bar" role="region" aria-label="Article audio controls">
                <button
                  type="button"
                  className="article-reader-audio-toggle"
                  disabled={readerAudioControl.disabled}
                  aria-pressed={readerAudioControl.playing}
                  aria-label={readerAudioControl.playing ? "Pause article reading" : "Play article reading"}
                  onClick={readerAudioControl.toggle}
                >
                  <span className="article-reader-audio-icon" aria-hidden="true">
                    {readerAudioControl.playing ? "❚❚" : "▶"}
                  </span>
                  <span>{readerAudioControl.playing ? "Pause" : "Play"}</span>
                </button>
                <div className="article-reader-audio-status">
                  <div className="article-reader-audio-status-row">
                    <span className="article-reader-audio-label">
                      {readerAudioControl.playing && <span className="pulse" aria-hidden="true" />}
                      <span>{readerAudioControl.label}</span>
                    </span>
                    {readerAudioControl.timeLabel && (
                      <span className="article-reader-audio-time">{readerAudioControl.timeLabel}</span>
                    )}
                  </div>
                  {readerAudioControl.canSeek && readerAudioControl.onSeek ? (
                    <input
                      type="range"
                      className="article-reader-audio-scrub"
                      min={0}
                      max={1000}
                      step={1}
                      value={Math.round((readerAudioControl.progress ?? 0) * 1000)}
                      aria-label="Seek article reading position"
                      onChange={(event) => readerAudioControl.onSeek?.(Number(event.target.value) / 1000)}
                    />
                  ) : (
                    <div className="article-reader-audio-meter" aria-hidden="true">
                      <span style={{ width: `${Math.round((readerAudioControl.progress ?? 0) * 100)}%` }} />
                    </div>
                  )}
                </div>
              </div>
            )}
            <div ref={readerScrollBody} className="article-reader-body">
              {readerContent.status === "unavailable" && <div className="article-reader-state" role="status">
                <strong>Full article text unavailable</strong>
                <p>{readerContent.reason}</p>
                <p>{readerArticle.summary ? "You can still listen to the headline and feed summary." : "You can still listen to the headline."}</p>
                <ArticleAudioPlayer key={readerArticle.url} title={readerArticle.title} source={readerArticle.source}
                  paragraphs={readerSummaryParagraphs} autoPrepare={readerAudioRequested} defaultMode={readerVoiceMode} summaryOnly onReadingSectionChange={updateReaderReading} onPlaybackStateChange={updateReaderAudioControl} />
                {readerSummaryParagraphs.map((paragraph, index) => <p key={index} className="article-reader-summary">
                  <ArticleReadingText text={paragraph} paragraphIndex={index} section={readerReading.section} />
                </p>)}
                <div className="article-reader-state-actions">
                  <button
                    type="button"
                    className="article-reader-open-coverage-btn"
                    disabled={openCoverage.status === "loading"}
                    onClick={() => void searchOpenCoverage(readerArticle)}
                  >
                    {openCoverage.status === "loading"
                      ? "Searching open coverage…"
                      : openCoverage.status === "ready" || openCoverage.status === "empty" || openCoverage.status === "error"
                        ? "Search open coverage again"
                        : "Find open coverage"}
                  </button>
                  <a href={readerOriginalUrl} target="_blank" rel="noreferrer">Read on the publisher’s website &#8599;</a>
                </div>
                {openCoverage.status === "loading" && (
                  <div className="article-reader-open-coverage" aria-live="polite">
                    <div className="article-reader-open-coverage-loading">
                      <span className="article-reader-loader small" aria-hidden="true" />
                      <span>Searching open news sources for readable coverage…</span>
                    </div>
                  </div>
                )}
                {openCoverage.status === "ready" && (
                  <div className="article-reader-open-coverage" aria-live="polite">
                    <div className="article-reader-open-coverage-header">
                      <h3>Open coverage found</h3>
                      {openCoverage.queryUsed && <span className="article-reader-open-coverage-query">{openCoverage.queryUsed}</span>}
                    </div>
                    <p className="article-reader-open-coverage-note">{openCoverage.message}</p>
                    <ul className="article-reader-open-coverage-list">
                      {openCoverage.articles.map((item) => (
                        <li key={item.url} className="article-reader-open-coverage-item">
                          <div className="article-reader-open-coverage-meta">
                            <span>{item.source}</span>
                            {item.publishedAt && <span>{formatAge(item.publishedAt)}</span>}
                          </div>
                          <h4>{item.title}</h4>
                          {item.snippet && <p>{item.snippet}</p>}
                          <div className="article-reader-open-coverage-item-actions">
                            <button type="button" className="primary" onClick={() => openCoverageArticleInReader(item, false)}>
                              Read in Signal
                            </button>
                            <button type="button" onClick={() => openCoverageArticleInReader(item, true)}>
                              Listen
                            </button>
                            <a href={item.url} target="_blank" rel="noreferrer">
                              Open link &#8599;
                            </a>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {(openCoverage.status === "empty" || openCoverage.status === "error") && (
                  <div className="article-reader-open-coverage" aria-live="polite">
                    <p className="article-reader-open-coverage-note">{openCoverage.message}</p>
                  </div>
                )}
                {localSimilarArticles.length > 0 && (
                  <div className="article-reader-open-coverage">
                    <div className="article-reader-open-coverage-header">
                      <h3>Related coverage in your feed</h3>
                    </div>
                    <ul className="article-reader-open-coverage-list">
                      {localSimilarArticles.map((item) => (
                        <li key={item.url} className="article-reader-open-coverage-item">
                          <div className="article-reader-open-coverage-meta">
                            <span>{item.source}</span>
                            {item.publishedAt && <span>{formatAge(item.publishedAt)}</span>}
                          </div>
                          <h4>{item.title}</h4>
                          {item.summary && <p>{item.summary}</p>}
                          <div className="article-reader-open-coverage-item-actions">
                            <button
                              type="button"
                              className="primary"
                              onClick={() => openArticleReader(item, readerCloseButton.current ?? document.body, false, true)}
                            >
                              Try in Signal
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>}
              {readerContent.status === "loading" && (
                <div className="article-reader-state" role="status">
                  <span className="article-reader-loader" aria-hidden="true" />
                  <strong>Preparing article</strong>
                  <p>Signal is checking whether the publisher provides a readable version.</p>
                </div>
              )}
              {readerContent.status === "ready" && (
                <article className="article-reader-content">
                  <ListenLaterButton url={readerArticle.url} title={readerTranslation?.title ?? readerArticle.title} source={readerArticle.source} imageUrl={readerArticle.imageUrl} paragraphs={readerTranslation?.paragraphs ?? readerContent.article.paragraphs} />
                  <ArticleTranslationControls key={`translation-${readerArticle.url}`} url={readerArticle.url} title={readerArticle.title}
                    translated={readerTranslation !== null} onChange={updateReaderTranslation} />
                  {readerTranslation ? <ArticleAudioPlayer key={`${readerArticle.url}-${readerTranslation.language}`}
                    title={readerTranslation.title} source={readerArticle.source} paragraphs={readerTranslation.paragraphs} storyUrl={readerArticle.url} storyImageUrl={readerArticle.imageUrl}
                    onReadingSectionChange={updateReaderReading} onPlaybackStateChange={updateReaderAudioControl} />
                    : <ArticleSummaryPlayer key={readerArticle.url} url={readerArticle.url} title={readerArticle.title} source={readerArticle.source}
                      paragraphs={readerContent.article.paragraphs} storyImageUrl={readerArticle.imageUrl} autoPrepare={readerAudioRequested} defaultMode={readerVoiceMode} onReadingSectionChange={updateReaderReading} onPlaybackStateChange={updateReaderAudioControl} />}
                  {readerArticle.imageUrl && (
                    <figure className="article-reader-figure">
                      <SmartFocalImage
                        className="article-reader-image"
                        src={readerArticle.imageUrl}
                        alt=""
                        eagerAnalysis
                        aiAltFallback
                        decoding="async"
                        referrerPolicy="no-referrer"
                        onError={(event) => { event.currentTarget.hidden = true; }}
                      />
                      <ArticleImageCaption imageUrl={readerArticle.imageUrl} targetLanguage={readerTranslation?.language ?? "en"} />
                    </figure>
                  )}
                  {(readerContent.article.byline || readerContent.article.siteName) && (
                    <p className="article-reader-byline">
                      {[readerContent.article.byline, readerContent.article.siteName]
                        .filter(Boolean)
                        .join(" / ")}
                    </p>
                  )}
                  <ArticleEntities
                    url={readerArticle.url}
                    title={readerTranslation?.title ?? readerArticle.title}
                    paragraphs={readerTranslation?.paragraphs ?? readerContent.article.paragraphs}
                    followedTopics={preferences.topics}
                    onFollow={(entityText) => { addTopic(entityText, { select: false }); }}
                    onOpenTopic={(topic) => {
                      closeArticleReader();
                      if (feedView !== "latest") changeFeedView("latest");
                      selectTopicFilter(topic);
                    }}
                    onFindRelatedStories={(entityText) => setRelatedStoriesEntity(entityText)}
                    liveArticles={articles}
                  />
                  <ArticleKeyPhrases
                    url={readerArticle.url}
                    title={readerTranslation?.title ?? readerArticle.title}
                    paragraphs={readerTranslation?.paragraphs ?? readerContent.article.paragraphs}
                  />
                  {(readerTranslation?.paragraphs ?? readerContent.article.paragraphs).map((paragraph, index) => (
                    <p key={`${index}-${paragraph.slice(0, 24)}`} data-paragraph-index={index} lang={readerTranslation?.language} dir="auto"><ArticleReadingText text={paragraph} paragraphIndex={index} section={readerReading.section} highlights={readerHighlights} onSelectHighlight={() => { setClippingVaultArticleUrl(readerArticle.url); setClippingVaultOpen(true); }} /></p>
                  ))}
                  <div className="article-reader-end">
                    <span>End of reader view</span>
                    <a href={readerOriginalUrl} target="_blank" rel="noreferrer">View original article &#8599;</a>
                  </div>
                </article>
              )}
              {renderArticleComments && (
                <section ref={readerCommentsSection} className="article-reader-comments" aria-labelledby="reader-comments-title">
                  <h3 id="reader-comments-title" tabIndex={-1}>Comments</h3>
                  {renderArticleComments(readerArticle, closeArticleReader, { onTotalChange: setReaderCommentTotal })}
                </section>
              )}
            </div>
            {renderArticleComments && (
              <button
                type="button"
                className="article-reader-comments-jump"
                data-hidden={readerCommentsInView || undefined}
                tabIndex={readerCommentsInView ? -1 : undefined}
                aria-hidden={readerCommentsInView || undefined}
                onClick={jumpToReaderComments}
                aria-label={readerCommentTotal > 0
                  ? `View ${readerCommentTotal} ${readerCommentTotal === 1 ? "comment" : "comments"} or add your own`
                  : "Add a comment"}
                title={readerCommentTotal > 0 ? "View or add comments" : "Add a comment"}
              >
                <CommentIcon />
                <span className="article-reader-comments-jump-label">{readerCommentTotal > 0 ? "Comments" : "Comment"}</span>
                {readerCommentTotal > 0 && <span className="article-reader-comments-jump-count" aria-hidden="true">{readerCommentTotal > 99 ? "99+" : readerCommentTotal}</span>}
              </button>
            )}
          </section>
        </div>
      )}

      {quickTopicSearchOpen && (
        <dialog
          ref={quickTopicSearchDialog}
          className="topic-filter-picker quick-topic-search"
          id="quick-topic-search"
          aria-labelledby="quick-topic-search-title"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              closeQuickTopicSearch();
            }
          }}
          onCancel={(event) => {
            event.preventDefault();
            closeQuickTopicSearch();
          }}
          onClick={(event) => {
            if (event.target !== event.currentTarget) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            if (event.clientX < bounds.left || event.clientX > bounds.right
                || event.clientY < bounds.top || event.clientY > bounds.bottom) {
              closeQuickTopicSearch();
            }
          }}
        >
          <div className="topic-filter-picker-heading">
            <div>
              <strong id="quick-topic-search-title">Search</strong>
              <span aria-live="polite">{quickSearchMode === "text" ? `Search saved ${feedView === "bookmarks" ? "bookmarks" : "stories"}` : `${pickerTopics.length} of ${preferences.topics.length} followed`}</span>
            </div>
            <button type="button" onClick={closeQuickTopicSearch} aria-label="Close search">&#215;</button>
          </div>
          {articleStore && <div className="quick-search-modes" role="group" aria-label="Search mode">
            <button type="button" aria-pressed={quickSearchMode === "topics"} onClick={() => setQuickSearchMode("topics")}>Topics</button>
            <button type="button" aria-pressed={quickSearchMode === "text"} onClick={() => setQuickSearchMode("text")}>Full text</button>
          </div>}
          {quickSearchMode === "text" && articleStore ? (
            <form className="quick-text-search" role="search" onSubmit={submitQuickTextSearch}>
              <label htmlFor="quick-text-query">Search {feedView === "bookmarks" ? "bookmarks" : "all saved stories"}</label>
              <div className="voice-input-row">
                <input ref={quickTopicSearchInput} id="quick-text-query" type="search" value={quickTextQuery} maxLength={100}
                  onChange={(event) => setQuickTextQuery(event.target.value)}
                  placeholder="Enter words to find in stories" aria-describedby="quick-text-help" />
                <VoiceMicButton
                  label="Speak words to search in stories"
                  onVoiceCommand={(cmd) => {
                    const q = cmd.query.slice(0, 100);
                    setQuickTextQuery(q);
                    if (q) {
                      closeQuickTopicSearch();
                      changeFeedView(feedView === "bookmarks" ? "bookmarks" : "history", q);
                    }
                  }}
                  onError={setNotice}
                />
              </div>
              <p id="quick-text-help">Search titles, summaries, publishers, topics and article text captured by Signal Reader. Results include all your {feedView === "bookmarks" ? "bookmarks" : "saved stories"}, across topics and sources.</p>
              <button type="submit" disabled={!quickTextQuery.trim()}>Search stories</button>
            </form>
          ) : <>
          <div className="voice-input-row">
            <input
              ref={quickTopicSearchInput}
              type="search"
              value={topicPickerQuery}
              onChange={(event) => setTopicPickerQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && pickerTopics.length === 1) {
                  event.preventDefault();
                  selectQuickTopic(pickerTopics[0]);
                }
              }}
              placeholder="Find a followed topic"
              aria-label="Find a followed topic"
            />
            <VoiceMicButton
              label="Speak a topic name"
              onVoiceCommand={(cmd) => {
                if (cmd.intent === "all-topics") {
                  selectQuickTopic(ALL_TOPICS);
                  return;
                }
                if (cmd.intent === "follow" && cmd.query) {
                  addTopic(cmd.query);
                  closeQuickTopicSearch();
                  return;
                }
                if (cmd.intent === "search" && cmd.query && articleStore) {
                  closeQuickTopicSearch();
                  changeFeedView(feedView === "bookmarks" ? "bookmarks" : "history", cmd.query.slice(0, 100));
                  return;
                }
                const exact = preferences.topics.find((t) => t.toLowerCase() === cmd.query.toLowerCase());
                if (exact) {
                  selectQuickTopic(exact);
                } else {
                  setTopicPickerQuery(cmd.query);
                }
              }}
              onError={setNotice}
            />
          </div>
          <div className="topic-filter-picker-grid">
            {!topicPickerQuery.trim() && (
              <button type="button" className={selectedTopic === ALL_TOPICS ? "active" : ""}
                aria-pressed={selectedTopic === ALL_TOPICS} onClick={() => selectQuickTopic(ALL_TOPICS)}>
                <span>All topics</span>
              </button>
            )}
            {pickerTopics.map((topic) => (
              <button type="button" key={topic} className={selectedTopic === topic ? "active" : ""}
                aria-pressed={selectedTopic === topic}
                aria-label={`${topic}, ${topicCounts[topic] ?? 0} stories${topicHasUnread[topic] ? ", unread news" : ""}`}
                onClick={() => selectQuickTopic(topic)}>
                <span>{topic}{topicHasUnread[topic] && <i className="topic-unread-indicator" aria-hidden="true" />}</span>
                <b>{topicCounts[topic] ?? 0}</b>
              </button>
            ))}
            {pickerTopics.length === 0 && <p>{preferences.topics.length === 0
              ? "Follow a topic using Add or manage topics to start your briefing."
              : "No followed topics match that search."}</p>}
          </div>
          </>}
        </dialog>
      )}

      {headlineQueue && (
        <HeadlinePlayer
          articles={headlineQueue}
          marketTopic={
            selectedTopic !== ALL_TOPICS
            && headlineQueue.every((item) => item.topics.some((topic) => topic.toLowerCase() === selectedTopic.toLowerCase()))
              ? selectedTopic
              : undefined
          }
          tickerOverrides={preferences.tickerOverrides}
          randomized={headlineQueueRandomized}
          minimized={headlinesMinimized}
          onMinimize={() => { headlineFullscreenRequested.current = false; setHeadlinesMinimized(true); }}
          onRestore={() => setHeadlinesMinimized(false)}
          suspended={readerArticle !== null || watchHandoffId !== null}
          startWithScreenOffAudio={preferScreenOffAudio(navigator.userAgent, appInstalled)}
          onArticleRead={markHeadlineRead}
          onOpenArticle={(article) => {
            openArticleReader(article, document.activeElement instanceof HTMLElement ? document.activeElement : document.body);
          }}
          onListenArticle={(article, mode) => {
            openArticleReader(article, document.activeElement instanceof HTMLElement ? document.activeElement : document.body, true, false, mode);
          }}
          onClose={closeHeadlinePlayer}
          onToggleBookmark={articleStore ? toggleBookmark : undefined}
          bookmarkingUrls={bookmarkingUrls}
          onHandBookmark={bookmarkWithHand}
        />
      )}

        <nav className={`floating-navigation floating-navigation-${floatingNavigationSide}`} aria-label="Quick page navigation">
          <button
            type="button"
            className="floating-play-headlines"
            disabled={unreadArticles.length === 0}
            onClick={startHeadlinePlayback}
            aria-label={unreadArticles.length > 0 ? `Play ${unreadArticles.length} unread headlines in full screen` : "No unread headlines to play"}
            title={unreadArticles.length > 0 ? `Play unread headlines (${unreadArticles.length})` : "All headlines are read"}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
          </button>
          <button
            type="button"
            className="floating-play-random"
            disabled={randomArticles.length === 0}
            onClick={startRandomHeadlinePlayback}
            aria-label={
              unreadArticles.length > 0
                ? `Random audio play for ${unreadArticles.length} unread recent ${unreadArticles.length === 1 ? "news story" : "news stories"}`
                : randomArticles.length > 0
                  ? `Random audio play for ${randomArticles.length} recent ${randomArticles.length === 1 ? "news story" : "news stories"}`
                  : "No recent news to play randomly"
            }
            title={
              unreadArticles.length > 0
                ? `Randomly play unread news (${unreadArticles.length})`
                : randomArticles.length > 0
                  ? `Randomly play recent news (${randomArticles.length})`
                  : "No recent news to play"
            }
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
            </svg>
          </button>
          <button
            ref={quickTopicSearchButton}
            type="button"
            className="floating-topic-search"
            onClick={openQuickTopicSearch}
            aria-label="Search topics or full text"
            aria-haspopup="dialog"
            aria-controls="quick-topic-search"
            aria-expanded={quickTopicSearchOpen}
            title="Search topics or full text"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="10.5" cy="10.5" r="6.5" />
              <path d="m16 16 4.5 4.5" />
            </svg>
          </button>
          {controlsHidden && (
            <button
              type="button"
              className="floating-add-topic"
              onClick={showControls}
              aria-label="Add or manage topics"
              title="Add or manage topics"
            >
              <span aria-hidden="true">&#43;</span>
            </button>
          )}
          {previousTopic && (
            <button
              type="button"
              className="floating-previous-topic"
              onClick={() => selectTopicFilter(previousTopic)}
              aria-label={`Go to previous topic: ${previousTopic}`}
              title={`Previous topic: ${previousTopic}`}
            >
              <span aria-hidden="true">&#8592;</span>
            </button>
          )}
          {nextFloatingTopic && (
            <button
              type="button"
              className="floating-next-unread"
              onClick={() => selectTopicFilter(nextFloatingTopic)}
              aria-label={`Go to next ${nextUnreadTopic ? "unread " : ""}topic: ${nextFloatingTopic}`}
              title={`Next ${nextUnreadTopic ? "unread" : "topic"}: ${nextFloatingTopic}`}
            >
              <span aria-hidden="true">&#8594;</span>
            </button>
          )}
          <FloatingBackToTopLink />
          <button
            type="button"
            className="floating-switch-side"
            onClick={switchFloatingNavigationSide}
            aria-label={`Move floating controls to the ${floatingNavigationSide === "left" ? "right" : "left"}`}
            title={`Move controls to the ${floatingNavigationSide === "left" ? "right" : "left"}`}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <path d={floatingNavigationSide === "left"
                ? "M20 4v16M4 12h11m-5-5 5 5-5 5"
                : "M4 4v16M20 12H9m5-5-5 5 5 5"} />
            </svg>
          </button>
        </nav>
      <RelatedStoriesModal
        isOpen={relatedStoriesEntity !== null || (moreCoverageOpen && readerArticle !== null)}
        story={moreCoverageOpen ? readerArticle ?? undefined : undefined}
        archiveArticles={historyArticles}
        entity={relatedStoriesEntity ?? ""}
        currentUrl={readerArticle?.url ?? ""}
        liveArticles={articles}
        articleStore={articleStore}
        isFollowed={relatedStoriesEntity ? preferences.topics.some((t) => t.toLowerCase() === relatedStoriesEntity.toLowerCase()) : false}
        onFollow={(entity) => addTopic(entity, { select: false })}
        onOpenArticle={(article) => {
          setRelatedStoriesEntity(null);
          setMoreCoverageOpen(false);
          openArticleReader(
            {
              url: article.url,
              title: article.title,
              source: article.source,
              publishedAt: article.publishedAt ?? "",
              summary: article.summary ?? "",
              topics: [],
              providers: [],
            },
            moreCoverageOpen
              ? readerCloseButton.current ?? document.body
              : document.activeElement instanceof HTMLElement ? document.activeElement : document.body,
            false,
            moreCoverageOpen,
          );
        }}
        onClose={() => {
          setRelatedStoriesEntity(null);
          setMoreCoverageOpen(false);
        }}
      />
      <EntityPulseModal
        isOpen={entityPulseOpen}
        topics={preferences.topics}
        articles={articles}
        suggestedTopics={suggestedTopics}
        onClose={() => setEntityPulseOpen(false)}
        onSelectTopic={(topic) => {
          if (feedView !== "latest") changeFeedView("latest");
          selectTopicFilter(topic);
        }}
        onUnfollowTopic={(topic) => {
          removeTopic(topic);
        }}
        onFindRelatedStories={(topic) => {
          setRelatedStoriesEntity(topic);
        }}
        onOpenArticle={(article) => {
          openArticleReader(
            {
              url: article.url,
              title: article.title,
              source: article.source,
              publishedAt: "",
              summary: "",
              topics: [],
              providers: [],
            },
            document.activeElement instanceof HTMLElement ? document.activeElement : document.body
          );
        }}
        onFollowTopic={(topic) => {
          addTopic(topic, { select: false });
        }}
      />
      <CompareCoverageModal
        isOpen={activeCompareCluster !== null}
        cluster={activeCompareCluster}
        onClose={() => setActiveCompareCluster(null)}
        onOpenArticle={(art) => openArticleReader(art, readerCloseButton.current ?? document.body)}
        onListenArticle={(art) => openArticleReader(art, readerCloseButton.current ?? document.body, true)}
      />
      {(dailyBriefingOpen || dailyBriefingMinimized) && (
        <ErrorBoundary
          name="Executive Daily Briefing"
          onReset={() => {
            setDailyBriefingMinimized(false);
            setDailyBriefingOpen(false);
            setDailyBriefingCarMode(false);
          }}
        >
          <Suspense fallback={null}>
            <DailyBriefingModal
          isOpen={dailyBriefingOpen}
          onClose={() => {
            setDailyBriefingMinimized(false);
            setDailyBriefingOpen(false);
            setDailyBriefingCarMode(false);
            if (articles.length > 0) {
              saveVisitCheckpoint(
                createVisitCheckpoint({
                  articles,
                  pulse,
                  marketWatchlist,
                }),
              );
            }
          }}
        weather={weatherStatus === "ready" ? localWeather : null}
        forecast={weatherForecast}
        alerts={activeWeatherAlerts}
        conditions={weatherConditions}
        marketQuote={marketQuote}
        marketWatchlist={marketWatchlist}
        pulse={pulse}
        articles={articles}
        followedTopics={preferences.topics}
        priorityTopics={briefingPriorityTopics}
        onChangePriorityTopics={(nextTopics) => {
          setBriefingPriorityTopics(nextTopics);
          syncBriefingPreferencesToServer({ priorityTopics: nextTopics });
        }}
        onChangeSchedule={(nextSchedule) => {
          setBriefingSchedule(nextSchedule);
          syncBriefingPreferencesToServer({ schedule: nextSchedule });
        }}
        language={briefingLanguage}
        onChangeLanguage={(nextLang) => {
          setBriefingLanguage(nextLang);
          syncBriefingPreferencesToServer({ language: nextLang });
        }}
        isMinimized={dailyBriefingMinimized}
        onMinimizeChange={setDailyBriefingMinimized}
        situationRadar={situationRadar}
        catchUpDelta={catchUpDelta}
        accountSyncActive={Boolean(preferencesStore)}
        portfolioAlerts={portfolioAlerts}
        initialCarMode={dailyBriefingCarMode}
        schedule={briefingSchedule}

        offlinePackMeta={offlineBriefingMeta}
        offlineDownloadState={offlineBriefingDownload}
        onSaveOfflinePack={(b, lang) => { void runSaveOfflineBriefingPack(b, lang); }}
        onClearOfflinePack={() => { void handleClearOfflinePack(); }}
        autoOfflineEnabled={autoOfflineBriefing}
        onChangeAutoOffline={setAutoOfflineBriefing}
        onTestWakeUp={(b) => {
          void triggerWakeUpBriefing(b, briefingSchedule.prewarmOfflinePack, briefingSchedule.notify);
        }}
        autoPlayOnOpen={dailyBriefingAutoPlay}
        onAutoPlayConsumed={() => setDailyBriefingAutoPlay(false)}
        onOpenArticle={(art) => openArticleReader(art, readerCloseButton.current ?? document.body)}
        onListenArticle={(art) => openArticleReader(art, readerCloseButton.current ?? document.body, true)}
        userTime={currentTime ?? undefined}
      />
          </Suspense>
      </ErrorBoundary>
      )}
      {signalBotOpen && (
        <ErrorBoundary name="Signal Bot">
          <Suspense fallback={null}>
            <SignalBotModal
              isOpen={signalBotOpen}
              onClose={() => setSignalBotOpen(false)}
              articles={articles}
              followedTopics={preferences.topics}
              initialTopic={signalBotTopic || (selectedTopic === ALL_TOPICS ? (preferences.topics[0] ?? "All Topics") : selectedTopic)}
              autoRunPrompt={signalBotAutoPrompt}
              onAutoRunConsumed={() => setSignalBotAutoPrompt("")}
              tickerOverrides={preferences.tickerOverrides}
              defaultLanguage={briefingLanguage}
              onOpenArticle={(art, trigger) => openArticleReader(art, trigger)}
              onListenArticle={(art, trigger) => openArticleReader(art, trigger, true)}
            />
          </Suspense>
        </ErrorBoundary>
      )}
      {productWatchOpen && (
        <ErrorBoundary name="Product Watch">
          <Suspense fallback={null}>
            <ProductWatchModal
              isOpen={productWatchOpen}
              onClose={closeProductWatch}
              onWatchCountChange={setProductWatchCount}
            />
          </Suspense>
        </ErrorBoundary>
      )}
      {addNewsLinkOpen && (
        <ErrorBoundary name="Add News from Share Link">
          <Suspense fallback={null}>
            <AddNewsLinkModal
              isOpen={addNewsLinkOpen}
              onClose={() => {
                setAddNewsLinkOpen(false);
                setPendingShareInput(null);
              }}
              followedTopics={preferences.topics}
              initialShareInput={pendingShareInput?.input ?? ""}
              initialTitleHint={pendingShareInput?.titleHint ?? ""}
              onArticleImported={handleArticleImported}
              onOpenArticle={(art) => {
                setAddNewsLinkOpen(false);
                setPendingShareInput(null);
                openArticleReader(art, readerCloseButton.current ?? document.body);
              }}
              onViewTopic={(topic) => {
                setAddNewsLinkOpen(false);
                setPendingShareInput(null);
                setFeedView("latest");
                setSelectedTopic(topic);
              }}
            />
          </Suspense>
        </ErrorBoundary>
      )}
      {stockGraphModal.open && (
        <ErrorBoundary name="Stock Price vs. News">
          <Suspense fallback={null}>
            <StockNewsGraphModal
              isOpen={stockGraphModal.open}
              onClose={() => setStockGraphModal({ open: false })}
              initialSymbol={stockGraphModal.symbol}
              initialTopic={stockGraphModal.topic}
              initialHighlightUrl={stockGraphModal.highlightUrl}
              articles={enrichArticlesWithMarketQuotes(
                [
                  ...articles,
                  ...historyArticles.filter((h) => !articles.some((a) => a.url === h.url)),
                ],
                liveMarketQuotes,
              )}
              liveQuotes={liveMarketQuotes}
              onOpenArticle={(url) => {
                const matched =
                  articles.find((a) => a.url === url) ??
                  historyArticles.find((a) => a.url === url);
                if (matched) {
                  openArticleReader(matched, readerCloseButton.current ?? document.body);
                } else {
                  openArticleReader(
                    {
                      url,
                      title: url,
                      source: "Signal Archive",
                      publishedAt: "",
                      summary: "",
                      topics: stockGraphModal.topic ? [stockGraphModal.topic] : [],
                      providers: [],
                    },
                    readerCloseButton.current ?? document.body,
                    false,
                    true,
                  );
                }
              }}
            />
          </Suspense>
        </ErrorBoundary>
      )}
      {stagedDossierArticles.length > 0 && (
        <aside className="dossier-floating-dock" role="region" aria-label="Staged Dossier Articles">
          <div className="dock-info">
            <span className="dock-count">📁 {stagedDossierArticles.length} {stagedDossierArticles.length === 1 ? "Story" : "Stories"} Staged</span>
            <span className="dock-hint">Ready to build intelligence binder</span>
          </div>
          <div className="dock-actions">
            <button
              type="button"
              className="dock-build-btn"
              onClick={() => setDossierOpen(true)}
            >
              Compile Dossier &rarr;
            </button>
            <button
              type="button"
              className="dock-clear-btn"
              onClick={() => setStagedDossierArticles([])}
              title="Clear staged articles"
              aria-label="Clear staged articles"
            >
              ✕
            </button>
          </div>
        </aside>
      )}

      <ExecutiveSuitesHost
        articles={articles}
        marketWatchlist={marketWatchlist}
        dashboardBriefing={dashboardBriefing}
        weather={weatherStatus === "ready" ? localWeather : null}
        briefingSchedule={briefingSchedule}
        briefingLanguage={briefingLanguage}
        preferredVoice={resolveUserReadingVoice()}
        suiteFocusEntityId={suiteFocusEntityId}
        stagedDossierArticles={stagedDossierArticles}
        setStagedDossierArticles={setStagedDossierArticles}
        onOpenArticle={openArticleReader}
        onUpdateSchedule={(next) => {
          setBriefingSchedule(next);
          syncBriefingPreferencesToServer({ schedule: next });
        }}
        onTriggerBriefing={() => {
          setDailyBriefingMinimized(false);
          setDailyBriefingOpen(true);
          setDailyBriefingAutoPlay(true);
        }}
        onOpenSuite={openSuiteById}
        interrogateArticle={interrogateArticle}
        onCloseInterrogate={() => setInterrogateArticle(null)}
        clockRadioOpen={clockRadioOpen}
        onCloseClockRadio={() => setClockRadioOpen(false)}
        marketHeatmapOpen={marketHeatmapOpen}
        onCloseMarketHeatmap={() => setMarketHeatmapOpen(false)}
        audiogramTarget={audiogramTarget}
        onOpenAudiogram={setAudiogramTarget}
        onCloseAudiogram={() => setAudiogramTarget(null)}
        dossierOpen={dossierOpen}
        onCloseDossier={() => setDossierOpen(false)}
        commuteOpen={commuteOpen}
        onCloseCommute={() => setCommuteOpen(false)}
        radarOpen={radarOpen}
        onCloseRadar={() => setRadarOpen(false)}
        csuiteReportOpen={csuiteReportOpen}
        onCloseCSuiteReport={() => setCSuiteReportOpen(false)}
        meetingPrepOpen={meetingPrepOpen}
        onCloseMeetingPrep={() => setMeetingPrepOpen(false)}
        scenarioSimOpen={scenarioSimOpen}
        onCloseScenarioSim={() => setScenarioSimOpen(false)}
        quoteExtractorOpen={quoteExtractorOpen}
        onCloseQuoteExtractor={() => setQuoteExtractorOpen(false)}
        quietHoursOpen={quietHoursOpen}
        onCloseQuietHours={() => setQuietHoursOpen(false)}
        competitorRadarOpen={competitorRadarOpen}
        onCloseCompetitorRadar={() => setCompetitorRadarOpen(false)}
        crisisWarRoomOpen={crisisWarRoomOpen}
        onCloseCrisisWarRoom={() => setCrisisWarRoomOpen(false)}
        regulatoryRadarOpen={regulatoryRadarOpen}
        onCloseRegulatoryRadar={() => setRegulatoryRadarOpen(false)}
        claimsArbiterOpen={claimsArbiterOpen}
        onCloseClaimsArbiter={() => setClaimsArbiterOpen(false)}
        supplyChainOpen={supplyChainOpen}
        onCloseSupplyChain={() => setSupplyChainOpen(false)}
        cyberIncidentOpen={cyberIncidentOpen}
        onCloseCyberIncident={() => setCyberIncidentOpen(false)}
        sanctionsRadarOpen={sanctionsRadarOpen}
        onCloseSanctionsRadar={() => setSanctionsRadarOpen(false)}
        knowledgeGraphOpen={knowledgeGraphOpen}
        onCloseKnowledgeGraph={() => setKnowledgeGraphOpen(false)}
        horizonScannerOpen={horizonScannerOpen}
        onCloseHorizonScanner={() => setHorizonScannerOpen(false)}
        voiceDebriefOpen={voiceDebriefOpen}
        onCloseVoiceDebrief={() => setVoiceDebriefOpen(false)}
        geopoliticalTransitOpen={geopoliticalTransitOpen}
        onCloseGeopoliticalTransit={() => {
          setGeopoliticalTransitOpen(false);
          setSuiteFocusEntityId("");
        }}
        boardSparringOpen={boardSparringOpen}
        onCloseBoardSparring={() => setBoardSparringOpen(false)}
        tariffMatrixOpen={tariffMatrixOpen}
        onCloseTariffMatrix={() => setTariffMatrixOpen(false)}
        briefingStudioOpen={briefingStudioOpen}
        onCloseBriefingStudio={() => setBriefingStudioOpen(false)}
        signalCortexOpen={signalCortexOpen}
        onCloseSignalCortex={() => setSignalCortexOpen(false)}
        dailyCastOpen={dailyCastOpen}
        onCloseDailyCast={() => setDailyCastOpen(false)}
        sovereignRiskOpen={sovereignRiskOpen}
        onCloseSovereignRisk={() => {
          setSovereignRiskOpen(false);
          setSuiteFocusEntityId("");
        }}
        preMortemOpen={preMortemOpen}
        onClosePreMortem={() => {
          setPreMortemOpen(false);
          setSuiteFocusEntityId("");
        }}
        tripwiresOpen={tripwiresOpen}
        onCloseTripwires={() => setTripwiresOpen(false)}
      />
      <MuteRulesModal
        isOpen={muteRulesOpen}
        onClose={() => {
          setMuteRulesOpen(false);
          setMuteTargetArticle(null);
        }}
        followedTopics={preferences.topics}
        targetArticle={muteTargetArticle}
        rules={userMuteRules}
        onRulesChanged={setUserMuteRules}
      />
      <ClippingVaultModal
        isOpen={clippingVaultOpen}
        onClose={() => setClippingVaultOpen(false)}
        initialArticleUrl={clippingVaultArticleUrl}
        onHighlightsMutated={() => {
          if (readerArticle) {
            void listHighlights({ articleUrl: readerArticle.url })
              .then((res) => setReaderHighlights(res.highlights))
              .catch(() => {});
          }
        }}
        onOpenArticle={(art) =>
          openArticleReader(
            {
              url: art.url,
              title: art.title,
              source: art.source,
              publishedAt: "",
              summary: "",
              topics: [],
              providers: [],
            },
            readerCloseButton.current ?? document.body,
          )
        }
      />
      <ReadingInsightsModal
        isOpen={readingInsightsOpen}
        onClose={() => setReadingInsightsOpen(false)}
        onSelectTopic={(topic) => {
          setFeedView("latest");
          selectTopicFilter(topic);
        }}
        onSnoozeTopic={(topic) => {
          void createMuteRule({ kind: "topic", pattern: topic, durationHours: 720 })
            .then((saved) => {
              setUserMuteRules((curr) => [saved, ...curr.filter((r) => r.id !== saved.id)]);
              setNotice(`Snoozed "${topic}" for 30 days.`);
            })
            .catch(() => {});
        }}
      />
      <ReadingCollectionsModal
        isOpen={collectionsOpen}
        onClose={() => {
          setCollectionsOpen(false);
          setStagedCollectionStory(null);
        }}
        pendingStory={stagedCollectionStory}
        onOpenArticle={(art) =>
          openArticleReader(
            {
              url: art.url,
              title: art.title,
              source: art.source,
              publishedAt: "",
              summary: art.summary ?? "",
              topics: [],
              providers: [],
            },
            readerCloseButton.current ?? document.body,
          )
        }
        onPlayCollection={(items: CollectionItem[], collectionName: string) => {
          if (!items.length) return;
          weatherAudio.stop();
          if (readerArticle) closeArticleReader();
          setHeadlineQueueRandomized(false);
          setHeadlinesMinimized(false);
          setHeadlineQueue(
            items.map((item) => ({
              url: item.url,
              title: item.title,
              source: item.source || collectionName,
              publishedAt: item.createdAt,
              summary: item.summary,
              imageUrl: item.imageUrl || undefined,
              topics: [collectionName],
              providers: [collectionName],
            })),
          );
        }}
      />
      <WordLookupPopover
        onHighlightSaved={(saved) =>
          setReaderHighlights((curr) => [saved, ...curr.filter((h) => h.id !== saved.id)])
        }
      />
      <footer><p><span className="footer-dot" /> SIGNAL gathers public reporting and sends you to the original publisher.</p></footer>
    </main>
  );
}
