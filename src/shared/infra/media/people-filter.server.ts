import {
  fieldRecord,
  IMAGE_VECTOR_MODEL,
  scoreOf,
  SET_ASIDE_ERROR_BUDGET,
  standingOf,
  VECTOR_IMAGE_SIDE,
  withScreenInForce,
  wrongBound,
} from "@/entities/media/people-filter";
import { withJunkInForce } from "@/entities/media/junk-filter";
import { withKindInForce } from "@/entities/media/kind-check";
import type { MediaAsset, PeopleScreen } from "@/entities/media/types";
import type { FilterRun, FilterVersionWithWeights } from "@/shared/contracts/people-filter-repo";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { squareRgb } from "./image-kit.server";
import { filterCpuPercent, openVectorModel, vectorModelProblem } from "./image-vectors.server";
import { junkVersionInForce } from "./junk-in-force.server";
import { kindVersionInForce } from "./kind-in-force.server";
import { seedVersion } from "./people-filter-seed";
import { mediaStore } from "./select.server";

/**
 * media:people: gives every stored picture the image model's numbers, and sets aside the pictures of
 * people among those nobody has said anything about (entities/media/people-filter.ts).
 *
 * Why it may run unattended: a picture is only listed apart on the systems' pages and read last, never
 * deleted; the image reader's answer and any analyst's thumb outrank it; a fifth of what it sets aside
 * is read at its ordinary place, and the version is stopped when those answers prove more than one in
 * ten wrong; each run that sets something aside is one ledger event with an undo.
 *
 * The processor: one thread at the lowest priority in a process of its own, resting so that it uses at
 * most `filterCpuPercent` of one core, and only for `BUDGET_MS`. A backlog takes many runs.
 */

const BUDGET_MS = 4 * 60_000;
/** Starting the model costs as much as a dozen pictures, so a few new ones wait for each other... */
const MIN_BATCH = 8;
/** ...but not longer than this. */
const MAX_WAIT_MS = 60 * 60_000;
const ASK_AT_ONCE = 50;
/** A plain grey square: a model that cannot manage this one is broken, not the picture before it. */
const PLAIN = new Uint8Array(VECTOR_IMAGE_SIDE * VECTOR_IMAGE_SIDE * 3).fill(128);
/** Longest single rest, so a run notices that its time is up. */
const MAX_REST_MS = 5_000;

export const FILTER_ACTOR = "media:people";
export const versionTarget = (version: number) => `people-filter:${version}`;

export interface PeopleFilterRun {
  ran: boolean;
  reason: string;
  pictures: number;
  failed: number;
  setAside: number;
  waiting: number;
  /** The acting version was stopped in this run. */
  stopped: boolean;
  /** Work was waiting and the model did none of it. */
  cutShort?: boolean;
}

const skipped = (reason: string): PeopleFilterRun => ({
  ran: false,
  reason,
  pictures: 0,
  failed: 0,
  setAside: 0,
  waiting: 0,
  stopped: false,
});

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

let turn: Promise<unknown> = Promise.resolve();
/**
 * One at a time: the filter's run and a training each rest to the same share of a core, and side by
 * side they would take two.
 */
export function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const mine = turn.then(work, work);
  turn = mine.catch(() => {});
  return mine;
}

/** The version whose answers count now: none while the switch is off or the version was stopped. */
export async function versionInForce(): Promise<FilterVersionWithWeights | null> {
  if (!autonomySwitchEnabled("people_filter")) return null;
  const v = await serverServices().peopleFilter.acting();
  return v?.model === IMAGE_VECTOR_MODEL ? v : null;
}

/** The records as pages and the reading queue may see them: only answers of the filters in force. */
export async function screensInForce<T extends Pick<MediaAsset, "screen" | "junk" | "kindCheck">>(
  assets: readonly T[],
): Promise<T[]> {
  // A filter that cannot be read sets nothing aside.
  const v = assets.some((a) => a.screen) ? await versionInForce().catch(() => null) : null;
  const junk = assets.some((a) => a.junk) ? await junkVersionInForce().catch(() => null) : null;
  const kind = assets.some((a) => a.kindCheck)
    ? await kindVersionInForce().catch(() => null)
    : null;
  return assets.map((a) =>
    withKindInForce(
      withJunkInForce(withScreenInForce(a, v?.version ?? null), junk?.version ?? null),
      kind?.version ?? null,
    ),
  );
}

/** The first version comes with the app; every later one is trained here. */
async function ensureFirstVersion(): Promise<void> {
  const repo = serverServices().peopleFilter;
  if ((await repo.versions(1)).length) return;
  const seed = seedVersion();
  const version = await repo.addVersion({ ...seed, state: "acting" });
  const event = await recordAutonomyEvent({
    action: "people_filter_version_adopted",
    actor: FILTER_ACTOR,
    actorKind: "system",
    targetCollection: "media",
    targetId: versionTarget(version),
    category: "people_filter",
    before: { version: null },
    after: { version, heldOut: seed.heldOut },
    reason: seed.reason,
    reversible: true,
  });
  if (!event) {
    await repo.forget(version);
    throw new Error("the ledger did not take the row; the filter begins at its next run");
  }
}

/** Stops the acting version when the reader's answers prove it over its budget. */
async function brake(): Promise<boolean> {
  const repo = serverServices().peopleFilter;
  const v = await repo.acting();
  if (!v) return false;
  const record = fieldRecord(await repo.answeredFor(v.version), v.version, v.stateAt);
  if (standingOf(record) !== "over budget") return false;
  const reason = `${record.wrong} of ${record.flagged} set-aside pictures of the sample that the reader has read since were not pictures of people; the budget is ${SET_ASIDE_ERROR_BUDGET * 100} %. Nothing is set aside until a better version is trained, or this one is put back in use on the Images page.`;
  if (!(await repo.retire(v.version, "stopped", reason))) return false;
  await recordAutonomyEvent({
    action: "people_filter_version_withdrawn",
    actor: FILTER_ACTOR,
    actorKind: "heuristic",
    targetCollection: "media",
    targetId: versionTarget(v.version),
    category: "people_filter",
    before: { version: v.version },
    after: { version: null, record },
    reason,
    reversible: true,
  });
  return true;
}

/**
 * Has the version answer for every picture nobody has said anything about that it has not answered
 * for yet. A picture the version before it had set aside keeps the name of that run; after a time
 * with no version acting it was back on the pages, so it is set aside anew. One the owner brought back
 * stays back. The ledger row comes first: a picture set aside without one could not be brought back
 * from there. `follows` is the version that acted until this one.
 */
export async function answerOpenPictures(
  v: FilterVersionWithWeights,
  run: string,
  at: string,
  follows: number | null = v.replaces,
): Promise<number> {
  const repo = serverServices().peopleFilter;
  const rows = await repo.open(v.model, v.version);
  const newly: string[] = [];
  const answers = rows.map((r) => {
    const score = scoreOf(v.classifier, r.vector);
    const people = score > v.classifier.threshold;
    const before = r.screen;
    const already = !!before?.people && before.version === follows;
    if (people && !already && !before?.released) newly.push(r.id);
    const screen: PeopleScreen = {
      version: v.version,
      score: Number(score.toFixed(4)),
      people,
      at,
      run: already ? before!.run : run,
      ...(before?.released ? { released: before.released } : {}),
    };
    return { id: r.id, screen };
  });
  // The owner may have changed version while this was worked out.
  if ((await repo.acting())?.version !== v.version) return 0;
  if (newly.length) {
    const event = await recordAutonomyEvent({
      action: "people_filter_set_aside",
      actor: `${FILTER_ACTOR} · version ${v.version}`,
      actorKind: "heuristic",
      targetCollection: "media",
      targetId: run,
      category: "people_filter",
      before: { setAside: false },
      after: { setAside: true, version: v.version, pictures: newly },
      reason: `${newly.length} of ${rows.length} picture(s) nobody has read look like pictures of people. They are listed apart on the systems' pages and read last; none is deleted.`,
      reversible: true,
    });
    if (!event) throw new Error("the ledger did not take the row; no picture was set aside");
  }
  await repo.setScreens(answers);
  return newly.length;
}

/** The owner brings back what one run set aside; the filter leaves those pictures alone from then on. */
export async function takeBackSetAside(
  run: string,
): Promise<{ withdrawn: boolean; reason: string }> {
  const n = await serverServices().peopleFilter.release(run, new Date().toISOString());
  if (!n)
    return {
      withdrawn: false,
      reason: "every picture of it has been read, marked or brought back",
    };
  await recordAutonomyEvent({
    action: "people_filter_released",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "media",
    targetId: run,
    category: "people_filter",
    before: { setAside: true },
    after: { setAside: false, pictures: n },
    reason: `${n} picture(s) brought back; the people filter does not set them aside again`,
  });
  return { withdrawn: true, reason: "" };
}

const at = (sorted: readonly number[], share: number) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]! : null;

interface RunOptions {
  now?: number;
  budgetMs?: number;
  rest?: (ms: number) => Promise<void>;
}

export const runPeopleFilter = (opts: RunOptions = {}): Promise<PeopleFilterRun> =>
  oneAtATime(() => filterRun(opts));

async function filterRun(opts: RunOptions): Promise<PeopleFilterRun> {
  if (!autonomySwitchEnabled("people_filter")) return skipped("the people filter is off");
  const store = mediaStore();
  if (!store.available) return skipped(store.unavailable ?? "no media store");
  const services = serverServices();
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const problem = vectorModelProblem();
  if (problem) return skipped(problem);

  const repo = services.peopleFilter;
  const now = opts.now ?? Date.now();
  const started = new Date(now).toISOString();
  const run = `people:${started}`;
  const rest = opts.rest ?? wait;
  await ensureFirstVersion();
  const stopped = await brake();

  const before = await repo.waiting(IMAGE_VECTOR_MODEL);
  const backlog = before.open + before.known;
  const old = !!before.oldestOpen && now - Date.parse(before.oldestOpen) > MAX_WAIT_MS;
  let measured: FilterRun | null = null;
  let failure: string | null = null;
  if (backlog >= MIN_BATCH || old) {
    const done = await giveNumbers(run, started, opts.budgetMs ?? BUDGET_MS, rest);
    measured = done.run;
    failure = done.failure;
  }

  const v = await versionInForce();
  const setAside = v ? await answerOpenPictures(v, run, started) : 0;
  const waiting = measured?.waiting ?? backlog;
  if (measured) await repo.saveRun({ ...measured, setAside });

  const pictures = measured?.pictures ?? 0;
  const failed = measured?.failed ?? 0;
  const parts = [
    stopped ? "the acting version was stopped for its mistakes" : "",
    measured
      ? `${pictures} picture(s) seen by the model, ${setAside} set aside as people${failed ? `, ${failed} failed` : ""}; ${waiting} waiting`
      : backlog
        ? `${backlog} new picture(s) wait until there are ${MIN_BATCH} or one is an hour old`
        : "no new pictures",
    failure ? `the model stopped: ${failure}` : "",
    v ? "" : "no version is acting, so nothing is set aside",
  ];
  return {
    ran: true,
    reason: parts.filter(Boolean).join("; "),
    pictures,
    failed,
    setAside,
    waiting,
    stopped,
    ...(failure && !pictures ? { cutShort: true } : {}),
  };
}

/** Runs the model on pictures it has not seen, resting between them, until the time is up. */
async function giveNumbers(
  run: string,
  startedAt: string,
  budgetMs: number,
  rest: (ms: number) => Promise<void>,
): Promise<{ run: FilterRun; failure: string | null }> {
  const repo = serverServices().peopleFilter;
  const store = mediaStore();
  const cpuPercent = filterCpuPercent();
  const start = performance.now();
  const elapsed = () => performance.now() - start;
  const times: number[] = [];
  let failed = 0;
  let loadMs = 0;
  let used = { cpuMs: 0, memory: 0 };
  /** Decoding is done here, in the server's own process, and counts against the same share. */
  let ownMs = 0;
  let failure: string | null = null;
  try {
    let model = await openVectorModel();
    loadMs = model.loadMs;
    /** What processes that ended before this one used. */
    let earlier = 0;
    const count = () => {
      const now = model.usage();
      used = { cpuMs: earlier + now.cpuMs, memory: Math.max(used.memory, now.memory) };
    };
    /** Rests until what was used is no more than its share of the time gone. */
    const restShare = async () => {
      count();
      let due = ((used.cpuMs + ownMs) * 100) / cpuPercent - elapsed();
      while (due > 0 && elapsed() < budgetMs) {
        const pause = Math.min(due, MAX_REST_MS, budgetMs - elapsed());
        await rest(pause);
        due -= pause;
      }
    };
    /** After a failure: whether the model still works, in a new process when the old one ended. */
    const stillWorks = async () => {
      if (!model.alive()) {
        count();
        const spent = used.cpuMs;
        model.close();
        model = await openVectorModel();
        earlier = spent;
      }
      await model.vectorOf(PLAIN);
    };
    try {
      await restShare();
      const tried = new Set<string>();
      while (elapsed() < budgetMs) {
        const next = (await repo.withoutVector(IMAGE_VECTOR_MODEL, ASK_AT_ONCE)).filter(
          (p) => !tried.has(p.id),
        );
        if (!next.length) break;
        for (const { id } of next) {
          if (elapsed() >= budgetMs) break;
          tried.add(id);
          const bytes = (await store.get(id, "thumb")) ?? (await store.get(id, "original"));
          const t = performance.now();
          const rgb = bytes ? await squareRgb(bytes, VECTOR_IMAGE_SIDE) : null;
          ownMs += performance.now() - t;
          const answer = rgb ? await model.vectorOf(rgb).catch((e: unknown) => e) : null;
          if (answer && !(answer instanceof Error)) {
            const { vector, ms } = answer as Awaited<ReturnType<typeof model.vectorOf>>;
            await repo.saveVector(id, IMAGE_VECTOR_MODEL, vector);
            times.push(ms);
          } else {
            // The file is gone or cannot be decoded, or the model fails on this picture alone. When it
            // fails on the plain square too this throws: the run ends and no picture is blamed.
            if (answer) await stillWorks();
            failed++;
            await repo.noteVectorFailure(id, IMAGE_VECTOR_MODEL);
          }
          await restShare();
        }
      }
    } finally {
      count();
      model.close();
    }
  } catch (e) {
    failure = e instanceof Error ? e.message : String(e);
  }
  const left = await repo.waiting(IMAGE_VECTOR_MODEL);
  const sorted = [...times].sort((a, b) => a - b);
  return {
    failure,
    run: {
      run,
      at: startedAt,
      pictures: times.length,
      failed,
      setAside: 0,
      waiting: left.open + left.known,
      loadMs,
      medianMs: at(sorted, 0.5),
      p95Ms: at(sorted, 0.95),
      cpuMs: used.cpuMs + ownMs,
      wallMs: elapsed(),
      memory: used.memory,
      cpuPercent,
    },
  };
}

/** What the Images page shows about the acting version's answers since it began to act. */
export async function fieldReport(v: FilterVersionWithWeights) {
  const record = fieldRecord(
    await serverServices().peopleFilter.answeredFor(v.version),
    v.version,
    v.stateAt,
  );
  return {
    ...record,
    bound: record.flagged ? wrongBound(record) : null,
    standing: standingOf(record),
  };
}
