import {
  AUDIT_BUDGET,
  AUDIT_CONFIDENCE,
  errorRateUpperBound,
  voidedByControls,
} from "@/entities/drone/audit";
import { ANALYST_SOURCE } from "@/entities/drone/claim-review";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import { VERIFIER_VERSION } from "@/entities/drone/verification";
import {
  PASS_PATH_INFO,
  PASS_PATH_RULES,
  passPathOf,
  type PassPathRule,
} from "@/entities/drone/verifier-paths";
import type { AuditRow } from "@/shared/contracts/audit-repo";
import type { AuditTally, AutonomyEvent } from "@/shared/contracts/verification";
import {
  PATH_MAX_POSTS,
  PATH_MIN_POSTS,
  type PathAuditView,
  type PathLookView,
  type PathMeasurement,
  type PathRunRecord,
  type HeldVerifierPaths,
  type PathStanding,
  type VerifierPathRow,
  type VerifierPathsStatus,
} from "@/shared/contracts/verifier-paths";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import {
  PATH_EVENT_KINDS,
  brakeState,
  heldRules,
  lookKey,
  parsePathEvents,
  versionNumber,
  type BrakeState,
  type PathEvent,
} from "@/shared/infra/evaluation/verifier-path-brake";
import { aimedKinds, countingKinds } from "@/shared/infra/evaluation/verifier-path-measure";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";

/**
 * What the Autonomy page's "Verifier paths" panel reads: where each of the four identity pass paths
 * stands, what the last look at it found, how many claims it decides now, and what the audit's
 * human answers say about the claims it decided.
 *
 * The audit part is display only. The loop that holds paths (verifier-path-brake.server.ts) never
 * imports this module and never reads the audit: a person's sample would then steer the judge it
 * is meant to check (AGENTS.md, principle 7; src/test/verifier-path-brake-data.test.ts).
 */

const EVENTS_READ = 1000;

const isMachine = (c: SpecClaim) => c.source !== ANALYST_SOURCE && c.extractionEngine !== "analyst";

interface ClaimCounts {
  onPath: Record<PassPathRule, { onPath: number; verified: number; held: number }>;
  withVerdict: number;
  withoutRule: number;
}

/** Machine claims by pass path over every stored entry, merged-away ones included. */
export function countClaims(drones: readonly Drone[]): ClaimCounts {
  const onPath = Object.fromEntries(
    PASS_PATH_RULES.map((r) => [r, { onPath: 0, verified: 0, held: 0 }]),
  ) as ClaimCounts["onPath"];
  let withVerdict = 0;
  let withoutRule = 0;
  for (const d of drones)
    for (const s of d.specs)
      for (const c of s.claims) {
        const v = c.verification;
        if (!v || !isMachine(c)) continue;
        withVerdict++;
        if (!v.checks.some((k) => k.rule)) withoutRule++;
        const rule = passPathOf(v);
        if (!rule) continue;
        const row = onPath[rule];
        row.onPath++;
        if (v.state === "verified") row.verified++;
        if (v.checks.some((k) => k.kind === "identity" && k.held)) row.held++;
      }
  return { onPath, withVerdict, withoutRule };
}

const tally = (rows: readonly AuditRow[]): AuditTally => {
  const answered = rows.filter((r) => r.answer === "yes" || r.answer === "no").length;
  const errors = rows.filter((r) => r.answer === "no").length;
  return {
    answered,
    errors,
    cannotTell: rows.filter((r) => r.answer === "cannot_tell").length,
    upperBound: errorRateUpperBound(answered, errors),
  };
};

/**
 * The audit's answers by the rule that decided each claim when it was drawn. Counted as the audit
 * counts: the audit role only (controls test the person), answers a failed control voided left out.
 */
export function auditByRule(rows: readonly AuditRow[]): Map<string, PathAuditView> {
  const voided = voidedByControls(rows);
  const scored = rows.filter((r) => r.role === "audit" && !voided.has(r.id));
  const out = new Map<string, PathAuditView>();
  const withoutRule = scored.filter((r) => !r.verifier_rule).length;
  for (const rule of PASS_PATH_RULES)
    out.set(rule, {
      ...tally(scored.filter((r) => r.verifier_rule === rule)),
      ...(withoutRule ? { drawnWithoutRule: withoutRule } : {}),
    });
  return out;
}

const NO_AUDIT: PathAuditView = { answered: 0, errors: 0, cannotTell: 0, upperBound: 1 };

/** The newest run heartbeat under this version that says something about `rule`'s last look. */
function lookOf(
  rule: PassPathRule,
  state: BrakeState,
  runs: readonly { at: string; run: PathRunRecord }[],
): PathLookView {
  const current = state.measured.get(lookKey(VERIFIER_VERSION, rule));
  if (current)
    return {
      measurement: asMeasurement(current),
      current: true,
      measuredAt: current.at,
      look: "measured",
      usablePosts: null,
      lookedAt: current.at,
    };
  const tooFew = runs.find(
    (r) => r.run.version === VERIFIER_VERSION && r.run.tooFew[rule] !== undefined,
  );
  const earlier = [...state.measured.values()]
    .filter((m) => m.rule === rule)
    .sort((a, b) => (versionNumber(b.version) ?? 0) - (versionNumber(a.version) ?? 0))[0];
  return {
    measurement: earlier ? asMeasurement(earlier) : null,
    current: false,
    measuredAt: earlier?.at ?? null,
    look: tooFew ? "too_few" : "not_measured",
    usablePosts: tooFew ? (tooFew.run.tooFew[rule] ?? 0) : null,
    lookedAt: tooFew?.at ?? null,
  };
}

/**
 * The measurement as the panel shows it. The parsed event the loop decides from carries the
 * headline; the per-kind tallies are on the raw event and are added by the caller.
 */
function asMeasurement(
  m: Extract<PathEvent, { action: "verifier_path_measured" }>,
): PathMeasurement {
  return {
    version: m.version,
    rule: m.rule as PassPathRule,
    posts: m.posts,
    leaks: m.leaks,
    rate: m.rate,
    bound: m.bound,
    verdict: m.verdict,
    kinds: {},
    counted: m.counted,
  };
}

function standingOf(rule: PassPathRule, state: BrakeState): PathStanding {
  const h = state.held.get(rule);
  return h
    ? {
        kind: "held",
        since: h.since,
        version: h.version,
        measurementId: h.measurementId,
        posts: h.posts,
        leaks: h.leaks,
        bound: h.bound,
        claimsAtHold: h.claims,
      }
    : { kind: "passing" };
}

/** Everything the panel shows, from the ledger, the catalogue and the audit (read-only). */
export function buildStatus(input: {
  events: readonly AutonomyEvent[];
  drones: readonly Drone[];
  auditRows: readonly AuditRow[] | null;
  switchOn: boolean;
}): VerifierPathsStatus {
  const parsed = parsePathEvents(
    input.events.filter((e) => (PATH_EVENT_KINDS as readonly string[]).includes(e.action)),
  );
  const state = brakeState(parsed);
  // The per-kind tallies live on the raw event; the parsed one keeps the headline only.
  const kindsOf = new Map(
    input.events.flatMap((e) =>
      e.action === "verifier_path_measured" ? [[e.id, e.after] as const] : [],
    ),
  );
  const runs = input.events
    .filter((e) => e.action === "verifier_paths_run")
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .flatMap((e) => {
      const a = e.after as Partial<PathRunRecord> | null | undefined;
      return a && typeof a.version === "string" && a.tooFew
        ? [{ at: e.at, run: a as PathRunRecord }]
        : [];
    });
  const counts = countClaims(input.drones);
  const audit = input.auditRows ? auditByRule(input.auditRows) : undefined;
  const paths: VerifierPathRow[] = PASS_PATH_RULES.map((rule) => {
    const look = lookOf(rule, state, runs);
    if (look.measurement) {
      const id = [...state.measured.values()].find(
        (m) => m.rule === rule && m.version === look.measurement!.version,
      )?.id;
      const full = id
        ? (kindsOf.get(id) as Partial<PathMeasurement> | null | undefined)
        : undefined;
      if (full?.kinds) look.measurement = { ...look.measurement, kinds: full.kinds };
    }
    const aimed = aimedKinds(rule);
    const counting = countingKinds(rule);
    return {
      rule,
      label: PASS_PATH_INFO[rule].label,
      meaning: PASS_PATH_INFO[rule].meaning,
      standing: standingOf(rule, state),
      ownerReleased: state.ownerReleased.has(lookKey(VERIFIER_VERSION, rule)),
      look,
      aimedKinds: aimed.map((name) => ({ name, knownLeak: !counting.includes(name) })),
      nothingCounts: counting.length === 0,
      claims: counts.onPath[rule],
      audit: audit?.get(rule) ?? NO_AUDIT,
    };
  });
  return {
    available: true,
    version: VERIFIER_VERSION,
    switchOn: input.switchOn,
    budget: AUDIT_BUDGET,
    confidence: AUDIT_CONFIDENCE,
    minPosts: PATH_MIN_POSTS,
    maxPosts: PATH_MAX_POSTS,
    measuredAgainst: `Constructed errors: the wrong cases of the known-answer corpus aimed at the path, built on up to ${PATH_MAX_POSTS} real posts per verifier version (fewer than ${PATH_MIN_POSTS} is too few to tell). The rate is the share of posts on which one passes. A kind the test suite already knows the path lets through is shown and does not count.`,
    steers:
      "A path proven over the budget is held: its claims turn uncertain (unconfirmed) and go to the second reader, until a later verifier version measures within budget or the owner undoes the hold. It never makes the verifier more lenient.",
    paths,
    claimsWithoutRule: counts.withoutRule,
    claimsWithVerdict: counts.withVerdict,
    auditAvailable: input.auditRows !== null,
    lastRunAt: runs[0]?.at ?? null,
  };
}

/**
 * The panel's data. Without a database the ledger and the catalogue are not there, and the answer
 * says so instead of showing empty paths as if they were fine.
 */
export async function verifierPathsStatus(): Promise<VerifierPathsStatus> {
  const services = serverServices();
  const switchOn = autonomySwitchEnabled("verifier_path_brake");
  if (!services.backend.capabilities.sql)
    return {
      ...buildStatus({ events: [], drones: [], auditRows: null, switchOn }),
      available: false,
      reason: "no database configured",
    };
  try {
    const events = await services.ledger.byActions(
      [...PATH_EVENT_KINDS, "verifier_paths_run"],
      EVENTS_READ,
    );
    const drones = new LocalDroneRepository();
    await drones.attach(await services.backend.documents());
    const auditRows = await services.audit.statusRows().catch(() => null);
    return buildStatus({ events, drones: drones.list(), auditRows, switchOn });
  } catch (e) {
    return {
      ...buildStatus({ events: [], drones: [], auditRows: null, switchOn }),
      available: false,
      reason: e instanceof Error ? e.message : String(e),
    };
  }
}

/**
 * The held paths and nothing else, for the Briefing's line: the hold events of the ledger replayed
 * by the loop's own pure reader. No catalogue and no audit read, so it is cheap enough for a page
 * that opens often. A storage failure is returned as `failed`, never as "nothing held".
 */
export async function heldVerifierPaths(): Promise<HeldVerifierPaths> {
  const services = serverServices();
  if (!services.backend.capabilities.sql)
    return { available: false, cause: "no_database", reason: "no database configured" };
  try {
    const events = await services.ledger.byActions(
      ["verifier_path_held", "verifier_path_released"],
      EVENTS_READ,
    );
    const state = brakeState(parsePathEvents(events));
    const rules = heldRules(state);
    return {
      available: true,
      switchOn: autonomySwitchEnabled("verifier_path_brake"),
      held: [...state.held.values()]
        .filter((h) => rules.has(h.rule as PassPathRule))
        .map((h) => ({
          rule: h.rule as PassPathRule,
          since: h.since,
          version: h.version,
          claims: h.claims,
        })),
    };
  } catch (e) {
    return {
      available: false,
      cause: "failed",
      reason: e instanceof Error ? e.message : String(e),
    };
  }
}
