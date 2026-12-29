import { countryCode, countryCodes } from "@/entities/normalization/country";
import type { TaxonomyTerm } from "@/entities/normalization/taxonomy";
import { canonicalUnitForSemantic, semanticKeyFor } from "@/entities/normalization/semantic";
import { isDealFigure, isFinancialSpec } from "@/entities/procurement/routing";
import { attributeSemantic, regroup, sameAttribute } from "./spec-engine";
import { canonicalUnitFor } from "@/entities/normalization/units";
import { activityFromStoredSpec, isActivitySpec, withActivity } from "./activity";
import type { Drone, OriginAuto, SpecAttribute, SpecClaim } from "./types";
import { cue } from "@/shared/lexicons";
import { hasPoisonedBrief, withoutBrief } from "./brief-text";
import {
  groupClaims,
  manufacturerFillAllowed,
  originFillAllowed,
  originFillHistory,
  originProposal,
  originTally,
  type OriginEvidence,
  type OriginProposal,
  ORIGIN_MIN_SUPPORT,
  type ManufacturerOrigin,
  UNKNOWN_ORIGIN,
} from "./origin-audit";
import { carriedHistory } from "./reapply";
import { repairCategories } from "./category-repair";
import { changedDate, withDatesReread, type DatedEvent } from "./event-date-repair";
import { withoutInventedLabels, type StartingLabels } from "./starting-data";
import { recountSources } from "./verification-sources";

/**
 * Brings a stored entry up to the rules new reporting is read with. The ingest boundary only
 * sees new posts, so a rule fixed there leaves every older record as it was: a semantic
 * resolved by a rule since narrowed, a contract value filed before routing existed, "UK" next to
 * GB. This applies the current rules to what is stored, and is a no-op on an entry they already
 * describe - so it can run on every sync and each later rule fix heals old data too.
 *
 * Nothing an analyst decided is touched: an attribute an analyst added or ruled on stays a spec
 * even when its key now reads as a deal figure, because their call outranks the router's.
 */

export type RepairKind =
  | "semantic"
  | "merged"
  | "financial"
  | "country"
  | "activity"
  | "speed"
  | "origin"
  | "brief"
  | "propulsion"
  | "sensors"
  | "payloads"
  | "components"
  | "starting_data"
  | "event_date"
  | "operators";

const CRUISE = new RegExp(cue("cruiseSpeed"), "iu");

/**
 * A plain "speed" attribute labelled "Cruise speed": the seed wrote two that way, and the old
 * heuristic filed every unqualified speed under that label (21 right, 99 wrong). The label made
 * the attribute read as cruise speed, so every plain speed that joined it later was counted as
 * one - "a speed of up to 500 km/h" as a cruise speed of 500.
 */
const mislabelledCruise = (s: SpecAttribute) => s.key === "speed" && /cruis/i.test(s.label);

/**
 * Which claims of such an attribute really are cruise speeds: a claim whose words say cruise, a
 * claim with no words to read (a seed figure, filed as cruise by whoever entered it), and one an
 * analyst ruled on or moved there. The rest are plain speeds and leave under "Speed".
 */
const stillCruise = (c: SpecClaim) =>
  !!c.review ||
  !!c.movedFrom ||
  !(c.evidence?.trim() || c.raw?.trim()) ||
  CRUISE.test(`${c.evidence ?? ""} ${c.raw ?? ""}`);

/** One attribute as a new key and label, its semantic and unit resolved for them. */
function asAttribute(s: SpecAttribute, key: string, label: string, claims: SpecClaim[]) {
  const semantic = semanticKeyFor(key, label);
  const next: SpecAttribute = { ...s, key, label, claims };
  if (semantic === key) delete next.semantic;
  else next.semantic = semantic;
  const unit = canonicalUnitForSemantic(semantic);
  if (unit) next.canonicalUnit = unit;
  return next;
}

export interface RepairChange {
  kind: RepairKind;
  detail: string;
}

export interface DroneRepair {
  drone: Drone;
  /** Deal figures taken out of the specs, for the caller to file as procurement records. */
  financial: SpecAttribute[];
  changes: RepairChange[];
  /** The invented outlets and dates taken off the entry's starting data (starting-data.ts). */
  labels?: StartingLabels;
  /** The events whose date was read again, with what they were (event-date-repair.ts). */
  dated?: DatedEvent[];
}

const analystOwned = (s: SpecAttribute) =>
  s.discoveredBy === "analyst" || s.claims.some((c) => c.review || c.movedFrom);

/** The stored semantic re-read with today's rules, carrying the canonical unit along with it. */
function resolved(s: SpecAttribute): SpecAttribute {
  // A semantic never stored is resolved on every read already (attributeSemantic).
  if (!s.semantic || s.semantic === s.key) return s;
  // A mapping the spec-key loop wrote is the loop's to keep or take back: the rules do not know
  // the key, so re-reading it here dropped the mapping, regroup then stored the key as its own
  // semantic, and the loop's recheck withdrew it for claims "in another unit" (7 of its first 10
  // withdrawals). When the rules learn the key, the recheck takes the mapping back with an event.
  if (s.semanticAuto) return s;
  const fresh = semanticKeyFor(s.key, s.label);
  if (fresh === s.semantic) return s;
  const next: SpecAttribute = { ...s };
  if (fresh === s.key) delete next.semantic;
  else next.semantic = fresh;
  // Only a unit the old semantic implied moves with it; one normalization set ("USD") stays.
  if (s.canonicalUnit && s.canonicalUnit === canonicalUnitForSemantic(s.semantic)) {
    const unit = canonicalUnitForSemantic(fresh);
    if (unit) next.canonicalUnit = unit;
    else delete next.canonicalUnit;
  }
  return next;
}

/**
 * The canonical unit an attribute stores, moved to the one its meaning now uses, within the same
 * dimension only: calibres were stored in metres before they were millimetres. A unit of another
 * dimension, or one normalization set for money ("USD"), is not this rule's to change.
 */
function unitResolved(s: SpecAttribute): SpecAttribute {
  const semantic = attributeSemantic(s);
  const have = s.canonicalUnit;
  // A count stored with the kilogram its "payload." prefix once implied ("Number of missiles",
  // kg). Only that unit is dropped: one the source gave ("engines", hp) says the attribute is
  // something else, which is not this rule's to decide.
  if (semantic.endsWith(".count") && have === "kg") {
    const { canonicalUnit: _dropped, unit, ...rest } = s;
    return unit && canonicalUnitFor(unit) !== "kg" ? { ...rest, unit } : rest;
  }
  const want = canonicalUnitForSemantic(semantic);
  if (!want || !have || have === want) return s;
  const dim = canonicalUnitFor(have);
  if (!dim || dim !== canonicalUnitFor(want)) return s;
  return { ...s, canonicalUnit: want };
}

const hasDuplicates = (specs: readonly SpecAttribute[]) =>
  specs.some((a, i) => specs.slice(i + 1).some((b) => sameAttribute(a, b)));

/**
 * `publishedFor` finds when a claim's post was published, so a repaired activity figure's month
 * without a year is placed by the post and not by when it was read.
 */
export function repairDrone(
  drone: Drone,
  publishedFor?: (claim: SpecClaim) => string | undefined,
  /** When the repair runs: stamped on the origin-fill marker, so the function stays pure. */
  at: string = new Date().toISOString(),
  /** False when the origin loop's cap for this run is spent: the fill waits for the next run. */
  fillOrigin = true,
  /** What the entry's manufacturer says its origin is, when no report does (origin-audit.ts). */
  manufacturerFill?: ManufacturerOrigin,
  /** The stored taxonomy for the propulsion id; unset: the seed terms (category-repair.ts). */
  terms?: readonly TaxonomyTerm[],
  /** What the origin count may know: the run's independence context and the posts (origin-audit.ts). */
  originEvidence?: OriginEvidence,
  /** Nothing on record gives the stored origin (origin-audit.ts `withholdOrigin`). */
  unsupportedOrigin = false,
  /** Every name the catalogue knows a system by (named-part.ts); unset: no part is judged. */
  systemKeys?: ReadonlySet<string>,
): DroneRepair {
  const changes: RepairChange[] = [];
  const financial: SpecAttribute[] = [];

  // An unknown origin the reports agree on is filled, and a stored one no report gives is changed
  // when every report gives one other country. A clear majority does both over some dissent; a
  // smaller one is proposed.
  // A manufacturer-based fill still in force: reports that now give its country confirm it as a
  // report-based fill, reports that give another replace it (the marker's `previous` is kept).
  const byMaker =
    drone.originAuto?.basis && !drone.originAuto.revokedAt && !drone.originReview?.origin
      ? drone.originAuto
      : undefined;
  const tally = byMaker ? originTally(drone, originEvidence) : [];
  const confirmed =
    byMaker && tally.length === 1 && tally[0]!.count >= ORIGIN_MIN_SUPPORT
      ? tally[0]!.country === countryCode(drone.origin)
      : false;
  const proposed: OriginProposal | undefined =
    originProposal(drone, originEvidence) ??
    (confirmed
      ? {
          kind: "fill",
          country: tally[0]!.country,
          support: tally[0]!.count,
          total: tally[0]!.count,
          tally,
        }
      : undefined);
  const applies = (p: typeof proposed): p is NonNullable<typeof proposed> =>
    !!p && (p.kind === "fill" || !!p.auto);
  const fill =
    applies(proposed) && fillOrigin && originFillAllowed(drone, proposed, at)
      ? proposed
      : undefined;
  const byManufacturer =
    !fill && fillOrigin && manufacturerFill && manufacturerFillAllowed(drone, manufacturerFill, at)
      ? manufacturerFill
      : undefined;
  const withheld = !fill && !byManufacturer && fillOrigin && unsupportedOrigin;
  const origin = fill
    ? fill.country
    : byManufacturer
      ? byManufacturer.country
      : withheld
        ? UNKNOWN_ORIGIN
        : drone.origin
          ? countryCode(drone.origin)
          : drone.origin;
  const originAuto: OriginAuto | undefined = byManufacturer
    ? {
        at,
        previous: drone.origin,
        origin: byManufacturer.country,
        reports: 0,
        sources: [],
        basis: {
          manufacturer: byManufacturer.manufacturer,
          systems: byManufacturer.systems,
          of: byManufacturer.of,
        },
        ...(drone.originAuto?.revokedAt && drone.originAuto.basis
          ? carriedHistory(drone.originAuto, byManufacturer.systems.length)
          : {}),
      }
    : fill
      ? {
          at,
          previous: byMaker ? byMaker.previous : drone.origin,
          origin: fill.country,
          reports: fill.support,
          counted: "sources",
          ...(fill.against ? { against: fill.against } : {}),
          sources: [
            ...new Set(
              groupClaims([drone, ...(originEvidence?.group ?? [])])
                .filter((c) => countryCode(c.country) === fill.country)
                .map((c) => c.source),
            ),
          ],
          ...originFillHistory(drone, fill.country, fill.support),
        }
      : withheld
        ? {
            at,
            previous: drone.origin,
            origin: UNKNOWN_ORIGIN,
            reports: 0,
            counted: "sources",
            sources: [],
          }
        : undefined;
  const stated = drone.operators ?? [];
  const operators = countryCodes(stated);
  const operatorsChanged =
    operators.length !== stated.length || operators.some((o, i) => o !== stated[i]);
  if (byManufacturer)
    changes.push({
      kind: "origin",
      detail: `origin ${drone.origin} → ${origin}: no report gives a country; ${byManufacturer.systems.length} of ${byManufacturer.of} other systems of ${byManufacturer.manufacturer} share it`,
    });
  else if (fill)
    changes.push({
      kind: "origin",
      detail:
        byMaker && fill.country === countryCode(drone.origin)
          ? `origin ${origin}: ${fill.support} independent source(s) now give it, the manufacturer-based reading is confirmed`
          : fill.against
            ? `origin ${drone.origin} → ${origin}: ${fill.support} independent source(s) give it against ${fill.against} that give another country`
            : fill.kind === "fill"
              ? `origin ${drone.origin} → ${origin}: ${fill.support} independent source(s) agree, no report disagrees`
              : `origin ${drone.origin} → ${origin}: ${fill.support} independent source(s) give it, no report gives ${drone.origin}`,
    });
  else if (withheld)
    changes.push({
      kind: "origin",
      detail: `origin ${drone.origin} → unknown: no report gives it, nor does anything else on record`,
    });
  else if (origin !== drone.origin)
    changes.push({ kind: "country", detail: `origin ${drone.origin} → ${origin}` });
  if (operatorsChanged)
    changes.push({
      kind: "country",
      detail: `operators ${stated.join(", ")} → ${operators.join(", ")}`,
    });

  let specs: SpecAttribute[] = [];
  let activity = drone.activity;
  for (let s of drone.specs) {
    if (isFinancialSpec(s) && !analystOwned(s)) {
      financial.push(s);
      changes.push({ kind: "financial", detail: `${s.label} (${s.key}) → procurement` });
      continue;
    }
    // An activity figure stored before activity existed: it moves out of the specs, every claim
    // becoming a record, so "Launch Volume (June)" stops being an attribute of the system.
    if (isActivitySpec(s) && !analystOwned(s)) {
      activity = withActivity(activity, activityFromStoredSpec(s, publishedFor));
      changes.push({ kind: "activity", detail: `${s.label} (${s.key}) → activity` });
      continue;
    }
    if (mislabelledCruise(s) && s.discoveredBy !== "analyst") {
      const cruise = s.claims.filter(stillCruise);
      const plain = s.claims.filter((c) => !stillCruise(c));
      changes.push({
        kind: "speed",
        detail: `${s.label} (${s.key}): ${plain.length} plain speed(s) → Speed, ${cruise.length} kept as cruise speed`,
      });
      // Both go through the rest of the loop's rules on the next run; the fold below joins each
      // to an attribute of the same meaning already on the entry.
      if (cruise.length) specs.push(asAttribute(s, "cruise_speed", "Cruise speed", cruise));
      if (plain.length) specs.push(asAttribute(s, "speed", "Speed", plain));
      continue;
    }
    // A sale total read as a unit price leaves claim by claim: the attribute keeps real prices.
    const deals = s.claims.filter(
      (c) => !c.review && !c.movedFrom && isDealFigure({ key: s.key, evidence: c.evidence ?? "" }),
    );
    if (deals.length && s.discoveredBy !== "analyst") {
      financial.push({ ...s, claims: deals });
      changes.push({
        kind: "financial",
        detail: `${deals.length} deal figure(s) in ${s.label} (${s.key}) → procurement`,
      });
      const rest = s.claims.filter((c) => !deals.includes(c));
      if (!rest.length) continue;
      s = { ...s, claims: rest };
    }
    const r = resolved(s);
    if (r !== s)
      changes.push({
        kind: "semantic",
        detail: `${s.label} (${s.key}): ${s.semantic} → ${r.semantic ?? "unresolved"}`,
      });
    const u = unitResolved(r);
    if (u !== r)
      changes.push({
        kind: "semantic",
        detail: `${s.label} (${s.key}): canonical unit ${r.canonicalUnit} → ${u.canonicalUnit ?? "none"}`,
      });
    specs.push(u);
  }

  if (hasDuplicates(specs)) {
    // The rows regroup folds: each joins the first earlier row that is the same attribute.
    const folded = specs.filter((s, i) => specs.slice(0, i).some((o) => sameAttribute(o, s)));
    for (const s of folded)
      changes.push({ kind: "merged", detail: `${s.label} (${s.key}) folded into its attribute` });
    specs = regroup(specs);
  }

  // A brief that stored "[object Object]" is not a brief: dropped, so the page shows the plain
  // summary and the brief job sees the entry as missing one and writes it again.
  const poisoned = hasPoisonedBrief(drone);
  if (poisoned) changes.push({ kind: "brief", detail: "brief held [object Object]: dropped" });

  // Propulsion id, sensor category, payload counts and misread engines (category-repair.ts).
  const categories = repairCategories(drone, terms, systemKeys);
  changes.push(...categories.changes);

  // Starting data that names an outlet and a date no report gave.
  const honest = withoutInventedLabels({ ...drone, specs });
  if (honest) {
    const { claims, notes } = honest.taken;
    const touched = new Set(claims.map((c) => c.specKey));
    // The sheet shows the stored count as "3 outlets agree".
    specs = honest.drone.specs.map((s) => (touched.has(s.key) ? recountSources(s) : s));
    changes.push({
      kind: "starting_data",
      detail: `starting data: outlet and date no report gave taken off ${claims.length} figure(s) and ${notes.length} note(s)`,
    });
  }

  // Events whose date is not the one their reports are read to state today.
  const events = withDatesReread(drone);
  for (const d of events?.dated ?? [])
    changes.push({
      kind: "event_date",
      detail: `event ${changedDate(d)}${d.was.length > 1 ? `, ${d.was.length} events became one` : ""}`,
    });

  if (!changes.length) return { drone, financial, changes };
  return {
    ...(honest ? { labels: honest.taken } : {}),
    ...(events ? { dated: events.dated } : {}),
    drone: {
      ...(poisoned ? withoutBrief(drone) : drone),
      origin,
      ...(originAuto ? { originAuto } : {}),
      operators,
      specs,
      ...(honest ? { evolution: honest.drone.evolution } : {}),
      ...(activity ? { activity } : {}),
      ...(events ? { reportedEvents: events.events } : {}),
      ...(categories.propulsionId ? { propulsionId: categories.propulsionId } : {}),
      ...(categories.sensors ? { sensors: categories.sensors } : {}),
      ...(categories.payloads ? { payloads: categories.payloads } : {}),
      ...(categories.components ? { components: categories.components } : {}),
    },
    financial,
    changes,
  };
}
