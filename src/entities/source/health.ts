import type { MonitoredSource } from "@/entities/source/types";

/**
 * Self-healing source list. A source that keeps failing (a site that started returning 403, a
 * channel that went private) costs a request and an error line on every run and buries the
 * sources that work. So:
 *
 * 1. after FAILURES_BEFORE_PAUSE consecutive failures it is PAUSED for PAUSE_MS;
 * 2. when the pause ends it is tried again automatically, because sites come back;
 * 3. if it then fails FAILURES_BEFORE_PAUSE times again without a single success in between, it
 *    is turned OFF (autoSync false) with the reason recorded, for an analyst to look at.
 *
 * Any success resets all of it. Turning a source back on by hand clears the history too.
 */
export const FAILURES_BEFORE_PAUSE = 3;
export const PAUSE_MS = 7 * 86_400_000;

/**
 * Consecutive 200-replies-with-no-posts at which the Sources page says so in the source's sheet.
 * Its status "Silent" is another measure: no new post in 30 days (features/sources/source-status.ts).
 * Silence is deliberately never a failure: a feed that publishes once a week legally returns
 * nothing on 97% of the cron's ticks, and pausing it for that would cost a week of intel. The
 * streak only marks the source, and feeds the fleet check in platformDrift, which catches the
 * one case silence really does indicate - a parser change that empties a platform at once.
 */
export const SILENT_RUNS = 36; // ~6h at the 10-minute cron

/** An address that has answered with nothing at all for this long is taken for a dead one. */
export const DEAD_AFTER_MS = 14 * 86_400_000;
/** The same, for a streak begun before `emptySince` was kept: 14 days on the 15-minute lane. */
const DEAD_STREAK = 14 * 96;

/**
 * A source that answers, and has given no post in 14 days of polling: a feed that moved, a channel
 * that does not exist (Telegram answers 200 for those). A feed that publishes seldom is not one: its
 * old posts are still in every answer. It is asked once a day instead of on every run (cadence.ts)
 * and is back in its lane with its first post.
 */
export const isDead = (s: MonitoredSource, now = Date.now()): boolean =>
  (s.emptyStreak ?? 0) >= SILENT_RUNS &&
  (s.emptyStreak! >= DEAD_STREAK ||
    (!!s.emptySince && now - Date.parse(s.emptySince) >= DEAD_AFTER_MS));

export function isPaused(s: MonitoredSource, now = Date.now()): boolean {
  return !!s.pausedUntil && Date.parse(s.pausedUntil) > now;
}

/** Collected by auto-sync and "Fetch all": not off, not paused. X is excluded elsewhere. */
export function isCollectable(s: MonitoredSource, now = Date.now()): boolean {
  return s.autoSync !== false && !isPaused(s, now);
}

/**
 * The patch to store after one fetch of `s`, given its error (undefined on success) and how many
 * posts the fetch returned (0 when it failed).
 *
 * A successful run that returned posts is also the proof the parser still works on this source;
 * that is what lastPostAt records and what platformDrift's denominator needs. A successful run
 * that returned nothing is not a failure, just a longer silence streak.
 */
export function healthAfterFetch(
  s: MonitoredSource,
  error: string | undefined,
  now = Date.now(),
  fetched = 0,
): Partial<MonitoredSource> {
  if (!error) {
    if (fetched === 0)
      return {
        failStreak: 0,
        pausedUntil: undefined,
        pausedOnce: false,
        emptyStreak: (s.emptyStreak ?? 0) + 1,
        emptySince: s.emptyStreak && s.emptySince ? s.emptySince : new Date(now).toISOString(),
      };
    return {
      failStreak: 0,
      pausedUntil: undefined,
      pausedOnce: false,
      emptyStreak: 0,
      emptySince: undefined,
      lastPostAt: new Date(now).toISOString(),
    };
  }
  const streak = (s.failStreak ?? 0) + 1;
  if (streak < FAILURES_BEFORE_PAUSE) return { failStreak: streak };
  if (s.pausedOnce)
    return {
      failStreak: 0,
      pausedUntil: undefined,
      autoSync: false,
      disabledReason: `Turned off ${new Date(now).toISOString().slice(0, 10)}: still failing after a ${PAUSE_MS / 86_400_000}-day pause (${error})`,
    };
  return {
    failStreak: 0,
    pausedUntil: new Date(now + PAUSE_MS).toISOString(),
    pausedOnce: true,
  };
}

/** How many sources must fail to reach their host, with none answering, to call it our network. */
export const OUTAGE_MIN_SOURCES = 3;

/**
 * A failure in which no host answered (DNS, socket, timeout). A status the host returned, such as
 * "HTTP 403" or "Telegram 404", is that host's own answer and never matches.
 */
export function isUnreachable(error: string | undefined): boolean {
  return !!error && /fetch failed|timeout|network|econn|enotfound|eai_again|socket/i.test(error);
}

/**
 * This host's own network being down, read from one run: no source answered at all, and at least
 * OUTAGE_MIN_SOURCES could not be reached. `errors` holds one entry per fetched source, undefined
 * for one that answered. Such a run says nothing about any source, so it must not count towards a
 * pause: on 2026-12-17 one outage here paused 70 of 98 sources for a week.
 *
 * A run with fewer sources cannot tell the two apart and counts as before.
 */
export function fleetUnreachable(errors: (string | undefined)[]): boolean {
  return errors.length >= OUTAGE_MIN_SOURCES && errors.every(isUnreachable);
}

/**
 * How much must be out of reach in one run to blame this host though others answered. Only sources that
 * gave posts within PROVEN_MS count, so sites that are gone cannot add up to an outage of ours, and they
 * must sit on as many hosts: every Telegram channel is on t.me, and that one being down is not our fault.
 * PROVEN_MS is longer than a pause, so a source just back from one still counts.
 *
 * Of 3,819 runs from 2026-11-11 to 2027-01-02 with up to 86 sources each, 3,796 had three
 * unreachable at most. All the others fell on three days this server was slow or offline: on 2026-12-31
 * it was so slow that 51 to 55 of 86 timed out three runs in a row while the rest answered, and 46 were
 * paused for a week.
 */
export const OURS_MIN_HOSTS = 5;
export const OURS_MIN_SHARE = 0.05;
const PROVEN_MS = 2 * PAUSE_MS;

/** This host was too slow, or lost its network part of the way: many working sources at once. */
export function manyUnreachable(outcomes: readonly FetchOutcome[], now = Date.now()): boolean {
  const lost = outcomes.filter(
    (o) =>
      isUnreachable(o.error) && !!o.s.lastPostAt && now - Date.parse(o.s.lastPostAt) <= PROVEN_MS,
  );
  return (
    new Set(lost.map((o) => o.host)).size >= OURS_MIN_HOSTS &&
    lost.length >= outcomes.length * OURS_MIN_SHARE
  );
}

export interface FetchOutcome {
  /** The source as it was before this run's fetch. */
  s: MonitoredSource;
  /** The host its requests go to (sourceHost). */
  host: string;
  error: string | undefined;
  fetched: number;
}

/**
 * The health patch per source after one collection run. A failure that is this host's own moves no
 * streak: all of them when no source answered (`offline`), and those out of reach when many were at
 * once. `spared` counts them. What a host answered, an error status too, always counts.
 */
export function healthAfterRun(
  outcomes: FetchOutcome[],
  now = Date.now(),
): {
  offline: boolean;
  spared: number;
  patches: { id: string; patch: Partial<MonitoredSource> }[];
} {
  if (fleetUnreachable(outcomes.map((o) => o.error)))
    return { offline: true, spared: outcomes.length, patches: [] };
  const counted = manyUnreachable(outcomes, now)
    ? outcomes.filter((o) => !isUnreachable(o.error))
    : outcomes;
  return {
    offline: false,
    spared: outcomes.length - counted.length,
    patches: counted.map((o) => ({
      id: o.s.id,
      patch: healthAfterFetch(o.s, o.error, now, o.fetched),
    })),
  };
}

/** How long with no source answering before the sync says collection has stopped. */
export const STALL_MS = 3 * 3_600_000;

/**
 * Why collection has stopped or is about to, in one sentence; null while it runs. Read after a
 * sync from the sources as stored, so the job that polls them cannot report "ok" while it polls
 * nothing: on 2026-12-17 every source was paused and the sync ran green for 36 hours.
 *
 * Two readings, either is enough:
 *  - at least half of the sources meant to be collected (and at least OUTAGE_MIN_SOURCES of them) are
 *    paused, were switched off by the system for failing, or could not be reached when last asked. All
 *    are per source, so that many at once is a fleet event; the last are not paused when the fault is
 *    ours (healthAfterRun), so the pauses alone would not tell of it;
 *  - no source has answered for STALL_MS (`lastFetched` without `lastError` is an answer).
 *
 * Sources an analyst switched off and X (collected only by hand) are not counted. A list where nothing was
 * ever fetched says nothing yet.
 */
export function collectionStall(
  sources: readonly MonitoredSource[],
  now = Date.now(),
): string | null {
  // A source the system turned off for failing (it wrote `disabledReason`) is still one that was
  // meant to be collected: a second outage after the pause turns the fleet off, not on pause.
  const systemOff = (s: MonitoredSource) => s.autoSync === false && !!s.disabledReason;
  const on = sources.filter((s) => s.platform !== "X" && (s.autoSync !== false || systemOff(s)));
  if (!on.length) return null;
  const parts: string[] = [];
  const paused = on.filter((s) => !systemOff(s) && isPaused(s, now));
  const off = on.filter(systemOff);
  const stopped = paused.length + off.length;
  const lost = on.filter((s) => !systemOff(s) && !isPaused(s, now) && isUnreachable(s.lastError));
  const missing = stopped + lost.length;
  const fleet = missing >= OUTAGE_MIN_SOURCES && missing * 2 >= on.length;
  if (fleet && stopped) {
    const first = paused.map((s) => s.pausedUntil!).sort()[0];
    parts.push(
      `${stopped} of ${on.length} sources are stopped after failing (${paused.length} paused${first ? `, the first until ${first.slice(0, 16).replace("T", " ")} UTC` : ""}; ${off.length} switched off by the system)`,
    );
  }
  if (fleet && lost.length)
    parts.push(`${lost.length} of ${on.length} sources could not be reached when last asked`);
  const answered = on
    .filter((s) => s.lastFetched && !s.lastError)
    .map((s) => Date.parse(s.lastFetched!))
    .filter(Number.isFinite);
  if (answered.length) {
    const last = Math.max(...answered);
    if (now - last >= STALL_MS)
      parts.push(
        `no source has answered since ${new Date(last).toISOString().slice(0, 16).replace("T", " ")} UTC`,
      );
  }
  return parts.length ? `Collection stalled: ${parts.join("; ")}` : null;
}

/** Turning a source on by hand starts it with a clean record. */
export function reenable(): Partial<MonitoredSource> {
  return {
    autoSync: true,
    failStreak: 0,
    pausedUntil: undefined,
    pausedOnce: false,
    emptyStreak: 0,
    emptySince: undefined,
    // Cleared so a later turn-off by an analyst is not mistaken for a system one (see probeDue).
    disabledReason: undefined,
  };
}

/**
 * A source the system turned off gets one probe fetch a week, so a site that came back is
 * re-enabled by itself. Only a system disable is probed: it always writes `disabledReason`, and an
 * analyst's toggle (features/sources/source-sheet.tsx) never does, nor does reenable() above.
 * After MAX_PROBES failed probes the source is left for a person.
 */
export const PROBE_EVERY_MS = 7 * 86_400_000;
export const MAX_PROBES = 8;

export function probeDue(s: MonitoredSource, now = Date.now()): boolean {
  if (s.autoSync !== false) return false;
  if (!s.disabledReason) return false;
  // Discovery's own withdrawal (entities/source/discovery.ts) is a verdict on yield, not an outage.
  if (s.discovered?.withdrawnAt) return false;
  if ((s.probes ?? 0) >= MAX_PROBES) return false;
  if (s.lastProbeAt) {
    const last = Date.parse(s.lastProbeAt);
    if (Number.isFinite(last) && now - last < PROBE_EVERY_MS) return false;
  }
  return true;
}

/**
 * The patch to store after one probe of a system-disabled source. A success is a re-enable (the
 * same patch as reenable()) with the probe count cleared; a failure only counts, so the source
 * stays off and the next probe comes a week later.
 */
export function afterProbe(
  s: MonitoredSource,
  ok: boolean,
  now = Date.now(),
): Partial<MonitoredSource> {
  if (ok) return { ...reenable(), lastProbeAt: undefined, probes: 0 };
  return { lastProbeAt: new Date(now).toISOString(), probes: (s.probes ?? 0) + 1 };
}

/** Shown next to a source that keeps answering 200 with no posts; null while it is within bounds. */
export function silenceNotice(s: MonitoredSource, now = Date.now()): string | null {
  const n = s.emptyStreak ?? 0;
  if (isDead(s, now))
    return `Nothing at this address: ${n} fetches in a row, over 14 days or more, came back without a post. It is now asked once a day, and as often as before from its first post`;
  if (n < SILENT_RUNS) return null;
  return `The last ${n} fetches came back without a single post: its format changed, or it is empty`;
}

export interface DriftInput {
  platform: string;
  /** Posts this run's fetch returned for the source. */
  fetched: number;
  /** When the source last proved its parser works; drift needs a recent one. */
  lastPostAt?: string | undefined;
}

/**
 * The signal a per-source silence check cannot see: a parser change (new Telegram markup, a feed
 * served as HTML) empties every source on one platform in the same run, while each source alone
 * reads as a quiet day. Only sources with a recent yield count, so a genuinely quiet corner of
 * the list is not mistaken for a broken one.
 */
export function platformDrift(sources: DriftInput[], now = Date.now()): string[] {
  const RECENT_MS = 7 * 86_400_000;
  const by = new Map<string, { proven: number; silent: number }>();
  for (const s of sources) {
    const last = s.lastPostAt ? Date.parse(s.lastPostAt) : NaN;
    if (!Number.isFinite(last) || now - last > RECENT_MS) continue;
    const entry = by.get(s.platform) ?? { proven: 0, silent: 0 };
    entry.proven++;
    if (s.fetched === 0) entry.silent++;
    by.set(s.platform, entry);
  }
  const out: string[] = [];
  for (const [platform, e] of by) {
    if (e.proven >= 4 && e.silent * 4 >= e.proven * 3)
      out.push(`${e.silent} of ${e.proven} ${platform} sources returned no posts`);
  }
  return out;
}

export interface FetchHistoryEntry {
  at: string;
  ok: boolean;
  fetched: number;
  relevant: number;
}

/** How far back yieldDrift looks; older fetches say nothing about the source as it is now. */
export const DRIFT_WINDOW_MS = 30 * 86_400_000;
const DRIFT_RECENT = 10;
const DRIFT_FAILS = 5;

/**
 * A source that has quietly stopped yielding, or one that keeps failing, read from its own fetch
 * history. Both are per-source signals the streak counters cannot give on their own: `failing` is
 * the same five-in-a-row the pause uses, seen over history rather than the live counter, and
 * `quiet` is the case SILENT_RUNS only approximates - it needs a source that used to yield.
 *
 * `failing` wins when both hold: a source that failed its last five fetches has no recent
 * successes to judge `quiet` by. Returns undefined when the history is too short to say.
 */
export function yieldDrift(
  history: FetchHistoryEntry[],
  now = Date.now(),
): "quiet" | "failing" | undefined {
  const recent = history
    .filter((h) => {
      const t = Date.parse(h.at);
      return Number.isFinite(t) && now - t <= DRIFT_WINDOW_MS;
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  const lastFive = recent.slice(0, DRIFT_FAILS);
  if (lastFive.length === DRIFT_FAILS && lastFive.every((h) => !h.ok)) return "failing";

  const successes = recent.filter((h) => h.ok);
  const lastTen = successes.slice(0, DRIFT_RECENT);
  const earlier = successes.slice(DRIFT_RECENT);
  if (
    lastTen.length === DRIFT_RECENT &&
    lastTen.every((h) => h.fetched === 0) &&
    earlier.filter((h) => h.fetched > 0).length >= DRIFT_RECENT
  )
    return "quiet";

  return undefined;
}
