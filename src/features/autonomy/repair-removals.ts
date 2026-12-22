import type { StartingLabels } from "@/entities/drone/starting-data";
import type { PayloadObservation } from "@/entities/drone/types";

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
  | { kind: "labels"; key: string; droneId: string; name: string; labels: StartingLabels };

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

/**
 * What a `catalog_repaired` event's `before` holds, one row per counterpart link, per payload
 * observation and per entry whose starting data lost its labels. The event is the system's own record, but it is read as data: anything that is not
 * in the shape the repair writes is left out.
 */
export function repairRemovals(before: unknown): RepairRemoval[] {
  const b = fields<"counterparts" | "payloads" | "startingLabels">(before);
  const list = (v: unknown) =>
    Array.isArray(v)
      ? v.map((x) => fields<"droneId" | "name" | "ids" | "observations" | "labels">(x))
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
