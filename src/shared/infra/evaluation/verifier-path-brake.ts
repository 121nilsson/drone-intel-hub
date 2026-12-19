import {
  PASS_PATH_RULES,
  isPassPathRule,
  type PassPathRule,
} from "@/entities/drone/verifier-paths";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import type { PathReleaseBasis, PathVerdict } from "@/shared/contracts/verifier-paths";

/**
 * What the loop `verification:paths` may do tonight, decided from its own ledger events and
 * nothing else. Pure, on the pattern of reread-hold.ts: the
 * reader of the ledger, the measurement and the writes are in verifier-path-brake.server.ts.
 *
 * The ledger is the loop's only state:
 *  - `verifier_path_measured`: the one look a path gets under a verifier version. Once it exists
 *    the path is not measured again under that version, whatever the claims look like later. A
 *    fresh draw every night would be a new test every night: at a true rate of 4 %, 10 leaks in
 *    100 turn up in one run in 150, so in about one month in five, and the hold would stay until
 *    the next version. (`auditDecision` in entities/drone/audit.ts decides at fixed draws for the
 *    same reason.) A look needs 60 usable posts: with fewer it is "too few to tell", nothing is
 *    decided, and the next night looks again;
 *  - `verifier_path_held`: the path is held until a release;
 *  - `verifier_path_released`: the hold ends. By the loop when a later version's measurement is
 *    within budget or the rule is gone, by the owner from the Ledger (then the path is not held
 *    again under the same version).
 *
 * The loop only ever makes the verifier stricter, and releases only what it held. It never takes a
 * path past what the code does: a released path passes exactly what the code passes.
 */

export const PATH_BRAKE_ACTOR = "verification:paths";
export const PATH_TARGET_COLLECTION = "verifier_paths";
export const PATH_EVENT_KINDS = [
  "verifier_path_measured",
  "verifier_path_held",
  "verifier_path_released",
] as const;

/** `deterministic-28` is 28. A version without a trailing number is never "later". */
export const versionNumber = (version: string): number | undefined => {
  const n = /(\d+)\s*$/.exec(version)?.[1];
  return n === undefined ? undefined : Number(n);
};

/** Whether `a` is a later verifier version than `b`. */
export function isLaterVersion(a: string, b: string): boolean {
  const [x, y] = [versionNumber(a), versionNumber(b)];
  return x !== undefined && y !== undefined && x > y;
}

export type PathEvent =
  | {
      action: "verifier_path_measured";
      id: string;
      at: string;
      rule: string;
      version: string;
      verdict: PathVerdict;
      posts: number;
      leaks: number;
      rate: number;
      bound: number;
      counted: string[];
    }
  | {
      action: "verifier_path_held";
      id: string;
      at: string;
      rule: string;
      /** The verifier version current when the hold was made. */
      version: string;
      measurementId: string | null;
      measurementVersion: string;
      counted: string[];
      posts: number;
      leaks: number;
      bound: number;
      claims: number;
    }
  | {
      action: "verifier_path_released";
      id: string;
      at: string;
      rule: string;
      /** The verifier version current when the hold ended. */
      version: string;
      basis: PathReleaseBasis;
      byOwner: boolean;
    };

type Measured = Extract<PathEvent, { action: "verifier_path_measured" }>;
type Held = Extract<PathEvent, { action: "verifier_path_held" }>;

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
const VERDICTS: readonly PathVerdict[] = ["over", "within", "unproven", "nothing_counts"];
const BASES: readonly PathReleaseBasis[] = ["within", "owner", "rule_gone"];

/** The loop's events as the decision reads them; a row it cannot read is left out. */
export function parsePathEvents(events: readonly AutonomyEvent[]): PathEvent[] {
  const out: PathEvent[] = [];
  for (const ev of events) {
    const a = (ev.after && typeof ev.after === "object" ? ev.after : {}) as Record<string, unknown>;
    const rule = str(a["rule"]) ?? ev.targetId;
    const version = str(a["version"]);
    if (!rule || !version) continue;
    if (ev.action === "verifier_path_measured") {
      const verdict = VERDICTS.find((v) => v === a["verdict"]);
      if (!verdict) continue;
      out.push({
        action: ev.action,
        id: ev.id,
        at: ev.at,
        rule,
        version,
        verdict,
        posts: num(a["posts"]),
        leaks: num(a["leaks"]),
        rate: num(a["rate"]),
        bound: num(a["bound"]),
        counted: strings(a["counted"]),
      });
    } else if (ev.action === "verifier_path_held") {
      out.push({
        action: ev.action,
        id: ev.id,
        at: ev.at,
        rule,
        version,
        measurementId: str(a["measurementId"]) ?? null,
        measurementVersion: str(a["measurementVersion"]) ?? version,
        counted: strings(a["counted"]),
        posts: num(a["posts"]),
        leaks: num(a["leaks"]),
        bound: num(a["bound"]),
        claims: num(a["claims"]),
      });
    } else if (ev.action === "verifier_path_released") {
      const byOwner = ev.actorKind === "analyst" || ev.actor.startsWith("analyst");
      out.push({
        action: ev.action,
        id: ev.id,
        at: ev.at,
        rule,
        version,
        basis: BASES.find((b) => b === a["basis"]) ?? (byOwner ? "owner" : "within"),
        byOwner,
      });
    }
  }
  return out;
}

export interface HeldPath {
  rule: string;
  /** When it was held, the version current then, and the measurement that proved it over. */
  since: string;
  version: string;
  eventId: string;
  measurementId: string | null;
  measurementVersion: string;
  /** The kinds that counted: they keep counting for the release measurement. */
  counted: string[];
  posts: number;
  leaks: number;
  bound: number;
  claims: number;
}

export interface BrakeState {
  /** What is held now, by rule. */
  held: ReadonlyMap<string, HeldPath>;
  /** The first measurement under each version and rule (`${version}|${rule}`): the one look. */
  measured: ReadonlyMap<string, Measured>;
  /** The versions under which the owner released a rule (`${version}|${rule}`). */
  ownerReleased: ReadonlySet<string>;
}

export const lookKey = (version: string, rule: string) => `${version}|${rule}`;

const RANK: Record<PathEvent["action"], number> = {
  verifier_path_measured: 0,
  verifier_path_held: 1,
  verifier_path_released: 2,
};

/** The ledger's events replayed oldest first. */
export function brakeState(events: readonly PathEvent[]): BrakeState {
  const held = new Map<string, HeldPath>();
  const measured = new Map<string, Measured>();
  const ownerReleased = new Set<string>();
  const ordered = [...events].sort(
    (a, b) =>
      Date.parse(a.at) - Date.parse(b.at) ||
      RANK[a.action] - RANK[b.action] ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  for (const e of ordered) {
    if (e.action === "verifier_path_measured") {
      const key = lookKey(e.version, e.rule);
      if (!measured.has(key)) measured.set(key, e);
    } else if (e.action === "verifier_path_held") {
      held.set(e.rule, heldPath(e));
    } else {
      held.delete(e.rule);
      if (e.byOwner) ownerReleased.add(lookKey(e.version, e.rule));
    }
  }
  return { held, measured, ownerReleased };
}

const heldPath = (e: Held): HeldPath => ({
  rule: e.rule,
  since: e.at,
  version: e.version,
  eventId: e.id,
  measurementId: e.measurementId,
  measurementVersion: e.measurementVersion,
  counted: e.counted,
  posts: e.posts,
  leaks: e.leaks,
  bound: e.bound,
  claims: e.claims,
});

/**
 * The rules the hourly run applies: those held now that are pass rules. A held rule that is not
 * one (a ledger row from a version of the code that had other rules) marks nothing.
 */
export const heldRules = (state: BrakeState): Set<PassPathRule> =>
  new Set([...state.held.keys()].filter(isPassPathRule));

export interface ReleasePlan {
  rule: string;
  basis: Exclude<PathReleaseBasis, "owner">;
  /** The measurement under a later version that showed it within budget. */
  measurementId: string | null;
}

/**
 * The holds to end now. A held path is released when its rule is no longer one of the verifier's,
 * or when its newest measurement under a later version than the one it was held under is within
 * budget. Never under the version it was held under: that look is spent, and a waiting period
 * would add nothing. `over`, `unproven` and `nothing_counts` in a later version keep the hold.
 */
export function planReleases(state: BrakeState, knownRules: ReadonlySet<string>): ReleasePlan[] {
  const out: ReleasePlan[] = [];
  for (const h of state.held.values()) {
    if (!knownRules.has(h.rule)) {
      out.push({ rule: h.rule, basis: "rule_gone", measurementId: null });
      continue;
    }
    const later = [...state.measured.values()]
      .filter((m) => m.rule === h.rule && isLaterVersion(m.version, h.version))
      .sort((a, b) => (versionNumber(b.version) ?? 0) - (versionNumber(a.version) ?? 0));
    const newest = later[0];
    if (newest?.verdict === "within")
      out.push({ rule: h.rule, basis: "within", measurementId: newest.id });
  }
  return out;
}

/** The pass rules with no look under `version` yet: each gets exactly one. */
export const rulesToMeasure = (state: BrakeState, version: string): PassPathRule[] =>
  PASS_PATH_RULES.filter((r) => !state.measured.has(lookKey(version, r)));

/**
 * The kinds that count for a path's measurement. A held path keeps the kinds that counted when it
 * was held, whatever the known-leak file says by then (a kind can leave the baseline only by being
 * caught, and the release must show it caught); a kind the mutations no longer have drops out, and
 * if none is left the current ones count.
 */
export function countedFor(
  held: HeldPath | undefined,
  aimed: readonly string[],
  counting: readonly string[],
): string[] {
  const kept = held ? held.counted.filter((k) => aimed.includes(k)) : [];
  return kept.length ? kept : [...counting];
}

export interface HoldPlan {
  /** The one path to hold tonight: the highest rate among those proven over. */
  hold: Measured | undefined;
  /** Proven over and not held, waiting for a later night: held from their stored measurement. */
  waiting: Measured[];
}

/**
 * Which proven-over path to hold. A path qualifies when its measurement under this version is
 * `over`, it is not held, and the owner did not release it under this version. One a run: the
 * highest rate, ties in rule order; the others are held on a later night from the stored
 * measurement, without a new look. `nothing_counts` never holds.
 */
export function planHold(state: BrakeState, version: string): HoldPlan {
  const candidates = PASS_PATH_RULES.flatMap((rule) => {
    const key = lookKey(version, rule);
    const m = state.measured.get(key);
    if (!m || m.verdict !== "over") return [];
    if (state.held.has(rule) || state.ownerReleased.has(key)) return [];
    return [m];
  }).sort(
    (a, b) =>
      b.rate - a.rate ||
      PASS_PATH_RULES.indexOf(a.rule as PassPathRule) -
        PASS_PATH_RULES.indexOf(b.rule as PassPathRule),
  );
  return { hold: candidates[0], waiting: candidates.slice(1) };
}
