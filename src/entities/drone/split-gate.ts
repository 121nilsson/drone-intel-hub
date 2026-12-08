import { aliasReplayTargets } from "./claim-lineage";
import { aliasFold, isFamilyAlias, isGenericAlias } from "./alias-policy";
import { catalogNames } from "./catalog-names";
import { canonicalId } from "./identity-group";
import { systemSlug } from "./name-key";
import { carriedHistory, reapplyCheck, withdrawal } from "./reapply";
import { autoApproveRelation, autoRevokeRelation, variantClaim } from "./relation-auto";
import { relationGate, type RelationSupport } from "./relation-support";
import type { AliasClaim, Drone, SplitAutoDecision } from "./types";
import { distinctiveWords, variantEntry } from "./variant-split";

/**
 * Whether one entry covers two systems, and the split that separates them, decided without an
 * analyst (docs/self-healing-identity-plan.md, section 5). Pure: the reports are read by the
 * caller and passed in as `RelationSupport`.
 *
 * The case: an entry answers to a name form N (one of its aliases) that the reports describe as a
 * variant of it ("the PAC-3 MSE, an upgraded version of the PAC-3"), and figures have been filed
 * under the entry through N. The split makes N its own entry, a variant of the parent, and hands
 * the posts filed through N back for reading, so their figures file under the new entry.
 *
 * What it never does: write an analyst verdict. The analyst's split moves each claim with a
 * review stamped `analyst`; this one only takes the alias off the parent, records what it took on
 * the new entry's marker, and lets the reading pipeline re-file. A withdrawal redirects the new
 * entry into the parent (nothing is deleted) and puts the alias back where it was.
 */

export const SPLIT_AUTO_CATEGORY = "split:auto";

export interface SplitCandidate {
  parent: Drone;
  claim: AliasClaim;
  /** Figures filed under the parent through this alias: what the split would re-file. */
  filed: number;
  /** An earlier automatic split of this name off this parent, withdrawn or ruled on. */
  past?: Drone;
}

const fold = (s: string) => aliasFold(s);

/** The automatic split of `name` off `parentId`, in any state, if one was made. */
export function pastSplit(
  stored: readonly Drone[],
  parentId: string,
  name: string,
): Drone | undefined {
  const f = fold(name);
  return stored.find((d) => d.splitAuto?.from === parentId && fold(d.splitAuto.name) === f);
}

/**
 * The aliases worth reading the reports for: verified by the catalogue and not ruled on by an
 * analyst (a confirmed alias is the analyst saying it is this system), not an alias the alias loop
 * applied (that loop found the name equivalent, so the loops would disagree), claimed by no other
 * entry, distinctive (words the entry's own name lacks, not generic, not a family name), and with
 * figures filed through it, so a split would re-file something. An entry that is a merge group of
 * other systems is left out: its aliases may sit on any member.
 */
export function splitCandidates(stored: readonly Drone[]): SplitCandidate[] {
  const byId = new Map(stored.map((d) => [d.id, d]));
  const foreignDonors = new Set<string>();
  for (const d of stored) {
    if (!d.mergedInto) continue;
    const head = canonicalId(d.id, byId);
    // A split this loop withdrew is a redirect into its parent, not a merged system.
    if (d.splitAuto?.from === head) continue;
    foreignDonors.add(head);
  }
  const answersTo = new Map<string, Set<string>>();
  for (const d of stored)
    for (const n of catalogNames(d)) {
      const f = fold(n);
      if (f) (answersTo.get(f) ?? answersTo.set(f, new Set()).get(f)!).add(d.id);
    }

  const out: SplitCandidate[] = [];
  for (const parent of stored) {
    if (parent.mergedInto || foreignDonors.has(parent.id)) continue;
    for (const claim of parent.aliasClaims ?? []) {
      if (claim.review || claim.status !== "verified") continue;
      if (claim.auto && !claim.auto.revokedAt) continue;
      if (claim.conflictWithDroneIds?.length) continue;
      if (isGenericAlias(claim.alias) || isFamilyAlias(claim.alias, [parent.name, parent.cyrillic]))
        continue;
      if (!distinctiveWords(claim.alias, parent.name).length) continue;
      const past = pastSplit(stored, parent.id, claim.alias);
      if (past?.splitReview) continue;
      const holders = answersTo.get(fold(claim.alias)) ?? new Set();
      if ([...holders].some((id) => id !== parent.id && id !== past?.id)) continue;
      const filed = aliasReplayTargets(stored, parent.id, [claim.alias]).claimIds.length;
      if (!filed) continue;
      out.push({ parent, claim, filed, ...(past ? { past } : {}) });
    }
  }
  return out.sort((a, b) => b.filed - a.filed);
}

/**
 * The entry as the reports would describe N: only its name, so relationSupport reads the
 * sentences about N and nothing else.
 */
export function splitProbe(parent: Drone, name: string): Drone {
  return { ...variantEntry(parent, name, "split-probe", [], parent.createdAt), aliases: [] };
}

/** The parent without the name form, which is how relationSupport should see it. */
export function withoutName(parent: Drone, name: string): Drone {
  return takeName(parent, name).parent;
}

export interface SplitDecision {
  pass: boolean;
  reasons: string[];
  blocks: string[];
}

export function splitGate(
  candidate: Pick<SplitCandidate, "parent" | "claim" | "past">,
  support: RelationSupport,
  now: number,
): SplitDecision {
  const reasons: string[] = [];
  const blocks: string[] = [];
  const gate = relationGate(support);
  if (gate.pass)
    reasons.push(
      `${support.sources} independent sources state "${candidate.claim.alias}" is a variant of ${candidate.parent.name}, none contradict it`,
    );
  else blocks.push(...gate.reasons);
  const past = candidate.past?.splitAuto;
  if (candidate.past?.splitReview) blocks.push("an analyst merged this split back");
  else if (past?.revokedAt) {
    const again = reapplyCheck(past, {
      evidence: support.sources,
      stoodOn: past.sources,
      at: now,
    });
    if (!again.ok) blocks.push(`an earlier split of this name was ${again.reason}`);
  } else if (past) blocks.push("this name is already split off");
  return { pass: reasons.length > 0 && blocks.length === 0, reasons, blocks };
}

/** A stable id for the entry split off, so a retry finds the same one. */
export function splitChildId(name: string, taken: ReadonlySet<string>): string {
  const base = `${systemSlug(name) || "variant"}-split`;
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

/** The parent without the name form, and exactly what was taken from where. */
function takeName(parent: Drone, name: string): { parent: Drone; took: SplitAutoDecision["took"] } {
  const f = fold(name);
  const claims = parent.aliasClaims ?? [];
  const index = claims.findIndex((c) => fold(c.alias) === f);
  const aliases = parent.aliases
    .map((value, i) => ({ index: i, value }))
    .filter((a) => fold(a.value) === f);
  const gone = new Set(aliases.map((a) => a.index));
  return {
    parent: {
      ...parent,
      aliases: parent.aliases.filter((_, i) => !gone.has(i)),
      ...(parent.aliasClaims ? { aliasClaims: claims.filter((_, i) => i !== index) } : {}),
    },
    took: {
      ...(index >= 0 ? { claim: { index, value: claims[index]! } } : {}),
      aliases,
    },
  };
}

/** Put back what a split took, at the places it was taken from, unless it is there already. */
export function restoreName(parent: Drone, took: SplitAutoDecision["took"]): Drone {
  const aliases = [...parent.aliases];
  for (const a of [...took.aliases].sort((x, y) => x.index - y.index))
    if (!aliases.includes(a.value)) aliases.splice(Math.min(a.index, aliases.length), 0, a.value);
  let aliasClaims = parent.aliasClaims;
  const claim = took.claim;
  if (claim && !(aliasClaims ?? []).some((c) => c.id === claim.value.id)) {
    aliasClaims = [...(aliasClaims ?? [])];
    aliasClaims.splice(Math.min(claim.index, aliasClaims.length), 0, claim.value);
  }
  return { ...parent, aliases, ...(aliasClaims ? { aliasClaims } : {}) };
}

export interface SplitDocs {
  parent: Drone;
  child: Drone;
  marker: SplitAutoDecision;
}

/**
 * The two documents a split writes: the parent without the name form, and the entry split off,
 * a variant of the parent resting on `support`. `existing` is an earlier split of the same name
 * that was withdrawn: it is reused, so its history and its id carry over.
 */
export function splitDocs(args: {
  parent: Drone;
  name: string;
  childId: string;
  existing?: Drone;
  support: RelationSupport;
  reasons: string[];
  catalog: readonly Drone[];
  at: string;
}): SplitDocs | undefined {
  const { parent, name, support, at } = args;
  const taken = takeName(parent, name);
  const marker: SplitAutoDecision = {
    at,
    from: parent.id,
    name,
    took: taken.took,
    reasons: args.reasons,
    sources: support.sources,
    conflictSources: support.conflictSources,
    quotes: support.quotes,
    ...carriedHistory(args.existing?.splitAuto, support.sources),
  };
  const base: Drone = args.existing
    ? (() => {
        const { mergedInto, mergedAt, mergedBy, mergeReason, ...rest } = args.existing;
        void [mergedInto, mergedAt, mergedBy, mergeReason];
        return { ...rest, name, updatedAt: at };
      })()
    : {
        ...variantEntry(parent, name, args.childId, [], at),
        evolution: [
          {
            date: at,
            kind: "other",
            description: `Split from ${parent.name} by the system: ${args.reasons.join("; ")}`,
            source: "identity:splits",
          },
        ],
      };
  const related = autoApproveRelation(
    { ...base, splitAuto: marker },
    taken.parent,
    args.catalog,
    {
      at,
      reports: support.reports,
      sources: support.sources,
      conflictSources: support.conflictSources,
      quotes: support.quotes,
    },
    at,
  );
  if (!related) return undefined;
  return { parent: { ...taken.parent, updatedAt: at }, child: related, marker };
}

/**
 * Take an automatic split back: the entry split off is redirected into the parent (nothing is
 * deleted, and what was filed under it since shows under the parent), its relation is withdrawn,
 * and the parent answers to the name again. Undefined when there is nothing of the system's to
 * take back: never withdrawn, an analyst ruled, or it is no longer a split of this parent.
 */
export function unsplitDocs(
  child: Drone,
  parent: Drone,
  reason: string,
  at: string,
  /** The independent sources counted now, when the caller has read them. */
  evidenceNow?: number,
): { child: Drone; parent: Drone } | undefined {
  const marker = child.splitAuto;
  if (!marker || marker.revokedAt || child.splitReview || marker.from !== parent.id) return;
  if (child.mergedInto) return;
  const relation = variantClaim(child, parent.id);
  const withdrawn =
    relation?.auto && !relation.auto.revokedAt && !relation.review
      ? (autoRevokeRelation(child, relation.id, reason, at, evidenceNow) ?? child)
      : child;
  return {
    child: {
      ...withdrawn,
      mergedInto: parent.id,
      mergedAt: at,
      mergedBy: "auto",
      mergeReason: `split withdrawn: ${reason}`.slice(0, 300),
      splitAuto: {
        ...marker,
        ...withdrawal(marker, marker.sources, at, evidenceNow),
        revokedReason: reason.slice(0, 300),
      },
      updatedAt: at,
    },
    parent: { ...restoreName(parent, marker.took), updatedAt: at },
  };
}

/**
 * An analyst merged an automatic split back into its parent: that is the analyst's undo. The
 * marker records it, the relation the split wrote is withdrawn (a variant link inside one merge
 * group is a contradiction), and the name is never split off that parent again.
 */
export function analystUndidSplit(child: Drone, stored: readonly Drone[]): boolean {
  const marker = child.splitAuto;
  if (!marker || marker.revokedAt || child.splitReview) return false;
  if (child.mergedBy !== "analyst" || !child.mergedInto) return false;
  const byId = new Map(stored.map((d) => [d.id, d]));
  return canonicalId(child.id, byId) === canonicalId(marker.from, byId);
}

export function settleAnalystUndo(child: Drone, at: string): Drone {
  const marker = child.splitAuto!;
  const relation = variantClaim(child, marker.from);
  const withdrawn =
    relation?.auto && !relation.auto.revokedAt && !relation.review
      ? (autoRevokeRelation(child, relation.id, "an analyst merged the split back", at) ?? child)
      : child;
  return {
    ...withdrawn,
    splitAuto: {
      ...marker,
      ...withdrawal(marker, marker.sources, at),
      revokedReason: "an analyst merged it back",
    },
    splitReview: { verdict: "rejected", at, by: "analyst" },
    updatedAt: at,
  };
}
