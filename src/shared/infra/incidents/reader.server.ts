import { isDeepStrictEqual } from "node:util";
import { postTime } from "@/entities/dispatch/post-time";
import {
  CONTROL_FOUND_SHARE,
  CONTROL_MAX_INVENTED,
  controlRight,
  controlsDue,
  incidentReaderStanding,
} from "@/entities/incident/reader-controls";
import {
  INCIDENT_PROMPT_VERSION,
  READ_SCOPE,
  incidentPrompt,
  readIncidentReply,
  wantsReading,
  type IncidentPost,
} from "@/entities/incident/reading";
import { readingFault } from "@/entities/incident/reading-check";
import type { ReadIncident } from "@/entities/incident/types";
import type {
  IncidentBudget,
  IncidentReader,
  IncidentReaderStatus,
  ReadingRef,
} from "@/shared/contracts/incidents";
import { getAvailableProviders, getProviderModel } from "@/shared/infra/ai-providers";
import { chatCompletionOnce } from "@/shared/infra/ai-proxy.server";
import { transportError } from "@/shared/infra/ai-provider-errors.server";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { storedSwitch } from "@/shared/infra/autonomy/stored-switches.server";
import { parseModelJson } from "@/shared/infra/model-json";
import { serverServices } from "@/shared/infra/server-services.server";
import { gazetteer } from "./gazetteer.server";
import { computedIncidents, incidentsChanged } from "./incidents.server";

/**
 * The incident reader: a model reads posts worded like an attack and copies out the
 * incidents they report. It reads with one provider and model, the pair its controls were asked of,
 * and never falls back to another: an answer from a model nobody measured would pass the gate on
 * someone else's record. New posts come first; the archive follows when the ordinary queue is short.
 */

export const INCIDENT_SWITCH = "incident_reading";
const PURPOSE = "incident_read";
const BACKFILL_PURPOSE = "incident_backfill";
const ACTOR = "incidents:read";

const MAX_POSTS_PER_RUN = 20;
/** Runs start every 15 minutes; a slow model must not run into the next one. */
const MAX_RUN_MS = 8 * 60_000;
const DAY_MS = 86_400_000;
const NEW_DAYS = 2;
const BACKFILL_DAYS = 30;
/** The archive is read while at most this many posts wait for the ordinary pipeline. */
const MAX_QUEUED = 30;
/** A post whose reply could not be read is asked about this many times in all. */
const MAX_ATTEMPTS = 3;
/**
 * A post that timed out waits this long before it is asked about again. It costs the post no
 * attempt, because the provider may be the slow one, and it must not head every run until then.
 */
const SLOW_POST_MS = 3 * 3_600_000;
/** Unreadable control replies in one run after which the reader is not worth asking further. */
const MAX_UNREADABLE_CONTROLS = 3;
/** The checked readings: more than the reader can add in the longest period the page shows. */
const MAX_CHECKED = 200_000;
/** Close to the longest reply seen, thinking included (4,414 tokens over 92 calls). */
const OUTPUT_RESERVE = 5_000;
/** Cyrillic runs to about three characters a token. */
const CHARS_PER_TOKEN = 3;

function positiveFromEnv(name: string, fallback: number): number {
  const n = Number(process.env[name]?.trim().replace(/_/g, "") || fallback);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** New posts and the controls share one ceiling. */
export async function incidentBudget(): Promise<IncidentBudget> {
  return {
    used: await serverServices().verification.usedToday([PURPOSE]),
    ceiling: {
      input: positiveFromEnv("INCIDENT_DAILY_INPUT_TOKENS", 600_000),
      output: positiveFromEnv("INCIDENT_DAILY_OUTPUT_TOKENS", 150_000),
    },
  };
}

/** The archive has its own, so it never takes from new posts. A post is mostly reply, hence 4. */
export async function incidentBackfillBudget(): Promise<IncidentBudget> {
  const output = positiveFromEnv("INCIDENT_BACKFILL_DAILY_OUTPUT_TOKENS", 500_000);
  return {
    used: await serverServices().verification.usedToday([BACKFILL_PURPOSE]),
    ceiling: { input: 4 * output, output },
  };
}

/** The first provider with a key and its tier 1 model: the same one that reads posts first. */
function currentReader(): IncidentReader | undefined {
  const provider = getAvailableProviders()[0];
  return (
    provider && {
      provider: provider.name,
      model: getProviderModel(provider, "tier1"),
      promptVersion: INCIDENT_PROMPT_VERSION,
    }
  );
}

type Answer =
  | { items: ReadIncident[] }
  /** The reply could not be read, or the call failed for this post alone. */
  | { unreadable: string }
  /** The next call would fail the same way: nothing is counted against the post. */
  | { stop: string; timedOut?: boolean }
  /** This purpose has used its tokens for the day; the other one may have some left. */
  | { spent: string };

/** A timeout is reported as no outage (one oversized post can cause it), or thrown mid-reply. */
const isTimeout = (error: string) => error.startsWith("Provider timeout");

async function ask(
  reader: IncidentReader,
  post: Pick<IncidentPost, "text" | "publishedAt" | "createdAt">,
  purpose: typeof PURPOSE | typeof BACKFILL_PURPOSE,
): Promise<Answer> {
  const { system, prompt } = incidentPrompt(post);
  const estimate = Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN);
  const { used, ceiling } =
    purpose === PURPOSE ? await incidentBudget() : await incidentBackfillBudget();
  if (used.input + estimate > ceiling.input || used.output + OUTPUT_RESERVE > ceiling.output)
    return { spent: `daily token ceiling reached (${purpose})` };
  const { verification } = serverServices();
  // The provider may have billed a reply nobody could read, and says nothing of its length.
  const recordFailed = () =>
    verification.recordUsage(purpose, { input: estimate, output: OUTPUT_RESERVE });
  const res = await chatCompletionOnce({
    provider: reader.provider,
    model: reader.model,
    system,
    prompt,
    json: true,
    tier: "tier1",
    purpose,
  }).catch(async (e: unknown) => {
    if (!isTimeout(transportError(e))) throw e;
    return { ok: false as const, error: transportError(e), outage: false };
  });
  if (!res.ok) {
    if (res.outage) return { stop: `model unavailable: ${res.error}`.slice(0, 200) };
    await recordFailed();
    return isTimeout(res.error)
      ? { stop: "the model did not answer in time", timedOut: true }
      : { unreadable: res.error };
  }
  await verification.recordUsage(
    purpose,
    res.usage ?? { input: estimate, output: Math.ceil(res.content.length / CHARS_PER_TOKEN) },
  );
  const items = readIncidentReply(parseModelJson(res.content), post.text);
  return items ? { items } : { unreadable: "the reply holds no list of incidents" };
}

/** Asks the controls that are due. Returns why the run must stop, if it must. */
async function askControls(
  reader: IncidentReader,
  now: number,
  started: number,
): Promise<string | undefined> {
  const { incidentReads } = serverServices();
  let unreadable = 0;
  for (const control of controlsDue(await incidentReads.controlAnswers(reader), now)) {
    if (Date.now() - started > MAX_RUN_MS) return "time limit reached";
    const askedAt = new Date(now).toISOString();
    const answer = await ask(reader, { text: control.text, createdAt: askedAt }, PURPOSE);
    if ("stop" in answer) return answer.stop;
    // Those already answered decide whether it may read; the due ones are asked tomorrow.
    if ("spent" in answer) return undefined;
    // No answer decides nothing; the control stays due.
    if ("unreadable" in answer) {
      if (++unreadable < MAX_UNREADABLE_CONTROLS) continue;
      return `${unreadable} control replies could not be read: ${answer.unreadable}`.slice(0, 200);
    }
    await incidentReads.saveControlAnswer(
      reader,
      { controlId: control.id, right: controlRight(control, answer.items), askedAt },
      answer.items,
    );
  }
  return undefined;
}

const standingText = (s: ReturnType<typeof incidentReaderStanding>) =>
  s.answered < s.controls
    ? `${s.answered} of ${s.controls} controls answered`
    : `its controls are below the bar: ${s.found} of ${s.incidentPosts} incidents found, ${s.invented} invented on ${s.traps} traps`;

const daysAgo = (now: number, days: number) => new Date(now - days * DAY_MS).toISOString();

/**
 * The archive, the posts behind the events of the main extraction first: they tell how many of
 * those the reader finds.
 */
async function behindEventsFirst(posts: IncidentPost[]): Promise<IncidentPost[]> {
  if (!posts.length) return posts;
  const { incidents } = await computedIncidents();
  const behind = new Set(
    incidents.flatMap((i) => i.reports.map((r) => (r.readBy === "extraction" ? r.postId : ""))),
  );
  return [...posts.filter((p) => behind.has(p.id)), ...posts.filter((p) => !behind.has(p.id))];
}

/** Unread posts of the last two days, and older ones back to the backfill window, newest first. */
async function unreadPosts(
  now: number,
  days: number,
): Promise<{ fresh: IncidentPost[]; older: IncidentPost[] }> {
  const posts = await serverServices().incidentReads.unread(
    INCIDENT_PROMPT_VERSION,
    daysAgo(now, days),
    { scope: READ_SCOPE, maxAttempts: MAX_ATTEMPTS },
  );
  const wanted = posts
    .filter((p) => wantsReading(p))
    .sort((a, b) => (postTime(b) ?? 0) - (postTime(a) ?? 0));
  const isFresh = (p: IncidentPost) => p.createdAt >= daysAgo(now, NEW_DAYS);
  return { fresh: wanted.filter(isFresh), older: wanted.filter((p) => !isFresh(p)) };
}

/** When each post that timed out may be asked about again. Lost on a restart, which is harmless. */
const slowUntil = new Map<string, number>();

export interface IncidentReadingReport {
  ran: boolean;
  reason: string;
  read: number;
  backfilled: number;
  unreadable: number;
  incidents: number;
  withdrawn: number;
}

export async function runIncidentReading(
  opts: { now?: number } = {},
): Promise<IncidentReadingReport> {
  const report: IncidentReadingReport = {
    ran: false,
    reason: "",
    read: 0,
    backfilled: 0,
    unreadable: 0,
    incidents: 0,
    withdrawn: 0,
  };
  const skipped = (reason: string) => ({ ...report, reason });
  const { incidentReads } = serverServices();
  if (!incidentReads.available) return skipped("no database configured");
  if (!(await storedSwitch(INCIDENT_SWITCH)).on) return skipped("incident reading is off");
  const reader = currentReader();
  if (!reader) return skipped("no AI provider has a key");

  const now = opts.now ?? Date.now();
  const started = Date.now();
  report.ran = true;

  let stop = await askControls(reader, now, started);
  const standing = incidentReaderStanding(await incidentReads.controlAnswers(reader));
  if (!stop && !standing.passed) stop = standingText(standing);

  const at = new Date(now).toISOString();
  const run = `run:${at}`;
  const changed: ReadingRef[] = [];
  /** Earlier answers this run replaced with another, for the ledger. */
  const replaced: { postId: string; items: ReadIncident[] }[] = [];
  let spent: string | undefined;
  const read = async (posts: IncidentPost[], purpose: typeof PURPOSE | typeof BACKFILL_PURPOSE) => {
    for (const post of posts) {
      if (stop || report.read + report.backfilled + report.unreadable >= MAX_POSTS_PER_RUN) return;
      if ((slowUntil.get(post.id) ?? 0) > now) continue;
      if (Date.now() - started > MAX_RUN_MS) {
        stop = "time limit reached";
        return;
      }
      const answer = await ask(reader, post, purpose);
      if ("spent" in answer) {
        spent = answer.spent;
        return;
      }
      if ("stop" in answer) {
        stop = answer.stop;
        if (answer.timedOut) slowUntil.set(post.id, now + SLOW_POST_MS);
      } else if ("unreadable" in answer) {
        await incidentReads.noteUnreadable(post.id, reader, at);
        report.unreadable++;
      } else {
        const { items } = answer;
        const before = await incidentReads.save({
          ...reader,
          postId: post.id,
          run,
          readAt: at,
          items,
        });
        slowUntil.delete(post.id);
        report[purpose === PURPOSE ? "read" : "backfilled"]++;
        report.incidents += items.length;
        // Also one that found nothing: it marks an event the main extraction filed on the post.
        changed.push({ postId: post.id, run });
        if (before.length && !isDeepStrictEqual(before, items))
          replaced.push({ postId: post.id, items: before });
      }
    }
  };

  try {
    if (!stop) {
      await read((await unreadPosts(now, NEW_DAYS)).fresh, PURPOSE);
      const queued = stop ? 0 : await incidentReads.queued();
      if (queued > MAX_QUEUED) stop = `the archive waits for ${queued} queued post(s)`;
      if (!stop && report.read + report.unreadable < MAX_POSTS_PER_RUN)
        await read(
          await behindEventsFirst((await unreadPosts(now, BACKFILL_DAYS)).older),
          BACKFILL_PURPOSE,
        );
    }
  } finally {
    // Whatever stopped the run, what it stored is on the record and can be undone.
    if (changed.length) {
      incidentsChanged();
      await recordAutonomyEvent({
        action: "incidents_read",
        actor: ACTOR,
        actorKind: "ai",
        targetCollection: "incident_reads",
        targetId: run,
        ...(replaced.length ? { before: { replaced } } : {}),
        after: { ...reader, readings: changed, incidents: report.incidents },
        reason:
          `${report.incidents} incident(s) read in ${report.read + report.backfilled} post(s)` +
          (replaced.length ? `, ${replaced.length} earlier reading(s) changed` : ""),
      });
    }
  }
  report.withdrawn = await withdrawFaulty(now);
  report.reason = stop || spent || "read every post it had room for";

  if (!changed.length && !report.withdrawn)
    await recordAutonomyEvent({
      action: "incident_reading_run",
      actor: ACTOR,
      actorKind: "ai",
      targetCollection: "incident_reads",
      targetId: "run",
      reason: report.reason,
      after: { read: report.read, backfilled: report.backfilled, unreadable: report.unreadable },
      reversible: false,
    });
  return report;
}

/** Withdraws the readings the calendar or the register rules out; one the owner put back stands. */
async function withdrawFaulty(now: number): Promise<number> {
  const { incidentReads } = serverServices();
  const gaz = gazetteer();
  const faults = (await incidentReads.inForce(MAX_CHECKED)).flatMap(({ reading, post }) => {
    const fault = reading.putBackAt ? undefined : readingFault(post, reading.items, gaz);
    return fault ? [{ postId: reading.postId, run: reading.run, fault }] : [];
  });
  if (!faults.length) return 0;
  const at = new Date(now).toISOString();
  const readings = await incidentReads.withdraw(faults, "the check after each run", at);
  incidentsChanged();
  await recordAutonomyEvent({
    action: "incidents_withdrawn",
    actor: `${ACTOR}:check`,
    actorKind: "heuristic",
    targetCollection: "incident_reads",
    targetId: `check:${at}`,
    before: { inForce: true },
    after: { inForce: false, readings, faults },
    reason: `${readings.length} reading(s) withdrawn: ${faults.map((f) => f.fault).join("; ")}`,
  });
  return readings.length;
}

/** The readings the newest ledger row of these kinds names for this target. */
async function readingsOf(targetId: string, actions: readonly string[]): Promise<ReadingRef[]> {
  const page = await serverServices().ledger.page({ actions, target: targetId, limit: 1 });
  const after = page.events[0]?.after as { readings?: ReadingRef[] } | null | undefined;
  return after?.readings ?? [];
}

/** The owner takes back what one run read: its incidents leave the page and are not read again. */
export async function takeBackIncidents(
  targetId: string,
): Promise<{ withdrawn: boolean; reason: string }> {
  const { incidentReads, ledger } = serverServices();
  const readings = await incidentReads.withdraw(
    await readingsOf(targetId, ["incidents_read", "incidents_put_back"]),
    "taken back by the owner",
    new Date().toISOString(),
  );
  if (!readings.length) return { withdrawn: false, reason: "none of its readings is in force" };
  incidentsChanged();
  await recordAutonomyEvent({
    action: "incidents_withdrawn",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "incident_reads",
    targetId,
    before: { inForce: true },
    after: { inForce: false, readings },
    reason: `${readings.length} reading(s) taken back`,
  });
  await ledger.markReversed(
    "incidents_withdrawn",
    "incidents_put_back",
    "incident_reads",
    targetId,
  );
  return { withdrawn: true, reason: "" };
}

/** The owner puts withdrawn readings back; the check after each run then leaves them alone. */
export async function putBackIncidents(
  targetId: string,
): Promise<{ withdrawn: boolean; reason: string }> {
  const { incidentReads, ledger } = serverServices();
  const readings = await incidentReads.restore(
    await readingsOf(targetId, ["incidents_withdrawn"]),
    new Date().toISOString(),
  );
  if (!readings.length) return { withdrawn: false, reason: "none of its readings is withdrawn" };
  incidentsChanged();
  await recordAutonomyEvent({
    action: "incidents_put_back",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "incident_reads",
    targetId,
    before: { inForce: false },
    after: { inForce: true, readings },
    reason: `${readings.length} reading(s) put back`,
  });
  // Not a withdrawal of the kind WITHDRAWAL_OF counts: it restores the reader's own work.
  await ledger.markReversed(
    "incidents_put_back",
    "incidents_withdrawn",
    "incident_reads",
    targetId,
  );
  return { withdrawn: true, reason: "" };
}

const overCeiling = ({ used, ceiling }: IncidentBudget) =>
  used.input >= ceiling.input || used.output + OUTPUT_RESERVE > ceiling.output;

/** What the Operations page shows. Read-only. */
export async function incidentReaderStatus(now = Date.now()): Promise<IncidentReaderStatus> {
  const { incidentReads } = serverServices();
  const reader = currentReader();
  const [answers, today, backfill, posts, queued, setting, { agreement }] = await Promise.all([
    reader ? incidentReads.controlAnswers(reader) : [],
    incidentBudget(),
    incidentBackfillBudget(),
    unreadPosts(now, BACKFILL_DAYS),
    incidentReads.queued(),
    storedSwitch(INCIDENT_SWITCH),
    computedIncidents(),
  ]);
  const standing = incidentReaderStanding(answers);
  const stopped = !incidentReads.available
    ? "no database configured"
    : !reader
      ? "no AI provider has a key"
      : !setting.on
        ? undefined
        : !standing.passed
          ? standingText(standing)
          : overCeiling(today) && overCeiling(backfill)
            ? "daily token ceiling reached"
            : undefined;
  return {
    ...(reader ? { reader } : {}),
    ...(stopped ? { stopped } : {}),
    standing,
    bar: { foundShare: CONTROL_FOUND_SHARE, maxInvented: CONTROL_MAX_INVENTED },
    today,
    backfill,
    waiting: posts.fresh.length,
    backfillLeft: posts.older.length,
    backfillDays: BACKFILL_DAYS,
    queued,
    queueLimit: MAX_QUEUED,
    agreement,
  };
}
