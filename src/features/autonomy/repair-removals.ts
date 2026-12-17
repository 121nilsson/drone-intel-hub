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
    };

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

/**
 * What a `catalog_repaired` event's `before` holds, one row per counterpart link and per payload
 * observation. The event is the system's own record, but it is read as data: anything that is not
 * in the shape the repair writes is left out.
 */
export function repairRemovals(before: unknown): RepairRemoval[] {
  const b = fields<"counterparts" | "payloads">(before);
  const list = (v: unknown) =>
    Array.isArray(v) ? v.map((x) => fields<"droneId" | "name" | "ids" | "observations">(x)) : [];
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
  return out;
}
