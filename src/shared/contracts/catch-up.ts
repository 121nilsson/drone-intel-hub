import type { ScheduledTask } from "@/shared/contracts/scheduled-tasks";

/**
 * Which scheduled jobs missed their last tick because the server was down or the machine asleep.
 * Nitro fires a job only on its tick, so a job due while nothing ran is otherwise never run. Pure
 * and client-safe: the runner (plugins/catch-up.ts) feeds it the last recorded start of each job.
 * Cron is read in UTC, the container's clock, like shared/infra/cron.ts.
 */

const MINUTE = 60_000;
/** A tick this recent is left to Nitro: the job may be about to start, or just did. */
export const CATCH_UP_GRACE_MS = 30 * MINUTE;
/** Jobs that come round more often than this are not caught up; the next tick is soon enough. */
export const CATCH_UP_MIN_PERIOD_MS = 6 * 60 * MINUTE;
/** The sparsest schedule in use is weekly; a day more makes sure its last tick is found. */
const LOOKBACK_MINUTES = 8 * 24 * 60;

interface ParsedCron {
  minute: ReadonlySet<number>;
  hour: ReadonlySet<number>;
  dom: ReadonlySet<number>;
  month: ReadonlySet<number>;
  dow: ReadonlySet<number>;
}

function parseField(spec: string, min: number, max: number, what: string): Set<number> {
  const out = new Set<number>();
  for (const part of spec.split(",")) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
    if (!m) throw new Error(`unsupported cron ${what} field "${spec}"`);
    const [, range, stepText] = m;
    const step = stepText === undefined ? 1 : Number(stepText);
    if (step < 1) throw new Error(`cron ${what} step must be at least 1 in "${spec}"`);
    let lo = min;
    let hi = max;
    if (range !== "*") {
      const [a, b] = range!.split("-").map(Number);
      lo = a!;
      hi = b ?? (stepText === undefined ? a! : max);
    }
    if (lo < min || hi > max || lo > hi) {
      throw new Error(`cron ${what} out of range ${min}-${max} in "${spec}"`);
    }
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

const parsed = new Map<string, ParsedCron>();

/** Throws on any form this module does not understand, so a schedule edit cannot be ignored. */
export function parseCron(cron: string): ParsedCron {
  const hit = parsed.get(cron);
  if (hit) return hit;
  const parts = cron.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error(`cron "${cron}" needs five fields`);
  if (parts[2] !== "*" && parts[4] !== "*") {
    throw new Error(`cron "${cron}" restricts both day of month and day of week`);
  }
  const p: ParsedCron = {
    minute: parseField(parts[0]!, 0, 59, "minute"),
    hour: parseField(parts[1]!, 0, 23, "hour"),
    dom: parseField(parts[2]!, 1, 31, "day-of-month"),
    month: parseField(parts[3]!, 1, 12, "month"),
    dow: parseField(parts[4]!, 0, 6, "day-of-week"),
  };
  parsed.set(cron, p);
  return p;
}

function fires(p: ParsedCron, t: Date): boolean {
  return (
    p.minute.has(t.getUTCMinutes()) &&
    p.hour.has(t.getUTCHours()) &&
    p.dom.has(t.getUTCDate()) &&
    p.month.has(t.getUTCMonth() + 1) &&
    p.dow.has(t.getUTCDay())
  );
}

/** The latest tick at or before `at`, to the minute; undefined when none in the last eight days. */
export function previousCronTick(cron: string, at: Date): Date | undefined {
  const p = parseCron(cron);
  const t = new Date(at.getTime());
  t.setUTCSeconds(0, 0);
  for (let i = 0; i <= LOOKBACK_MINUTES; i++) {
    if (fires(p, t)) return new Date(t.getTime());
    t.setUTCMinutes(t.getUTCMinutes() - 1);
  }
  return undefined;
}

const periods = new Map<string, number>();

/** The shortest gap between two ticks over the last week, in ms. */
export function cronPeriodMs(cron: string): number {
  const hit = periods.get(cron);
  if (hit !== undefined) return hit;
  const p = parseCron(cron);
  const t = new Date(Date.UTC(2026, 0, 5)); // a Monday; any week holds every weekday
  let last: number | undefined;
  let min = Infinity;
  for (let i = 0; i < 7 * 24 * 60; i++) {
    if (fires(p, t)) {
      if (last !== undefined) min = Math.min(min, t.getTime() - last);
      last = t.getTime();
    }
    t.setUTCMinutes(t.getUTCMinutes() + 1);
  }
  // A single tick in the week (weekly): its period is a week.
  const period = Number.isFinite(min) ? min : 7 * 24 * 60 * MINUTE;
  periods.set(cron, period);
  return period;
}

export interface OverdueTask {
  name: string;
  /** The tick that was missed. */
  tick: Date;
  /** When the job last started, if ever. */
  last?: Date;
}

/**
 * The jobs whose most recent tick at or before `now - 30 minutes` is later than their last start,
 * oldest missed tick first. A job that never started counts. Only jobs that come round every six
 * hours or less often are caught up. A run in progress started after its tick, so it is not
 * overdue either.
 */
export function overdueTasks(
  tasks: readonly Pick<ScheduledTask, "name" | "cron">[],
  lastStarted: ReadonlyMap<string, Date>,
  now: Date,
): OverdueTask[] {
  const cutoff = new Date(now.getTime() - CATCH_UP_GRACE_MS);
  const out: OverdueTask[] = [];
  for (const task of tasks) {
    if (cronPeriodMs(task.cron) < CATCH_UP_MIN_PERIOD_MS) continue;
    const tick = previousCronTick(task.cron, cutoff);
    if (!tick) continue;
    const last = lastStarted.get(task.name);
    if (last && last.getTime() >= tick.getTime()) continue;
    out.push({ name: task.name, tick, ...(last ? { last } : {}) });
  }
  return out.sort((a, b) => a.tick.getTime() - b.tick.getTime());
}

/** One log line for a catch-up run. */
export function describeMiss(o: OverdueTask, now: Date): string {
  const hhmm = (d: Date) => d.toISOString().slice(11, 16);
  const sameDay = o.tick.toISOString().slice(0, 10) === now.toISOString().slice(0, 10);
  const when = sameDay ? hhmm(o.tick) : `${o.tick.toISOString().slice(0, 10)} ${hhmm(o.tick)}`;
  const last = o.last ? o.last.toISOString().slice(0, 16).replace("T", " ") : "never";
  return `${o.name}: missed the ${when} run, last ran ${last}`;
}
