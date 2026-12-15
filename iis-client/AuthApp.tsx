import SeasonalBrand, { SeasonalEdition } from "../app/SeasonalBrand";
import { ChangeEvent, FormEvent, Fragment, KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { updateInstalledAppBadge } from "../app/app-badge";
import { prepareProfilePhoto } from "../app/profile-photo";
import { preparedAudioCache } from "../app/headline-audio";
import { pendingWatchHandoff } from "../app/listening-handoff";
import { parseSignalArticleLink, signalArticlePath, type SignalArticleLink } from "../app/article-link";
import NewsDashboard, { type ArticleHistoryPage, type ArticleStore, type FollowedArticle, type FriendShareStore, type NewsPreferences, type NewsSummary, type PreferencesStore, type PushNotificationStore, type PushSubscriptionPayload, type TopicBriefing, type TopicRefreshStore } from "../app/NewsDashboard";
import OfflineListenLater from "./OfflineListenLater";
import {
  extractMessageUrls,
  highlightSearchParts,
  QUICK_REACTION_EMOJIS,
  tokenizeMessageWithLinks,
  type MessageReactionSummary,
} from "../app/dm-enhancements";

type SessionUser = {
  email: string;
  displayName: string;
  profilePhotoUrl: string | null;
  googleConnected: boolean;
  hasPassword: boolean;
};

type EmailDeliveryStatus = {
  mode: "gmailOAuth" | "localFile" | "smtp";
  connected: boolean;
  email: string | null;
  error: string | null;
};

type ApiKeySummary = {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  isExpired: boolean;
};

type ApiKeyListResponse = {
  keys: ApiKeySummary[];
  maxActiveKeys: number;
  availableScopes: string[];
};

type CommentAuthor = {
  userId: string;
  name: string;
  profilePhotoUrl: string;
};

type CommentReplyTarget = {
  id: number;
  authorName: string;
  body: string;
};

type NewsComment = {
  id: number;
  articleUrl: string;
  articleTitle: string;
  body: string;
  createdAt: string;
  author: CommentAuthor;
  canDelete: boolean;
  friendshipState: "self" | "none" | "outgoing" | "incoming" | "friends" | "anonymous";
  parentCommentId?: number | null;
  replyTo?: CommentReplyTarget | null;
};

type CommentPage = {
  comments: NewsComment[];
  total: number;
  hasMore: boolean;
};

type LatestCommentsPage = { comments: NewsComment[]; newCount: number };
type DiscussionArticle = Pick<FollowedArticle, "url" | "title" | "source">;

type SocialUser = {
  userId: string;
  name: string;
  profilePhotoUrl: string;
  unreadMessages: number;
  isOnline: boolean;
  lastSeenAt: string | null;
};

type FriendSummary = { relationshipId: number; user: SocialUser };
type FriendRequestSummary = { relationshipId: number; user: SocialUser; createdAt: string };

type SocialOverview = {
  friends: FriendSummary[];
  incomingRequests: FriendRequestSummary[];
  outgoingRequests: FriendRequestSummary[];
  unreadMessages: number;
};

type UserSearchResult = {
  user: SocialUser;
  friendshipState: "none" | "outgoing" | "incoming" | "friends";
  relationshipId: number | null;
};

type FriendActionResult = {
  relationshipId: number;
  friendshipState: "none" | "outgoing" | "incoming" | "friends";
  message: string;
};

type DirectMessage = {
  id: number;
  body: string;
  createdAt: string;
  readAt: string | null;
  isMine: boolean;
  sharedArticle: { title: string; url: string; source: string } | null;
  reactions?: MessageReactionSummary[];
};

type MessageSearchPage = { results: DirectMessage[]; totalMatches: number };

type MessagePage = { messages: DirectMessage[]; hasMore: boolean };

const CHAT_EMOJIS = [
  "😀", "😂", "😊", "😍", "🥳", "😎", "🤔", "😢",
  "😮", "😡", "👍", "👎", "👏", "🙌", "🙏", "💪",
  "❤️", "💯", "🔥", "✨", "🎉", "✅", "👀", "💬",
  "☕", "🌏", "📰", "🚀", "🤖", "📈", "💡", "🤣",
];

let messageAudioContext: AudioContext | null = null;
let lastMessageToneAt = 0;

function unlockMessageAudio() {
  const AudioContextType = window.AudioContext
    ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextType) return;
  messageAudioContext ??= new AudioContextType();
  if (messageAudioContext.state === "suspended") void messageAudioContext.resume();
}

function playMessageTone() {
  const context = messageAudioContext;
  if (!context || context.state !== "running") return;
  const now = Date.now();
  if (now - lastMessageToneAt < 10_000) return;
  lastMessageToneAt = now;
  const start = context.currentTime;
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.16, start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.34);
  gain.connect(context.destination);

  const first = context.createOscillator();
  first.type = "sine";
  first.frequency.setValueAtTime(659.25, start);
  first.connect(gain);
  first.start(start);
  first.stop(start + 0.15);

  const second = context.createOscillator();
  second.type = "sine";
  second.frequency.setValueAtTime(880, start + 0.16);
  second.connect(gain);
  second.start(start + 0.16);
  second.stop(start + 0.34);
}

type AuthView = "login" | "register" | "forgot" | "reset" | "resend";

let csrfToken = "";

async function getCsrfToken(force = false) {
  if (csrfToken && !force) return csrfToken;
  const response = await fetch("/api/auth/csrf", { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error("Could not start a secure session. Refresh and try again.");
  const data = await response.json() as { token: string };
  csrfToken = data.token;
  return csrfToken;
}

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(path, { credentials: "same-origin", cache: "no-store" });
  const data = await response.json().catch(() => ({})) as { error?: string; detail?: string };
  if (!response.ok) throw new Error(data.error || data.detail || "The request could not be completed.");
  return data as T;
}

async function postJson<T>(path: string, body?: unknown): Promise<T> {
  const token = await getCsrfToken();
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      "X-XSRF-TOKEN": token,
    },
    body: JSON.stringify(body ?? {}),
  });
  const data = await response.json().catch(() => ({})) as { error?: string; detail?: string };
  if (!response.ok) throw new Error(data.error || data.detail || "The request could not be completed.");
  return data as T;
}

async function putJson<T>(path: string, body?: unknown): Promise<T> {
  const token = await getCsrfToken();
  const response = await fetch(path, {
    method: "PUT",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      "X-XSRF-TOKEN": token,
    },
    body: JSON.stringify(body ?? {}),
  });
  const data = await response.json().catch(() => ({})) as { error?: string; detail?: string };
  if (!response.ok) throw new Error(data.error || data.detail || "The request could not be completed.");
  return data as T;
}

async function postForm<T>(path: string, body: FormData): Promise<T> {
  const token = await getCsrfToken();
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "X-XSRF-TOKEN": token },
    body,
  });
  const data = await response.json().catch(() => ({})) as { error?: string; detail?: string };
  if (!response.ok) throw new Error(data.error || data.detail || "The upload could not be completed.");
  return data as T;
}

async function deleteJson<T>(path: string, body?: unknown): Promise<T> {
  const token = await getCsrfToken();
  const response = await fetch(path, {
    method: "DELETE",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      "X-XSRF-TOKEN": token,
    },
    body: JSON.stringify(body ?? {}),
  });
  const data = await response.json().catch(() => ({})) as { error?: string; detail?: string };
  if (!response.ok) throw new Error(data.error || data.detail || "The request could not be completed.");
  return data as T;
}

const sqlitePreferencesStore: PreferencesStore = {
  async load() {
    const response = await fetch("/api/preferences", {
      credentials: "same-origin",
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({})) as {
      error?: string;
      detail?: string;
      exists: boolean;
      preferences: NewsPreferences;
    };
    if (!response.ok) throw new Error(data.error || data.detail || "Could not load your saved settings.");
    return { exists: data.exists, preferences: data.preferences };
  },
  async save(preferences) {
    const data = await postJson<{ preferences: NewsPreferences }>("/api/preferences", preferences);
    return data.preferences;
  },
  async resolveFeed(feed, existingFeeds) {
    return postJson<{
      feed: string;
      added: boolean;
      duplicateOf: string | null;
      feeds: string[];
    }>("/api/preferences/rss-feed", { feed, existingFeeds });
  },
};

const sqliteArticleStore: ArticleStore = {
  async load(query = {}) {
    const params = new URLSearchParams({
      offset: String(query.offset ?? 0),
      limit: String(query.limit ?? 50),
    });
    if (query.search) params.set("search", query.search);
    if (query.bookmarksOnly) params.set("bookmarksOnly", "true");
    if (query.topic) params.set("topic", query.topic);
    if (query.provider) params.set("provider", query.provider);
    const response = await fetch(`/api/articles?${params.toString()}`, {
      credentials: "same-origin",
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({})) as Partial<ArticleHistoryPage> & {
      error?: string;
      detail?: string;
    };
    if (!response.ok) throw new Error(data.error || data.detail || "Could not load article history.");
    return data as ArticleHistoryPage;
  },
  async sync(articles) {
    return postJson<ArticleHistoryPage>("/api/articles/sync", { articles: articles.slice(0, 500) });
  },
  async setBookmark(url, bookmarked) {
    await postJson("/api/articles/bookmark", { url, bookmarked });
  },
  async setRead(url) {
    await postJson("/api/articles/read", { url });
  },
  async setReadBatch(urls) {
    await postJson("/api/articles/read-batch", { urls: urls.slice(0, 100) });
  },
};

const sqliteTopicRefreshStore: TopicRefreshStore = {
  async load(topic) {
    const params = new URLSearchParams();
    if (topic) params.set("topic", topic);
    const response = await fetch(`/api/topic-refresh${params.size > 0 ? `?${params.toString()}` : ""}`, {
      credentials: "same-origin",
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({})) as TopicBriefing & {
      error?: string;
      detail?: string;
    };
    if (!response.ok) throw new Error(data.error || data.detail || "Could not load the current briefing.");
    return data;
  },
  async refresh(topic) {
    return postJson<TopicBriefing>("/api/topic-refresh", { topic: topic ?? null });
  },
  async markViewed(topic) {
    await postJson("/api/topic-refresh/viewed", { topic });
  },
};

const webPushNotificationStore: PushNotificationStore = {
  async getPublicKey() {
    const response = await fetch("/api/push/public-key", {
      credentials: "same-origin",
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({})) as {
      publicKey?: string;
      error?: string;
      detail?: string;
    };
    if (!response.ok || !data.publicKey)
      throw new Error(data.error || data.detail || "Could not start phone notifications.");
    return data.publicKey;
  },
  async subscribe(subscription: PushSubscriptionPayload) {
    await postJson("/api/push/subscription", subscription);
  },
  async unsubscribe(endpoint: string) {
    await deleteJson("/api/push/subscription", { endpoint });
  },
  async sendTest() {
    const data = await postJson<{ message: string }>("/api/push/test");
    return data.message;
  },
};

const friendShareStore: FriendShareStore = {
  async loadFriends() {
    const overview = await getJson<SocialOverview>("/api/social");
    return overview.friends.map((friend) => ({
      userId: friend.user.userId,
      name: friend.user.name,
      profilePhotoUrl: friend.user.profilePhotoUrl,
      isOnline: friend.user.isOnline,
      lastSeenAt: friend.user.lastSeenAt,
    }));
  },
  async share(recipientUserId, article) {
    const response = await postJson<{
      message: DirectMessage;
      recipientOnline: boolean;
      emailNotificationSent: boolean;
      emailNotificationAttempted: boolean;
      emailNotificationError: string | null;
    }>("/api/social/shares", { recipientUserId, ...article });
    return {
      recipientOnline: response.recipientOnline,
      emailNotificationSent: response.emailNotificationSent,
      emailNotificationAttempted: response.emailNotificationAttempted,
      emailNotificationError: response.emailNotificationError,
    };
  },
};

async function sendNewsSummary(summary: NewsSummary) {
  const data = await postJson<{ message: string }>("/api/news-summary", summary);
  return data.message;
}

export default function AuthApp() {
  const query = new URLSearchParams(window.location.search);
  const initialAuth = query.get("auth");
  const [user, setUser] = useState<SessionUser | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [sessionUnavailable, setSessionUnavailable] = useState(false);
  const [googleAvailable, setGoogleAvailable] = useState(false);
  const [view, setView] = useState<AuthView>(initialAuth === "reset" ? "reset" : "login");
  const [notice, setNotice] = useState(() => {
    if (initialAuth === "confirmed") return "Your email is confirmed. You can sign in now.";
    if (initialAuth === "confirmation-failed") return "That confirmation link is invalid or expired.";
    if (initialAuth === "google-existing") return "This email already has a Signal account. Sign in with your password, then connect Google in Account settings.";
    if (initialAuth === "google-unverified") return "Google did not provide a verified email address.";
    if (initialAuth === "google-locked") return "This account is temporarily locked. Try again later.";
    if (initialAuth === "google-error") return "Google sign-in could not be completed. Please try again.";
    return "";
  });
  const [accountOpen, setAccountOpen] = useState(initialAuth?.startsWith("google-") === true);
  const [communityOpen, setCommunityOpen] = useState(false);
  const [latestCommentsOpen, setLatestCommentsOpen] = useState(false);
  const [latestComments, setLatestComments] = useState<NewsComment[]>([]);
  const [latestCommentUnread, setLatestCommentUnread] = useState(0);
  const [discussionArticle, setDiscussionArticle] = useState<DiscussionArticle | null>(null);
  const [articleToOpen, setArticleToOpen] = useState<SignalArticleLink | null>(() => parseSignalArticleLink(window.location.search));
  useEffect(() => { pendingWatchHandoff(window.location.search); }, []);
  const [socialUnread, setSocialUnread] = useState(0);
  const lastSeenCommentId = useRef(0);
  const latestCommentsOpenRef = useRef(false);
  const socialUnreadRef = useRef(0);
  const socialSummaryInitialized = useRef(false);

  useEffect(() => { latestCommentsOpenRef.current = latestCommentsOpen; }, [latestCommentsOpen]);

  useEffect(() => {
    if (!user) return;
    const unlock = () => unlockMessageAudio();
    document.addEventListener("pointerdown", unlock, { once: true });
    document.addEventListener("keydown", unlock, { once: true });
    return () => {
      document.removeEventListener("pointerdown", unlock);
      document.removeEventListener("keydown", unlock);
    };
  }, [user]);

  function updateSocialUnread(count: number) {
    if (socialSummaryInitialized.current && count > socialUnreadRef.current) playMessageTone();
    socialUnreadRef.current = count;
    socialSummaryInitialized.current = true;
    setSocialUnread(count);
  }

  useEffect(() => {
    let cancelled = false;
    let currentVersion = "";

    async function checkVersion() {
      try {
        const response = await fetch("/api/app-version", {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!response.ok || cancelled) return;
        const data = await response.json() as { version?: string };
        if (!data.version) return;
        if (!currentVersion) {
          currentVersion = data.version;
        } else if (data.version !== currentVersion) {
          window.location.reload();
        }
      } catch {
        // A temporary network gap should not interrupt the active briefing.
      }
    }

    void checkVersion();
    const interval = window.setInterval(() => void checkVersion(), 60_000);
    const checkWhenVisible = () => {
      if (document.visibilityState === "visible") void checkVersion();
    };
    document.addEventListener("visibilitychange", checkWhenVisible);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", checkWhenVisible);
    };
  }, []);

  useEffect(() => {
    if (!user) {
      setSocialUnread(0);
      socialUnreadRef.current = 0;
      socialSummaryInitialized.current = false;
      return;
    }
    let cancelled = false;
    async function loadSocialSummary() {
      try {
        const overview = await getJson<SocialOverview>("/api/social");
        if (!cancelled) updateSocialUnread(overview.unreadMessages);
      } catch {
        // Social availability should not interrupt the news briefing.
      }
    }
    void loadSocialSummary();
    const interval = window.setInterval(() => void loadSocialSummary(), 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [user]);

  useEffect(() => {
    if (!user) {
      setLatestComments([]);
      setLatestCommentUnread(0);
      lastSeenCommentId.current = 0;
      return;
    }
    let cancelled = false;
    async function loadLatestComments() {
      try {
        const params = new URLSearchParams({ limit: "12" });
        if (lastSeenCommentId.current > 0) params.set("afterId", String(lastSeenCommentId.current));
        const page = await getJson<LatestCommentsPage>(`/api/comments/latest?${params.toString()}`);
        if (cancelled) return;
        setLatestComments(page.comments);
        const newestId = page.comments[0]?.id ?? lastSeenCommentId.current;
        if (lastSeenCommentId.current === 0 || latestCommentsOpenRef.current) {
          lastSeenCommentId.current = newestId;
          setLatestCommentUnread(0);
        } else {
          setLatestCommentUnread(page.newCount);
        }
      } catch {
        // Comment activity should not interrupt the main briefing.
      }
    }
    void loadLatestComments();
    const interval = window.setInterval(() => void loadLatestComments(), 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [user]);

  function openCommentArticle(article: DiscussionArticle) {
    setAccountOpen(false);
    setCommunityOpen(false);
    setDiscussionArticle(null);
    setLatestCommentsOpen(false);
    latestCommentsOpenRef.current = false;
    setArticleToOpen({ ...article });
  }

  function openLatestComments() {
    setAccountOpen(false);
    setCommunityOpen(false);
    setDiscussionArticle(null);
    setLatestCommentsOpen(true);
    latestCommentsOpenRef.current = true;
    lastSeenCommentId.current = latestComments[0]?.id ?? lastSeenCommentId.current;
    setLatestCommentUnread(0);
  }

  useEffect(() => {
    if (!navigator.onLine) { setSessionUnavailable(true); setCheckingSession(false); return; }
    void fetch("/api/auth/providers", { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        if (response.ok) {
          const providers = await response.json() as { google?: boolean };
          setGoogleAvailable(providers.google === true);
        }
      }).catch(() => { /* Provider information is optional while offline. */ });

    void fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        if (response.ok) {
          setUser(await response.json() as SessionUser);
        } else if (response.status >= 500) {
          setSessionUnavailable(true);
        } else {
          void updateInstalledAppBadge(0);
        }
      })
      .catch(() => setSessionUnavailable(true))
      .finally(() => setCheckingSession(false));
  }, []);

  async function signOut() {
    if (user) clearSharedListening(user.email);
    try {
      if ("serviceWorker" in navigator) {
        try {
          const registration = await navigator.serviceWorker.ready;
          const subscription = await registration.pushManager.getSubscription();
          if (subscription) {
            await webPushNotificationStore.unsubscribe(subscription.endpoint);
            await subscription.unsubscribe();
          }
        } catch {
          // Signing out should continue even if the push service is unavailable.
        }
      }
      try { await deleteJson<void>("/api/social/presence"); } catch { /* Presence will expire automatically. */ }
      await postJson<void>("/api/auth/logout");
    } finally {
      csrfToken = "";
      preparedAudioCache.clear();
      void updateInstalledAppBadge(0);
      setUser(null);
      setAccountOpen(false);
      setCommunityOpen(false);
      setLatestCommentsOpen(false);
      setLatestComments([]);
      setLatestCommentUnread(0);
      setDiscussionArticle(null);
      setSocialUnread(0);
      socialUnreadRef.current = 0;
      socialSummaryInitialized.current = false;
      setArticleToOpen(null);
      setNotice("You’re signed out.");
      setView("login");
      window.history.replaceState({}, "", "/");
    }
  }

  if (checkingSession) return <AuthLoading />;
  if (!user && sessionUnavailable) return <OfflineListenLater />;

  if (user && initialAuth !== "reset") {
    return (
      <SharedListeningProvider key={user.email} email={user.email}>
        <NewsDashboard
          user={{ displayName: user.displayName, email: user.email, fullName: null, isLocalPreview: false, profilePhotoUrl: user.profilePhotoUrl }}
          articleToOpen={articleToOpen}
          renderArticleComments={(article, closeReader, options) => <ArticleComments key={article.url} article={article} composerLast onTotalChange={options?.onTotalChange}
            onOpenCommunity={() => { closeReader(); setCommunityOpen(true); }} />}
          onSignOut={() => void signOut()}
          onManageAccount={() => { setCommunityOpen(false); setLatestCommentsOpen(false); setDiscussionArticle(null); setAccountOpen(true); }}
          onOpenCommunity={() => { setAccountOpen(false); setLatestCommentsOpen(false); setDiscussionArticle(null); setCommunityOpen(true); }}
          onOpenLatestComments={openLatestComments}
          onOpenDiscussion={(article) => { setAccountOpen(false); setCommunityOpen(false); setLatestCommentsOpen(false); setDiscussionArticle(article); }}
          communityUnreadCount={socialUnread}
          latestCommentUnreadCount={latestCommentUnread}
          preferencesStore={sqlitePreferencesStore}
          articleStore={sqliteArticleStore}
          summarySender={sendNewsSummary}
          refreshStore={sqliteTopicRefreshStore}
          pushNotificationStore={webPushNotificationStore}
          friendShareStore={friendShareStore}
        />
        {accountOpen && (
          <AccountPanel
            user={user}
            googleAvailable={googleAvailable}
            googleStatus={initialAuth}
            onUserUpdated={setUser}
            onClose={() => {
              setAccountOpen(false);
              if (initialAuth?.startsWith("google-")) window.history.replaceState({}, "", "/");
            }}
            onSignedOut={() => void signOut()}
          />
        )}
        {discussionArticle && (
          <DiscussionPanel
            article={discussionArticle}
            onOpenArticle={openCommentArticle}
            onClose={() => setDiscussionArticle(null)}
            onOpenCommunity={() => { setDiscussionArticle(null); setCommunityOpen(true); }}
          />
        )}
        {latestCommentsOpen && (
          <LatestCommentsPanel
            comments={latestComments}
            onOpenArticle={openCommentArticle}
            onClose={() => { setLatestCommentsOpen(false); latestCommentsOpenRef.current = false; }}
            onOpenDiscussion={(comment) => {
              setLatestCommentsOpen(false);
              latestCommentsOpenRef.current = false;
              setDiscussionArticle({ url: comment.articleUrl, title: comment.articleTitle, source: "Signal community" });
            }}
          />
        )}
        {communityOpen && (
          <CommunityPanel
            onClose={() => setCommunityOpen(false)}
            onUnreadChange={updateSocialUnread}
          />
        )}
      </SharedListeningProvider>
    );
  }

  return (
    <AuthScreen
      view={view}
      notice={notice}
      resetEmail={query.get("email") ?? ""}
      resetCode={query.get("code") ?? ""}
      googleAvailable={googleAvailable}
      onViewChange={(next) => { setView(next); setNotice(""); }}
      onNotice={setNotice}
      onSignedIn={(nextUser) => {
        csrfToken = "";
        setUser(nextUser);
        setNotice("");
        window.history.replaceState({}, "", "/");
      }}
    />
  );
}

function AuthLoading() {
  return (
    <main className="auth-shell auth-loading" aria-label="Checking your session">
      <span className="brand"><SeasonalBrand />SIGNAL</span>
      <span className="auth-spinner" aria-hidden="true" />
    </main>
  );
}

function formatSocialTime(value: string) {
  const date = new Date(value);
  const differenceMinutes = Math.max(0, Math.round((Date.now() - date.getTime()) / 60_000));
  if (differenceMinutes < 1) return "Just now";
  if (differenceMinutes < 60) return `${differenceMinutes}m ago`;
  if (differenceMinutes < 1_440) return `${Math.round(differenceMinutes / 60)}h ago`;
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

function formatPresence(user: SocialUser) {
  if (user.isOnline) return "Online";
  if (!user.lastSeenAt) return "Offline";
  return `Last seen ${formatSocialTime(user.lastSeenAt)}`;
}

function formatMessageClockTime(value: string) {
  return new Date(value).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function formatMessageFullDateTime(value: string) {
  return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function isSameCalendarDay(a: string, b: string) {
  const first = new Date(a);
  const second = new Date(b);
  return first.getFullYear() === second.getFullYear()
    && first.getMonth() === second.getMonth()
    && first.getDate() === second.getDate();
}

function formatMessageDayLabel(value: string) {
  const date = new Date(value);
  const today = new Date();
  if (isSameCalendarDay(value, today.toISOString())) return "Today";
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (isSameCalendarDay(value, yesterday.toISOString())) return "Yesterday";
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
  });
}

function isMessageGrouped(prev: DirectMessage | undefined, next: DirectMessage | undefined) {
  if (!prev || !next) return false;
  if (prev.isMine !== next.isMine) return false;
  if (!isSameCalendarDay(prev.createdAt, next.createdAt)) return false;
  return Math.abs(new Date(next.createdAt).getTime() - new Date(prev.createdAt).getTime()) <= 5 * 60_000;
}

function isEmojiOnlyMessage(body: string) {
  const trimmed = body.trim();
  if (!trimmed || [...trimmed].length > 12) return false;
  if (!/\p{Extended_Pictographic}/u.test(trimmed)) return false;
  return trimmed.replace(/[\p{Extended_Pictographic}\u200D\uFE0E\uFE0F\p{Emoji_Modifier}\s]/gu, "") === "";
}

function SocialAvatar({
  user,
  showInitial = true,
}: {
  user: { name: string; profilePhotoUrl: string };
  showInitial?: boolean;
}) {
  return (
    <span className="social-avatar" aria-hidden="true">
      {showInitial ? user.name.charAt(0).toUpperCase() : null}
      {user.profilePhotoUrl && <img src={user.profilePhotoUrl} alt="" onError={(event) => { event.currentTarget.hidden = true; }} />}
    </span>
  );
}

type AuthScreenProps = {
  view: AuthView;
  notice: string;
  resetEmail: string;
  resetCode: string;
  googleAvailable: boolean;
  onViewChange: (view: AuthView) => void;
  onNotice: (message: string) => void;
  onSignedIn: (user: SessionUser) => void;
};

function AuthScreen(props: AuthScreenProps) {
  return (
    <main className="auth-shell">
      <section className="auth-intro">
        <a className="brand" href="/" aria-label="Signal home">
          <SeasonalBrand />
          SIGNAL
        </a>
        <div>
          <SeasonalEdition />
          <p className="eyebrow">Your interests, continuously monitored</p>
          <h1>Stay current on<br /><em>what matters.</em></h1>
          <p>Build one private briefing from the topics and publishers you trust.</p>
        </div>
        <p className="auth-security-note"><span className="pulse" />Secure email account access</p>
      </section>
      <section className="auth-card" aria-live="polite">
        {props.notice && <p className="auth-notice" role="status">{props.notice}</p>}
        {props.view === "login" && <LoginForm {...props} />}
        {props.view === "register" && <RegisterForm {...props} />}
        {props.view === "forgot" && <EmailActionForm {...props} mode="forgot" />}
        {props.view === "resend" && <EmailActionForm {...props} mode="resend" />}
        {props.view === "reset" && <ResetPasswordForm {...props} />}
      </section>
    </main>
  );
}

function LoginForm({ onSignedIn, onViewChange, onNotice, googleAvailable }: AuthScreenProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); onNotice("");
    try {
      const user = await postJson<SessionUser>("/api/auth/login", { email, password, rememberMe });
      onSignedIn(user);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not sign in.");
    } finally { setBusy(false); }
  }

  return (
    <form className="auth-form" onSubmit={submit}>
      <AuthHeading kicker="Welcome back" title="Sign in to Signal" />
      <AuthError message={error} />
      {googleAvailable && (
        <>
          <a className="google-signin" href="/api/auth/google">
            <span aria-hidden="true">G</span>
            Continue with Google
          </a>
          <div className="auth-divider"><span>or use your email</span></div>
        </>
      )}
      <AuthInput label="Email address" type="email" value={email} onChange={setEmail} autoComplete="email" />
      <AuthInput label="Password" type="password" value={password} onChange={setPassword} autoComplete="current-password" />
      <label className="auth-checkbox"><input type="checkbox" checked={rememberMe} onChange={(event) => setRememberMe(event.target.checked)} />Keep me signed in</label>
      <button className="auth-submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      <div className="auth-links">
        <button type="button" onClick={() => onViewChange("forgot")}>Forgot password?</button>
        <button type="button" onClick={() => onViewChange("resend")}>Resend confirmation</button>
      </div>
      <p className="auth-switch">New to Signal? <button type="button" onClick={() => onViewChange("register")}>Create an account</button></p>
    </form>
  );
}

function RegisterForm({ onViewChange, onNotice }: AuthScreenProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (password !== confirmPassword) { setError("The passwords do not match."); return; }
    setBusy(true); setError("");
    try {
      const result = await postJson<{ message: string }>("/api/auth/register", { email, password });
      onNotice(result.message); onViewChange("login");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the account.");
    } finally { setBusy(false); }
  }

  return (
    <form className="auth-form" onSubmit={submit}>
      <AuthHeading kicker="Start your briefing" title="Create an account" />
      <AuthError message={error} />
      <AuthInput label="Email address" type="email" value={email} onChange={setEmail} autoComplete="email" />
      <AuthInput label="Password" type="password" value={password} onChange={setPassword} autoComplete="new-password" minLength={12} />
      <AuthInput label="Confirm password" type="password" value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" minLength={12} />
      <p className="password-hint">Use at least 12 characters with uppercase, lowercase, a number and a symbol.</p>
      <button className="auth-submit" disabled={busy}>{busy ? "Creating account…" : "Create account"}</button>
      <p className="auth-switch">Already registered? <button type="button" onClick={() => onViewChange("login")}>Sign in</button></p>
    </form>
  );
}

function EmailActionForm(props: AuthScreenProps & { mode: "forgot" | "resend" }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isReset = props.mode === "forgot";

  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const result = await postJson<{ message: string }>(
        isReset ? "/api/auth/forgot-password" : "/api/auth/resend-confirmation",
        { email },
      );
      props.onNotice(result.message); props.onViewChange("login");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not send the email.");
    } finally { setBusy(false); }
  }

  return (
    <form className="auth-form" onSubmit={submit}>
      <AuthHeading kicker="Account recovery" title={isReset ? "Reset your password" : "Confirm your email"} />
      <p className="auth-explainer">{isReset ? "We’ll email a secure password-reset link if the account exists." : "We’ll send a fresh confirmation link if the account is waiting for one."}</p>
      <AuthError message={error} />
      <AuthInput label="Email address" type="email" value={email} onChange={setEmail} autoComplete="email" />
      <button className="auth-submit" disabled={busy}>{busy ? "Sending…" : "Send email"}</button>
      <p className="auth-switch"><button type="button" onClick={() => props.onViewChange("login")}>Back to sign in</button></p>
    </form>
  );
}

function ResetPasswordForm(props: AuthScreenProps) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!props.resetEmail || !props.resetCode) { setError("This password-reset link is incomplete."); return; }
    if (password !== confirmPassword) { setError("The passwords do not match."); return; }
    setBusy(true); setError("");
    try {
      const result = await postJson<{ message: string }>("/api/auth/reset-password", {
        email: props.resetEmail, code: props.resetCode, newPassword: password,
      });
      props.onNotice(result.message); props.onViewChange("login"); window.history.replaceState({}, "", "/");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not reset the password.");
    } finally { setBusy(false); }
  }

  return (
    <form className="auth-form" onSubmit={submit}>
      <AuthHeading kicker="Secure account recovery" title="Choose a new password" />
      <AuthError message={error} />
      <AuthInput label="New password" type="password" value={password} onChange={setPassword} autoComplete="new-password" minLength={12} />
      <AuthInput label="Confirm new password" type="password" value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" minLength={12} />
      <p className="password-hint">Use at least 12 characters with uppercase, lowercase, a number and a symbol.</p>
      <button className="auth-submit" disabled={busy}>{busy ? "Resetting…" : "Reset password"}</button>
    </form>
  );
}

function CommunityPanel({
  onClose,
  onUnreadChange,
}: {
  onClose: () => void;
  onUnreadChange: (count: number) => void;
}) {
  const [overview, setOverview] = useState<SocialOverview | null>(null);
  const [selectedFriend, setSelectedFriend] = useState<FriendSummary | null>(null);
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [messagesHaveMore, setMessagesHaveMore] = useState(false);
  const [conversationMinimized, setConversationMinimized] = useState(false);
  const [email, setEmail] = useState("");
  const [searchResult, setSearchResult] = useState<UserSearchResult | null>(null);
  const [messageBody, setMessageBody] = useState("");
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [conversationLoading, setConversationLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [unseenWhileScrolledUp, setUnseenWhileScrolledUp] = useState(0);
  const [reactionPickerMessageId, setReactionPickerMessageId] = useState<number | null>(null);
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState("");
  const [chatSearchResults, setChatSearchResults] = useState<DirectMessage[]>([]);
  const [chatSearchTotal, setChatSearchTotal] = useState(0);
  const [chatSearchBusy, setChatSearchBusy] = useState(false);
  const messageInput = useRef<HTMLTextAreaElement | null>(null);
  const messageThreadRef = useRef<HTMLDivElement | null>(null);
  const emojiPickerContainerRef = useRef<HTMLDivElement | null>(null);
  const latestConversationMessageId = useRef(0);
  const shouldScrollToBottomRef = useRef(false);
  const isNearBottomRef = useRef(true);
  const pendingPrependScrollRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);

  function scrollToLatest(behavior: ScrollBehavior = "auto") {
    const el = messageThreadRef.current;
    if (!el) return;
    if (behavior === "smooth" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    } else {
      el.scrollTop = el.scrollHeight;
    }
    isNearBottomRef.current = true;
    setShowJumpToLatest(false);
    setUnseenWhileScrolledUp(0);
    setReactionPickerMessageId(null);
    setChatSearchOpen(false);
    setChatSearchQuery("");
    setChatSearchResults([]);
    window.requestAnimationFrame(() => {
      if (messageThreadRef.current && isNearBottomRef.current) {
        messageThreadRef.current.scrollTop = messageThreadRef.current.scrollHeight;
      }
    });
  }

  function handleThreadScroll() {
    const el = messageThreadRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distanceFromBottom <= 100;
    isNearBottomRef.current = near;
    setShowJumpToLatest(!near && el.scrollHeight > el.clientHeight + 80);
    if (near) setUnseenWhileScrolledUp(0);
  }

  function openConversation(friend: FriendSummary) {
    setEmojiPickerOpen(false);
    setConversationMinimized(false);
    setShowJumpToLatest(false);
    setUnseenWhileScrolledUp(0);
    setReactionPickerMessageId(null);
    setChatSearchOpen(false);
    setChatSearchQuery("");
    setChatSearchResults([]);
    setError("");
    isNearBottomRef.current = true;
    shouldScrollToBottomRef.current = true;
    pendingPrependScrollRef.current = null;
    if (selectedFriend?.user.userId !== friend.user.userId) setMessages([]);
    setSelectedFriend(friend);
  }

  async function loadOverview(showLoading = false) {
    if (showLoading) setLoading(true);
    try {
      const next = await getJson<SocialOverview>("/api/social");
      setOverview(next);
      onUnreadChange(next.unreadMessages);
      if (selectedFriend) {
        const refreshed = next.friends.find((friend) => friend.user.userId === selectedFriend.user.userId) ?? null;
        setSelectedFriend(refreshed);
      }
    } catch (caught) {
      if (showLoading) setError(caught instanceof Error ? caught.message : "Friends could not be loaded.");
    } finally {
      if (showLoading) setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function initialLoad() {
      try {
        const next = await getJson<SocialOverview>("/api/social");
        if (!cancelled) {
          setOverview(next);
          onUnreadChange(next.unreadMessages);
        }
      } catch (caught) {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "Friends could not be loaded.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void initialLoad();
    const interval = window.setInterval(() => { if (!cancelled) void loadOverview(); }, 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, []);

  async function loadMessages(friend: FriendSummary, beforeId?: number, quiet = false) {
    if (!quiet) setConversationLoading(true);
    if (beforeId) {
      const el = messageThreadRef.current;
      pendingPrependScrollRef.current = el ? { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop } : null;
    }
    try {
      const params = new URLSearchParams({ friendUserId: friend.user.userId, limit: "50" });
      if (beforeId) params.set("beforeId", String(beforeId));
      const page = await getJson<MessagePage>(`/api/social/messages?${params.toString()}`);
      if (!beforeId) {
        const prevLatestId = latestConversationMessageId.current;
        const newestId = page.messages.at(-1)?.id ?? 0;
        if (quiet && prevLatestId > 0) {
          const newIncoming = page.messages.filter((message) => message.id > prevLatestId);
          if (newIncoming.some((message) => !message.isMine)) playMessageTone();
          if (newIncoming.length > 0) {
            if (isNearBottomRef.current) {
              shouldScrollToBottomRef.current = true;
            } else {
              setUnseenWhileScrolledUp((count) => count + newIncoming.length);
              setShowJumpToLatest(true);
            }
          }
        } else if (!quiet) {
          shouldScrollToBottomRef.current = true;
        }
        latestConversationMessageId.current = newestId;
      }
      setMessages((current) => {
        if (!beforeId && !quiet) return page.messages;
        const merged = new Map(current.map((message) => [message.id, message]));
        for (const message of page.messages) merged.set(message.id, message);
        return Array.from(merged.values()).sort((left, right) => left.id - right.id);
      });
      if (!quiet) setMessagesHaveMore(page.hasMore);
      if (!beforeId) {
        setOverview((current) => current ? {
          ...current,
          unreadMessages: Math.max(0, current.unreadMessages - friend.user.unreadMessages),
          friends: current.friends.map((item) => item.user.userId === friend.user.userId
            ? { ...item, user: { ...item.user, unreadMessages: 0 } }
            : item),
        } : current);
        onUnreadChange(Math.max(0, (overview?.unreadMessages ?? 0) - friend.user.unreadMessages));
      }
    } catch (caught) {
      if (beforeId) pendingPrependScrollRef.current = null;
      if (!quiet) setError(caught instanceof Error ? caught.message : "Messages could not be loaded.");
    } finally {
      if (!quiet) setConversationLoading(false);
    }
  }

  useEffect(() => {
    if (!selectedFriend || conversationMinimized) return;
    latestConversationMessageId.current = 0;
    shouldScrollToBottomRef.current = true;
    void loadMessages(selectedFriend);
    const interval = window.setInterval(() => void loadMessages(selectedFriend, undefined, true), 8_000);
    return () => window.clearInterval(interval);
  }, [selectedFriend?.user.userId, conversationMinimized]);

  useLayoutEffect(() => {
    if (!selectedFriend || conversationMinimized) return;
    const el = messageThreadRef.current;
    if (!el) return;
    if (pendingPrependScrollRef.current) {
      const { scrollHeight, scrollTop } = pendingPrependScrollRef.current;
      pendingPrependScrollRef.current = null;
      el.scrollTop = scrollTop + (el.scrollHeight - scrollHeight);
      return;
    }
    if (shouldScrollToBottomRef.current) {
      shouldScrollToBottomRef.current = false;
      scrollToLatest("auto");
    }
  }, [messages, selectedFriend?.user.userId, conversationMinimized]);

  useEffect(() => {
    if (!selectedFriend || conversationMinimized) return;
    const input = messageInput.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 112)}px`;
  }, [messageBody, selectedFriend?.user.userId, conversationMinimized]);

  useEffect(() => {
    if (!selectedFriend || conversationMinimized) return;
    if (window.matchMedia("(pointer: fine)").matches) {
      window.requestAnimationFrame(() => messageInput.current?.focus());
    }
  }, [selectedFriend?.user.userId, conversationMinimized]);

  useEffect(() => {
    if (!emojiPickerOpen) return;
    function handlePointerDown(event: MouseEvent) {
      if (emojiPickerContainerRef.current && !emojiPickerContainerRef.current.contains(event.target as Node)) {
        setEmojiPickerOpen(false);
      }
    }
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") setEmojiPickerOpen(false);
    }
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [emojiPickerOpen]);

  async function search(event: FormEvent) {
    event.preventDefault();
    if (!email.trim()) return;
    setBusy(true); setError(""); setNotice(""); setSearchResult(null);
    try {
      setSearchResult(await getJson<UserSearchResult>(`/api/social/users?email=${encodeURIComponent(email.trim())}`));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That user could not be found.");
    } finally { setBusy(false); }
  }

  async function requestFriend(userId: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await postJson<FriendActionResult>("/api/social/friends/request", { userId });
      setNotice(result.message);
      setSearchResult((current) => current && current.user.userId === userId
        ? { ...current, friendshipState: result.friendshipState, relationshipId: result.relationshipId }
        : current);
      await loadOverview();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The friend request could not be sent.");
    } finally { setBusy(false); }
  }

  async function acceptFriend(relationshipId: number) {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await postJson<FriendActionResult>(`/api/social/friends/${relationshipId}/accept`);
      setNotice(result.message);
      await loadOverview();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The friend request could not be accepted.");
    } finally { setBusy(false); }
  }

  async function removeRelationship(relationshipId: number) {
    setBusy(true); setError(""); setNotice("");
    try {
      await deleteJson(`/api/social/friends/${relationshipId}`);
      setSearchResult((current) => current?.relationshipId === relationshipId
        ? { ...current, friendshipState: "none", relationshipId: null }
        : current);
      setSelectedFriend((current) => {
        if (current?.relationshipId === relationshipId) {
          setConversationMinimized(false);
          return null;
        }
        return current;
      });
      setNotice("Friend request removed.");
      await loadOverview();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That request could not be updated.");
    } finally { setBusy(false); }
  }

  useEffect(() => {
    if (!chatSearchOpen || !selectedFriend) {
      setChatSearchResults([]);
      setChatSearchTotal(0);
      return;
    }
    const q = chatSearchQuery.trim();
    if (!q) {
      setChatSearchResults([]);
      setChatSearchTotal(0);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setChatSearchBusy(true);
      const params = new URLSearchParams({ friendUserId: selectedFriend.user.userId, q, limit: "30" });
      getJson<MessageSearchPage>(`/api/social/messages/search?${params.toString()}`)
        .then((res) => {
          if (cancelled) return;
          if (Array.isArray(res.results)) {
            setChatSearchResults(res.results);
            setChatSearchTotal(res.totalMatches ?? res.results.length);
          } else {
            const local = messages.filter(
              (m) =>
                m.body.toLowerCase().includes(q.toLowerCase()) ||
                (m.sharedArticle?.title ?? "").toLowerCase().includes(q.toLowerCase()),
            );
            setChatSearchResults(local);
            setChatSearchTotal(local.length);
          }
        })
        .catch(() => {
          if (cancelled) return;
          const local = messages.filter(
            (m) =>
              m.body.toLowerCase().includes(q.toLowerCase()) ||
              (m.sharedArticle?.title ?? "").toLowerCase().includes(q.toLowerCase()),
          );
          setChatSearchResults(local);
          setChatSearchTotal(local.length);
        })
        .finally(() => {
          if (!cancelled) setChatSearchBusy(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [chatSearchOpen, chatSearchQuery, selectedFriend?.user.userId, messages]);

  async function toggleMessageReaction(messageId: number, emoji: string) {
    setReactionPickerMessageId(null);
    try {
      const res = await postJson<{ messageId: number; reactions: MessageReactionSummary[] }>(
        `/api/social/messages/${messageId}/reactions`,
        { emoji },
      );
      if (Array.isArray(res.reactions)) {
        setMessages((curr) =>
          curr.map((m) => (m.id === messageId ? { ...m, reactions: res.reactions } : m)),
        );
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update reaction.");
    }
  }

  function importUrlIntoSignal(url: string, title?: string) {
    setConversationMinimized(true);
    window.dispatchEvent(
      new CustomEvent("signal:open-import-link", { detail: { url, title: title ?? "" } }),
    );
  }

  async function submitMessage() {
    if (!selectedFriend || busy || !messageBody.trim()) return;
    setBusy(true); setError("");
    try {
      const message = await postJson<DirectMessage>("/api/social/messages", {
        recipientUserId: selectedFriend.user.userId,
        body: messageBody,
      });
      shouldScrollToBottomRef.current = true;
      isNearBottomRef.current = true;
      setMessages((current) => [...current, message]);
      latestConversationMessageId.current = Math.max(latestConversationMessageId.current, message.id);
      setMessageBody("");
      setEmojiPickerOpen(false);
      if (window.matchMedia("(pointer: fine)").matches) {
        window.requestAnimationFrame(() => messageInput.current?.focus());
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Your message could not be sent.");
    } finally { setBusy(false); }
  }

  async function sendMessage(event: FormEvent) {
    event.preventDefault();
    await submitMessage();
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submitMessage();
    } else if (event.key === "Escape" && emojiPickerOpen) {
      event.preventDefault();
      setEmojiPickerOpen(false);
    }
  }

  function insertEmoji(emoji: string) {
    const input = messageInput.current;
    const start = input?.selectionStart ?? messageBody.length;
    const end = input?.selectionEnd ?? start;
    const next = `${messageBody.slice(0, start)}${emoji}${messageBody.slice(end)}`;
    if (next.length > 2000) return;
    setMessageBody(next);
    window.requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  }

  const activeFriend = selectedFriend
    ? overview?.friends.find((friend) => friend.user.userId === selectedFriend.user.userId) ?? selectedFriend
    : null;

  return (
    <div
      className={selectedFriend
        ? `social-backdrop conversation-floating-backdrop${conversationMinimized ? " conversation-minimized-backdrop" : ""}`
        : "social-backdrop"}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      {activeFriend && conversationMinimized ? (
        <button
          type="button"
          className="conversation-minimized-button"
          onClick={() => {
            isNearBottomRef.current = true;
            shouldScrollToBottomRef.current = true;
            setShowJumpToLatest(false);
            setUnseenWhileScrolledUp(0);
            setConversationMinimized(false);
          }}
          aria-label={`Restore conversation with ${activeFriend.user.name}`}
          title={`Open conversation with ${activeFriend.user.name}`}
        >
          <SocialAvatar user={activeFriend.user} />
          <span className={activeFriend.user.isOnline ? "conversation-minimized-glyph online" : "conversation-minimized-glyph"} aria-hidden="true">●</span>
          {activeFriend.user.unreadMessages > 0 && (
            <span className="conversation-minimized-unread">{Math.min(activeFriend.user.unreadMessages, 99)}</span>
          )}
        </button>
      ) : (
      <section className="community-panel" role="dialog" aria-modal="true" aria-labelledby="community-title">
        <header className={activeFriend ? "social-panel-header conversation-header" : "social-panel-header"}>
          {activeFriend ? (
            <div className="conversation-header-identity">
              <button
                className="conversation-back"
                type="button"
                onClick={() => { setEmojiPickerOpen(false); setConversationMinimized(false); setShowJumpToLatest(false); setUnseenWhileScrolledUp(0); setSelectedFriend(null); setMessages([]); }}
                aria-label="All friends"
                title="All friends"
              >
                ←
              </button>
              <span className="social-avatar-wrap">
                <SocialAvatar user={activeFriend.user} />
                {activeFriend.user.isOnline && <span className="social-presence-dot online" aria-hidden="true" />}
              </span>
              <div className="conversation-header-copy">
                <h2 id="community-title">{activeFriend.user.name}</h2>
                <small className={activeFriend.user.isOnline ? "conversation-presence online" : "conversation-presence"}>
                  <i aria-hidden="true" />{formatPresence(activeFriend.user)}
                </small>
              </div>
            </div>
          ) : (
            <div>
              <p className="eyebrow">Signal community</p>
              <h2 id="community-title">Friends & messages</h2>
            </div>
          )}
          <div className="social-panel-controls">
            {selectedFriend && (
              <>
                <button
                  className="social-minimize"
                  type="button"
                  aria-pressed={chatSearchOpen}
                  onClick={() => {
                    setChatSearchOpen((v) => !v);
                    setChatSearchQuery("");
                  }}
                  aria-label="Search conversation"
                  title="Search messages"
                >
                  🔍
                </button>
                <button className="social-minimize" type="button" onClick={() => { setEmojiPickerOpen(false); setConversationMinimized(true); }} aria-label="Minimize conversation" title="Minimize conversation">−</button>
              </>
            )}
            <button className="social-close" type="button" onClick={onClose} aria-label="Close friends and messages">×</button>
          </div>
        </header>
        {selectedFriend ? (
          <div className="conversation-view">
            {chatSearchOpen && (
              <div className="dm-search-bar" role="search" aria-label="Search conversation">
                <div className="dm-search-input-row">
                  <input
                    type="search"
                    value={chatSearchQuery}
                    onChange={(e) => setChatSearchQuery(e.target.value)}
                    placeholder={`Search conversation with ${selectedFriend.user.name}…`}
                    aria-label="Search messages"
                    autoFocus
                  />
                  <button
                    type="button"
                    className="dm-search-close"
                    onClick={() => {
                      setChatSearchOpen(false);
                      setChatSearchQuery("");
                    }}
                  >
                    Done
                  </button>
                </div>
                {chatSearchQuery.trim().length > 0 && (
                  <div className="dm-search-results">
                    <small className="dm-search-count">
                      {chatSearchBusy
                        ? "Searching…"
                        : `${chatSearchTotal} ${chatSearchTotal === 1 ? "match" : "matches"}`}
                    </small>
                    {chatSearchResults.length > 0 && (
                      <ul className="dm-search-list">
                        {chatSearchResults.map((hit) => (
                          <li key={hit.id}>
                            <div className="dm-search-hit-meta">
                              <strong>{hit.isMine ? "You" : selectedFriend.user.name}</strong>
                              <time dateTime={hit.createdAt}>{formatMessageFullDateTime(hit.createdAt)}</time>
                            </div>
                            <p>
                              {highlightSearchParts(hit.body || hit.sharedArticle?.title || "", chatSearchQuery).map(
                                (part, pIdx) =>
                                  part.match ? <mark key={pIdx}>{part.text}</mark> : <Fragment key={pIdx}>{part.text}</Fragment>,
                              )}
                            </p>
                            {hit.sharedArticle && (
                              <button
                                type="button"
                                className="dm-import-inline-btn"
                                onClick={() => importUrlIntoSignal(hit.sharedArticle!.url, hit.sharedArticle!.title)}
                              >
                                + Import to Signal
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}
            {error && <p className="social-error" role="alert">{error}</p>}
            <div className="message-thread" ref={messageThreadRef} onScroll={handleThreadScroll}>
              {messagesHaveMore && messages.length > 0 && (
                <button className="social-load-more message-load-earlier" type="button" disabled={conversationLoading} onClick={() => void loadMessages(selectedFriend, messages[0].id)}>
                  {conversationLoading ? "Loading earlier…" : "Load earlier messages"}
                </button>
              )}
              <ol className="message-list" aria-live="polite">
                {conversationLoading && messages.length === 0 ? (
                  <li className="social-empty message-empty-state">Loading conversation…</li>
                ) : messages.length === 0 ? (
                  <li className="social-empty message-empty-state">
                    <strong>Say hello to {selectedFriend.user.name}</strong>
                    <span>Your direct messages appear here.</span>
                  </li>
                ) : messages.map((message, index) => {
                  const prev = messages[index - 1];
                  const next = messages[index + 1];
                  const showDayDivider = !prev || !isSameCalendarDay(prev.createdAt, message.createdAt);
                  const groupedPrev = !showDayDivider && isMessageGrouped(prev, message);
                  const groupedNext = Boolean(next && isSameCalendarDay(message.createdAt, next.createdAt) && isMessageGrouped(message, next));
                  const emojiOnly = !message.sharedArticle && isEmojiOnlyMessage(message.body);
                  const itemClasses = [
                    message.isMine ? "mine" : "theirs",
                    groupedPrev ? "grouped-prev" : "",
                    groupedNext ? "grouped-next" : "",
                    emojiOnly ? "emoji-only" : "",
                  ].filter(Boolean).join(" ");

                  return (
                    <Fragment key={message.id}>
                      {showDayDivider && (
                        <li className="message-date-divider" role="separator">
                          <span>{formatMessageDayLabel(message.createdAt)}</span>
                        </li>
                      )}
                      <li className={itemClasses}>
                        {!message.isMine && (
                          <span className={`message-sender-avatar${groupedNext ? " spacer" : ""}`} aria-hidden="true">
                            {!groupedNext && activeFriend && <SocialAvatar user={activeFriend.user} />}
                          </span>
                        )}
                        <div className="message-bubble">
                          {message.body && (
                            <p>
                              {tokenizeMessageWithLinks(message.body).map((tok, tIdx) =>
                                tok.type === "link" ? (
                                  <a
                                    key={tIdx}
                                    href={tok.href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="dm-inline-url"
                                  >
                                    {tok.value}
                                  </a>
                                ) : (
                                  <Fragment key={tIdx}>{tok.value}</Fragment>
                                ),
                              )}
                            </p>
                          )}
                          {extractMessageUrls(message.body, message.sharedArticle?.url).map((detected) => (
                            <div key={detected.url} className="dm-inline-link-card">
                              <div className="dm-inline-link-copy">
                                <small>🔗 {detected.domain}</small>
                                <span>{detected.displayPath}</span>
                              </div>
                              <div className="dm-inline-link-actions">
                                <a href={detected.url} target="_blank" rel="noopener noreferrer">
                                  Open ↗
                                </a>
                                <button
                                  type="button"
                                  className="dm-import-inline-btn"
                                  onClick={() => importUrlIntoSignal(detected.url)}
                                >
                                  + Import
                                </button>
                              </div>
                            </div>
                          ))}
                          {message.sharedArticle && (
                            <a
                              className="message-shared-story"
                              href={message.sharedArticle.url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <small>{message.sharedArticle.source || "Shared story"}</small>
                              <strong>{message.sharedArticle.title}</strong>
                              <span>Open original <span aria-hidden="true">&#8599;</span></span>
                            </a>
                          )}
                          {(message.reactions?.length ?? 0) > 0 && (
                            <div className="dm-reactions-bar" role="group" aria-label="Message reactions">
                              {message.reactions!.map((r) => (
                                <button
                                  key={r.emoji}
                                  type="button"
                                  className={`dm-reaction-pill${r.reactedByMe ? " mine" : ""}`}
                                  aria-pressed={r.reactedByMe}
                                  onClick={() => void toggleMessageReaction(message.id, r.emoji)}
                                  title="Toggle reaction"
                                >
                                  <span>{r.emoji}</span>
                                  {r.count > 1 && <small>{r.count}</small>}
                                </button>
                              ))}
                            </div>
                          )}
                          {reactionPickerMessageId === message.id && (
                            <div className="dm-reaction-picker" role="group" aria-label="Quick reactions">
                              {QUICK_REACTION_EMOJIS.map((em) => (
                                <button
                                  key={em}
                                  type="button"
                                  onClick={() => void toggleMessageReaction(message.id, em)}
                                  aria-label={`React with ${em}`}
                                >
                                  {em}
                                </button>
                              ))}
                            </div>
                          )}
                          <div className="message-meta">
                            {message.sharedArticle && (
                              <button
                                type="button"
                                className="dm-meta-action"
                                onClick={() =>
                                  importUrlIntoSignal(message.sharedArticle!.url, message.sharedArticle!.title)
                                }
                                title="Import story into your Signal topics"
                              >
                                + Import
                              </button>
                            )}
                            <button
                              type="button"
                              className="dm-meta-react-trigger"
                              aria-label="Add reaction"
                              aria-expanded={reactionPickerMessageId === message.id}
                              onClick={() =>
                                setReactionPickerMessageId((curr) => (curr === message.id ? null : message.id))
                              }
                              title="React to message"
                            >
                              ☺+
                            </button>
                            <time dateTime={message.createdAt} title={formatMessageFullDateTime(message.createdAt)}>
                              {formatMessageClockTime(message.createdAt)}
                            </time>
                            {message.isMine && (
                              <span
                                className={message.readAt ? "message-receipt read" : "message-receipt"}
                                aria-label={message.readAt ? "Read" : "Sent"}
                                title={message.readAt ? `Read ${formatSocialTime(message.readAt)}` : "Sent"}
                              >
                                {message.readAt ? "✓✓" : "✓"}
                              </span>
                            )}
                          </div>
                        </div>
                      </li>
                    </Fragment>
                  );
                })}
              </ol>
            </div>
            {showJumpToLatest && (
              <button
                type="button"
                className={unseenWhileScrolledUp > 0 ? "message-jump-latest has-unseen" : "message-jump-latest"}
                onClick={() => scrollToLatest("smooth")}
                aria-label="Scroll to latest message"
              >
                {unseenWhileScrolledUp > 0
                  ? `${unseenWhileScrolledUp} new ${unseenWhileScrolledUp === 1 ? "message" : "messages"} ↓`
                  : "Latest ↓"}
              </button>
            )}
            <form className="message-composer" onSubmit={sendMessage}>
              <div className="message-composer-box" ref={emojiPickerContainerRef}>
                <button
                  type="button"
                  className="message-emoji-trigger"
                  onClick={() => setEmojiPickerOpen((current) => !current)}
                  aria-expanded={emojiPickerOpen}
                  aria-label="Choose an emoji"
                  title="Add emoji"
                >
                  ☺
                </button>
                {emojiPickerOpen && (
                  <div className="social-emoji-picker message-emoji-picker" role="group" aria-label="Emojis">
                    {CHAT_EMOJIS.map((emoji) => (
                      <button type="button" key={emoji} onClick={() => insertEmoji(emoji)} aria-label={`Add ${emoji}`}>{emoji}</button>
                    ))}
                  </div>
                )}
                <textarea
                  ref={messageInput}
                  value={messageBody}
                  onChange={(event) => setMessageBody(event.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  placeholder={`Message ${selectedFriend.user.name}…`}
                  maxLength={2000}
                  rows={1}
                  aria-label={`Message ${selectedFriend.user.name}`}
                />
                <button
                  type="submit"
                  className="message-send-button"
                  disabled={busy || !messageBody.trim()}
                  aria-label={busy ? "Sending…" : "Send"}
                  title="Send (Enter)"
                >
                  <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M10 15.5V4.5" />
                    <path d="M5 9.5L10 4.5L15 9.5" />
                  </svg>
                </button>
              </div>
              {messageBody.length > 0 && (
                <div className="message-composer-meta">
                  <span>Enter to send · Shift+Enter for new line</span>
                  <span className={messageBody.length >= 1800 ? "message-char-count near-limit" : "message-char-count"}>{messageBody.length}/2000</span>
                </div>
              )}
            </form>
          </div>
        ) : (
          <div className="community-overview">
            <form className="friend-search" onSubmit={search}>
              <label htmlFor="friend-email">Find a Signal user by exact email</label>
              <div><input id="friend-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="friend@example.com" maxLength={254} required /><button type="submit" disabled={busy}>Find</button></div>
            </form>
            {error && <p className="social-error" role="alert">{error}</p>}
            {notice && <p className="social-notice" role="status">{notice}</p>}
            {searchResult && (
              <div className="social-person search-result">
                <SocialAvatar user={searchResult.user} />
                <div><strong>{searchResult.user.name}</strong><small>Signal user</small></div>
                {searchResult.friendshipState === "none" && <button type="button" disabled={busy} onClick={() => void requestFriend(searchResult.user.userId)}>Add friend</button>}
                {searchResult.friendshipState === "outgoing" && <span>Request sent</span>}
                {searchResult.friendshipState === "incoming" && <span>Request received below</span>}
                {searchResult.friendshipState === "friends" && <button type="button" onClick={() => {
                  const friend = overview?.friends.find((item) => item.user.userId === searchResult.user.userId);
                  if (friend) openConversation(friend);
                }}>Message</button>}
              </div>
            )}
            {loading ? <p className="social-empty">Loading friends…</p> : (
              <>
                {(overview?.incomingRequests.length ?? 0) > 0 && (
                  <section className="social-section">
                    <h3>Requests</h3>
                    {overview!.incomingRequests.map((request) => (
                      <div className="social-person" key={request.relationshipId}>
                        <SocialAvatar user={request.user} />
                        <div><strong>{request.user.name}</strong><small>Wants to be friends</small></div>
                        <div className="social-person-actions"><button type="button" disabled={busy} onClick={() => void acceptFriend(request.relationshipId)}>Accept</button><button type="button" disabled={busy} onClick={() => void removeRelationship(request.relationshipId)}>Decline</button></div>
                      </div>
                    ))}
                  </section>
                )}
                <section className="social-section">
                  <h3>Friends</h3>
                  {(overview?.friends.length ?? 0) === 0 ? <p className="social-empty">No friends yet. Find someone by email or add them from a comment.</p> : overview!.friends.map((friend) => (
                    <button className="social-person friend" type="button" key={friend.relationshipId} onClick={() => openConversation(friend)}>
                      <span className="social-avatar-wrap">
                        <SocialAvatar user={friend.user} />
                        {friend.user.isOnline && <span className="social-presence-dot online" aria-hidden="true" />}
                      </span>
                      <span>
                        <strong>{friend.user.name}</strong>
                        <small className={friend.user.isOnline ? "friend-presence online" : "friend-presence"}>
                          <i aria-hidden="true" />
                          {formatPresence(friend.user)}
                        </small>
                      </span>
                      {friend.user.unreadMessages > 0 && (
                        <span className="social-unread-pill" aria-label={`${friend.user.unreadMessages} unread`}>{Math.min(friend.user.unreadMessages, 99)}</span>
                      )}
                      <span className="social-person-arrow">→</span>
                    </button>
                  ))}
                </section>
                {(overview?.outgoingRequests.length ?? 0) > 0 && (
                  <section className="social-section">
                    <h3>Sent requests</h3>
                    {overview!.outgoingRequests.map((request) => (
                      <div className="social-person" key={request.relationshipId}>
                        <SocialAvatar user={request.user} />
                        <div><strong>{request.user.name}</strong><small>Waiting for acceptance</small></div>
                        <button type="button" disabled={busy} onClick={() => void removeRelationship(request.relationshipId)}>Cancel</button>
                      </div>
                    ))}
                  </section>
                )}
              </>
            )}
          </div>
        )}
      </section>
      )}
    </div>
  );
}

function LatestCommentsPanel({
  comments,
  onClose,
  onOpenDiscussion,
  onOpenArticle,
}: {
  comments: NewsComment[];
  onClose: () => void;
  onOpenDiscussion: (comment: NewsComment) => void;
  onOpenArticle: (article: DiscussionArticle) => void;
}) {
  return (
    <div className="social-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="latest-comments-panel" role="dialog" aria-modal="true" aria-labelledby="latest-comments-title">
        <header className="social-panel-header">
          <div>
            <p className="eyebrow">Signal community</p>
            <h2 id="latest-comments-title">Latest comments</h2>
          </div>
          <button className="social-close" type="button" onClick={onClose} aria-label="Close latest comments">×</button>
        </header>
        {comments.length === 0 ? (
          <p className="social-empty">No comments have been posted yet.</p>
        ) : (
          <ol className="latest-comments-list">
            {comments.map((comment) => (
              <li key={comment.id}>
                <button type="button" onClick={() => onOpenDiscussion(comment)} aria-label={`Open discussion for ${comment.articleTitle}`}>
                  <SocialAvatar user={comment.author} showInitial={false} />
                  <span className="latest-comment-copy">
                    <span><strong>{comment.author.name}</strong><time dateTime={comment.createdAt}>{formatSocialTime(comment.createdAt)}</time></span>
                    <b>{comment.articleTitle}</b>
                    <em>{comment.body}</em>
                  </span>
                  <span className="social-person-arrow" aria-hidden="true">→</span>
                </button>
                <a className="latest-comment-story-link" href={signalArticlePath({ url: comment.articleUrl, title: comment.articleTitle, source: "Signal community" })}
                  onClick={(event) => {
                    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    onOpenArticle({ url: comment.articleUrl, title: comment.articleTitle, source: "Signal community" });
                  }}>Read story in Signal →</a>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function DiscussionPanel({
  article,
  onClose,
  onOpenCommunity,
  onOpenArticle,
}: {
  article: DiscussionArticle;
  onOpenArticle: (article: DiscussionArticle) => void;
  onClose: () => void;
  onOpenCommunity: () => void;
}) {
  return (
    <div className="social-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="discussion-panel" role="dialog" aria-modal="true" aria-labelledby="discussion-title">
        <header className="social-panel-header">
          <div>
            <p className="eyebrow">Public discussion</p>
            <h2 id="discussion-title">Comments</h2>
          </div>
          <button className="social-close" type="button" onClick={onClose} aria-label="Close comments">×</button>
        </header>
        <div className="discussion-article">
          <span>{article.source}</span>
          <h3>{article.title}</h3>
          <a href={signalArticlePath(article)} onClick={(event) => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            onOpenArticle(article);
          }}>Read story in Signal →</a>
        </div>
        <ArticleComments key={article.url} article={article} onOpenCommunity={onOpenCommunity} />
      </section>
    </div>
  );
}

function ArticleComments({ article, onOpenCommunity, composerLast = false, onTotalChange }: {
  article: DiscussionArticle;
  onOpenCommunity: () => void;
  composerLast?: boolean;
  onTotalChange?: (total: number) => void;
}) {
  const [comments, setComments] = useState<NewsComment[]>([]);
  const [total, setTotal] = useState(0);
  useEffect(() => { onTotalChange?.(total); }, [total, onTotalChange]);
  const commentInputId = useId();
  const hasMore = total > comments.length;
  const [body, setBody] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [friendBusy, setFriendBusy] = useState<Set<string>>(() => new Set());
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingBody, setEditingBody] = useState("");
  const [replyingId, setReplyingId] = useState<number | null>(null);
  const [replyBody, setReplyBody] = useState("");
  const [commentEmojiPickerOpen, setCommentEmojiPickerOpen] = useState(false);
  const [newCommentCount, setNewCommentCount] = useState(0);
  const [error, setError] = useState("");
  const latestCommentId = useRef(0);
  const commentList = useRef<HTMLOListElement | null>(null);
  const commentInput = useRef<HTMLTextAreaElement | null>(null);

  async function loadComments(beforeId?: number) {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ url: article.url, limit: "50" });
      if (beforeId) params.set("beforeId", String(beforeId));
      const page = await getJson<CommentPage>(`/api/comments?${params.toString()}`);
      setComments((current) => beforeId ? [...page.comments, ...current] : page.comments);
      if (!beforeId) latestCommentId.current = page.comments.at(-1)?.id ?? 0;
      setTotal(page.total);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Comments could not be loaded.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    latestCommentId.current = 0;
    setNewCommentCount(0);
    setReplyingId(null);
    setReplyBody("");
    void loadComments();
  }, [article.url]);

  useEffect(() => {
    let cancelled = false;
    async function refreshLatestComments() {
      try {
        const params = new URLSearchParams({ url: article.url, limit: "50" });
        const page = await getJson<CommentPage>(`/api/comments?${params.toString()}`);
        if (cancelled) return;
        const newestId = page.comments.at(-1)?.id ?? latestCommentId.current;
        const newlyArrived = page.comments.filter((comment) => comment.id > latestCommentId.current && !comment.canDelete);
        if (newlyArrived.length > 0) setNewCommentCount((current) => current + newlyArrived.length);
        latestCommentId.current = Math.max(latestCommentId.current, newestId);
        setComments((current) => {
          const merged = new Map(current.map((comment) => [comment.id, comment]));
          for (const comment of page.comments) merged.set(comment.id, comment);
          return Array.from(merged.values()).sort((left, right) => left.id - right.id);
        });
        setTotal(page.total);
      } catch {
        // Keep the current discussion visible and retry quietly on the next interval.
      }
    }
    const interval = window.setInterval(() => void refreshLatestComments(), 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [article.url]);

  function showLatestComment() {
    setNewCommentCount(0);
    commentList.current?.lastElementChild?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    setError("");
    try {
      const comment = await postJson<NewsComment>("/api/comments", {
        articleUrl: article.url,
        articleTitle: article.title,
        body,
      });
      setComments((current) => [...current, comment]);
      latestCommentId.current = Math.max(latestCommentId.current, comment.id);
      setTotal((current) => current + 1);
      setBody("");
      setCommentEmojiPickerOpen(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Your comment could not be posted.");
    } finally {
      setBusy(false);
    }
  }

  async function submitReply(event: FormEvent, parentComment: NewsComment) {
    event.preventDefault();
    if (!replyBody.trim()) return;
    setBusy(true);
    setError("");
    try {
      const created = await postJson<NewsComment>("/api/comments", {
        articleUrl: article.url,
        articleTitle: article.title,
        body: replyBody,
        parentCommentId: parentComment.id,
      });
      const replyTarget: CommentReplyTarget = created.replyTo ?? {
        id: parentComment.id,
        authorName: parentComment.author.name,
        body: parentComment.body.replace(/\s+/g, " ").trim().slice(0, 160),
      };
      const withReply: NewsComment = {
        ...created,
        parentCommentId: created.parentCommentId ?? parentComment.id,
        replyTo: replyTarget,
      };
      setComments((current) => [...current, withReply]);
      latestCommentId.current = Math.max(latestCommentId.current, created.id);
      setTotal((current) => current + 1);
      setReplyingId(null);
      setReplyBody("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Your reply could not be posted.");
    } finally {
      setBusy(false);
    }
  }

  function resolveReplyTarget(comment: NewsComment): CommentReplyTarget | null {
    if (comment.replyTo) return comment.replyTo;
    if (!comment.parentCommentId) return null;
    const parent = comments.find((item) => item.id === comment.parentCommentId);
    if (!parent) return null;
    return {
      id: parent.id,
      authorName: parent.author.name,
      body: parent.body.replace(/\s+/g, " ").trim().slice(0, 160),
    };
  }

  function insertCommentEmoji(emoji: string) {
    const input = commentInput.current;
    const start = input?.selectionStart ?? body.length;
    const end = input?.selectionEnd ?? start;
    const next = `${body.slice(0, start)}${emoji}${body.slice(end)}`;
    if (next.length > 2000) return;
    setBody(next);
    window.requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  }

  async function removeComment(commentId: number) {
    setBusy(true);
    setError("");
    try {
      await deleteJson(`/api/comments/${commentId}`);
      setComments((current) => current.filter((comment) => comment.id !== commentId));
      setTotal((current) => Math.max(0, current - 1));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That comment could not be removed.");
    } finally {
      setBusy(false);
    }
  }

  async function saveComment(event: FormEvent, commentId: number) {
    event.preventDefault();
    if (!editingBody.trim()) return;
    setBusy(true);
    setError("");
    try {
      const updated = await putJson<NewsComment>(`/api/comments/${commentId}`, { body: editingBody });
      setComments((current) => current.map((comment) => comment.id === commentId ? updated : comment));
      setEditingId(null);
      setEditingBody("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That comment could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  async function addFriend(authorId: string) {
    setFriendBusy((current) => new Set(current).add(authorId));
    setError("");
    try {
      const result = await postJson<FriendActionResult>("/api/social/friends/request", { userId: authorId });
      setComments((current) => current.map((comment) => comment.author.userId === authorId
        ? { ...comment, friendshipState: result.friendshipState }
        : comment));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The friend request could not be sent.");
    } finally {
      setFriendBusy((current) => {
        const next = new Set(current);
        next.delete(authorId);
        return next;
      });
    }
  }

  const composer = (
        <form className="comment-composer" onSubmit={submit}>
          <label htmlFor={commentInputId}>Join the discussion</label>
          <textarea
            ref={commentInput}
            id={commentInputId}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            placeholder="Share a thoughtful comment…"
            maxLength={2000}
            rows={4}
          />
          <div className="comment-emoji-row">
            <button
              type="button"
              className="comment-emoji-trigger"
              onClick={() => setCommentEmojiPickerOpen((current) => !current)}
              aria-expanded={commentEmojiPickerOpen}
              aria-label="Choose an emoji"
              title="Add emoji"
            >
              ☺
            </button>
            {commentEmojiPickerOpen && (
              <div className="social-emoji-picker comment-emoji-picker" role="group" aria-label="Emojis">
                {CHAT_EMOJIS.map((emoji) => (
                  <button type="button" key={emoji} onClick={() => insertCommentEmoji(emoji)} aria-label={`Add ${emoji}`}>{emoji}</button>
                ))}
              </div>
            )}
          </div>
          <div className="comment-composer-footer"><span>{body.length}/2000</span><button type="submit" disabled={busy || !body.trim()}>{busy ? "Posting…" : "Post comment"}</button></div>
        </form>
  );

  return (
    <div className="article-comments">
      {!composerLast && composer}
        {error && <p className="social-error" role="alert">{error}</p>}
        {error && comments.length === 0 && !loading && (
          <button className="social-load-more" type="button" onClick={() => void loadComments()}>Try again</button>
        )}
        <div className="comment-list-heading"><strong>{total} {total === 1 ? "comment" : "comments"}</strong></div>
        {newCommentCount > 0 && (
          <button className="new-comments-notice" type="button" onClick={showLatestComment} aria-live="polite">
            {newCommentCount} new {newCommentCount === 1 ? "comment" : "comments"} — view latest ↓
          </button>
        )}
        {hasMore && comments.length > 0 && (
          <button className="social-load-more" type="button" disabled={loading} onClick={() => void loadComments(comments[0].id)}>
            {loading ? "Loading…" : "Load earlier comments"}
          </button>
        )}
        {loading && comments.length === 0 ? (
          <p className="social-empty">Loading comments…</p>
        ) : comments.length === 0 ? (
          !error && <p className="social-empty">No comments yet. Start the conversation.</p>
        ) : (
          <ol className="comment-list" ref={commentList}>
            {comments.map((comment) => {
              const replyTarget = resolveReplyTarget(comment);
              return (
              <li key={comment.id}>
                {!comment.canDelete && comment.friendshipState === "none" ? (
                  <button
                    type="button"
                    className="comment-author-avatar"
                    disabled={friendBusy.has(comment.author.userId)}
                    onClick={() => void addFriend(comment.author.userId)}
                    aria-label={`Add ${comment.author.name} as a friend`}
                    title={`Add ${comment.author.name} as a friend`}
                  >
                    <SocialAvatar user={comment.author} showInitial={false} />
                  </button>
                ) : (
                  <SocialAvatar user={comment.author} showInitial={false} />
                )}
                <div>
                  <header><strong>{comment.author.name}</strong><time dateTime={comment.createdAt}>{formatSocialTime(comment.createdAt)}</time></header>
                  {replyTarget && (
                    <p className="comment-reply-context">
                      <strong>Replying to {replyTarget.authorName}:</strong> <span>{replyTarget.body}</span>
                    </p>
                  )}
                  {editingId === comment.id ? (
                    <form className="comment-edit-form" onSubmit={(event) => void saveComment(event, comment.id)}>
                      <textarea
                        value={editingBody}
                        onChange={(event) => setEditingBody(event.target.value)}
                        maxLength={2000}
                        rows={4}
                        aria-label="Edit comment"
                        autoFocus
                      />
                      <div>
                        <span>{editingBody.length}/2000</span>
                        <button type="button" disabled={busy} onClick={() => { setEditingId(null); setEditingBody(""); }}>Cancel</button>
                        <button type="submit" disabled={busy || !editingBody.trim()}>{busy ? "Saving…" : "Save"}</button>
                      </div>
                    </form>
                  ) : (
                    <p>{comment.body}</p>
                  )}
                  <div className="comment-actions">
                    {editingId !== comment.id && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setReplyingId(replyingId === comment.id ? null : comment.id);
                          setReplyBody("");
                          setEditingId(null);
                          setEditingBody("");
                        }}
                      >
                        Reply
                      </button>
                    )}
                    {comment.canDelete && editingId !== comment.id && (
                      <>
                        <button type="button" disabled={busy} onClick={() => { setEditingId(comment.id); setEditingBody(comment.body); setReplyingId(null); setReplyBody(""); }}>Edit</button>
                        <button type="button" disabled={busy} onClick={() => void removeComment(comment.id)}>Delete</button>
                      </>
                    )}
                    {!comment.canDelete && comment.friendshipState === "none" && (
                      <button type="button" disabled={friendBusy.has(comment.author.userId)} onClick={() => void addFriend(comment.author.userId)}>
                        {friendBusy.has(comment.author.userId) ? "Sending…" : "Add friend"}
                      </button>
                    )}
                    {comment.friendshipState === "outgoing" && <span>Friend request sent</span>}
                    {comment.friendshipState === "friends" && <span>Friends</span>}
                    {comment.friendshipState === "incoming" && <button type="button" onClick={onOpenCommunity}>Review friend request</button>}
                  </div>
                  {replyingId === comment.id && (
                    <form className="comment-edit-form comment-reply-form" onSubmit={(event) => void submitReply(event, comment)}>
                      <label htmlFor={`${commentInputId}-reply-${comment.id}`}>Reply to {comment.author.name}</label>
                      <textarea
                        id={`${commentInputId}-reply-${comment.id}`}
                        value={replyBody}
                        onChange={(event) => setReplyBody(event.target.value)}
                        placeholder={`Reply to ${comment.author.name}…`}
                        maxLength={2000}
                        rows={3}
                        autoFocus
                      />
                      <div>
                        <span>{replyBody.length}/2000</span>
                        <button type="button" disabled={busy} onClick={() => { setReplyingId(null); setReplyBody(""); }}>Cancel</button>
                        <button type="submit" disabled={busy || !replyBody.trim()}>{busy ? "Posting…" : "Post reply"}</button>
                      </div>
                    </form>
                  )}
                </div>
              </li>
              );
            })}
          </ol>
        )}
      {composerLast && composer}
    </div>
  );
}

type PaidFeatureChoice = { id: string; label: string };
type PaidAccessStatus = {
  isAdmin: boolean;
  hasPaidAccess: boolean;
  freeTranslation: boolean;
  freeSpeech?: boolean;
  enabledFeatures: PaidFeatureChoice[];
  grantableFeatures: PaidFeatureChoice[];
};
type PaidAccessGrant = { id: string; email: string; features: string[] };

function PaidApiAccessPanel() {
  const [status, setStatus] = useState<PaidAccessStatus>();
  const [grants, setGrants] = useState<PaidAccessGrant[]>([]);
  const [email, setEmail] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean }>();

  useEffect(() => {
    let active = true;
    getJson<PaidAccessStatus>("/api/paid-api-access").then(async access => {
      if (!active) return;
      if (access.isAdmin) {
        const users = await getJson<PaidAccessGrant[]>("/api/paid-api-access/grants");
        if (active) setGrants(users);
      }
      if (active) setStatus(access);
    }).catch(() => {
      if (active) setFeedback({ message: "Could not load paid API access.", error: true });
    });
    return () => { active = false; };
  }, []);

  function selectAccount(value: string) {
    setEmail(value);
    const account = grants.find(item => item.email.toLowerCase() === value.trim().toLowerCase());
    setSelected(account?.features ?? []);
  }

  async function grant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setFeedback(undefined);
    try {
      const account = await putJson<PaidAccessGrant>("/api/paid-api-access/grants", { email: email.trim(), features: selected });
      setGrants(items => [
        ...items.filter(item => item.id !== account.id),
        ...(account.features.length ? [account] : []),
      ].sort((a, b) => a.email.localeCompare(b.email)));
      setEmail("");
      setSelected([]);
      setFeedback({ message: `Feature access saved for ${account.email}.`, error: false });
    } catch (error) {
      setFeedback({ message: error instanceof Error ? error.message : "Could not grant paid API access.", error: true });
    } finally { setBusy(false); }
  }

  async function revoke(account: PaidAccessGrant) {
    setBusy(true);
    setFeedback(undefined);
    try {
      await deleteJson<void>(`/api/paid-api-access/grants/${encodeURIComponent(account.id)}`);
      setGrants(items => items.filter(item => item.id !== account.id));
      if (email.trim().toLowerCase() === account.email.toLowerCase()) {
        setEmail("");
        setSelected([]);
      }
      setFeedback({ message: `Paid API access revoked for ${account.email}.`, error: false });
    } catch (error) {
      setFeedback({ message: error instanceof Error ? error.message : "Could not revoke paid API access.", error: true });
    } finally { setBusy(false); }
  }

  return (
    <section className="api-keys-settings" aria-labelledby="paid-api-access-title">
      <div className="api-keys-header">
        <h3 id="paid-api-access-title">Paid API access</h3>
        {status && <p>{status.isAdmin ? "Administrator · All features" :
          status.hasPaidAccess ? status.enabledFeatures.map(feature => feature.label).join(", ") : "Free APIs only"}</p>}
        {status?.freeTranslation && <p>Azure Translator F0 is available to all signed-in accounts.</p>}
        {status?.freeSpeech && <p>Azure Speech F0 is available to all signed-in accounts.</p>}
      </div>
      {status?.isAdmin && <>
        <form className="paid-access-form" onSubmit={grant}>
          <div className="api-key-create-form paid-access-email">
            <input type="email" aria-label="Signal account email" placeholder="Signal account email" value={email}
              onChange={event => selectAccount(event.target.value)} maxLength={254} required disabled={busy} />
            <button type="submit" disabled={busy || !email.trim()}>Save access</button>
          </div>
          <fieldset className="paid-access-features" disabled={busy}>
            <legend>Paid features</legend>
            {status.grantableFeatures.map(feature => (
              <label key={feature.id}>
                <input type="checkbox" checked={selected.includes(feature.id)} onChange={event => {
                  const enabled = event.target.checked;
                  setSelected(items => enabled ? [...items, feature.id] : items.filter(item => item !== feature.id));
                }} />
                {feature.label}
              </label>
            ))}
          </fieldset>
        </form>
        {grants.length === 0 ? <p className="api-keys-empty">No other accounts have paid access.</p> :
          <ul className="api-key-list">
            {grants.map(account => <li key={account.id}>
              <div className="api-key-meta"><strong>{account.email}</strong>
                <span className="api-key-dates">{status.grantableFeatures
                  .filter(feature => account.features.includes(feature.id)).map(feature => feature.label).join(", ")}</span>
              </div>
              <div className="paid-access-actions">
                <button type="button" className="api-key-revoke" disabled={busy}
                  aria-label={`Edit paid API access for ${account.email}`} onClick={() => selectAccount(account.email)}>Edit</button>
                <button type="button" className="api-key-revoke" disabled={busy}
                  aria-label={`Revoke paid API access for ${account.email}`} onClick={() => void revoke(account)}>Revoke all</button>
              </div>
            </li>)}
          </ul>}
      </>}
      {feedback && <p className={feedback.error ? "auth-error" : "auth-notice"} role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
    </section>
  );
}

function AccountPanel({
  user,
  googleAvailable,
  googleStatus,
  onUserUpdated,
  onClose,
  onSignedOut,
}: {
  user: SessionUser;
  googleAvailable: boolean;
  googleStatus: string | null;
  onUserUpdated: (user: SessionUser) => void;
  onClose: () => void;
  onSignedOut: () => void;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoMessage, setPhotoMessage] = useState("");
  const [photoError, setPhotoError] = useState("");
  const [delivery, setDelivery] = useState<EmailDeliveryStatus | null>(null);
  const [apiKeys, setApiKeys] = useState<ApiKeySummary[]>([]);
  const [maxApiKeys, setMaxApiKeys] = useState(10);
  const [apiKeysLoading, setApiKeysLoading] = useState(true);
  const [apiKeyName, setApiKeyName] = useState("");
  const [apiKeyExpiryDays, setApiKeyExpiryDays] = useState("90");
  const [apiKeyBusy, setApiKeyBusy] = useState(false);
  const [apiKeyError, setApiKeyError] = useState("");
  const [apiKeyNotice, setApiKeyNotice] = useState("");
  const [createdApiKey, setCreatedApiKey] = useState<{ id: string; key: string } | null>(null);
  const [copiedField, setCopiedField] = useState<"key" | "curl" | null>(null);
  const [revokingKeyId, setRevokingKeyId] = useState<string | null>(null);

  useEffect(() => {
    void fetch("/api/email/status", { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        if (response.ok) setDelivery(await response.json() as EmailDeliveryStatus);
      });
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadApiKeys() {
      setApiKeysLoading(true);
      try {
        const result = await getJson<ApiKeyListResponse>("/api/api-keys");
        if (!cancelled) {
          setApiKeys(result.keys);
          if (result.maxActiveKeys > 0) setMaxApiKeys(result.maxActiveKeys);
        }
      } catch (caught) {
        if (!cancelled) setApiKeyError(caught instanceof Error ? caught.message : "Could not load API keys.");
      } finally {
        if (!cancelled) setApiKeysLoading(false);
      }
    }
    void loadApiKeys();
    return () => { cancelled = true; };
  }, []);

  async function createApiKey(event: FormEvent) {
    event.preventDefault();
    const trimmedName = apiKeyName.trim();
    if (!trimmedName) {
      setApiKeyError("Choose a name for your API key.");
      return;
    }

    setApiKeyBusy(true);
    setApiKeyError("");
    setApiKeyNotice("");
    setCopiedField(null);
    try {
      const expiresInDays = apiKeyExpiryDays === "never" ? null : Number(apiKeyExpiryDays);
      const created = await postJson<{ apiKey: ApiKeySummary; key: string }>("/api/api-keys", {
        name: trimmedName,
        expiresInDays,
        scopes: ["news:read"],
      });
      setApiKeys((current) => [created.apiKey, ...current]);
      setCreatedApiKey({ id: created.apiKey.id, key: created.key });
      setApiKeyName("");
    } catch (caught) {
      setApiKeyError(caught instanceof Error ? caught.message : "Could not create the API key.");
    } finally {
      setApiKeyBusy(false);
    }
  }

  async function revokeApiKey(id: string) {
    setRevokingKeyId(id);
    setApiKeyError("");
    setApiKeyNotice("");
    try {
      await deleteJson<void>(`/api/api-keys/${encodeURIComponent(id)}`);
      setApiKeys((current) => current.filter((item) => item.id !== id));
      setCreatedApiKey((current) => current?.id === id ? null : current);
      setApiKeyNotice("API key revoked.");
    } catch (caught) {
      setApiKeyError(caught instanceof Error ? caught.message : "Could not revoke the API key.");
    } finally {
      setRevokingKeyId(null);
    }
  }

  async function copyApiKeyText(text: string, field: "key" | "curl") {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
    } catch {
      setApiKeyError("Could not copy automatically. Select the text and copy it manually.");
    }
  }

  function formatApiKeyDate(value: string) {
    return new Date(value).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  }

  const newlyCreatedKey = createdApiKey?.key;
  const sampleToDay = new Date().toISOString().slice(0, 10);
  const sampleFromDay = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);
  const sampleCurlCommand = newlyCreatedKey
    ? `curl -H "Authorization: Bearer ${newlyCreatedKey}" "${window.location.origin}/api/news?topic=Artificial+intelligence&from=${sampleFromDay}&to=${sampleToDay}&provider=all"`
    : "";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (newPassword !== confirmPassword) { setError("The new passwords do not match."); return; }
    setBusy(true); setError(""); setMessage("");
    try {
      const result = user.hasPassword
        ? await postJson<{ message: string }>("/api/auth/change-password", { currentPassword, newPassword })
        : await postJson<{ message: string }>("/api/auth/set-password", { newPassword });
      setMessage(result.message); setCurrentPassword(""); setNewPassword(""); setConfirmPassword("");
      if (!user.hasPassword) onUserUpdated({ ...user, hasPassword: true });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not change the password.");
    } finally { setBusy(false); }
  }

  async function selectProfilePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    setPhotoBusy(true);
    setPhotoMessage("");
    setPhotoError("");
    try {
      const photo = await prepareProfilePhoto(file);
      const form = new FormData();
      form.append("photo", photo, "profile-photo.jpg");
      const result = await postForm<{ profilePhotoUrl: string }>("/api/auth/profile-photo", form);
      onUserUpdated({ ...user, profilePhotoUrl: result.profilePhotoUrl });
      setPhotoMessage("Your profile picture has been updated.");
    } catch (caught) {
      setPhotoError(caught instanceof Error ? caught.message : "The profile picture could not be updated.");
    } finally {
      setPhotoBusy(false);
    }
  }

  async function removeProfilePhoto() {
    setPhotoBusy(true);
    setPhotoMessage("");
    setPhotoError("");
    try {
      await deleteJson("/api/auth/profile-photo");
      onUserUpdated({ ...user, profilePhotoUrl: null });
      setPhotoMessage("Your profile picture has been removed.");
    } catch (caught) {
      setPhotoError(caught instanceof Error ? caught.message : "The profile picture could not be removed.");
    } finally {
      setPhotoBusy(false);
    }
  }

  return (
    <div className="account-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="account-panel" role="dialog" aria-modal="true" aria-labelledby="account-title">
        <button className="account-close" type="button" onClick={onClose} aria-label="Close account settings">×</button>
        <p className="eyebrow">Account settings</p>
        <h2 id="account-title">Your Signal account</h2>
        <p className="account-email">Signed in as <strong>{user.email}</strong></p>
        <section className="account-photo-settings" aria-labelledby="profile-photo-title">
          <span className="account-photo-preview" aria-hidden="true">
            {user.profilePhotoUrl
              ? <img src={user.profilePhotoUrl} alt="" />
              : user.displayName.charAt(0).toUpperCase()}
          </span>
          <div>
            <h3 id="profile-photo-title">Profile picture</h3>
            <p>Take a photo or choose one from this device. Signal crops and resizes it before upload.</p>
            <div className="account-photo-actions">
              <label className={photoBusy ? "account-photo-action busy" : "account-photo-action"}>
                Take photo
                <input
                  className="account-photo-input"
                  type="file"
                  accept="image/*"
                  capture="user"
                  disabled={photoBusy}
                  onChange={(event) => void selectProfilePhoto(event)}
                />
              </label>
              <label className={photoBusy ? "account-photo-action busy" : "account-photo-action"}>
                Choose photo
                <input
                  className="account-photo-input"
                  type="file"
                  accept="image/*"
                  disabled={photoBusy}
                  onChange={(event) => void selectProfilePhoto(event)}
                />
              </label>
              {user.profilePhotoUrl && (
                <button type="button" disabled={photoBusy} onClick={() => void removeProfilePhoto()}>Remove</button>
              )}
            </div>
            {photoBusy && <p className="account-photo-status" role="status">Preparing photo…</p>}
            {photoMessage && <p className="account-photo-status success" role="status">{photoMessage}</p>}
            {photoError && <p className="account-photo-status error" role="alert">{photoError}</p>}
          </div>
        </section>
        {googleAvailable && (
          <section className="google-account-settings" aria-labelledby="google-account-title">
            <span className="google-account-mark" aria-hidden="true">G</span>
            <div>
              <h3 id="google-account-title">Google sign-in</h3>
              <p>{user.googleConnected
                ? "Google is connected to this Signal account."
                : "Connect the Google account with the same email address for quicker sign-in."}</p>
              {googleStatus === "google-linked" && <p className="google-account-status success" role="status">Google sign-in is connected.</p>}
              {googleStatus === "google-link-failed" && <p className="google-account-status error" role="alert">That Google account could not be connected.</p>}
              {googleStatus === "google-link-email-mismatch" && <p className="google-account-status error" role="alert">Choose the Google account that uses {user.email}.</p>}
              {googleStatus === "google-unverified" && <p className="google-account-status error" role="alert">Google did not return a verified email address.</p>}
              {googleStatus === "google-existing" && <p className="google-account-status error" role="alert">Signal lost the account-link request. Please try Connect Google again.</p>}
              {googleStatus === "google-error" && <p className="google-account-status error" role="alert">Google could not complete the connection. Please try again.</p>}
              {!user.googleConnected && <a className="google-account-action" href="/api/auth/google">Connect Google</a>}
            </div>
          </section>
        )}
        <div className="email-delivery" aria-live="polite">
          <span className={delivery?.connected ? "delivery-dot connected" : "delivery-dot"} aria-hidden="true" />
          <div>
            <strong>{delivery?.connected
              ? "Gmail API connected"
              : delivery?.mode === "gmailOAuth"
                ? "Gmail needs reconnecting"
                : "Local email delivery"}</strong>
            <p>{delivery?.error
              ? delivery.error
              : delivery?.connected && delivery.email
              ? `Account emails are sent securely through ${delivery.email}.`
              : "Account emails are currently written to Signal's local mail-drop."}</p>
          </div>
        </div>
        <PaidApiAccessPanel />
        <section className="api-keys-settings" aria-labelledby="api-keys-title">
          <div className="api-keys-header">
            <h3 id="api-keys-title">API access</h3>
            <p>
              Create a scoped key to extract topics across custom date ranges via{" "}
              <code>GET /api/news</code> using <code>Authorization: Bearer &lt;key&gt;</code> or{" "}
              <code>X-API-Key</code>. Up to {maxApiKeys} active keys.
            </p>
          </div>
          <form className="api-key-create-form" onSubmit={createApiKey}>
            <input
              type="text"
              value={apiKeyName}
              onChange={(event) => setApiKeyName(event.target.value)}
              placeholder="e.g. Research script"
              aria-label="API key name"
              maxLength={80}
              disabled={apiKeyBusy}
            />
            <select
              value={apiKeyExpiryDays}
              onChange={(event) => setApiKeyExpiryDays(event.target.value)}
              aria-label="API key expiration"
              disabled={apiKeyBusy}
            >
              <option value="30">30 days</option>
              <option value="90">90 days</option>
              <option value="365">1 year</option>
              <option value="never">No expiry</option>
            </select>
            <button type="submit" disabled={apiKeysLoading || apiKeyBusy || !apiKeyName.trim()}>
              {apiKeyBusy ? "Creating…" : "Create key"}
            </button>
          </form>
          {apiKeyError && <p className="auth-error" role="alert">{apiKeyError}</p>}
          {apiKeyNotice && <p className="auth-notice" role="status">{apiKeyNotice}</p>}
          {newlyCreatedKey && (
            <div className="api-key-secret-box" role="status" aria-live="polite">
              <p className="api-key-secret-title">Save your API key now — it will not be shown again.</p>
              <div className="api-key-secret-row">
                <input
                  className="api-key-secret-input"
                  type="text"
                  readOnly
                  value={newlyCreatedKey}
                  aria-label="Newly created API key"
                  onFocus={(event) => event.currentTarget.select()}
                />
                <button
                  type="button"
                  className="api-key-copy-button"
                  onClick={() => void copyApiKeyText(newlyCreatedKey, "key")}
                >
                  {copiedField === "key" ? "Copied" : "Copy key"}
                </button>
              </div>
              <pre className="api-key-curl">{sampleCurlCommand}</pre>
              <div className="api-key-secret-row">
                <span className="api-key-dates">Verify credentials with <code>GET /api/api-keys/verify</code></span>
                <button
                  type="button"
                  className="api-key-copy-button"
                  onClick={() => void copyApiKeyText(sampleCurlCommand, "curl")}
                >
                  {copiedField === "curl" ? "Copied curl" : "Copy curl"}
                </button>
              </div>
            </div>
          )}
          {apiKeysLoading ? (
            <p className="api-keys-empty">Loading API keys…</p>
          ) : apiKeys.length === 0 ? (
            <p className="api-keys-empty">No API keys created yet.</p>
          ) : (
            <ul className="api-key-list">
              {apiKeys.map((item) => (
                <li key={item.id}>
                  <div className="api-key-meta">
                    <div className="api-key-title-row">
                      <strong>{item.name}</strong>
                      <code className="api-key-prefix">{item.keyPrefix}…</code>
                      {item.scopes.map((scope) => (
                        <code key={scope} className="api-key-scope">{scope}</code>
                      ))}
                    </div>
                    <span className="api-key-dates">
                      Created {formatApiKeyDate(item.createdAt)}
                      {" · "}
                      {item.isExpired ? (
                        <span className="expired">Expired</span>
                      ) : item.expiresAt ? (
                        `Expires ${formatApiKeyDate(item.expiresAt)}`
                      ) : (
                        "Never expires"
                      )}
                      {item.lastUsedAt ? ` · Last used ${formatApiKeyDate(item.lastUsedAt)}` : ""}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="api-key-revoke"
                    disabled={revokingKeyId === item.id}
                    onClick={() => void revokeApiKey(item.id)}
                  >
                    {revokingKeyId === item.id ? "Revoking…" : "Revoke"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <form className="auth-form compact" onSubmit={submit}>
          <h3>{user.hasPassword ? "Change password" : "Add password sign-in"}</h3>
          {message && <p className="auth-notice" role="status">{message}</p>}
          <AuthError message={error} />
          {user.hasPassword && <AuthInput label="Current password" type="password" value={currentPassword} onChange={setCurrentPassword} autoComplete="current-password" />}
          <AuthInput label="New password" type="password" value={newPassword} onChange={setNewPassword} autoComplete="new-password" minLength={12} />
          <AuthInput label="Confirm new password" type="password" value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" minLength={12} />
          <button className="auth-submit" disabled={busy}>{busy ? "Saving…" : user.hasPassword ? "Change password" : "Add password"}</button>
        </form>
        <button className="account-signout" type="button" onClick={onSignedOut}>Sign out of Signal</button>
      </section>
    </div>
  );
}

function AuthHeading({ kicker, title }: { kicker: string; title: string }) {
  return <header className="auth-heading"><p>{kicker}</p><h2>{title}</h2></header>;
}

function AuthError({ message }: { message: string }) {
  return message ? <p className="auth-error" role="alert">{message}</p> : null;
}

type AuthInputProps = {
  label: string;
  type: "email" | "password";
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  minLength?: number;
};

function AuthInput({ label, type, value, onChange, autoComplete, minLength }: AuthInputProps) {
  return (
    <label className="auth-field">
      <span>{label}</span>
      <input type={type} value={value} onChange={(event) => onChange(event.target.value)} autoComplete={autoComplete} minLength={minLength} maxLength={type === "email" ? 254 : 128} required />
    </label>
  );
}
import { SharedListeningProvider } from "../app/SharedListening";
import { clearSharedListening } from "../app/shared-listening";
