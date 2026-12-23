import type { AutonomyEvent } from "@/shared/contracts/verification";
import { VERIFIER_VERSION, verifyClaim } from "@/entities/drone/verification";
import { VERIFIER_RULES } from "@/entities/drone/verification-rules";
import { ANALYST_SOURCE } from "@/entities/drone/claim-review";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { PASS_PATH_INFO, passPathOf, type PassPathRule } from "@/entities/drone/verifier-paths";
import type {
  PathHoldCost,
  PathHoldRecord,
  PathMeasurement,
  PathReleaseRecord,
  PathRunRecord,
} from "@/shared/contracts/verifier-paths";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { catalogueOf } from "@/shared/infra/catalog-view";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { outputBudget, OUTPUT_RESERVE } from "@/shared/infra/loop-budget.server";
import {
  PATH_BRAKE_ACTOR,
  PATH_EVENT_KINDS,
  PATH_TARGET_COLLECTION,
  brakeState,
  countedFor,
  heldRules,
  lookKey,
  parsePathEvents,
  planHold,
  planReleases,
  rulesToMeasure,
  type BrakeState,
  type PathEvent,
} from "./verifier-path-brake";
import { holdCost, overCeiling, type HeldClaim } from "./verifier-path-cost";
import {
  PATH_MAX_POSTS,
  aimedKinds,
  countingKinds,
  drawOnePost,
  judgePath,
  orderPostIds,
  type DrawnPost,
  type PathClaim,
} from "./verifier-path-measure";

/**
 * The nightly loop `verification:paths`: the server side of
 * verifier-path-brake.ts. It reads its own ledger events, measures the paths that have no look
 * under this verifier version, releases the holds whose reason has stopped, and holds at most one
 * path. The ledger is its only state, and it changes no claim itself: the hourly verification run
 * (verification/verify.server.ts) applies the held set it reads from here.
 *
 * It judges constructed claims only. It never reads `verification_audit`, the audit seed set or the
 * frozen holdout (src/test/verifier-path-brake-data.test.ts keeps it so), and the verifier's verdict
 * on a real claim is never an answer: the real claim supplies the post, the system and the
 * attribute, and which path it is on.
 */

export const VERIFIER_PATH_BRAKE_SWITCH = "verifier_path_brake" as const;
const EVENTS_READ = 1000;
/** Post ids read from the archive at a time while a draw looks for its 100 usable posts. */
const POST_BATCH = 150;
/** Post ids read at a time for the cost estimate. */
const COST_BATCH = 500;
const ISO = (d: Date) => d.toISOString();

export interface PathBrakeReport {
  ran: boolean;
  reason: string;
  version: string;
  measured: string[];
  tooFew: Record<string, number>;
  held: string | null;
  released: string[];
  waiting: string[];
}

const skipped = (reason: string): PathBrakeReport => ({
  ran: false,
  reason,
  version: VERIFIER_VERSION,
  measured: [],
  tooFew: {},
  held: null,
  released: [],
  waiting: [],
});

/** The loop's own ledger events, parsed. A storage failure is thrown. */
async function readEvents(
  actions: readonly string[] = PATH_EVENT_KINDS,
): Promise<{ events: PathEvent[]; raw: AutonomyEvent[] }> {
  const raw = await serverServices().ledger.byActions(actions, EVENTS_READ);
  return { events: parsePathEvents(raw), raw };
}

/**
 * The pass paths the hourly run applies to the claims: the held set from the ledger. The switch off
 * is an empty set, so every marker comes off at the next run and turning it on puts them back.
 * Undefined when the ledger cannot be read: the run then leaves the markers as they are, which is
 * neither a hold nor a release.
 */
export async function readHeldSet(): Promise<ReadonlySet<PassPathRule> | undefined> {
  if (!autonomySwitchEnabled(VERIFIER_PATH_BRAKE_SWITCH)) return new Set();
  try {
    const { events } = await readEvents(["verifier_path_held", "verifier_path_released"]);
    return heldRules(brakeState(events));
  } catch (e) {
    console.error("[verification:run] could not read the held verifier paths; markers stay", e);
    return undefined;
  }
}

// ---------------------------------------------------------------------------------------------
// What the loop reads of the catalogue
// ---------------------------------------------------------------------------------------------

const isMachine = (c: SpecClaim) => c.source !== ANALYST_SOURCE && c.extractionEngine !== "analyst";

/** A claim a path can be measured on: current verdict, no image reading, a post to read. */
const measurable = (c: SpecClaim): c is SpecClaim & { id: string; sourceId: string } =>
  !!c.id &&
  !!c.sourceId &&
  isMachine(c) &&
  c.verification?.verifierVersion === VERIFIER_VERSION &&
  !c.verification.checks.some((k) => k.kind === "image_text" && k.applicable);

interface Placed {
  drone: Drone;
  spec: SpecAttribute;
  claim: SpecClaim & { id: string; sourceId: string };
}

/**
 * The claims on each path, by post: machine claims of the current verifier version whose identity
 * check passes by the rule, passing or held, of the entries the hourly run verifies (the
 * catalogue's canonical entries, as it reads them).
 */
function claimsByPath(
  drones: readonly Drone[],
  rules: readonly PassPathRule[],
): Map<PassPathRule, Map<string, Placed[]>> {
  const out = new Map<PassPathRule, Map<string, Placed[]>>(rules.map((r) => [r, new Map()]));
  for (const drone of drones)
    for (const spec of drone.specs)
      for (const claim of spec.claims) {
        if (!measurable(claim)) continue;
        const rule = passPathOf(claim.verification);
        const byPost = rule ? out.get(rule) : undefined;
        if (!byPost) continue;
        const list = byPost.get(claim.sourceId);
        if (list) list.push({ drone, spec, claim });
        else byPost.set(claim.sourceId, [{ drone, spec, claim }]);
      }
  return out;
}

async function postTexts(ids: readonly string[]): Promise<Map<string, string>> {
  const rows = ids.length ? await serverServices().verification.postTexts(ids) : [];
  return new Map(rows.flatMap((r) => (r.text ? [[r.id, r.text] as const] : [])));
}

/**
 * Draw a path's posts: in hash order, a batch of post texts at a time, until 100 posts have a claim
 * a mutation can be built on or the posts run out. The order of a post does not depend on the
 * others, so this is the first 100 usable posts of the whole archive, read without loading it.
 */
async function drawFromArchive(
  rule: PassPathRule,
  byPost: ReadonlyMap<string, Placed[]>,
  catalog: readonly Drone[],
): Promise<DrawnPost[]> {
  const ids = orderPostIds(VERIFIER_VERSION, rule, byPost.keys());
  const drawn: DrawnPost[] = [];
  for (let i = 0; i < ids.length && drawn.length < PATH_MAX_POSTS; i += POST_BATCH) {
    const batch = ids.slice(i, i + POST_BATCH);
    const texts = await postTexts(batch);
    for (const id of batch) {
      if (drawn.length >= PATH_MAX_POSTS) break;
      const text = texts.get(id);
      if (!text) continue;
      const claims: PathClaim[] = byPost.get(id)!.map((p) => ({ ...p, text }));
      const one = drawOnePost(VERIFIER_VERSION, rule, claims, catalog);
      if (one) drawn.push(one);
    }
  }
  return drawn;
}

// ---------------------------------------------------------------------------------------------
// Writing the ledger
// ---------------------------------------------------------------------------------------------

const pct = (x: number) => `${(x * 100).toFixed(1)} %`;

function measurementReason(m: PathMeasurement): string {
  const label = PASS_PATH_INFO[m.rule].label;
  const counted = m.counted.length
    ? `kinds counted: ${m.counted.join(", ")}`
    : "every kind aimed at it is a known leak in the baseline: shown, none counts, it cannot be held";
  const verdict = {
    over: "over the 5 % budget",
    within: "within the 5 % budget",
    unproven: "neither within nor proven over the 5 % budget",
    nothing_counts: "nothing counts towards a hold",
  }[m.verdict];
  return `${label} (${m.rule}) under ${m.version}: constructed errors passed on ${m.leaks} of ${m.posts} real posts (${pct(m.rate)}, upper bound ${pct(m.bound)}): ${verdict}; ${counted}.`;
}

async function writeMeasured(m: PathMeasurement): Promise<string | null> {
  return await recordAutonomyEvent({
    action: "verifier_path_measured",
    actor: PATH_BRAKE_ACTOR,
    actorKind: "system",
    targetCollection: PATH_TARGET_COLLECTION,
    targetId: m.rule,
    category: PATH_BRAKE_ACTOR,
    verdict: m.verdict,
    after: m,
    reason: measurementReason(m),
    reversible: false,
  });
}

/** The held record's words: the claim count first, because the notification clips the rest. */
function holdReason(r: PathHoldRecord): string {
  const cost = r.cost
    ? ` The second reader would read ${r.cost.posts} post(s), about ${r.cost.outputTokens} output tokens (${pct(r.cost.shareOfCeiling)} of the readers' ${r.cost.budget.ceiling} a day)${r.overCeiling ? ", more than is left today: held anyway" : ""}.`
    : " The second reader's cost could not be estimated; only the claim count is recorded.";
  return `Verifier path ${r.rule} (${PASS_PATH_INFO[r.rule].label}) held: ${r.claims} claim(s) turn uncertain until a later verifier version's measurement is within budget. Constructed errors passed on ${r.leaks} of ${r.posts} real posts (upper bound ${pct(r.bound)}, budget 5 %); kinds counted: ${r.counted.join(", ")}.${cost} Undo it from the Ledger.`;
}

async function writeHeld(r: PathHoldRecord): Promise<string | null> {
  return await recordAutonomyEvent({
    action: "verifier_path_held",
    actor: PATH_BRAKE_ACTOR,
    actorKind: "system",
    targetCollection: PATH_TARGET_COLLECTION,
    targetId: r.rule,
    category: PATH_BRAKE_ACTOR,
    verdict: r.overCeiling ? "over_ceiling" : "held",
    after: r,
    reason: holdReason(r),
    reversible: true,
  });
}

async function writeReleased(
  r: PathReleaseRecord,
  who: { actor: string; actorKind: "system" | "analyst" },
  reason: string,
): Promise<string | null> {
  return await recordAutonomyEvent({
    action: "verifier_path_released",
    actor: who.actor,
    actorKind: who.actorKind,
    targetCollection: PATH_TARGET_COLLECTION,
    targetId: r.rule,
    category: PATH_BRAKE_ACTOR,
    verdict: r.basis,
    after: r,
    reason,
    reversible: false,
  });
}

const RELEASE_WORDS = {
  within: "a later verifier version's measurement is within budget",
  rule_gone: "the verifier no longer has the rule",
  owner: "the owner undid the hold",
} as const;

// ---------------------------------------------------------------------------------------------
// The hold: how many claims turn uncertain, and what reading them costs
// ---------------------------------------------------------------------------------------------

/** Verified machine claims on the path across the stored entries: what a hold turns uncertain. */
function turningUncertain(drones: readonly Drone[], rule: PassPathRule): HeldClaim[] {
  const out: HeldClaim[] = [];
  for (const drone of drones)
    for (const spec of drone.specs)
      for (const claim of spec.claims)
        if (
          isMachine(claim) &&
          claim.verification?.state === "verified" &&
          passPathOf(claim.verification) === rule
        )
          out.push({ drone, spec, claim });
  return out;
}

/** The estimate, or null with the reason when the reader's ceiling or the posts cannot be read. */
async function costOf(claims: readonly HeldClaim[]): Promise<PathHoldCost | null> {
  try {
    // Imported here: the reader's module reads its provider configuration at load.
    const { CHARS_PER_TOKEN } = await import("@/shared/infra/verification/entailment.server");
    const ids = [...new Set(claims.flatMap((c) => (c.claim.sourceId ? [c.claim.sourceId] : [])))];
    const texts = new Map<string, string>();
    for (let i = 0; i < ids.length; i += COST_BATCH)
      for (const [id, text] of await postTexts(ids.slice(i, i + COST_BATCH))) texts.set(id, text);
    const budget = await outputBudget("readers");
    return holdCost({
      claims,
      texts,
      budget,
      charsPerToken: CHARS_PER_TOKEN,
      outputReserve: budget.reserve ?? OUTPUT_RESERVE,
    });
  } catch (e) {
    console.error(`[${PATH_BRAKE_ACTOR}] could not estimate the second reader's cost`, e);
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// One night
// ---------------------------------------------------------------------------------------------

/**
 * The ledger as it is right now, read again immediately before a hold or a release is written.
 * Two runs of the loop (a manual trigger over the cron, a slow run overtaken by the next) would
 * otherwise each plan from the events they read at the start and write a hold each, and the
 * ledger's second row would be a hold of a path already held. The evaluation lock is not used:
 * it is one lock for every evaluation job, held for ten minutes, and this loop must not wait on
 * or block them. This narrows the window to the gap between this read and the write, which is
 * enough for an event the ledger replays by rule: a second hold row would not change the held set.
 */
const ledgerNow = async () => brakeState((await readEvents()).events);

/**
 * One nightly run. Switch off, or no database: nothing is read or written. Otherwise, in order: a
 * look at each path that has none under this verifier version; the releases that are due (a rule
 * that is gone, or a later version's measurement within budget, tonight's included); at most one hold, the highest rate
 * among the paths proven over and not held. A hold that is due and not made tonight waits for the
 * next night and is made from its stored measurement, without a new look.
 */
export async function runVerifierPathBrake(
  opts: {
    now?: Date;
    /** Test seam: stands in for `verifyClaim` on the constructed claims. Never set in production. */
    verify?: typeof verifyClaim;
  } = {},
): Promise<PathBrakeReport> {
  if (!autonomySwitchEnabled(VERIFIER_PATH_BRAKE_SWITCH)) return skipped("VERIFIER_PATH_BRAKE=off");
  const services = serverServices();
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const version = VERIFIER_VERSION;
  const report: PathBrakeReport = { ...skipped("ok"), ran: true };

  const { events } = await readEvents();
  let state = brakeState(events);
  const known = new Set<string>(VERIFIER_RULES);

  // 1. One look per path and version.
  const toMeasure = rulesToMeasure(state, version);
  let drones: LocalDroneRepository | undefined;
  const catalogue = async () => {
    if (!drones) {
      drones = new LocalDroneRepository();
      await drones.attach(await services.backend.documents());
    }
    return drones;
  };
  if (toMeasure.length) {
    const repo = await catalogue();
    const catalog = catalogueOf(repo);
    // The entries the hourly run verifies: the canonical ones, as stored.
    const stored = new Map(repo.list().map((d) => [d.id, d]));
    const entries = catalog.flatMap((d) => {
      const s = stored.get(d.id);
      return s ? [s] : [];
    });
    const claims = claimsByPath(entries, toMeasure);
    for (const rule of toMeasure) {
      const drawn = await drawFromArchive(rule, claims.get(rule)!, catalog);
      const look = judgePath({
        version,
        rule,
        drawn,
        catalog,
        counted: countedFor(state.held.get(rule), aimedKinds(rule), countingKinds(rule)),
        ...(opts.verify ? { verify: opts.verify } : {}),
      });
      if (look.kind === "too_few") {
        report.tooFew[rule] = look.usable;
        continue;
      }
      const m = look.measurement;
      const id = await writeMeasured(m);
      if (!id) continue;
      report.measured.push(rule);
      events.push({
        action: "verifier_path_measured",
        id,
        at: ISO(now),
        rule,
        version,
        verdict: m.verdict,
        posts: m.posts,
        leaks: m.leaks,
        rate: m.rate,
        bound: m.bound,
        counted: m.counted,
      });
    }
    state = brakeState(events);
  }

  // 2. Releases: the reason for a hold has stopped holding, including a later version's look made
  // just now.
  for (const plan of planReleases(state, known)) {
    const held = state.held.get(plan.rule)!;
    // Already released by another run or by the owner since this run read the ledger.
    if (!(await ledgerNow()).held.has(plan.rule)) continue;
    const record: PathReleaseRecord = {
      version,
      rule: plan.rule,
      basis: plan.basis,
      heldSince: held.since,
      heldVersion: held.version,
      measurementId: plan.measurementId,
    };
    const id = await writeReleased(
      record,
      { actor: PATH_BRAKE_ACTOR, actorKind: "system" },
      `Verifier path ${plan.rule} released: ${RELEASE_WORDS[plan.basis]} (held since ${held.since.slice(0, 10)} under ${held.version}).`,
    );
    if (!id) continue;
    report.released.push(plan.rule);
    events.push({
      action: "verifier_path_released",
      id,
      at: ISO(now),
      rule: plan.rule,
      version,
      basis: plan.basis,
      byOwner: false,
    });
  }
  state = brakeState(events);

  // 3. At most one hold: the highest rate among the paths proven over, held from the stored
  // measurement, which may be an earlier night's.
  const plan = planHold(state, version);
  report.waiting = plan.waiting.map((m) => m.rule);
  if (plan.hold) {
    const m = plan.hold;
    const rule = m.rule as PassPathRule;
    const repo = await catalogue();
    const turning = turningUncertain(repo.list(), rule);
    const cost = await costOf(turning);
    const record: PathHoldRecord = {
      version,
      rule,
      measurementId: m.id,
      measurementVersion: m.version,
      posts: m.posts,
      leaks: m.leaks,
      rate: m.rate,
      bound: m.bound,
      counted: m.counted,
      claims: turning.length,
      cost,
      overCeiling: cost ? overCeiling(cost) : false,
    };
    const fresh = await ledgerNow();
    if (fresh.held.has(rule) || fresh.ownerReleased.has(lookKey(version, rule))) {
      // Held by another run, or undone by the owner, since this run read the ledger.
      report.waiting = report.waiting.filter((r) => r !== rule);
    } else if (await writeHeld(record)) {
      report.held = rule;
      report.waiting = report.waiting.filter((r) => r !== rule);
    }
  }

  const summary = [
    report.measured.length ? `measured ${report.measured.join(", ")}` : "nothing to measure",
    Object.keys(report.tooFew).length
      ? `too few to tell: ${Object.entries(report.tooFew)
          .map(([r, n]) => `${r} (${n} usable)`)
          .join(", ")}`
      : "",
    report.held ? `held ${report.held}` : "",
    report.released.length ? `released ${report.released.join(", ")}` : "",
    report.waiting.length ? `waiting for a later night: ${report.waiting.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("; ");
  report.reason = summary;
  const run: PathRunRecord = {
    version,
    measured: report.measured,
    tooFew: report.tooFew,
    held: report.held,
    released: report.released,
    waiting: report.waiting,
  };
  await recordAutonomyEvent({
    action: "verifier_paths_run",
    actor: PATH_BRAKE_ACTOR,
    actorKind: "system",
    targetCollection: PATH_TARGET_COLLECTION,
    targetId: "run",
    after: run,
    reason: summary,
    reversible: false,
  });
  return report;
}

// ---------------------------------------------------------------------------------------------
// The owner's way back
// ---------------------------------------------------------------------------------------------

export const OWNER_ACTOR = "analyst";

/**
 * Undo a hold: a release with the owner as actor. The path is not held again under the verifier
 * version that is current now, whatever a later look at it says; a later version's measurement can
 * hold it again if it proves it over. Nothing to undo (not held) writes nothing. Works with the
 * switch off too: it only ends a hold.
 */
export async function undoPathHold(rule: string): Promise<{ released: boolean; reason: string }> {
  const { events } = await readEvents();
  const held = brakeState(events).held.get(rule);
  if (!held) return { released: false, reason: `${rule} is not held` };
  const record: PathReleaseRecord = {
    version: VERIFIER_VERSION,
    rule,
    basis: "owner",
    heldSince: held.since,
    heldVersion: held.version,
    measurementId: null,
  };
  const id = await writeReleased(
    record,
    { actor: OWNER_ACTOR, actorKind: "analyst" },
    `Verifier path ${rule} released: ${RELEASE_WORDS.owner}. It is not held again under ${VERIFIER_VERSION}.`,
  );
  return id
    ? { released: true, reason: "released" }
    : { released: false, reason: "the release could not be recorded" };
}

export type { BrakeState };
