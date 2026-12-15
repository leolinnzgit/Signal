const DEFAULT_MONTHLY_ALLOWANCE_MS = 5 * 60 * 60_000;

function startOfLocalMonth(now = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

function formatDurationShort(milliseconds: number): string {
  const clamped = Math.max(0, milliseconds);
  if (clamped < 1_000) return "0 min";
  const minutes = Math.floor(clamped / 60_000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return minutes ? `${minutes} min` : "Under 1 min";
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export type PacingStatus = "under" | "on_track" | "over_pace" | "exhausted";

export type VoiceQuotaPacing = {
  usedMs: number;
  allowanceMs: number;
  projectedMonthEndMs: number;
  recommendedDailyRemainingMs: number;
  daysElapsed: number;
  daysInMonth: number;
  status: PacingStatus;
  estimatedDepletionDate: string | null;
};

export type DailyInsightPoint = {
  date: string;
  articlesRead: number;
  recordedMs: number;
  browserMs: number;
};

export type RankedCountItem = {
  name: string;
  count: number;
};

export type StaleTopicItem = {
  topic: string;
  unreadCount: number;
};

export type ReadingInsightsResponse = {
  windowDays: number;
  articlesReadInWindow: number;
  totalStoredArticles: number;
  totalBookmarks: number;
  totalHighlights: number;
  currentStreakDays: number;
  longestStreakDays: number;
  voicePacing: VoiceQuotaPacing;
  daily: DailyInsightPoint[];
  topTopics: RankedCountItem[];
  topPublishers: RankedCountItem[];
  staleTopics: StaleTopicItem[];
};

export function calculateVoiceQuotaPacing(
  usedMs: number,
  allowanceMs = DEFAULT_MONTHLY_ALLOWANCE_MS,
  now = new Date(),
): VoiceQuotaPacing {
  const year = now.getFullYear();
  const month = now.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const fractionOfDay = Math.max(0.25, (now.getHours() * 60 + now.getMinutes()) / 1440);
  const elapsedDays = Math.max(1, now.getDate() - 1 + fractionOfDay);
  const remainingDays = Math.max(0, daysInMonth - elapsedDays);
  const dailyRate = usedMs / elapsedDays;
  const projectedMonthEndMs = Math.round(dailyRate * daysInMonth);
  const remainingAllowanceMs = Math.max(0, allowanceMs - usedMs);
  const recommendedDailyRemainingMs =
    remainingDays >= 0.5 ? Math.round(remainingAllowanceMs / remainingDays) : remainingAllowanceMs;

  let status: PacingStatus = "under";
  let estimatedDepletionDate: string | null = null;
  if (usedMs >= allowanceMs) {
    status = "exhausted";
    estimatedDepletionDate = formatLocalIsoDate(now);
  } else if (projectedMonthEndMs > allowanceMs * 1.05) {
    status = "over_pace";
    if (dailyRate > 0) {
      const depleteDate = new Date(now.getTime() + (remainingAllowanceMs / dailyRate) * 86_400_000);
      estimatedDepletionDate = formatLocalIsoDate(depleteDate);
    }
  } else if (projectedMonthEndMs >= allowanceMs * 0.75) {
    status = "on_track";
  }

  return {
    usedMs,
    allowanceMs,
    projectedMonthEndMs,
    recommendedDailyRemainingMs,
    daysElapsed: Math.round(elapsedDays * 10) / 10,
    daysInMonth,
    status,
    estimatedDepletionDate,
  };
}

function formatLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatVoicePacingHeadline(pacing: VoiceQuotaPacing): string {
  if (pacing.status === "exhausted") {
    return "Monthly 5 h Signal voice limit reached · Browser voice remains unlimited";
  }
  if (pacing.status === "over_pace") {
    const est = pacing.estimatedDepletionDate
      ? new Date(`${pacing.estimatedDepletionDate}T12:00:00`).toLocaleDateString(undefined, {
          day: "numeric",
          month: "short",
        })
      : "soon";
    return `High pace · Est. limit ${est} · Aim for ${formatDurationShort(pacing.recommendedDailyRemainingMs)}/day`;
  }
  return `On pace · ~${formatDurationShort(pacing.projectedMonthEndMs)} projected · ${formatDurationShort(pacing.recommendedDailyRemainingMs)}/day left`;
}

export async function fetchReadingInsights(
  days = 30,
  fetcher: typeof fetch = fetch,
  now = new Date(),
): Promise<ReadingInsightsResponse> {
  const params = new URLSearchParams({
    days: String(days),
    tzOffsetMinutes: String(now.getTimezoneOffset()),
    monthStart: startOfLocalMonth(now).toISOString(),
  });
  const response = await fetcher(`/api/insights/reading?${params.toString()}`, {
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Could not load reading insights.");
  return (await response.json()) as ReadingInsightsResponse;
}
