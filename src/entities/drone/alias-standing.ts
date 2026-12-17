import {
  aliasFold,
  descriptionOf,
  isFamilyAlias,
  isGenericAlias,
  nameTokenKeys,
  pluralIdentities,
} from "./alias-policy";
import { identityFoldSet } from "./alias-claims";
import { catalogNames } from "./catalog-names";
import { MIN_EQUIVALENCE_SOURCES } from "./alias-support";
import { AGE_OUT_MS, LONG_AGE_OUT_MS } from "./queue-standing";
import type { AliasClaim, Drone } from "./types";

/**
 * Why a candidate alias is still waiting, and what resolves it. The alias queue's rules live here
 * once: the identity loop acts on the standings this module returns and the dossier shows them, so
 * what the page says and what the loop does cannot drift apart. The pattern is the Queue's
 * (queue-standing.ts).
 *
 * A standing is a fact about one claim and the catalogue. It is never a verdict on the alias, and
 * nothing here approves anything: approval stays with the evidence gate (alias-support.ts). A claim
 * set aside stays a candidate (a candidate resolves nothing), carries `setAside` and is never an
 * analyst's rejection: no trust count reads it.
 */

export type AliasStandingKind =
  "descriptive" | "other_system" | "contested" | "awaiting_second_source";

/** The closed list, in the order the breakdown shows it. */
export const ALIAS_STANDINGS: readonly AliasStandingKind[] = [
  "descriptive",
  "other_system",
  "contested",
  "awaiting_second_source",
];

export const ALIAS_STANDING_LABELS: Record<AliasStandingKind, string> = {
  descriptive: "A description, not a name",
  other_system: "Another system's name",
  contested: "Tied to another system too",
  awaiting_second_source: "Waiting for a second source",
};

export interface AliasStanding {
  standing: AliasStandingKind;
  label: string;
  /** The short clause the set-aside carries as its reason. */
  reason: string;
  /** One sentence: what resolves it, and when it is set aside. */
  resolves: string;
  /** When the loop sets it aside, if it will. */
  ageOut?: { due: number };
}

/** The catalogue read once: the names a description can be made of, and who answers to a fold. */
export interface AliasNameIndex {
  /** Folded name tokens joined by a space, to the name as written (`descriptionOf`). */
  names: Map<string, string>;
  /** Fold of every name and verified alias, to the entries that answer to it. */
  owners: Map<string, { id: string; name: string }[]>;
  /** Entry id (and merged-away id) to the entry the catalogue shows. */
  entryOf: Map<string, { id: string; name: string }>;
}

/** `view` is the catalogue as readers see it (merge groups as one entry). Built once per run or render. */
export function aliasNameIndex(view: readonly Drone[]): AliasNameIndex {
  const names = new Map<string, string>();
  const owners = new Map<string, { id: string; name: string }[]>();
  const entryOf = new Map<string, { id: string; name: string }>();
  for (const d of view) {
    const entry = { id: d.id, name: d.name };
    for (const id of d.viewOf ?? [d.id]) entryOf.set(id, entry);
    entryOf.set(d.id, entry);
    for (const fold of identityFoldSet(d)) {
      const list = owners.get(fold) ?? [];
      list.push(entry);
      owners.set(fold, list);
    }
    for (const n of catalogNames(d)) {
      const key = nameTokenKeys(n).join(" ");
      if (key.replace(/ /g, "").length >= 4 && !isGenericAlias(n) && !names.has(key))
        names.set(key, n);
    }
  }
  return { names, owners, entryOf };
}

export interface AliasStandingContext {
  now: number;
  /** The `alias_drain` switch. Off, nothing falls due; the standings still say what resolves each. */
  drain?: boolean | undefined;
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** "on 2026-12-20", or "on the next run" once the date has passed. */
function when(due: number, now: number): string {
  return due <= now ? "on the next run" : `on ${day(due)}`;
}

/** An unreviewed candidate: nothing has ruled on it and the claim is not verified. */
export const isAliasCandidate = (c: AliasClaim): boolean => c.status === "candidate" && !c.review;

/** Set aside by the system and not returned since. */
export const isSetAside = (c: AliasClaim): boolean => !!c.setAside && !c.setAside.returnedAt;

/**
 * The age clock of a claim: when it arrived, when it came back from being set aside, or when the
 * system returned a stored alias to candidate (it is a candidate from then, not from long ago).
 */
export function aliasClock(c: AliasClaim): number {
  const first = Date.parse(c.firstSeen);
  let clock = Number.isFinite(first) ? first : 0;
  for (const later of [c.setAside?.returnedAt, c.demotedAuto?.at]) {
    const t = later ? Date.parse(later) : NaN;
    if (Number.isFinite(t) && t > clock) clock = t;
  }
  return clock;
}

/** The other entries a name belongs to, by the live catalogue and by what intake recorded. */
function otherOwners(claim: AliasClaim, entry: Drone, index: AliasNameIndex): string[] {
  const fold = aliasFold(claim.alias);
  const own = new Set<string>();
  const others = new Map<string, string>();
  for (const key of fold ? [fold, ...pluralIdentities(fold)] : [])
    for (const o of index.owners.get(key) ?? []) {
      if (o.id === entry.id) own.add(o.id);
      else others.set(o.id, o.name);
    }
  if (own.size) return [];
  for (const id of claim.conflictWithDroneIds ?? []) {
    const o = index.entryOf.get(id);
    if (o && o.id !== entry.id) others.set(o.id, o.name);
  }
  return [...others.values()];
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The standing of one candidate claim of `entry` (a catalogue entry as readers see it). */
export function aliasStanding(
  claim: AliasClaim,
  entry: Drone,
  index: AliasNameIndex,
  ctx: AliasStandingContext,
): AliasStanding | undefined {
  if (!isAliasCandidate(claim)) return undefined;
  const drain = ctx.drain ?? true;
  const clock = aliasClock(claim);
  // A claim the system itself withdrew has its own way back (reapply.ts); it is shown, never aged out.
  const ages = drain && !claim.auto?.revokedAt;
  const build = (
    standing: AliasStandingKind,
    reason: string,
    period: number,
    tail: string,
  ): AliasStanding => {
    const due = clock + period;
    return {
      standing,
      label: ALIAS_STANDING_LABELS[standing],
      reason,
      resolves: `${cap(reason)}. ${
        ages
          ? `It is set aside ${when(due, ctx.now)}${tail}`
          : "No rule sets it aside; an analyst decides."
      }`,
      ...(ages ? { ageOut: { due } } : {}),
    };
  };

  const others = otherOwners(claim, entry, index);
  if (others.length)
    return build(
      "other_system",
      `it is the name of ${others.slice(0, 3).join(", ")}${others.length > 3 ? " and others" : ""}`,
      AGE_OUT_MS,
      ", and an analyst can still file it under that system or approve it here.",
    );

  const description = isGenericAlias(claim.alias)
    ? "a class phrase, not one system's name"
    : isFamilyAlias(claim.alias, [entry.name, entry.cyrillic])
      ? "a family name, not this system's"
      : (() => {
          const d = descriptionOf(claim.alias, index.names);
          return d ? `a description of ${d.name} (${d.qualifiers.join(" ")}), not a name` : "";
        })();
  if (description)
    return build(
      "descriptive",
      description,
      AGE_OUT_MS,
      " and comes back if a later report ties it to this system; an analyst can approve it at any time.",
    );

  const support = claim.autoSupport;
  if (support && support.rivalSources > 0)
    return build(
      "contested",
      `${support.rivalSources} source(s) tie it to another system as well`,
      LONG_AGE_OUT_MS,
      " and comes back if a later report ties it to this system alone.",
    );

  const have = support?.equivalenceSources;
  return build(
    "awaiting_second_source",
    have === undefined
      ? `fewer than ${MIN_EQUIVALENCE_SOURCES} independent sources tie it to this system`
      : `${have} of ${MIN_EQUIVALENCE_SOURCES} independent sources tie it to this system`,
    LONG_AGE_OUT_MS,
    "; a second independent outlet that ties it to this system approves it.",
  );
}

/** The standing of every candidate claim of `entry`, by claim id. */
export function aliasStandings(
  entry: Drone,
  index: AliasNameIndex,
  ctx: AliasStandingContext,
): Map<string, AliasStanding> {
  const out = new Map<string, AliasStanding>();
  for (const c of entry.aliasClaims ?? []) {
    const s = aliasStanding(c, entry, index, ctx);
    if (s) out.set(c.id, s);
  }
  return out;
}

/** What the claim is set aside for, when it falls due now: undefined when nothing is due. */
export function dueNow(
  claim: AliasClaim,
  standing: AliasStanding | undefined,
  now: number,
): AliasStanding | undefined {
  if (!standing?.ageOut || isSetAside(claim) || claim.review) return undefined;
  if (now < standing.ageOut.due) return undefined;
  // An age-based standing needs the loop to have read the archive at least once.
  if (
    (standing.standing === "contested" || standing.standing === "awaiting_second_source") &&
    !claim.autoSupport
  )
    return undefined;
  return standing;
}

/** The claim as the loop sets it aside, or undefined when it is not due. */
export function setAsideMarker(
  claim: AliasClaim,
  standing: AliasStanding | undefined,
  now: number,
): NonNullable<AliasClaim["setAside"]> | undefined {
  const due = dueNow(claim, standing, now);
  if (!due) return undefined;
  return {
    at: new Date(now).toISOString(),
    standing: due.standing,
    reason: due.reason,
    equivalenceSources: claim.autoSupport?.equivalenceSources ?? 0,
  };
}

/**
 * Whether a set-aside claim comes back on its own: the name-shape reason (description, another
 * system's name) no longer holds, or a later report brings more independent sources than it had
 * when it was set aside.
 */
export function returnReason(
  claim: AliasClaim,
  standing: AliasStanding | undefined,
  support?: { equivalenceSources: number },
): "standing" | "support" | undefined {
  const marker = claim.setAside;
  if (!marker || marker.returnedAt || claim.review) return undefined;
  const nameShape = marker.standing === "descriptive" || marker.standing === "other_system";
  if (nameShape && standing && standing.standing !== marker.standing) return "standing";
  if (!nameShape && support && support.equivalenceSources > marker.equivalenceSources)
    return "support";
  return undefined;
}

/** What the dossier counts: waiting for a rule or an analyst, and set aside by the system. */
export function aliasQueueCounts(claims: readonly AliasClaim[]): {
  waiting: number;
  setAside: number;
} {
  let waiting = 0;
  let setAside = 0;
  for (const c of claims) {
    if (!isAliasCandidate(c)) continue;
    if (isSetAside(c)) setAside++;
    else waiting++;
  }
  return { waiting, setAside };
}
