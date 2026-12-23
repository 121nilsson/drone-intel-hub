import type { AutonomyEvent } from "@/shared/contracts/verification";
import { splitSourceLabel } from "@/shared/ui/source-label";

/**
 * What one ledger row changed, read from the before and after its writer stored, and the source it
 * rests on by name. A row whose stored values do not say is left without a change: nothing is
 * inferred from the kind of the event. Pure.
 */

export interface LedgerChange {
  /** Absent when the row records only what it became. */
  from?: string;
  to: string;
}

type Fields = Record<string, unknown>;
const fields = (v: unknown): Fields | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Fields) : undefined;

/** The stored state each kind of decision moves, with the words for its values. */
const STATES: Record<string, (v: unknown) => string> = {
  grade: (v) => String(v),
  scope: (v) => (v == null ? "no scope" : String(v).replace(/_/g, "-")),
  origin: (v) => (v == null || v === "??" ? "origin unknown" : String(v)),
  status: (v) => String(v),
  semantic: (v) => (v == null ? "no measurement" : String(v)),
  systemClass: (v) => (v == null ? "no class" : String(v)),
  flightProfile: (v) => (v == null ? "no flight profile" : String(v)),
  mergedInto: (v) => (v == null ? "its own entry" : `part of ${String(v)}`),
  retired: (v) => (v ? "retired" : "in the catalogue"),
  autoSync: (v) => (v ? "fetched" : "turned off"),
  paused: (v) => (v ? "paused" : "running"),
  on: (v) => (v ? "on" : "off"),
  verdict: (v) => (v == null ? "no verdict" : String(v).replace(/_/g, " ")),
};

const PLURAL: Record<string, string> = {
  activity: "activities",
  payload: "payloads",
};

/** "origin, 2 aliases": what a merged report brought that the entry did not have. */
function added(readings: unknown): string | undefined {
  if (!Array.isArray(readings)) return undefined;
  const n = new Map<string, number>();
  for (const r of readings) {
    const list = fields(r)?.["added"];
    if (!Array.isArray(list)) return undefined;
    for (const a of list) {
      const what = String(a).split("|")[0]!;
      n.set(what, (n.get(what) ?? 0) + 1);
    }
  }
  if (!n.size) return "nothing the entry did not have";
  return [...n]
    .sort((a, b) => b[1] - a[1])
    .map(([what, k]) =>
      k === 1 ? what : `${k} ${PLURAL[what] ?? (what === "alias" ? "aliases" : `${what}s`)}`,
    )
    .join(", ");
}

/** A corrected figure: the reading, and what consensus uses instead, if anything. */
function correction(e: AutonomyEvent, before: Fields, after: Fields): LedgerChange | undefined {
  if (typeof before["value"] !== "string") return undefined;
  const read = before["value"];
  const value = after["value"];
  const corrected =
    typeof value === "number" || typeof value === "string"
      ? [value, after["unit"]].filter((x) => x != null).join(" ")
      : "not counted";
  return e.action === "correction_applied"
    ? { from: read, to: corrected }
    : { from: corrected, to: read };
}

export function changeOf(e: AutonomyEvent): LedgerChange | undefined {
  const before = fields(e.before);
  const after = fields(e.after);
  if (!after) return undefined;
  if (e.action === "candidate_auto_merged") {
    const to = added(after["readings"]);
    return to ? { to: `Added ${to}` } : undefined;
  }
  if (!before) return undefined;
  if (e.action === "correction_applied" || e.action === "correction_unapplied")
    return correction(e, before, after);
  // A merge stores the entry it went into inside its own record.
  const into = fields(after["mergeAuto"])?.["into"];
  if ("mergedInto" in before && typeof into === "string")
    return {
      from: STATES["mergedInto"]!(before["mergedInto"]),
      to: STATES["mergedInto"]!(into),
    };
  for (const [key, words] of Object.entries(STATES)) {
    if (!(key in before) || !(key in after)) continue;
    const from = words(before[key]);
    const to = words(after[key]);
    return from === to ? undefined : { from, to };
  }
  return undefined;
}

export interface NamedSource {
  name: string;
  url: string;
}

/** The source a decision rests on, by name with its address behind it, when the row records one. */
export function sourceOf(e: AutonomyEvent): NamedSource | undefined {
  for (const side of [e.before, e.after]) {
    const label = fields(side)?.["source"];
    if (typeof label !== "string") continue;
    const { name, url } = splitSourceLabel(label);
    if (url) return { name, url };
  }
  return undefined;
}

/**
 * A reason cut where it names a source by address: "..., from Militarnyi · https://..." becomes the
 * words and one link named Militarnyi, so the address never fills the row.
 */
export function reasonParts(text: string): (string | NamedSource)[] {
  const out: (string | NamedSource)[] = [];
  let rest = text;
  for (;;) {
    const m = rest.match(/ · (https?:\/\/[^\s,;]+)/);
    if (!m || m.index === undefined) break;
    const head = rest.slice(0, m.index);
    // The name starts after the last word or comma that introduces a source.
    const at = Math.max(
      0,
      ...["from ", ", ", "; ", ": "].map((s) => {
        const i = head.lastIndexOf(s);
        return i < 0 ? 0 : i + s.length;
      }),
    );
    if (at > 0) out.push(head.slice(0, at));
    out.push({ name: head.slice(at).trim() || m[1]!, url: m[1]! });
    rest = rest.slice(m.index + m[0].length);
  }
  if (rest) out.push(rest);
  return out;
}

/** The feed a row about a post or a source belongs to: a post's id starts with its source's. */
export function feedIdOf(e: AutonomyEvent): string | undefined {
  if (e.targetCollection === "sources") return e.targetId;
  if (e.targetCollection === "dispatches" && e.targetId.includes("|"))
    return e.targetId.split("|")[0];
  return undefined;
}
