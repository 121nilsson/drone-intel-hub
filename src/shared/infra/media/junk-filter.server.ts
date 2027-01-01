import {
  BASE_EYES,
  BOTH_EYES,
  EXTRA_VECTOR_MODEL,
  eyesName,
  eyesOf,
  isOpenToJunk,
  joinVectors,
  JUNK_STOP_RATE,
  junkBound,
  junkLabel,
  junkRecord,
  junkStanding,
  MAX_SET_ASIDE,
  NEEDED_MARKS,
  setAsideAsJunk,
  withJunkInForce,
  type Eyes,
} from "@/entities/media/junk-filter";
import {
  judge,
  mayReplace,
  scoreOf,
  splitPictures,
  trainClassifier,
  type FilterWords,
  type LabelledPicture,
} from "@/entities/media/people-filter";
import { encodePng } from "./image-kit.server";
import type { JunkScreen } from "@/entities/media/types";
import type { JunkRow } from "@/shared/contracts/junk-filter-repo";
import type { JunkFilterReport } from "@/shared/contracts/junk-filter-report";
import type {
  FilterVersion,
  FilterVersionWithWeights,
} from "@/shared/contracts/people-filter-repo";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { switchOn } from "@/shared/infra/autonomy/stored-switches.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { imageFeatures, imageFeaturesUrl } from "./image-features.server";
import { junkVersionInForce } from "./junk-in-force.server";
import { oneAtATime } from "./people-filter.server";
import { resting } from "./people-filter-training.server";
import { mediaStore } from "./select.server";

/**
 * media:junk: learns from analysts' marks which pictures are of no use here, and sets such pictures
 * aside on the systems' pages (entities/media/junk-filter.ts).
 *
 * Why it may run unattended: a picture is only listed apart and read after the others, never deleted; an analyst's mark or a reading that shows a system outranks the filter at once; a
 * version acts only after `mayReplace` on marked pictures it has not learned from, and is stopped when
 * the reader proves more of what the filter set aside wrong than its budget and its own mistakes allow; a run sets aside at most
 * `MAX_SET_ASIDE`; each run that sets something
 * aside, and each version, is one ledger event with an undo.
 */

const BUDGET_MS = 4 * 60_000;
const ASK_AT_ONCE = 50;
/** More answered pictures than this share without numbers, and a training waits for them. */
const MAX_UNSEEN = 0.05;
/** A plain square, tried on the service after a failure: does it still answer? */
const PLAIN = () => encodePng(new Uint8Array(64 * 64 * 4).fill(128), 64, 64);
const WORDS: FilterWords = { found: "of no use", called: "junk" };

export const JUNK_ACTOR = "media:junk";
export const junkVersionTarget = (version: number) => `junk-filter:${version}`;

export interface JunkFilterRun {
  ran: boolean;
  reason: string;
  /** Pictures given a second model's numbers, set aside and the version taken into use, if any. */
  seen: number;
  setAside: number;
  adopted: number | null;
  stopped: boolean;
  /** The image service is set and did not answer. */
  cutShort?: boolean;
}
const skipped = (reason: string): JunkFilterRun => ({
  ran: false,
  reason,
  seen: 0,
  setAside: 0,
  adopted: null,
  stopped: false,
});

/** The image models there are numbers of from now on. */
const currentEyes = (): Eyes => (imageFeaturesUrl() ? BOTH_EYES : BASE_EYES);

interface RunOptions {
  now?: number;
  budgetMs?: number;
  rest?: (ms: number) => Promise<void>;
}

export const runJunkFilter = (opts: RunOptions = {}): Promise<JunkFilterRun> =>
  oneAtATime(() => filterRun(opts));

async function filterRun(opts: RunOptions): Promise<JunkFilterRun> {
  if (!(await switchOn("junk_filter"))) return skipped("the junk filter is off");
  if (!serverServices().backend.capabilities.sql) return skipped("no database configured");
  const at = new Date(opts.now ?? Date.now()).toISOString();
  const stopped = await brake();
  const extra = await giveExtraNumbers(opts.budgetMs ?? BUDGET_MS);
  const trained = await trainIfDue(opts.rest);
  const v = await junkVersionInForce();
  const setAside = v ? await answerOpen(v, `junk:${at}`, new Date().toISOString()) : 0;
  const parts = [
    stopped ? "the acting version was stopped for its mistakes" : "",
    extra.seen ? `${extra.seen} picture(s) seen by the second image model` : "",
    extra.failure ? `the image service stopped: ${extra.failure}` : "",
    trained.reason,
    v ? `${setAside} picture(s) set aside` : "no version is acting, so nothing is set aside",
  ];
  return {
    ran: true,
    reason: parts.filter(Boolean).join("; "),
    seen: extra.seen,
    setAside,
    adopted: trained.adopted,
    stopped,
    ...(extra.failure && !extra.seen ? { cutShort: true } : {}),
  };
}

/** The service's numbers for a picture, or null when it is this picture it cannot do. */
async function numbersOf(bytes: Uint8Array): Promise<Float32Array | null> {
  try {
    return await imageFeatures(bytes);
  } catch (e) {
    // One picture the service fails on must not stand in the way of every one behind it.
    const works = await imageFeatures(PLAIN()).catch(() => null);
    if (works) return null;
    throw e;
  }
}

/** Asks the image service about pictures it has not seen, one at a time, until the time is up. */
async function giveExtraNumbers(
  budgetMs: number,
): Promise<{ seen: number; failure: string | null }> {
  const store = mediaStore();
  if (!imageFeaturesUrl() || !store.available) return { seen: 0, failure: null };
  const repo = serverServices().peopleFilter;
  const start = performance.now();
  const inTime = () => performance.now() - start < budgetMs;
  const tried = new Set<string>();
  let seen = 0;
  try {
    while (inTime()) {
      const next = (await repo.withoutVector(EXTRA_VECTOR_MODEL, ASK_AT_ONCE)).filter(
        (p) => !tried.has(p.id),
      );
      if (!next.length) break;
      for (const { id } of next) {
        if (!inTime()) break;
        tried.add(id);
        const bytes = (await store.get(id, "original")) ?? (await store.get(id, "thumb"));
        const vector = bytes ? await numbersOf(bytes) : null;
        if (vector) {
          await repo.saveVector(id, EXTRA_VECTOR_MODEL, vector);
          seen++;
        } else await repo.noteVectorFailure(id, EXTRA_VECTOR_MODEL);
      }
    }
    return { seen, failure: null };
  } catch (e) {
    return { seen, failure: e instanceof Error ? e.message : String(e) };
  }
}

/** How the filter has done since it was last stopped or taken back. */
async function recordNow() {
  const repo = serverServices().junkFilter;
  const [took, out] = await Promise.all([repo.setAside(), repo.lastOut()]);
  return junkRecord(took, out?.stateAt);
}

/** Stops the acting version when the reader's answers prove it over its budget. */
async function brake(): Promise<boolean> {
  const repo = serverServices().junkFilter;
  const v = await repo.acting();
  if (!v) return false;
  const record = await recordNow();
  if (junkStanding(record) !== "over budget") return false;
  const reason = `${record.wrong} of ${record.flagged} set-aside pictures that have been read since, of the one in five that are counted, show a system or a part of one; proven over ${JUNK_STOP_RATE * 100} %, which is the budget and the reader's own mistakes. Nothing is set aside until a better version is trained.`;
  if (!(await repo.retire(v.version, "stopped", reason))) return false;
  await recordAutonomyEvent({
    action: "junk_filter_version_withdrawn",
    actor: JUNK_ACTOR,
    actorKind: "heuristic",
    targetCollection: "media",
    targetId: junkVersionTarget(v.version),
    category: "junk_filter",
    before: { version: v.version },
    after: { version: null, record },
    reason,
    reversible: false,
  });
  return true;
}

/** The pictures whose answer is known, as `eyes` see them; `of` is what their rows hold. */
const labelled = (rows: readonly JunkRow[], eyes: Eyes, of: Eyes): LabelledPicture[] =>
  rows.flatMap((r) => {
    const junk = junkLabel(r);
    if (junk === undefined) return [];
    return [
      {
        id: r.id,
        phash: r.phash,
        storedAt: r.storedAt,
        people: junk,
        hardware: !junk,
        byAnalyst: true,
        vector: joinVectors(eyes.map((e) => r.vectors[of.indexOf(e)]!)),
      },
    ];
  });

/** Trains a version when enough marks have come in, or when there is another set of image models. */
async function trainIfDue(
  rest = (ms: number) =>
    new Promise<void>((r) => (ms >= 1 ? setTimeout(r, ms) : setImmediate(() => r()))),
): Promise<{ adopted: number | null; reason: string }> {
  const { junkFilter: repo, peopleFilter } = serverServices();
  const none = (reason: string) => ({ adopted: null, reason });
  const eyes = currentEyes();
  const [last] = await repo.versions(1);
  const answers = await repo.answers(eyes, last?.createdAt ?? "");
  // Another set of image models is no way around a stop: after one, new marks are needed.
  const out = (await repo.acting()) ? null : await repo.lastOut();
  const due = !last || answers.fresh >= NEEDED_MARKS || (last.model !== eyesName(eyes) && !out);
  if (!due) return none("");
  if (answers.unseen > answers.all * MAX_UNSEEN)
    return none(
      `a training waits for the numbers of ${answers.unseen} of ${answers.all} marked picture(s)`,
    );

  const breathe = resting(rest);
  const rows = await repo.said(eyes);
  const { train, heldOut, photoOf } = await splitPictures(
    labelled(rows, eyes, eyes),
    await peopleFilter.records(),
    breathe,
  );
  const classifier = await trainClassifier(train, photoOf, breathe, WORDS);
  if ("refused" in classifier) return none(classifier.refused);

  // Read again: training takes time, and the owner may have changed the acting version meanwhile.
  const acting = await repo.acting();
  const before = acting ?? (await repo.lastOut());
  const itsEyes = before && eyesOf(before.model);
  // A version that looks through a model there are no numbers of any more is no rival: it cannot
  // judge a new picture.
  const held = new Set(heldOut.map((p) => p.id));
  const rival =
    before && itsEyes?.every((e) => eyes.includes(e))
      ? {
          result: judge(
            before.classifier,
            labelled(
              rows.filter((r) => held.has(r.id)),
              itsEyes,
              eyes,
            ),
          ),
          stopped: !acting,
        }
      : null;
  const result = judge(classifier, heldOut);
  const gate = mayReplace(result, rival, WORDS);
  const reason =
    before && !rival
      ? `${gate.reason.replace("; no version was acting", "")}; version ${before.version} looked through an image model that is not set any more, so they could not be compared`
      : gate.reason;
  const junk = train.filter((p) => p.people).length;
  const learned = { people: junk, others: train.length - junk, byAnalyst: train.length };
  const version = await repo.addVersion({
    model: eyesName(eyes),
    classifier,
    learned,
    heldOut: result,
    reason,
    state: gate.ok ? "acting" : "refused",
  });
  if (!gate.ok) return none(`version ${version} was trained and not taken into use: ${reason}`);
  const event = await recordAutonomyEvent({
    action: "junk_filter_version_adopted",
    actor: JUNK_ACTOR,
    actorKind: "heuristic",
    targetCollection: "media",
    targetId: junkVersionTarget(version),
    category: "junk_filter",
    before: { version: acting?.version ?? null },
    after: { version, model: eyesName(eyes), learned, heldOut: result },
    reason: `Version ${version} acts from now on. On ${heldOut.length} marked pictures it has not learned from it ${reason}.`,
    reversible: true,
  });
  if (!event) {
    await repo.retire(version, "taken_back", "the ledger did not take the row", acting?.version);
    await repo.forget(version);
    throw new Error("the ledger did not take the row; the earlier version acts on");
  }
  return { adopted: version, reason: `version ${version} acts from now on: ${reason}` };
}

/**
 * Has the version answer for the pictures it may judge (`isOpenToJunk`) and has not answered for
 * yet; those above `MAX_SET_ASIDE`, the least sure, wait for the next run. The ledger row comes first: a picture set aside without one could not be brought back from
 * there. A picture the version before it had set aside keeps the name of that run, and one the owner
 * brought back stays back.
 */
async function answerOpen(
  v: FilterVersionWithWeights,
  run: string,
  at: string,
  follows: number | null = v.replaces,
): Promise<number> {
  const repo = serverServices().junkFilter;
  const rows = await repo.open(eyesOf(v.model)!, v.version);
  const judged = rows.filter(isOpenToJunk).map((r) => {
    const score = scoreOf(v.classifier, joinVectors(r.vectors));
    const junk = score > v.classifier.threshold;
    const before = r.junk;
    const already = !!before?.junk && before.version === follows;
    const answer: JunkScreen = {
      version: v.version,
      score: Number(score.toFixed(4)),
      junk,
      at: already ? before!.at : at,
      run: already ? before!.run : run,
      ...(before?.released ? { released: before.released } : {}),
    };
    return { id: r.id, junk: answer, newly: junk && !already && !before?.released };
  });
  const over = judged
    .filter((a) => a.newly)
    .sort((a, b) => b.junk.score - a.junk.score)
    .slice(MAX_SET_ASIDE);
  const wait = new Set(over.map((a) => a.id));
  const now = judged.filter((a) => !wait.has(a.id));
  const newly = now.filter((a) => a.newly).map((a) => a.id);
  if ((await repo.acting())?.version !== v.version) return 0;
  if (newly.length) {
    const event = await recordAutonomyEvent({
      action: "junk_filter_set_aside",
      actor: `${JUNK_ACTOR} · version ${v.version}`,
      actorKind: "heuristic",
      targetCollection: "media",
      targetId: run,
      category: "junk_filter",
      before: { setAside: false },
      after: { setAside: true, version: v.version, pictures: newly },
      reason: `${newly.length} of ${judged.length} picture(s) no analyst has marked look like those analysts hide. They are listed apart on the systems' pages; none is deleted.${over.length ? ` ${over.length} more wait for the next run.` : ""}`,
      reversible: true,
    });
    if (!event) throw new Error("the ledger did not take the row; no picture was set aside");
  }
  await repo.setAnswers(now.map(({ id, junk }) => ({ id, junk })));
  return newly.length;
}

/** The owner brings back what one run set aside; the filter leaves those pictures alone from then on. */
export async function takeBackJunkRun(
  run: string,
): Promise<{ withdrawn: boolean; reason: string }> {
  const n = await serverServices().junkFilter.release(run, new Date().toISOString());
  if (!n) return { withdrawn: false, reason: "its pictures have been brought back already" };
  await recordAutonomyEvent({
    action: "junk_filter_released",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "media",
    targetId: run,
    category: "junk_filter",
    before: { setAside: true },
    after: { setAside: false, pictures: n },
    reason: `${n} picture(s) brought back; the junk filter does not set them aside again`,
  });
  return { withdrawn: true, reason: "" };
}

/** The version that acts when this one is taken out of use, if the one it replaced still can. */
async function goesBackTo(v: FilterVersion): Promise<number | null> {
  if (v.replaces === null) return null;
  const before = await serverServices().junkFilter.version(v.replaces);
  const eyes = currentEyes();
  return before?.state === "replaced" && eyesOf(before.model)?.every((e) => eyes.includes(e))
    ? before.version
    : null;
}

/** The owner takes the acting version out of use: the one it replaced acts again, or none. */
export async function takeBackJunkVersion(
  version: number,
): Promise<{ withdrawn: boolean; reason: string }> {
  const repo = serverServices().junkFilter;
  const v = await repo.version(version);
  const previous = v && (await goesBackTo(v));
  const reason = previous
    ? `an analyst went back to version ${previous}`
    : "an analyst took it out of use; no earlier version is there to act";
  if (!(await repo.retire(version, "taken_back", reason, previous ?? undefined)))
    return { withdrawn: false, reason: "that version is not the one acting" };
  await recordAutonomyEvent({
    action: "junk_filter_version_withdrawn",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "media",
    targetId: junkVersionTarget(version),
    category: "junk_filter",
    before: { version },
    after: { version: previous },
    reason,
  });
  const now = new Date().toISOString();
  const acts = previous ? await junkVersionInForce() : null;
  if (acts) await answerOpen(acts, `junk:${now}`, now, version);
  return { withdrawn: true, reason: "" };
}

/** What the Operations page shows of it. */
export async function junkFilterReport(): Promise<JunkFilterReport> {
  const { junkFilter: repo, peopleFilter } = serverServices();
  const [[last], stored, inForce] = await Promise.all([
    repo.versions(1),
    repo.acting(),
    junkVersionInForce(),
  ]);
  const eyes = currentEyes();
  const [answers, waiting, took, record] = await Promise.all([
    repo.answers(eyes, last?.createdAt ?? ""),
    imageFeaturesUrl() ? peopleFilter.waiting(EXTRA_VECTOR_MODEL) : null,
    inForce ? repo.setAside() : [],
    stored ? recordNow() : null,
  ]);
  const current = stored && (({ classifier: _weights, ...rest }) => rest)(stored);
  return {
    acting: !!inForce,
    current,
    last: last ?? null,
    setAside: took.filter((a) => setAsideAsJunk(withJunkInForce(a, inForce?.version ?? null)))
      .length,
    field: record && {
      ...record,
      bound: record.flagged ? junkBound(record) : null,
      standing: junkStanding(record),
    },
    marks: { all: answers.all, fresh: answers.fresh, needed: NEEDED_MARKS },
    service: waiting && { waiting: waiting.open + waiting.known },
  };
}
