import {
  IMAGE_VECTOR_MODEL,
  mistakeOf,
  scoreOf,
  splitPictures,
  type FilterMistake,
} from "@/entities/media/people-filter";
import type { FilterMistakes } from "@/shared/contracts/image-library";
import type { FilterVersionWithWeights } from "@/shared/contracts/people-filter-repo";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * Which pictures the acting version of the people filter is wrong about, among all those whose answer
 * is known, for the Images page. Judged again by that version from the stored numbers: what an
 * earlier version said about a picture says nothing about the one in use. Nothing is written, and
 * nothing that learns or decides reads it.
 */

interface Said {
  /** The score above the version's threshold; over zero it calls the picture people. */
  margin: number;
  control: boolean;
}

/**
 * What one version says does not change, so it is worked out once per picture and version. The
 * answers it is held against do, and are read every time.
 */
interface Judged {
  version: number;
  said: ReadonlyMap<string, Said>;
}
let kept: Judged | undefined;
/** The judging under way, so that pages opened at the same time wait for one and not for one each. */
let underWay: { version: number; done: Promise<Judged> } | undefined;

const breathe = () => new Promise<void>((done) => setImmediate(done));

async function judgeAll(v: FilterVersionWithWeights): Promise<Judged> {
  const repo = serverServices().peopleFilter;
  const known = await repo.known(IMAGE_VECTOR_MODEL);
  // Which side a picture is on comes from the records alone, so what it shows is left out here.
  const { heldOut } = await splitPictures(
    known.map((k) => ({ ...k, people: false, hardware: false, byAnalyst: false })),
    await repo.records(),
    breathe,
  );
  const control = new Set(heldOut.map((p) => p.id));
  const said = new Map(
    known.map((k) => [
      k.id,
      {
        margin: scoreOf(v.classifier, k.vector) - v.classifier.threshold,
        control: control.has(k.id),
      },
    ]),
  );
  return { version: v.version, said };
}

function judge(v: FilterVersionWithWeights): Promise<Judged> {
  if (underWay?.version === v.version) return underWay.done;
  const mine = {
    version: v.version,
    done: judgeAll(v)
      .then((j) => (kept = j))
      .finally(() => {
        if (underWay === mine) underWay = undefined;
      }),
  };
  underWay = mine;
  return mine.done;
}

/**
 * `waits`: the caller shows the pictures themselves, so one answered since the last judging has to be
 * among them. Without it only the counts are shown, and they may be one page load behind.
 */
export async function filterMistakes(
  v: FilterVersionWithWeights,
  waits = true,
): Promise<{ said: ReadonlyMap<string, Said>; mistakes: FilterMistakes }> {
  const answers = await serverServices().peopleFilter.answers(IMAGE_VECTOR_MODEL);
  let judged = kept?.version === v.version ? kept : undefined;
  if (!judged || answers.some((a) => !judged!.said.has(a.id))) {
    const next = judge(v);
    if (!judged || waits) judged = await next;
    else
      next.catch((e: unknown) => console.warn("[images] the filter's mistakes were not read", e));
  }
  const { said } = judged;
  const found: Record<FilterMistake, { id: string; by: number }[]> = { missed: [], wrong: [] };
  for (const a of answers) {
    const s = said.get(a.id);
    const mistake = s && mistakeOf(a, s.margin > 0);
    if (mistake) found[mistake].push({ id: a.id, by: Math.abs(s.margin) });
  }
  const worstFirst = (which: FilterMistake) =>
    found[which].sort((a, b) => b.by - a.by).map((m) => m.id);
  return { said, mistakes: { missed: worstFirst("missed"), wrong: worstFirst("wrong") } };
}
