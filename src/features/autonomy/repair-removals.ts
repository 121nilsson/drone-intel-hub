import type { DatedEvent } from "@/entities/drone/event-date-repair";
import type { StartingLabels } from "@/entities/drone/starting-data";
import {
  EVENT_KINDS,
  type PayloadObservation,
  type ReportedEvent,
  type ReportedEventSource,
  type SupplyComponent,
} from "@/entities/drone/types";
import type { DealLinks } from "@/entities/procurement/types";

/** One thing a catalogue repair took out of an entry, as its ledger event kept it. */
export type RepairRemoval =
  | { kind: "counterpart"; key: string; droneId: string; name: string; otherId: string }
  | {
      kind: "payload";
      key: string;
      droneId: string;
      name: string;
      observation: PayloadObservation;
    }
  | { kind: "component"; key: string; droneId: string; name: string; part: SupplyComponent }
  | { kind: "operator"; key: string; droneId: string; name: string; code: string }
  | { kind: "labels"; key: string; droneId: string; name: string; labels: StartingLabels }
  | { kind: "event_date"; key: string; droneId: string; name: string; dated: DatedEvent }
  | { kind: "deal_links"; key: string; dealId: string; name: string; links: DealLinks };

/** A figure a catalogue repair put back, as its ledger event names it. */
export interface RepairRestoredFigure {
  droneId: string;
  name: string;
  claimId: string;
  specKey: string;
  value: string;
  source: string;
}

/** An object read as the named fields, each still unknown; anything else is undefined. */
const fields = <K extends string>(v: unknown): Partial<Record<K, unknown>> | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Partial<Record<K, unknown>>) : undefined;
const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function observation(v: unknown): PayloadObservation | undefined {
  const o = fields<keyof PayloadObservation>(v);
  const name = text(o?.name);
  if (!o || !name) return undefined;
  const category = text(o.category);
  const quantity = count(o.quantity);
  const weightKg = count(o.weightKg);
  const evidence = text(o.evidence);
  const confidence = count(o.confidence);
  const sourceId = text(o.sourceId);
  return {
    name,
    ...(category ? { category } : {}),
    ...(quantity !== undefined ? { quantity } : {}),
    ...(weightKg !== undefined ? { weightKg } : {}),
    ...(evidence ? { evidence } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
    ...(sourceId ? { sourceId } : {}),
  };
}

function component(v: unknown): SupplyComponent | undefined {
  const c = fields<keyof SupplyComponent>(v);
  const part = text(c?.part);
  if (!c || !part) return undefined;
  const optional = (["category", "model", "evidence", "sourceId"] as const)
    .map((k) => [k, text(c[k])] as const)
    .filter(([, value]) => value);
  const confidence = count(c.confidence);
  return {
    part,
    manufacturer: text(c.manufacturer) ?? "Unknown",
    origin: text(c.origin) ?? "??",
    ...Object.fromEntries(optional),
    ...(confidence !== undefined ? { confidence } : {}),
  };
}

/** The contradiction check's backing of a starting figure, the only verdict the repair takes off. */
function backing(v: unknown): Pick<StartingLabels["claims"][number], "adjudication"> {
  const a = fields<"verdict" | "confidence" | "at" | "reason">(v);
  const at = text(a?.at);
  const confidence = count(a?.confidence);
  const reason = text(a?.reason);
  if (a?.verdict !== "supported" || !at || confidence === undefined) return {};
  return {
    adjudication: { verdict: "supported", confidence, at, ...(reason ? { reason } : {}) },
  };
}

/** The labels of one entry's starting data; a row that names no outlet is left out. */
function startingLabels(v: unknown): StartingLabels | undefined {
  const l = fields<keyof StartingLabels>(v);
  const rows = (x: unknown) =>
    (Array.isArray(x) ? x : []).flatMap((r) => {
      const f = fields<"specKey" | "claimId" | "description" | "source" | "date" | "adjudication">(
        r,
      );
      const source = text(f?.source);
      return f && source ? [{ f, source, date: text(f.date) ?? "" }] : [];
    });
  const claims = rows(l?.claims).flatMap(({ f, source, date }) => {
    const claimId = text(f.claimId);
    return claimId
      ? [{ specKey: text(f.specKey) ?? "", claimId, source, date, ...backing(f.adjudication) }]
      : [];
  });
  const notes = rows(l?.notes).flatMap(({ f, source, date }) => {
    const description = text(f.description);
    return description ? [{ description, source, date }] : [];
  });
  return claims.length || notes.length ? { claims, notes } : undefined;
}

function eventSource(v: unknown): ReportedEventSource | undefined {
  const s = fields<keyof ReportedEventSource>(v);
  const source = text(s?.source);
  if (!s || !source) return undefined;
  const confidence = count(s.confidence);
  const optional = (["sourceId", "publishedAt", "wording", "extractionEngine", "model"] as const)
    .map((k) => [k, text(s[k])] as const)
    .filter(([, value]) => value);
  return {
    source,
    evidence: text(s.evidence) ?? "",
    date: text(s.date) ?? "",
    ...Object.fromEntries(optional),
    ...(confidence !== undefined ? { confidence } : {}),
  };
}

function reportedEvent(v: unknown): ReportedEvent | undefined {
  const e = fields<keyof ReportedEvent>(v);
  const id = text(e?.id);
  const kind = EVENT_KINDS.find((k) => k === e?.kind);
  const stored: unknown[] = Array.isArray(e?.sources) ? e.sources : [];
  const sources = stored.flatMap((s) => eventSource(s) ?? []);
  if (!e || !id || !kind || !sources.length) return undefined;
  const optional = (["date", "dateLabel", "place", "country"] as const)
    .map((k) => [k, text(e[k])] as const)
    .filter(([, value]) => value);
  return { id, kind, ...Object.fromEntries(optional), sources };
}

/** One event whose date the repair changed, with every event it was before; undefined when one is unreadable. */
function datedEvent(v: unknown): DatedEvent | undefined {
  const d = fields<keyof DatedEvent>(v);
  const id = text(d?.id);
  const date = text(d?.date);
  const stored: unknown[] = Array.isArray(d?.was) ? d.was : [];
  const was = stored.flatMap((e) => reportedEvent(e) ?? []);
  if (!id || !was.length || was.length !== stored.length) return undefined;
  // Some event had another date, or the row undoes nothing.
  if (was.every((e) => e.date === date)) return undefined;
  return { id, ...(date ? { date } : {}), was };
}

/** The systems a deal was filed under; undefined when it names none. */
function dealLinks(v: unknown): DealLinks | undefined {
  const l = fields<keyof DealLinks>(v);
  const texts = (x: unknown) => (Array.isArray(x) ? x : []).flatMap((s) => text(s) ?? []);
  const systemIds = texts(l?.systemIds);
  const systemNames = texts(l?.systemNames);
  const product = text(l?.product);
  if (!systemIds.length && !systemNames.length) return undefined;
  return {
    ...(systemIds.length ? { systemIds } : {}),
    ...(systemNames.length ? { systemNames } : {}),
    ...(product ? { product } : {}),
  };
}

/**
 * What a `catalog_repaired` event's `before` holds, one row per counterpart link, per payload
 * observation, per misread engine, per operator, per entry whose starting data lost its labels, per
 * event it gave another date and per deal it took off a system. The ledger
 * event is the system's own record, but it is read as data: anything that is not in the shape the
 * repair writes is left out.
 */
export function repairRemovals(before: unknown): RepairRemoval[] {
  const b = fields<
    | "counterparts"
    | "payloads"
    | "components"
    | "operators"
    | "startingLabels"
    | "eventDates"
    | "dealLinks"
  >(before);
  const list = (v: unknown) =>
    Array.isArray(v)
      ? v.map((x) =>
          fields<
            | "droneId"
            | "dealId"
            | "name"
            | "ids"
            | "observations"
            | "parts"
            | "codes"
            | "labels"
            | "events"
            | "links"
          >(x),
        )
      : [];
  const out: RepairRemoval[] = [];
  for (const c of list(b?.counterparts)) {
    const droneId = text(c?.droneId);
    if (!c || !droneId || !Array.isArray(c.ids)) continue;
    for (const id of c.ids) {
      const otherId = text(id);
      if (otherId)
        out.push({
          kind: "counterpart",
          key: `c|${droneId}|${otherId}`,
          droneId,
          name: text(c.name) ?? droneId,
          otherId,
        });
    }
  }
  for (const p of list(b?.payloads)) {
    const droneId = text(p?.droneId);
    if (!p || !droneId || !Array.isArray(p.observations)) continue;
    p.observations.forEach((raw, i) => {
      const obs = observation(raw);
      if (obs)
        out.push({
          kind: "payload",
          key: `p|${droneId}|${i}`,
          droneId,
          name: text(p.name) ?? droneId,
          observation: obs,
        });
    });
  }
  for (const c of list(b?.components)) {
    const droneId = text(c?.droneId);
    if (!c || !droneId || !Array.isArray(c.parts)) continue;
    c.parts.forEach((raw, i) => {
      const part = component(raw);
      if (part)
        out.push({
          kind: "component",
          key: `m|${droneId}|${i}`,
          droneId,
          name: text(c.name) ?? droneId,
          part,
        });
    });
  }
  for (const o of list(b?.operators)) {
    const droneId = text(o?.droneId);
    if (!o || !droneId || !Array.isArray(o.codes)) continue;
    for (const raw of o.codes) {
      const code = text(raw);
      if (code)
        out.push({
          kind: "operator",
          key: `o|${droneId}|${code}`,
          droneId,
          name: text(o.name) ?? droneId,
          code,
        });
    }
  }
  for (const s of list(b?.startingLabels)) {
    const droneId = text(s?.droneId);
    const labels = startingLabels(s?.labels);
    if (s && droneId && labels)
      out.push({
        kind: "labels",
        key: `s|${droneId}`,
        droneId,
        name: text(s.name) ?? droneId,
        labels,
      });
  }
  for (const e of list(b?.eventDates)) {
    const droneId = text(e?.droneId);
    if (!e || !droneId || !Array.isArray(e.events)) continue;
    for (const raw of e.events) {
      const dated = datedEvent(raw);
      if (dated)
        out.push({
          kind: "event_date",
          key: `e|${droneId}|${dated.id}`,
          droneId,
          name: text(e.name) ?? droneId,
          dated,
        });
    }
  }
  for (const d of list(b?.dealLinks)) {
    const dealId = text(d?.dealId);
    const links = dealLinks(d?.links);
    if (d && dealId && links)
      out.push({
        kind: "deal_links",
        key: `d|${dealId}`,
        dealId,
        name: text(d.name) ?? dealId,
        links,
      });
  }
  return out;
}

/** The figures a `catalog_repaired` event's `after` says were put back, read as data too. */
export function repairRestored(after: unknown): RepairRestoredFigure[] {
  const list = fields<"restored">(after)?.restored;
  return (Array.isArray(list) ? list : []).flatMap((x) => {
    const f = fields<keyof RepairRestoredFigure>(x);
    const droneId = text(f?.droneId);
    const claimId = text(f?.claimId);
    if (!f || !droneId || !claimId) return [];
    return [
      {
        droneId,
        claimId,
        name: text(f.name) ?? droneId,
        specKey: text(f.specKey) ?? "",
        value: text(f.value) ?? "",
        source: text(f.source) ?? "",
      },
    ];
  });
}
