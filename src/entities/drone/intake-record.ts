import { componentKey, foldSupplyName, formerComponentKey } from "./component-key";
import { withoutReading } from "./link-citations";
import { payloadKey, sensorKey } from "./merge-intelligence";
import { isNamedMaker, partSays } from "./named-part";
import { readingsOf, withoutReadings } from "./observation-sources";
import type {
  Drone,
  PayloadObservation,
  RFLink,
  SensorObservation,
  SupplyComponent,
} from "./types";

/**
 * What one queued reading put into an entry, as the names of facts, so exactly that can be taken
 * out again. The record sits on the entry's own evolution line (`EvolutionEvent.intake`): a merge
 * replayed on a newer copy after a conflict then records what it added to that copy.
 * Most facts carry no trace of who stated them (an operator, a manufacturer), so this cannot be
 * derived afterwards. Pure.
 */

const key = (...parts: unknown[]) => parts.map((p) => String(p ?? "")).join("|");

/**
 * A part, payload or sensor is one row however many posts state it (observation-sources.ts), so its
 * fact is one post's reading of it: undoing a merge takes out what that report said and leaves the
 * row to the others. A record made before 2026-12-25 names the row alone (the `former` keys).
 */
const OF_POST = "§";
const reading = (row: string, sourceId?: string, maker = "") =>
  [row, maker, sourceId ?? ""].join(OF_POST);
const partFact = (c: SupplyComponent) =>
  reading(
    key("component", componentKey(c)),
    c.sourceId,
    isNamedMaker(c.manufacturer) ? foldSupplyName(c.manufacturer) : "",
  );
const payloadFact = (p: PayloadObservation) => reading(key("payload", payloadKey(p)), p.sourceId);
const sensorFact = (s: SensorObservation) => reading(key("sensor", sensorKey(s)), s.sourceId);

/** The fact without which post says it: the part, payload or sensor itself; any other as it is. */
export const statedFact = (fact: string): string =>
  /^(?:component|payload|sensor)\|/.test(fact) ? fact.split(OF_POST)[0]! : fact;

/** What a later report may fill in on a radio link the entry already has (`mergeLinks`). */
const RF_FILLED = [
  "freqMHz",
  "ieeeBands",
  "natoBands",
  "protocols",
  "isFiberOptic",
] as const satisfies readonly (keyof RFLink)[];

/** Every fact a merge can add, by name. An alias list kept from before the claims is not one. */
export function factKeys(d: Drone): Set<string> {
  const keys = new Set<string>();
  for (const s of d.specs) for (const c of s.claims) if (c.id) keys.add(key("claim", c.id));
  for (const r of d.activity ?? []) keys.add(key("activity", r.id));
  for (const e of d.reportedEvents ?? [])
    for (const s of e.sources) keys.add(key("event", s.sourceId ?? s.source, s.evidence));
  for (const o of d.originClaims ?? []) if (o.candidateId) keys.add(key("origin", o.candidateId));
  for (const c of d.aliasClaims ?? []) if (c.kind !== "legacy") keys.add(key("alias", c.id));
  for (const o of d.operators) keys.add(key("operator", o));
  for (const l of d.organizationLinks ?? []) {
    keys.add(key("organization", l.organizationId, l.role));
    if (l.evidence) keys.add(key("organization", l.organizationId, l.role, "evidence"));
    // A quote a rule found is not what a report added.
    for (const c of l.citations ?? [])
      if (!c.auto || c.reasoning)
        keys.add(key("organization", l.organizationId, l.role, "post", c.sourceId));
  }
  for (const c of d.components.flatMap(readingsOf)) keys.add(partFact(c));
  for (const p of (d.payloads ?? []).flatMap(readingsOf)) keys.add(payloadFact(p));
  for (const s of (d.sensors ?? []).flatMap(readingsOf)) keys.add(sensorFact(s));
  for (const l of d.rf) {
    keys.add(key("rf", l.role, l.band));
    for (const p of RF_FILLED) if (l[p] !== undefined) keys.add(key("rf", l.role, l.band, p));
  }
  if (d.manufacturer) keys.add(key("manufacturer", d.manufacturer));
  if (d.propulsion && d.propulsion !== "Unknown") keys.add(key("propulsion", d.propulsion));
  if (d.installation) keys.add(key("installation", d.installation));
  return keys;
}

export const without = (a: ReadonlySet<string>, b: ReadonlySet<string>): Set<string> =>
  new Set([...a].filter((k) => !b.has(k)));

/**
 * The entry without the named facts. What a person ruled on stays: a reviewed claim, a payload,
 * part or operator put back by hand, an alias with a verdict. So does an alias the system approved or demoted, which
 * rests on the reports it read and has a withdrawal of its own.
 */
export function withoutFacts(d: Drone, facts: ReadonlySet<string>): Drone {
  const has = (...parts: unknown[]) => facts.has(key(...parts));
  const next: Drone = {
    ...d,
    specs: d.specs.flatMap((s) => {
      const claims = s.claims.filter((c) => c.review || !c.id || !has("claim", c.id));
      if (claims.length === s.claims.length) return [s];
      return claims.length ? [{ ...s, claims }] : [];
    }),
    operators: d.operators.filter(
      (o) => !has("operator", o) || d.operatorsKept?.some((k) => k.code === o),
    ),
    components: withoutReadings(
      d.components,
      (c) => facts.has(partFact(c)) || has("component", formerComponentKey(c)),
      partSays,
    ),
    rf: d.rf.flatMap((l) => {
      if (has("rf", l.role, l.band)) return [];
      const link = { ...l };
      for (const p of RF_FILLED) if (has("rf", l.role, l.band, p)) delete link[p];
      return [link];
    }),
  };
  if (d.activity) next.activity = d.activity.filter((r) => !has("activity", r.id));
  if (d.reportedEvents)
    next.reportedEvents = d.reportedEvents.flatMap((e) => {
      const sources = e.sources.filter((s) => !has("event", s.sourceId ?? s.source, s.evidence));
      if (sources.length === e.sources.length) return [e];
      return sources.length ? [{ ...e, sources }] : [];
    });
  if (d.originClaims)
    next.originClaims = d.originClaims.filter(
      (o) => !o.candidateId || !has("origin", o.candidateId),
    );
  // The flat list holds verified aliases only, and none of those is taken out here.
  if (d.aliasClaims)
    next.aliasClaims = d.aliasClaims.filter(
      (c) => c.status !== "candidate" || c.review || c.auto || c.demotedAuto || !has("alias", c.id),
    );
  if (d.organizationLinks)
    next.organizationLinks = d.organizationLinks.flatMap((l) => {
      if (has("organization", l.organizationId, l.role)) return [];
      const { evidence, citations, ...link } = l;
      const filled = has("organization", l.organizationId, l.role, "evidence");
      const left = (citations ?? []).flatMap((c) =>
        has("organization", l.organizationId, l.role, "post", c.sourceId)
          ? (withoutReading(c) ?? [])
          : [c],
      );
      return [
        {
          ...link,
          ...(evidence !== undefined && !filled ? { evidence } : {}),
          ...(left.length ? { citations: left } : {}),
        },
      ];
    });
  if (d.payloads)
    next.payloads = withoutReadings(
      d.payloads,
      (p) => facts.has(payloadFact(p)) || has("payload", payloadKey(p)),
    );
  if (d.sensors)
    next.sensors = withoutReadings(
      d.sensors,
      (s) => facts.has(sensorFact(s)) || has("sensor", sensorKey(s)),
    );
  if (has("manufacturer", d.manufacturer)) delete next.manufacturer;
  // The ids are read from the text by the taxonomy, so they go with it.
  if (has("propulsion", d.propulsion)) {
    next.propulsion = "Unknown";
    delete next.propulsionId;
  }
  if (has("installation", d.installation)) {
    delete next.installation;
    delete next.installationId;
  }
  return next;
}
