import { claimCounts, correctedPoint } from "@/entities/drone/claim-review";
import type { Drone, RFLink } from "@/entities/drone/types";
import { bandRange, emitterRole, isOwnLink } from "./emitter-role";
import { intersectBands, linkIsFiber } from "./rf";
import { semanticKeyFor } from "./semantic";
import { normalizeQuantity } from "./units";

/** Outcome of one opposing EW emitter against one of a system's links. */
export type ThreatVerdict = "jammed" | "contested" | "safe" | "fiber_immune" | "unknown";

export interface EwEmitter {
  label: string;
  freqMHz?: [number, number];
}

export interface EwInteraction {
  role: string;
  link: string;
  verdict: ThreatVerdict;
  rationale: string;
  overlapMHz?: [number, number];
}

const JAM = /jam|\bew\b|рэб|глуш|suppress|spoof|подав/i;
const ANTI_JAM = /crpa|kometa|комета|anti-?jam|nulling|cyclone|nasir/i;

/**
 * Radio emitters on a system that act as jammers (not its own anti-jam receivers): a band that says
 * so, or a band of a system that is a jammer, where the row alone says only "2 to 6 GHz".
 */
export function ewEmitters(d: Drone): EwEmitter[] {
  const out: EwEmitter[] = [];
  const isJammer = d.rf.length > 0 && emitterRole(d) === "jammer";
  for (const r of d.rf) {
    if (r.role === "antijam" || linkIsFiber(r)) continue;
    const text = [r.band, r.notes, r.tacticalTag].filter(Boolean).join(" ");
    if (ANTI_JAM.test(text)) continue;
    if (!JAM.test(text) && !(isJammer && !isOwnLink(r, d))) continue;
    const freqMHz = bandRange(r);
    out.push(freqMHz ? { label: r.band, freqMHz } : { label: r.band });
  }
  for (const p of d.payloads ?? []) {
    if (JAM.test(`${p.name} ${p.category ?? ""}`)) out.push({ label: p.name });
  }
  return out;
}

export function hasAntiJam(d: Drone): boolean {
  return (
    d.rf.some((r) => r.role === "antijam" || ANTI_JAM.test(`${r.band} ${r.notes ?? ""}`)) ||
    d.components.some((c) => ANTI_JAM.test(`${c.part} ${c.model ?? ""}`))
  );
}

const width = (r: [number, number]) => Math.abs(r[1] - r[0]) || 1;

export function assessLink(link: RFLink, emitters: EwEmitter[], antiJam: boolean): EwInteraction {
  const base = {
    role: linkIsFiber(link) ? "tether" : link.role,
    link: link.freqMHz ? `${link.freqMHz[0]}–${link.freqMHz[1]} MHz` : link.band,
  };
  if (linkIsFiber(link))
    return {
      ...base,
      verdict: "fiber_immune",
      rationale: "Physical tether — immune to radio jamming",
    };
  if (link.role === "antijam")
    return { ...base, verdict: "safe", rationale: "Anti-jam receiver, not a jammable link" };
  let best: { hit: [number, number]; share: number; label: string } | undefined;
  let unknownEmitter: string | undefined;
  for (const e of emitters) {
    if (!link.freqMHz || !e.freqMHz) {
      unknownEmitter ??= e.label;
      continue;
    }
    const hit = intersectBands(link.freqMHz, e.freqMHz);
    if (!hit) continue;
    const share = width(hit) / width(link.freqMHz);
    if (!best || share > best.share) best = { hit, share, label: e.label };
  }
  const gnssCrpa = antiJam && link.role === "gnss";
  if (best) {
    const range = `${best.hit[0]}–${best.hit[1]} MHz`;
    if (best.share >= 0.8 && !gnssCrpa)
      return {
        ...base,
        verdict: "jammed",
        overlapMHz: best.hit,
        rationale: `${best.label} covers ${range}`,
      };
    return {
      ...base,
      verdict: "contested",
      overlapMHz: best.hit,
      rationale: gnssCrpa
        ? `${best.label} covers ${range}, but anti-jam antenna mitigates`
        : `Partial cover ${range} (${Math.round(best.share * 100)}%) — link can hop out`,
    };
  }
  if (unknownEmitter)
    return {
      ...base,
      verdict: "unknown",
      rationale: `${unknownEmitter} — jammer frequency not recorded`,
    };
  return { ...base, verdict: "safe", rationale: "Outside every recorded jammer band" };
}

/** How `target`'s links fare against `attacker`'s jammers. */
export function ewMatrix(target: Drone, attacker: Drone) {
  const emitters = ewEmitters(attacker);
  const antiJam = hasAntiJam(target);
  return {
    emitters,
    antiJam,
    rows:
      emitters.length || target.rf.some(linkIsFiber)
        ? target.rf.map((l) => assessLink(l, emitters, antiJam))
        : [],
  };
}

/** Median numeric value of every spec on `d` whose canonical measurement is `semantic`. */
export function specValue(d: Drone, semantic: string): number | undefined {
  const vals: number[] = [];
  for (const a of d.specs) {
    if ((a.semantic ?? semanticKeyFor(a.key, a.label)) !== semantic) continue;
    for (const c of a.claims) {
      if (!claimCounts(c)) continue;
      // A figure stored without its normalized reading is read in the attribute's own unit: a
      // raw 10 under "m" is 0.01 km, not 10 km.
      const v =
        correctedPoint(c)?.value ??
        c.normalized?.canonicalValue ??
        (typeof c.value === "number"
          ? a.unit
            ? (normalizeQuantity(`${c.value} ${a.unit}`)?.canonicalValue ?? c.value)
            : c.value
          : undefined);
      if (v !== undefined && Number.isFinite(v)) vals.push(v);
    }
  }
  if (!vals.length) return undefined;
  vals.sort((x, y) => x - y);
  return vals[Math.floor(vals.length / 2)];
}

export type KineticVerdict = "in_envelope" | "outside" | "unknown";
export interface KineticCheck {
  check: string;
  verdict: KineticVerdict;
  rationale: string;
}

/** True when the system records a kinetic engagement envelope (SHORAD, interceptor). */
export function isKineticDefender(d: Drone): boolean {
  return (
    specValue(d, "altitude.target_max") !== undefined ||
    specValue(d, "speed.target_max") !== undefined
  );
}

/**
 * Whether `target` flies inside `defender`'s published engagement envelope.
 * Missing data on either side gives "unknown" rather than a guess.
 *
 * Four checks. Speed and Altitude compare the target's top figures with the defender's limits.
 * Floor is the domain check: a target whose highest altitude is below the lowest target the
 * defender engages can never be engaged (an exo-atmospheric interceptor against a low-flying
 * UAV). Reach is always "unknown" here: it needs where both are, which the catalogue does not
 * hold, so a published engagement range alone never puts a target inside the envelope.
 */
export function kineticEnvelope(target: Drone, defender: Drone): KineticCheck[] {
  if (!isKineticDefender(defender)) return [];
  const out: KineticCheck[] = [];
  const speed =
    specValue(target, "speed.max") ??
    specValue(target, "speed.cruise") ??
    specValue(target, "speed.stated");
  const maxSpeed = specValue(defender, "speed.target_max");
  if (maxSpeed !== undefined)
    out.push(
      speed === undefined
        ? {
            check: "Speed",
            verdict: "unknown",
            rationale: `Limit ${maxSpeed} km/h; target speed not recorded`,
          }
        : speed <= maxSpeed
          ? {
              check: "Speed",
              verdict: "in_envelope",
              rationale: `${speed} km/h ≤ ${maxSpeed} km/h limit`,
            }
          : {
              check: "Speed",
              verdict: "outside",
              rationale: `${speed} km/h exceeds ${maxSpeed} km/h limit`,
            },
    );
  const alt =
    specValue(target, "altitude.max") ??
    specValue(target, "altitude.service_ceiling") ??
    specValue(target, "altitude.recommended");
  const ceiling = specValue(defender, "altitude.target_max");
  if (ceiling !== undefined)
    out.push(
      alt === undefined
        ? {
            check: "Altitude",
            verdict: "unknown",
            rationale: `Ceiling ${ceiling} km; target altitude not recorded`,
          }
        : alt <= ceiling
          ? {
              check: "Altitude",
              verdict: "in_envelope",
              rationale: `${alt} km within ${ceiling} km ceiling`,
            }
          : {
              check: "Altitude",
              verdict: "outside",
              rationale: `${alt} km above ${ceiling} km ceiling`,
            },
    );
  const floor = specValue(defender, "altitude.target_min");
  out.push(
    floor === undefined
      ? {
          check: "Floor",
          verdict: "unknown",
          rationale: "Lowest engageable target altitude not recorded",
        }
      : alt === undefined
        ? {
            check: "Floor",
            verdict: "unknown",
            rationale: `Floor ${floor} km; target altitude not recorded`,
          }
        : alt >= floor
          ? {
              check: "Floor",
              verdict: "in_envelope",
              rationale: `${alt} km reaches the ${floor} km floor`,
            }
          : {
              check: "Floor",
              verdict: "outside",
              rationale: `${alt} km never reaches the ${floor} km floor`,
            },
  );
  const reach = specValue(defender, "range.engagement");
  if (reach !== undefined)
    out.push({
      check: "Reach",
      verdict: "unknown",
      rationale: `Engages out to ${reach} km; whether the target comes that close needs positions`,
    });
  return out;
}

/** The checks that must all be known and pass before a pair is called engageable. */
const DECISIVE_CHECKS = ["Speed", "Altitude", "Floor"] as const;

/**
 * Whether the checks show the target inside the envelope: speed, ceiling and floor all recorded
 * and all passed. One check outside, or one not known, is not engageable. Reach is never
 * decisive, because the catalogue holds no positions.
 */
export function engageable(checks: readonly KineticCheck[]): boolean {
  return DECISIVE_CHECKS.every(
    (name) => checks.find((c) => c.check === name)?.verdict === "in_envelope",
  );
}
