import {
  IMAGE_VECTOR_MODEL,
  isAnalystsAnswer,
  judge,
  mayReplace,
  peopleLabel,
  showsHardware,
  splitPictures,
  trainClassifier,
  type LabelledPicture,
} from "@/entities/media/people-filter";
import type { FilterVersion, VectorRow } from "@/shared/contracts/people-filter-repo";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { filterCpuPercent } from "./image-vectors.server";
import {
  answerOpenPictures,
  oneAtATime,
  versionInForce,
  versionTarget,
} from "./people-filter.server";

/**
 * media:people-train: fits a new version of the people filter on what the image reader and the
 * analysts have said since the last one, and lets it act only when `mayReplace` finds it good
 * enough beside the acting version on the held-out pictures, which no version is fitted on.
 *
 * Why it may run unattended: the comparison is on known answers neither version has learned from, the
 * answers come from others than the filter, a refused version changes nothing, and an adopted one is a
 * ledger event whose undo puts the previous version back.
 */

/** New answers that start a training. */
export const NEEDED_ANSWERS = 50;
/** An analyst's own thumb is rarer and worth more, so fewer of them are enough. */
export const NEEDED_THUMBS = 10;

export interface FilterTrainingReport {
  ran: boolean;
  reason: string;
  adopted: boolean;
}
const skipped = (reason: string): FilterTrainingReport => ({ ran: false, reason, adopted: false });

const labelled = (rows: readonly VectorRow[]): LabelledPicture[] =>
  rows.flatMap((r) => {
    const people = peopleLabel(r);
    if (people === undefined) return [];
    return [
      {
        id: r.id,
        phash: r.phash,
        storedAt: r.storedAt,
        people,
        hardware: !people && showsHardware(r),
        byAnalyst: isAnalystsAnswer(r),
        vector: r.vector,
      },
    ];
  });

/** Answers given after `since`, and how many of them are an analyst's. "Not relevant" is no answer. */
export function answersSince(
  rows: readonly Pick<VectorRow, "reading" | "mark" | "verdicts">[],
  since: string,
): { all: number; thumbs: number } {
  let all = 0;
  let thumbs = 0;
  for (const r of rows) {
    if (peopleLabel(r) === undefined) continue;
    const thumb =
      (r.mark && r.mark.value !== "irrelevant" && r.mark.at > since) ||
      Object.values(r.verdicts ?? {}).some((v) => v.verdict === "fits" && v.at > since);
    if (thumb) thumbs++;
    if (thumb || (r.reading?.at ?? "") > since) all++;
  }
  return { all, thumbs };
}

/** Lets the server answer between two steps, and rests so the share of a core holds here too. */
export function resting(rest: (ms: number) => Promise<void>): () => Promise<void> {
  const idle = 100 / filterCpuPercent() - 1;
  let resumed = performance.now();
  return async () => {
    const worked = performance.now() - resumed;
    await rest(worked * idle);
    resumed = performance.now();
  };
}

interface TrainingOptions {
  rest?: (ms: number) => Promise<void>;
}

export const runPeopleFilterTraining = (
  opts: TrainingOptions = {},
): Promise<FilterTrainingReport> => oneAtATime(() => trainingRun(opts));

async function trainingRun(opts: TrainingOptions): Promise<FilterTrainingReport> {
  if (!autonomySwitchEnabled("people_filter")) return skipped("the people filter is off");
  const services = serverServices();
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const repo = services.peopleFilter;
  const [last] = await repo.versions(1);
  if (!last) return skipped("the filter has not run yet");
  const answers = await repo.answers(IMAGE_VECTOR_MODEL);
  const fresh = answersSince(answers, last.createdAt);
  const { known: withoutNumbers } = await repo.waiting(IMAGE_VECTOR_MODEL);
  if (withoutNumbers > answers.length * 0.05)
    return skipped(`${withoutNumbers} answered picture(s) still wait for the image model`);
  if (fresh.all < NEEDED_ANSWERS && fresh.thumbs < NEEDED_THUMBS)
    return skipped(
      `${fresh.all} new answer(s) since version ${last.version}, ${fresh.thumbs} by an analyst; ${NEEDED_ANSWERS} or ${NEEDED_THUMBS} start a training`,
    );

  const rest =
    opts.rest ??
    ((ms: number) => new Promise<void>((r) => (ms >= 1 ? setTimeout(r, ms) : setImmediate(r))));
  const breathe = resting(rest);
  const { train, heldOut, photoOf } = await splitPictures(
    labelled(await repo.known(IMAGE_VECTOR_MODEL)),
    await repo.records(),
    breathe,
  );
  const classifier = await trainClassifier(train, photoOf, breathe);
  if ("refused" in classifier) return skipped(classifier.refused);

  // Read again: training takes minutes, and the owner may have changed the acting version meanwhile.
  const acting = await repo.acting();
  const rivalVersion = acting ?? (await repo.lastOut());
  const rival =
    rivalVersion?.model === IMAGE_VECTOR_MODEL
      ? { result: judge(rivalVersion.classifier, heldOut), stopped: !acting }
      : null;
  const result = judge(classifier, heldOut);
  const gate = mayReplace(result, rival);
  const learned = {
    people: train.filter((p) => p.people).length,
    others: train.filter((p) => !p.people).length,
    byAnalyst: train.filter((p) => p.byAnalyst).length,
  };
  const version = await repo.addVersion({
    model: IMAGE_VECTOR_MODEL,
    classifier,
    learned,
    heldOut: result,
    reason: gate.reason,
    state: gate.ok ? "acting" : "refused",
  });
  if (!gate.ok)
    return {
      ran: true,
      adopted: false,
      reason: `version ${version} was trained and not taken into use: ${gate.reason}`,
    };
  const event = await recordAutonomyEvent({
    action: "people_filter_version_adopted",
    actor: "media:people-train",
    actorKind: "heuristic",
    targetCollection: "media",
    targetId: versionTarget(version),
    category: "people_filter",
    before: { version: acting?.version ?? null },
    after: { version, learned, heldOut: result },
    reason: `Version ${version} acts from now on. On ${heldOut.length} pictures neither has learned from it ${gate.reason}.`,
    reversible: true,
  });
  if (!event) {
    await repo.retire(version, "taken_back", "the ledger did not take the row", acting?.version);
    await repo.forget(version);
    throw new Error("the ledger did not take the row; the earlier version acts on");
  }
  await answerNow();
  return {
    ran: true,
    adopted: true,
    reason: `version ${version} acts from now on: ${gate.reason}`,
  };
}

/** The version that acts when this one is taken out of use: the one it replaced, if that still can. */
export async function goesBackTo(v: FilterVersion): Promise<number | null> {
  if (v.replaces === null) return null;
  const before = await serverServices().peopleFilter.version(v.replaces);
  return before?.state === "replaced" && before.model === v.model ? before.version : null;
}

/** The numbers are there already, so every open picture is judged at once by the version now acting. */
async function answerNow(follows?: number): Promise<void> {
  const now = new Date().toISOString();
  const v = await versionInForce();
  if (v) await answerOpenPictures(v, `people:${now}`, now, follows);
}

/** The owner takes a version out of use: the one it replaced acts again, or none. */
export async function takeBackVersion(
  version: number,
): Promise<{ withdrawn: boolean; reason: string }> {
  const repo = serverServices().peopleFilter;
  const v = await repo.version(version);
  const previous = v && (await goesBackTo(v));
  const reason = previous
    ? `an analyst went back to version ${previous}`
    : "an analyst took it out of use; no earlier version is there to act";
  if (!(await repo.retire(version, "taken_back", reason, previous ?? undefined)))
    return { withdrawn: false, reason: "that version is not the one acting" };
  await recordAutonomyEvent({
    action: "people_filter_version_withdrawn",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "media",
    targetId: versionTarget(version),
    category: "people_filter",
    before: { version },
    after: { version: previous },
    reason,
  });
  if (previous) await answerNow(version);
  return { withdrawn: true, reason: "" };
}

/** The owner puts a version that was stopped, replaced or taken out of use to work again. */
export async function reinstateVersion(
  version: number,
): Promise<{ withdrawn: boolean; reason: string }> {
  const repo = serverServices().peopleFilter;
  const before = await repo.acting();
  const v = await repo.version(version);
  if (v?.model !== IMAGE_VECTOR_MODEL)
    return { withdrawn: false, reason: "that version belongs to another image model" };
  const reason = "an analyst put it back in use";
  if (!(await repo.reinstate(version, reason)))
    return { withdrawn: false, reason: "only a version that has acted before can be put back" };
  await recordAutonomyEvent({
    action: "people_filter_version_adopted",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "media",
    targetId: versionTarget(version),
    category: "people_filter",
    before: { version: before?.version ?? null },
    after: { version, heldOut: v.heldOut },
    reason: `Version ${version} acts again: ${reason}.`,
    reversible: true,
  });
  await answerNow();
  return { withdrawn: true, reason: "" };
}
