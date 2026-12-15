export type PodcastFeedStatus = {
  enabled: boolean;
  feedUrl: string | null;
  applePodcastsUrl: string | null;
  includeQueue: boolean;
  includeDailyCast: boolean;
  includeBookmarks: boolean;
  episodeCount: number;
  createdAt: string | null;
  lastAccessedAt: string | null;
};

export function buildPodcastAppLinks(feedUrl: string | null): {
  applePodcasts: string | null;
  pocketCasts: string | null;
  overcast: string | null;
} {
  if (!feedUrl) return { applePodcasts: null, pocketCasts: null, overcast: null };
  const stripped = feedUrl.replace(/^https?:\/\//i, "");
  return {
    applePodcasts: `podcast://${stripped}`,
    pocketCasts: `pktc://subscribe/${stripped}`,
    overcast: `overcast://x-callback-url/add?url=${encodeURIComponent(feedUrl)}`,
  };
}

async function getCsrfToken(fetcher: typeof fetch): Promise<string> {
  const response = await fetcher("/api/auth/csrf", { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error("Could not verify your session.");
  const data = (await response.json()) as { token?: string };
  if (!data.token) throw new Error("Could not verify your session.");
  return data.token;
}

export async function getPodcastFeedStatus(fetcher: typeof fetch = fetch): Promise<PodcastFeedStatus> {
  const response = await fetcher("/api/podcast", { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error("Could not load podcast feed settings.");
  const raw = (await response.json()) as Partial<PodcastFeedStatus>;
  return {
    enabled: Boolean(raw.enabled && raw.feedUrl),
    feedUrl: raw.feedUrl ?? null,
    applePodcastsUrl: raw.applePodcastsUrl ?? null,
    includeQueue: raw.includeQueue ?? true,
    includeDailyCast: raw.includeDailyCast ?? true,
    includeBookmarks: raw.includeBookmarks ?? false,
    episodeCount: typeof raw.episodeCount === "number" ? raw.episodeCount : 0,
    createdAt: raw.createdAt ?? null,
    lastAccessedAt: raw.lastAccessedAt ?? null,
  };
}

export async function configurePodcastFeed(
  options: {
    includeQueue: boolean;
    includeDailyCast: boolean;
    includeBookmarks: boolean;
    rotateToken?: boolean;
  },
  fetcher: typeof fetch = fetch,
): Promise<PodcastFeedStatus> {
  const token = await getCsrfToken(fetcher);
  const response = await fetcher("/api/podcast", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-XSRF-TOKEN": token },
    body: JSON.stringify({
      includeQueue: options.includeQueue,
      includeDailyCast: options.includeDailyCast,
      includeBookmarks: options.includeBookmarks,
      rotateToken: Boolean(options.rotateToken),
    }),
  });
  const data = (await response.json().catch(() => ({}))) as PodcastFeedStatus & { error?: string };
  if (!response.ok) throw new Error(data.error || "Could not configure podcast feed.");
  return data;
}

export async function revokePodcastFeed(fetcher: typeof fetch = fetch): Promise<void> {
  const token = await getCsrfToken(fetcher);
  const response = await fetcher("/api/podcast", {
    method: "DELETE",
    credentials: "same-origin",
    headers: { "X-XSRF-TOKEN": token },
  });
  if (!response.ok) throw new Error("Could not revoke podcast feed.");
}
