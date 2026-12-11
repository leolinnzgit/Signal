export type ListeningKind = "recorded" | "browser";
export type ListeningSlice = { id: string; kind: ListeningKind; startedAt: number; milliseconds: number };
type StoredSlice = ListeningSlice & { open?: boolean; touchedAt: number };
type Store = Pick<Storage, "getItem" | "setItem">;
export type ListeningTotals = { recordedMs: number; browserMs: number; totalMs: number };
export type ListeningTimeSummary = { since: string; period: ListeningTotals; allTime: ListeningTotals; trackingSince: string | null };

export const listeningTimeStorageKey = "signal.listening-time.v1";
export const monthlyListeningAllowanceMs = 5 * 60 * 60_000;
const sliceLimit = 60_000;
const joinGap = 5_000;
const idleSeal = 5_000;
const staleOpen = 120_000;
const maxAge = 60 * 24 * 60 * 60_000;
const maxSlice = 15 * 60_000;
const maxStored = 3_000;
const batchSize = 100;

function validSlice(value: unknown): value is StoredSlice {
  const item = value as StoredSlice;
  return !!item && typeof item.id === "string" && /^[a-f0-9]{32}$/u.test(item.id) && (item.kind === "recorded" || item.kind === "browser")
    && Number.isFinite(item.startedAt) && Number.isFinite(item.milliseconds) && item.milliseconds >= 0 && Number.isFinite(item.touchedAt);
}

export function startOfLocalMonth(now = new Date()) { return new Date(now.getFullYear(), now.getMonth(), 1); }

export function formatListeningDuration(milliseconds: number) {
  const clamped = Math.max(0, milliseconds);
  if (clamped < 1_000) return "0 min";
  const minutes = Math.floor(clamped / 60_000);
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  if (!hours) return minutes ? `${minutes} min` : "Under 1 min";
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/**
 * Collects playback wall time in one-minute slices. Slices are stored on this device until the
 * server acknowledges their random IDs, so retries, offline use and several tabs count once.
 */
export class ListeningTimeRecorder {
  private memory: StoredSlice[] = [];
  private currentId: string | null = null;
  private token: string | null = null;
  private running: Promise<void> | null = null;

  constructor(private storage: Store | null, private fetcher: typeof fetch = (input, init) => fetch(input, init),
    private now = () => Date.now(), private newId = () => crypto.randomUUID().replaceAll("-", "")) {}

  private read(): StoredSlice[] {
    if (!this.storage) return this.memory;
    try {
      const raw = this.storage.getItem(listeningTimeStorageKey);
      const parsed = raw ? JSON.parse(raw) as unknown : [];
      return Array.isArray(parsed) ? parsed.filter(validSlice) : [];
    } catch { return []; }
  }

  private write(slices: StoredSlice[]) {
    const kept = slices.filter(slice => slice.milliseconds > 0 || slice.open).slice(-maxStored);
    this.memory = kept;
    try { this.storage?.setItem(listeningTimeStorageKey, JSON.stringify(kept)); }
    catch { this.storage = null; }
  }

  private mutate(change: (slices: StoredSlice[]) => void) { const slices = this.read(); change(slices); this.write(slices); }

  /** Adds playback time that started at `startedAt`. Long gaps are split into one-minute slices. */
  add(kind: ListeningKind, startedAt: number, milliseconds: number) {
    if (!Number.isFinite(startedAt) || !(milliseconds >= 1)) return;
    const touchedAt = this.now();
    this.mutate(slices => {
      let left = Math.round(milliseconds), start = Math.round(startedAt);
      while (left > 0) {
        let current = slices.find(slice => slice.id === this.currentId && slice.open);
        if (current && (current.kind !== kind || current.milliseconds >= sliceLimit
          || Math.abs(start - (current.startedAt + current.milliseconds)) > joinGap)) {
          current.open = false; current = undefined;
        }
        if (!current) {
          current = { id: this.newId(), kind, startedAt: start, milliseconds: 0, open: true, touchedAt };
          this.currentId = current.id; slices.push(current);
        }
        const take = Math.min(left, sliceLimit - current.milliseconds);
        current.milliseconds += take; current.touchedAt = touchedAt; start += take; left -= take;
      }
    });
  }

  /** Closes this tab's open slice so it can be uploaded. */
  seal() {
    const id = this.currentId; if (!id) return;
    this.currentId = null;
    this.mutate(slices => { const slice = slices.find(item => item.id === id); if (slice) slice.open = false; });
  }

  /** Playback time not yet acknowledged by the server, optionally only since a time. */
  unsynced(since = 0): ListeningTotals {
    let recordedMs = 0, browserMs = 0;
    for (const slice of this.read()) {
      if (slice.startedAt < since) continue;
      if (slice.kind === "recorded") recordedMs += slice.milliseconds; else browserMs += slice.milliseconds;
    }
    return { recordedMs, browserMs, totalMs: recordedMs + browserMs };
  }

  private async csrf() {
    if (this.token) return this.token;
    const response = await this.fetcher("/api/auth/csrf", { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) return null;
    const { token } = await response.json() as { token?: string };
    return this.token = token || null;
  }

  /** Uploads closed slices. With `keepalive`, only uses a cached token so it can run while the page hides. */
  sync(options: { keepalive?: boolean } = {}): Promise<void> {
    if (options.keepalive) return this.upload(true);
    if (this.running) return this.running;
    this.running = this.upload(false).finally(() => { this.running = null; });
    return this.running;
  }

  private async upload(keepalive: boolean) {
    const now = this.now();
    const current = this.read().find(slice => slice.id === this.currentId);
    if (current && (keepalive || now - current.touchedAt >= idleSeal)) this.seal();
    // Drop slices the server would always reject, so they cannot block newer uploads.
    this.mutate(slices => { for (let i = slices.length - 1; i >= 0; i--) {
      const slice = slices[i];
      if (slice.startedAt < now - maxAge || slice.milliseconds > maxSlice || slice.startedAt > now + 60_000) slices.splice(i, 1);
    } });
    for (let round = 0; round < 30; round++) {
      const ready = this.read().filter(slice => slice.milliseconds > 0 && (!slice.open || now - slice.touchedAt > staleOpen)).slice(0, batchSize);
      if (!ready.length) return;
      const token = keepalive ? this.token : await this.csrf().catch(() => null);
      if (!token) return;
      const reports = ready.map(({ id, kind, startedAt, milliseconds }) => ({ id, kind, startedAt, milliseconds }));
      let response: Response;
      try {
        response = await this.fetcher("/api/listening-time", { method: "POST", credentials: "same-origin", cache: "no-store", keepalive,
          headers: { "Content-Type": "application/json", "X-XSRF-TOKEN": token }, body: JSON.stringify({ reports }) });
      } catch { return; }
      const body = await response.json().catch(() => null) as { accepted?: string[]; error?: string } | null;
      if (response.ok && Array.isArray(body?.accepted)) {
        const accepted = new Set(body.accepted);
        this.mutate(slices => { for (let i = slices.length - 1; i >= 0; i--) if (accepted.has(slices[i].id)) slices.splice(i, 1); });
        if (!accepted.size) return;
      } else if (response.status === 400 && typeof body?.error === "string") {
        // The API rejected this batch's content; keeping it would stop every later upload.
        const sent = new Set(reports.map(report => report.id));
        this.mutate(slices => { for (let i = slices.length - 1; i >= 0; i--) if (sent.has(slices[i].id)) slices.splice(i, 1); });
      } else {
        // Expired anti-forgery tokens, sign-out or an unavailable server keep the slices here.
        if (response.status === 400 || response.status === 403) this.token = null;
        return;
      }
      if (keepalive) return;
    }
  }

  /** Totals for the period since `since`, including time still waiting to upload from this device. */
  async summary(since: Date): Promise<ListeningTimeSummary> {
    await this.sync();
    const response = await this.fetcher(`/api/listening-time?since=${encodeURIComponent(since.toISOString())}`, { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) throw new Error(response.status === 401 ? "Sign in to see listening time." : "Listening time is unavailable right now.");
    const value = await response.json() as ListeningTimeSummary;
    const local = this.unsynced(since.getTime()), all = this.unsynced();
    const add = (a: ListeningTotals, b: ListeningTotals) => ({ recordedMs: a.recordedMs + b.recordedMs, browserMs: a.browserMs + b.browserMs, totalMs: a.totalMs + b.totalMs });
    const firstLocal = this.read().reduce((first, slice) => Math.min(first, slice.startedAt), Infinity);
    const trackingSince = value.trackingSince ? Math.min(Date.parse(value.trackingSince), firstLocal) : firstLocal;
    return { ...value, period: add(value.period, local), allTime: add(value.allTime, all),
      trackingSince: Number.isFinite(trackingSince) ? new Date(trackingSince).toISOString() : null };
  }
}

let recorder: ListeningTimeRecorder | undefined;
export function listeningTime() {
  return recorder ??= new ListeningTimeRecorder(typeof localStorage === "undefined" ? null : localStorage);
}
