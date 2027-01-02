import { canonicalId, retiredInForce } from "@/entities/drone/identity-group";
import type { Drone } from "@/entities/drone/types";
import {
  EXTRA_VECTOR_MODEL,
  eyesName,
  eyesOf,
  joinVectors,
  type Eyes,
} from "@/entities/media/junk-filter";
import {
  isOtherKind,
  judgeKinds,
  KIND_LIMITS,
  KIND_STOP_RATE,
  kindBound,
  kindLessons,
  kindRecord,
  kindShares,
  givesWay,
  kindStanding,
  likeliest,
  namedIn,
  NEEDED_ANSWERS,
  saidOf,
  shareFor,
  taughtBy,
  trainKinds,
  underIds,
  type FiledPicture,
  type KindExample,
  type KnownPlace,
} from "@/entities/media/kind-check";
import {
  mayReplace,
  splitPictures,
  versionLine,
  VERSIONS_BACK,
  type FilterWords,
} from "@/entities/media/people-filter";
import { isEvidence, type KindCheck, type MediaAsset } from "@/entities/media/types";
import type { KindAnswer } from "@/shared/contracts/kind-check-repo";
import type { KindCheckReport } from "@/shared/contracts/kind-check-report";
import type {
  FilterVersion,
  FilterVersionWithWeights,
} from "@/shared/contracts/people-filter-repo";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { switchOn } from "@/shared/infra/autonomy/stored-switches.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { archivePictures } from "./archive-pictures.server";
import { currentEyes, giveExtraNumbers, goesBackTo } from "./extra-numbers.server";
import { imageFeaturesUrl } from "./image-features.server";
import { kindVersionInForce } from "./kind-in-force.server";
import { oneAtATime } from "./people-filter.server";
import { resting } from "./people-filter-training.server";

/**
 * media:kind: learns to tell drones, aircraft and missiles, ground systems and vessels apart in pictures,
 * and sets a picture aside on the pages of systems of another kind (entities/media/kind-check.ts).
 *
 * Why it may run unattended: a picture is only listed apart on that page, never deleted, and stays where
 * it was on every other; an analyst's thumb or mark, or a reader that names the system, outranks it at
 * once; a version acts only after `mayReplace` on pictures it has not learned from: those analysts took
 * off a page or kept there, and for its mistakes mostly those a reader named; it is stopped when later answers prove more than one in ten wrong, with room for the
 * reader's own mistakes; a run sets aside at most
 * `MAX_PER_RUN` pictures; each run that sets something aside, and each version, is one ledger event with
 * an undo.
 */

const BUDGET_MS = 4 * 60_000;
/** More known pictures than this share without numbers, and a training waits for them. */
const MAX_UNSEEN = 0.05;
/** Most pictures one run sets aside: a ledger row, and its undo, is for no more than these. */
export const MAX_PER_RUN = 500;
const WORDS: FilterWords = { found: "of another kind", called: "of another kind" };

export const KIND_ACTOR = "media:kind";
export const kindVersionTarget = (version: number) => `picture-kind:${version}`;

export interface KindCheckRun {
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
const skipped = (reason: string): KindCheckRun => ({
  ran: false,
  reason,
  seen: 0,
  setAside: 0,
  adopted: null,
  stopped: false,
});

interface RunOptions {
  now?: number;
  budgetMs?: number;
  rest?: (ms: number) => Promise<void>;
}

export const runKindCheck = (opts: RunOptions = {}): Promise<KindCheckRun> =>
  oneAtATime(() => checkRun(opts));

async function checkRun(opts: RunOptions): Promise<KindCheckRun> {
  if (!(await switchOn("picture_kind"))) return skipped("the kind check is off");
  if (!serverServices().backend.capabilities.sql) return skipped("no database configured");
  const at = new Date(opts.now ?? Date.now()).toISOString();
  const extra = await giveExtraNumbers(opts.budgetMs ?? BUDGET_MS, { task: KIND_ACTOR, at });
  const pictures = await filedPictures();
  const stopped = await brake(pictures);
  const trained = await trainIfDue(pictures, opts.rest);
  const v = await kindVersionInForce();
  const setAside = v ? await answer(v, pictures, `kind:${at}`, new Date().toISOString()) : 0;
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

/** `stored` is its answer as the database has it, under the ids of that day. */
type Filed = MediaAsset & FiledPicture & { stored: KindCheck | undefined };

/** Every stored picture with the entries its posts are filed under, as readers see those entries. */
async function filedPictures(): Promise<Filed[]> {
  const { backend, media } = serverServices();
  const rows = (await (await backend.documents()).load("drones")) ?? [];
  const byId = new Map(rows.map((r) => [r.doc.id, r.doc as Drone]));
  const shown = (id: string): Drone | undefined => {
    const d = byId.get(canonicalId(id, byId));
    return d && !retiredInForce(d) ? d : undefined;
  };
  const { posts, records } = await archivePictures(media);
  const filed = new Map<string, Map<string, Drone>>();
  for (const p of posts) {
    const entries = (p.droneIds ?? []).flatMap((id) => shown(id) ?? []);
    for (const m of p.media ?? []) {
      if (!isEvidence(m)) continue;
      const on = filed.get(m.asset!) ?? new Map<string, Drone>();
      for (const d of entries) on.set(d.id, d);
      filed.set(m.asset!, on);
    }
  }
  return [...filed].flatMap(([id, on]) => {
    const a = records.get(id);
    if (!a || a.removed) return [];
    const named = namedIn(a);
    const idOf = (entry: string) => shown(entry)?.id ?? entry;
    return [{ ...underIds(a, idOf), filed: on, named: named && idOf(named), stored: a.kindCheck }];
  });
}

/** When the versions the record counts were trained, which is how an answer names its version. */
const trainedIn = (versions: readonly FilterVersion[]) =>
  new Set(versionLine(versions).map((v) => v.createdAt));

/** Stops the acting version when later answers prove it over its budget. */
async function brake(pictures: readonly Filed[]): Promise<boolean> {
  const repo = serverServices().kindCheck;
  const v = await repo.acting();
  if (!v) return false;
  const record = kindRecord(pictures, trainedIn(await repo.versions(VERSIONS_BACK)));
  if (kindStanding(record) !== "over budget") return false;
  const reason = `${record.wrong} of ${record.flagged} pictures taken off a page, which a reader or an analyst has spoken of since the version was trained, belong there; proven over ${KIND_STOP_RATE * 100} %, which is the budget and the reader's own mistakes. Nothing is set aside until a better version is trained.`;
  if (!(await repo.retire(v.version, "stopped", reason))) return false;
  await recordAutonomyEvent({
    action: "picture_kind_version_withdrawn",
    actor: KIND_ACTOR,
    actorKind: "heuristic",
    targetCollection: "media",
    targetId: kindVersionTarget(v.version),
    category: "picture_kind",
    before: { version: v.version },
    after: { version: null, record },
    reason,
    reversible: false,
  });
  return true;
}

/** The analysts' thumbs on pages this picture is on. */
const thumbs = (p: Filed) =>
  [...p.filed].flatMap(([id, entry]) => {
    const t = p.verdicts?.[id];
    return t ? [{ entry, belongs: t.verdict === "fits", at: t.at }] : [];
  });

/** When somebody last said something about it that the check learns from or is graded on. */
const saidAt = (p: Filed) =>
  [p.reading?.at ?? "", p.mark?.at ?? "", ...thumbs(p).map((t) => t.at)].sort().at(-1)!;

/** Trains a version when enough answers have come in, or when there is another set of image models. */
async function trainIfDue(
  pictures: readonly Filed[],
  rest = (ms: number) =>
    new Promise<void>((r) => (ms >= 1 ? setTimeout(r, ms) : setImmediate(() => r()))),
): Promise<{ adopted: number | null; reason: string }> {
  const { kindCheck: repo, peopleFilter } = serverServices();
  const none = (reason: string) => ({ adopted: null, reason });
  const eyes = currentEyes();
  const [last] = await repo.versions(1);
  const judged = pictures.filter((p) => thumbs(p).length);
  const taught = pictures.flatMap((p) => {
    const kind = taughtBy(p);
    return kind ? [{ ...p, kind }] : [];
  });
  const fresh = [...judged, ...taught].filter((p) => saidAt(p) > (last?.createdAt ?? "")).length;
  // Another set of image models is no way around a stop: after one, new answers are needed.
  const out = (await repo.acting()) ? null : await repo.lastOut();
  if (last && fresh < NEEDED_ANSWERS && (last.model === eyesName(eyes) || out)) return none("");

  const breathe = resting(rest);
  const { train, heldOut, photoOf } = await splitPictures(
    taught,
    await peopleFilter.records(),
    breathe,
  );
  // A copy of a photograph an analyst has judged on a page would teach the answer it is graded on.
  const graded = new Set(judged.map((p) => photoOf.get(p.id) ?? p.id));
  const lessons = kindLessons(
    train
      .filter((p) => !graded.has(photoOf.get(p.id)!))
      .map((p) => ({ ...p, entry: p.named ? p.filed.get(p.named) : undefined, vector: NO_VECTOR })),
  );
  const control = heldOut.filter((p) => p.named && !graded.has(photoOf.get(p.id)!));
  const wanted = [...new Set([...lessons, ...control, ...judged].map((p) => p.id))];
  const vectors = await repo.vectors(wanted, eyes);
  const unseen = wanted.length - vectors.size;
  if (unseen > wanted.length * MAX_UNSEEN)
    return none(`a training waits for the numbers of ${unseen} of ${wanted.length} picture(s)`);

  const classifier = await trainKinds(
    lessons.flatMap((e): KindExample[] => {
      const parts = vectors.get(e.id);
      return parts ? [{ ...e, vector: joinVectors(parts) }] : [];
    }),
    photoOf,
    breathe,
  );
  if ("refused" in classifier) return none(classifier.refused);

  /** The known places as these models see them. */
  const places = (through: Eyes): KnownPlace[] =>
    [
      ...judged.flatMap((p) => thumbs(p).map((t) => ({ p, ...t, byAnalyst: true }))),
      ...control.map((p) => ({
        p,
        entry: p.filed.get(p.named!)!,
        belongs: true,
        byAnalyst: false,
      })),
    ].flatMap(({ p, entry, belongs, byAnalyst }) => {
      const parts = vectors.get(p.id);
      return parts
        ? [
            {
              vector: joinVectors(through.map((e) => parts[eyes.indexOf(e)]!)),
              entry,
              belongs,
              reading: p.reading?.kind,
              byAnalyst,
            },
          ]
        : [];
    });
  // Read again: training takes time, and the owner may have changed the acting version meanwhile.
  const acting = await repo.acting();
  const before = acting ?? (await repo.lastOut());
  const itsEyes = before && eyesOf(before.model);
  // A version that looks through a model there are no numbers of any more cannot judge a new picture.
  const rival =
    before && itsEyes?.every((e) => eyes.includes(e))
      ? { result: judgeKinds(before.classifier, places(itsEyes)), stopped: !acting }
      : null;
  const result = judgeKinds(classifier, places(eyes));
  const gate = mayReplace(result, rival, WORDS, KIND_LIMITS);
  const reason =
    before && !rival
      ? `${gate.reason.replace("; no version was acting", "")}; version ${before.version} looked through an image model that is not set any more, so they could not be compared`
      : gate.reason;
  const without = lessons.filter((e) => e.kind === "none").length;
  const learned = { people: without, others: lessons.length - without, byAnalyst: 0 };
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
    action: "picture_kind_version_adopted",
    actor: KIND_ACTOR,
    actorKind: "heuristic",
    targetCollection: "media",
    targetId: kindVersionTarget(version),
    category: "picture_kind",
    before: { version: acting?.version ?? null },
    after: { version, model: eyesName(eyes), learned, heldOut: result },
    reason: `Version ${version} acts from now on. On ${result.people + result.others} pictures whose place is known and that it has not learned from, it ${reason}.`,
    reversible: true,
  });
  if (!event) {
    await repo.retire(version, "taken_back", "the ledger did not take the row", acting?.version);
    await repo.forget(version);
    throw new Error("the ledger did not take the row; the earlier version acts on");
  }
  return { adopted: version, reason: `version ${version} acts from now on: ${reason}` };
}
/** Until its numbers are read: which pictures are needed is decided first. */
const NO_VECTOR = new Float32Array();

/**
 * Has the version answer for every picture on every page it is on. The ledger row comes first: a
 * picture set aside without one could not be brought back from there. Where the check gives way, the
 * answer is kept and not acted on: it is what the check is counted on (`kindRecord`). One the owner
 * brought back stays back. `withdrawn` is the version the owner has just taken out of use: what only
 * that one said is not held against this one.
 * Pictures above `MAX_PER_RUN`, the least sure, wait for the next run.
 */
async function answer(
  v: FilterVersionWithWeights,
  pictures: readonly Filed[],
  run: string,
  at: string,
  withdrawn?: FilterVersion,
): Promise<number> {
  const follows = withdrawn?.version ?? v.replaces;
  const repo = serverServices().kindCheck;
  const unanswered = pictures.filter((p) => p.filed.size && p.kindCheck?.version !== v.version);
  const vectors = await repo.vectors(
    unanswered.map((p) => p.id),
    eyesOf(v.model)!,
  );
  const { threshold, weights } = v.classifier;
  const judged = pictures.flatMap((p) => {
    const had = p.kindCheck;
    const parts = vectors.get(p.id);
    const shares =
      had?.version === v.version
        ? had.shares
        : parts && kindShares(weights, joinVectors(parts)).map((x) => Number(x.toFixed(4)));
    if (!shares) return [];
    const kept: KindCheck["not"] = {};
    const fresh: string[] = [];
    let least = 1;
    const as = likeliest(shares);
    for (const [id, s] of Object.entries(had?.not ?? {}))
      if (s.released || (givesWay(p, id, s.as, p.named) && s.since !== withdrawn?.createdAt))
        kept[id] = s;
    for (const [id, entry] of p.filed) {
      if (kept[id] || !isOtherKind(shares, entry, threshold)) continue;
      if (givesWay(p, id, as, p.named)) {
        // Somebody spoke first. What the version had not learned from is counted all the same.
        if ((saidOf(p, id, as, p.named)?.at ?? "") > v.createdAt)
          kept[id] = { at, run: null, as, since: v.createdAt };
        continue;
      }
      // What the version before it had set aside keeps the name of that run.
      const goesOn = had?.version === v.version || had?.version === follows;
      const before = goesOn ? had?.not[id] : undefined;
      if (before?.run) kept[id] = before.as === as ? before : { ...before, as };
      else {
        fresh.push(id);
        least = Math.min(least, shareFor(shares, entry));
      }
    }
    return [{ id: p.id, had: p.stored, shares, as, kept, fresh, least }];
  });
  const newly = judged
    .filter((j) => j.fresh.length)
    .sort((a, b) => a.least - b.least)
    .slice(0, MAX_PER_RUN);
  const now = new Set(newly.map((j) => j.id));
  const waiting = judged.filter((j) => j.fresh.length).length - newly.length;
  if ((await repo.acting())?.version !== v.version) return 0;
  if (newly.length) {
    const event = await recordAutonomyEvent({
      action: "picture_kind_set_aside",
      actor: `${KIND_ACTOR} · version ${v.version}`,
      actorKind: "heuristic",
      targetCollection: "media",
      targetId: run,
      category: "picture_kind",
      before: { setAside: false },
      after: {
        setAside: true,
        version: v.version,
        pictures: Object.fromEntries(newly.map((j) => [j.id, j.fresh])),
      },
      reason: `${newly.length} picture(s) show another kind of thing than a system whose post carried them. They are listed apart on that system's page; none is deleted.${waiting ? ` ${waiting} more wait for the next run.` : ""}`,
      reversible: true,
    });
    if (!event) throw new Error("the ledger did not take the row; no picture was set aside");
  }
  const answers = judged.flatMap(({ id, had, shares, as, kept, fresh }): KindAnswer[] => {
    const not = { ...kept };
    if (now.has(id)) for (const entry of fresh) not[entry] = { at, run, as, since: v.createdAt };
    const same =
      had?.version === v.version &&
      Object.keys(had.not).length === Object.keys(not).length &&
      Object.keys(not).every((entry) => had.not[entry] === not[entry]);
    return same ? [] : [{ id, before: had, kindCheck: { version: v.version, shares, not } }];
  });
  await repo.setAnswers(answers);
  return newly.length;
}

/** The owner brings back what one run set aside; the check leaves those pages alone from then on. */
export async function takeBackKindRun(
  run: string,
): Promise<{ withdrawn: boolean; reason: string }> {
  const n = await serverServices().kindCheck.release(run, new Date().toISOString());
  if (!n) return { withdrawn: false, reason: "its pictures have been brought back already" };
  await recordAutonomyEvent({
    action: "picture_kind_released",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "media",
    targetId: run,
    category: "picture_kind",
    before: { setAside: true },
    after: { setAside: false, pictures: n },
    reason: `${n} picture(s) brought back; the kind check does not set them aside on those pages again`,
  });
  return { withdrawn: true, reason: "" };
}

/** The owner takes the acting version out of use: the one it replaced acts again, or none. */
export async function takeBackKindVersion(
  version: number,
): Promise<{ withdrawn: boolean; reason: string }> {
  const repo = serverServices().kindCheck;
  const v = await repo.version(version);
  const previous = v && (await goesBackTo(repo, v));
  const reason = previous
    ? `an analyst went back to version ${previous}`
    : "an analyst took it out of use; no earlier version is there to act";
  if (!(await repo.retire(version, "taken_back", reason, previous ?? undefined)))
    return { withdrawn: false, reason: "that version is not the one acting" };
  await recordAutonomyEvent({
    action: "picture_kind_version_withdrawn",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "media",
    targetId: kindVersionTarget(version),
    category: "picture_kind",
    before: { version },
    after: { version: previous },
    reason,
  });
  const now = new Date().toISOString();
  const acts = previous ? await kindVersionInForce() : null;
  if (acts) await answer(acts, await filedPictures(), `kind:${now}`, now, v!);
  return { withdrawn: true, reason: "" };
}

/**
 * What the Operations page shows of it. It reads the answers under the ids they are stored with: those
 * on an entry merged since the last run count again after the next.
 */
export async function kindCheckReport(): Promise<KindCheckReport> {
  const { kindCheck: repo, peopleFilter } = serverServices();
  const [[last], stored, inForce] = await Promise.all([
    repo.versions(1),
    repo.acting(),
    kindVersionInForce(),
  ]);
  const [waiting, took, versions] = await Promise.all([
    imageFeaturesUrl() ? peopleFilter.waiting(EXTRA_VECTOR_MODEL) : null,
    stored ? repo.setAside() : [],
    repo.versions(VERSIONS_BACK),
  ]);
  const current = stored && (({ classifier: _weights, ...rest }) => rest)(stored);
  const record = stored ? kindRecord(took, trainedIn(versions)) : null;
  const pages = took.flatMap((a) =>
    a.kindCheck?.version === inForce?.version
      ? [
          Object.entries(a.kindCheck?.not ?? {}).flatMap(([id, s]) =>
            s.released || !s.run || givesWay(a, id, s.as) ? [] : [id],
          ),
        ]
      : [],
  );
  return {
    acting: !!inForce,
    current,
    last: last ?? null,
    setAside: {
      pictures: pages.filter((on) => on.length).length,
      systems: new Set(pages.flat()).size,
    },
    field: record && {
      ...record,
      bound: record.flagged ? kindBound(record) : null,
      standing: kindStanding(record),
    },
    service: waiting && { waiting: waiting.open + waiting.known },
  };
}
