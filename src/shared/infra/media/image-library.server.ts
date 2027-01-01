import { IMAGE_VECTOR_MODEL, screenedOut } from "@/entities/media/people-filter";
import { setAsideAsJunk } from "@/entities/media/junk-filter";
import type { PictureLink } from "@/entities/media/system-picture";
import { isAssetId, type ImageMarkValue } from "@/entities/media/types";
import {
  IMAGE_PAGE,
  type ImageMarkResult,
  type ImagePage,
  type ImageQuery,
  type PeopleFilterReport,
} from "@/shared/contracts/image-library";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { filterCpuPercent, vectorModelProblem } from "./image-vectors.server";
import { filterMistakes } from "./filter-mistakes.server";
import { junkVersionInForce } from "./junk-in-force.server";
import { copiesOf } from "./photo-copies.server";
import { fieldReport, screensInForce, versionInForce } from "./people-filter.server";
import { answersSince, goesBackTo, NEEDED_ANSWERS } from "./people-filter-training.server";

/** What the Images page reads and changes. */

/** Versions and runs listed: enough to see how both have moved. */
const VERSIONS_SHOWN = 12;
const RUNS_SHOWN = 96;

export async function imagePage(query: ImageQuery): Promise<ImagePage> {
  const v = await versionInForce();
  const judged = v && (await filterMistakes(v, query.view === "missed" || query.view === "wrong"));
  const page = await serverServices().media.library(
    query,
    IMAGE_PAGE,
    v && { version: v.version, threshold: v.classifier.threshold },
    judged?.mistakes,
    (await junkVersionInForce())?.version ?? null,
  );
  const assets = await screensInForce(page.images.map((i) => i.asset));
  return {
    ...page,
    filterVersion: v?.version ?? null,
    images: page.images.map((i, k) => {
      const said = judged?.said.get(i.asset.id);
      return {
        ...i,
        asset: assets[k]!,
        ...(said ? { filter: { people: said.margin > 0, control: said.control } } : {}),
      };
    }),
  };
}

const MARK_WORDS: Record<ImageMarkValue, string> = {
  system: "shows a system, whatever a model takes it for",
  hide: "is of people, and hides it on every system's page",
  irrelevant: "is not relevant, and hides it on every system's page",
};

/**
 * An analyst's mark on the picture itself, for every page it is on, or null to take it back. It is
 * given to every stored copy of the photograph, so a second size of it does not stay behind.
 */
export async function markImage(
  id: string,
  value: ImageMarkValue | null,
): Promise<ImageMarkResult> {
  if (!isAssetId(id)) return { ok: false, reason: "not an asset id" };
  const { media, peopleFilter } = serverServices();
  const stored = await media.get(id);
  if (!stored) return { ok: false, reason: "no such image" };
  const [existing = stored] = await screensInForce([stored]);
  if (existing.removed) return { ok: false, reason: "the image was removed" };
  if ((existing.mark?.value ?? null) === value)
    return { ok: true, mark: existing.mark ?? null, ids: [id] };
  const ids = [...new Set([id, ...(await copiesOf(existing))])];
  const mark = value ? { value, at: new Date().toISOString() } : null;
  await peopleFilter.setMark(ids, mark);
  await recordAutonomyEvent({
    action: "image_mark_set",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "media",
    targetId: id,
    category: "image_placement",
    verdict: value ?? "cleared",
    before: {
      mark: existing.mark?.value ?? null,
      kind: existing.reading?.kind ?? null,
      setAsideBy: screenedOut(existing)
        ? `people filter version ${existing.screen!.version}`
        : setAsideAsJunk(existing)
          ? `junk filter version ${existing.junk!.version}`
          : null,
    },
    after: { mark: value, pictures: ids },
    reason: value
      ? `an analyst says this picture ${MARK_WORDS[value]}`
      : "an analyst took back the mark; the models place the picture again",
    reversible: true,
  });
  return { ok: true, mark, ids };
}

/** The pictures an analyst says show a system, one row per system, for the cards. */
export async function linkedPictures(): Promise<PictureLink[]> {
  const found = await serverServices().media.linked();
  return found.flatMap(({ asset, droneIds, post }) =>
    droneIds.map((droneId) => ({
      droneId,
      asset: asset.id,
      width: asset.width,
      height: asset.height,
      sourceName: post?.sourceName ?? "",
    })),
  );
}

export async function peopleFilterReport(): Promise<PeopleFilterReport> {
  const { peopleFilter: repo, media } = serverServices();
  const [stored, versions, runs, waiting, answers] = await Promise.all([
    repo.acting(),
    repo.versions(VERSIONS_SHOWN),
    repo.runs(RUNS_SHOWN),
    repo.waiting(IMAGE_VECTOR_MODEL),
    repo.answers(IMAGE_VECTOR_MODEL),
  ]);
  const on = autonomySwitchEnabled("people_filter");
  const inForce = await versionInForce();
  const page = await media.library(
    { view: "set_aside", offset: 0 },
    1,
    inForce && { version: inForce.version, threshold: inForce.classifier.threshold },
  );
  const problem = vectorModelProblem();
  const reason = !on
    ? "the people_filter switch is off"
    : !stored
      ? versions.length
        ? "no version is acting"
        : "it has not run yet"
      : inForce
        ? undefined
        : `version ${stored.version} was made for another image model`;
  const current = stored && (({ classifier: _weights, ...rest }) => rest)(stored);
  return {
    acting: !!inForce,
    ...(reason ? { reason } : {}),
    current,
    field: stored ? await fieldReport(stored) : null,
    setAside: page.total,
    broughtBack: await repo.broughtBack(),
    goesBackTo: stored && (await goesBackTo(stored)),
    versions,
    runs,
    waiting: { open: waiting.open, known: waiting.known },
    ...(problem ? { modelMissing: problem } : {}),
    model: IMAGE_VECTOR_MODEL,
    cpuPercent: filterCpuPercent(),
    newAnswers: {
      since: versions[0] ? answersSince(answers, versions[0].createdAt).all : 0,
      needed: NEEDED_ANSWERS,
    },
  };
}
