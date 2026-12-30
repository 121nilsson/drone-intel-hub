import type { Drone, Extraction } from "@/entities/drone/types";
import { numeralKey, trailingNumeral } from "@/entities/drone/name-key";
import { counterpartIdsFor } from "@/entities/drone/relations";
import { otherMediumIn } from "@/entities/drone/verification-namesake";
import { canonicalIdOf, catalogueOf } from "@/shared/infra/catalog-view";
import { collisionKey } from "./pipeline-internal";
import type { PipelineDeps } from "./pipeline-types";

// The name gates live with the queue's standings (entities/drone/queue-standing.ts), so the page
// that says why a candidate waits and the sync that acts on it read one definition.
export {
  LEARNED_NEGATIVE_REPEATS,
  ORGANISATION,
  learnedNegativeKeys,
  notASystemName,
  retiredNameKeys,
  suppressedNameKeys,
} from "@/entities/drone/queue-standing";

/** Whether a person took a reading of this post back out of the entry it is matched to again. */
export const takenBackFrom = (
  d: Pick<PipelineDeps, "drones" | "candidates">,
  dispatchId: string | undefined,
  matchId: string,
): boolean =>
  !!dispatchId &&
  d.candidates
    .list()
    .some(
      (c) =>
        c.dispatchId === dispatchId &&
        c.refusedBy === "analyst" &&
        c.status !== "merged" &&
        canonicalIdOf(d.drones, c.refusedEntryId!) === canonicalIdOf(d.drones, matchId),
    );

/**
 * Why a report is not filed on the entry it is matched to before a model has said it is that entry:
 * the post calls the name a craft of another medium (`otherMediumIn`). Saildrone's vessel Spectre
 * had put its length, payloads and maker on Kronos Aerospace's jet drone. The reading keeps its
 * match and waits in the queue, where adjudication merges or releases it (auto-triage.ts). After a
 * wrong doubt the report is filed all the same, but its figures stay unconfirmed: the verifier reads
 * the post the same way. If no model is sure, it ages out like any unsettled match. The deals of the
 * post are routed before this and stay on the entry.
 */
export function otherMediumThan(
  d: Pick<PipelineDeps, "drones">,
  matchId: string | undefined,
  post: string,
): string | undefined {
  if (!matchId) return undefined;
  const id = canonicalIdOf(d.drones, matchId);
  const catalog = catalogueOf(d.drones);
  // The view, as the verifier reads it: a merged entry answers to its donors' names too.
  const entry = catalog.find((x) => x.id === id);
  const why = entry && otherMediumIn(entry, post, catalog);
  return why && `may not be ${entry.name}: ${why}`;
}

/** The entries a post links an entry to, less those it only shares a name with. */
export const counterpartsIn = (
  d: Pick<PipelineDeps, "drones">,
  e: Extraction,
  selfId: string,
  post: string,
): string[] =>
  counterpartIdsFor(e, catalogueOf(d.drones), selfId).filter((id) => !otherMediumThan(d, id, post));

/** True when any of the extraction's names is already a catalog name or alias. */
export function collidesWithCatalog(e: Extraction, catalog: Drone[]): boolean {
  const known = new Set<string>();
  for (const d of catalog) {
    if (d.name) known.add(collisionKey(d.name));
    if (d.cyrillic) known.add(collisionKey(d.cyrillic));
    for (const a of d.aliases) known.add(collisionKey(a));
  }
  // A trailing Roman numeral is its number: "Geran IV" is already the catalogue's "Geran-4". The
  // own names only, as in the Queue's standings (queue-standing.ts nameMatchOf).
  // Only where one of the two names ends in such a numeral: for every other name numeralKey is
  // phoneticKey, which folds more than collisionKey and would widen this check.
  const own = new Set<string>();
  const ownWithNumeral = new Set<string>();
  for (const d of catalog)
    for (const n of [d.name, d.cyrillic ?? ""]) {
      if (!n) continue;
      own.add(numeralKey(n));
      if (trailingNumeral(n)) ownWithNumeral.add(numeralKey(n));
    }
  const numeralMatch = (n: string) => {
    const key = numeralKey(n);
    return key.length >= 3 && (ownWithNumeral.has(key) || (!!trailingNumeral(n) && own.has(key)));
  };
  return [e.name ?? "", ...e.aliases].some(
    (n) => n.trim() && (known.has(collisionKey(n)) || numeralMatch(n)),
  );
}
