import { componentKey, payloadKey, sensorKey } from "./merge-intelligence";
import type { Drone, RFLink } from "./types";

/**
 * What one queued reading put into an entry, as the names of facts, so exactly that can be taken
 * out again. The record sits on the entry's own evolution line (`EvolutionEvent.intake`): a merge
 * replayed on a newer copy after a conflict then records what it added to that copy.
 * Most facts carry no trace of who stated them (an operator, a manufacturer), so this cannot be
 * derived afterwards. Pure.
 */

const key = (...parts: unknown[]) => parts.map((p) => String(p ?? "")).join("|");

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
  }
  for (const c of d.components) keys.add(key("component", componentKey(c)));
  for (const p of d.payloads ?? []) keys.add(key("payload", payloadKey(p)));
  for (const s of d.sensors ?? []) keys.add(key("sensor", sensorKey(s)));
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
 * The entry without the named facts. What a person ruled on stays: a reviewed claim, a payload put
 * back by hand, an alias with a verdict. So does an alias the system approved or demoted, which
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
    operators: d.operators.filter((o) => !has("operator", o)),
    components: d.components.filter((c) => !has("component", componentKey(c))),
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
      if (!has("organization", l.organizationId, l.role, "evidence")) return [l];
      const { evidence: _filled, ...link } = l;
      void _filled;
      return [link];
    });
  if (d.payloads)
    next.payloads = d.payloads.filter((p) => p.kept || !has("payload", payloadKey(p)));
  if (d.sensors) next.sensors = d.sensors.filter((s) => !has("sensor", sensorKey(s)));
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
