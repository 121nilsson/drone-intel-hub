import {
  catalogInvariants,
  INVARIANT_NAMES,
  type InvariantName,
  type Owner,
  type Violation,
} from "@/entities/drone/catalog-invariants";
import { canonicalId, catalogueView } from "@/entities/drone/identity-group";
import { ENTRY_KIND_ACTOR } from "@/entities/drone/entry-kind";
import type { OriginEvidence } from "@/entities/drone/origin-audit";
import type { Drone } from "@/entities/drone/types";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import { loadIndependence } from "@/shared/infra/identity/independence.server";
import { originEvidence } from "@/shared/infra/identity/origin-evidence";
import type { AutonomyEventKind } from "@/shared/contracts/verification";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { ownEvents } from "@/shared/infra/autonomy/loop-cap";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { MAX_ORIGIN_FILLS_PER_RUN } from "@/shared/infra/ingest/repair-catalog";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import {
  DEMOTION_ACTOR,
  MAX_APPLY_PER_RUN as MAX_ALIASES,
  MAX_DEMOTIONS_PER_RUN,
} from "@/shared/infra/identity/alias-promotion.server";
import {
  MAKER_QUOTES_ACTOR,
  MAX_MAKER_QUOTES_PER_RUN,
} from "@/shared/infra/identity/maker-quotes.server";
import { MAX_APPLY_PER_RUN as MAX_MERGES } from "@/shared/infra/identity/merge-promotion.server";
import {
  MAX_RELATION_DEMOTIONS_PER_RUN,
  MAX_RELATIONS_PER_RUN,
  RELATION_DEMOTION_ACTOR,
} from "@/shared/infra/identity/relation-promotion.server";
import { MAX_KEYS_PER_RUN } from "@/shared/infra/identity/spec-key-healing.server";
import { MAX_SPLITS_PER_RUN, SPLITS_ACTOR } from "@/shared/infra/identity/split-promotion.server";
import { DUPLICATE_JURY_ACTOR } from "@/entities/drone/duplicate-jury";
import { MAX_DISTINCT_PER_RUN } from "./duplicate-jury.server";
import { MAX_READ_RETIREMENTS_PER_RUN, MAX_READ_SCOPES_PER_RUN } from "./entry-kind.server";
import { FAMILIES_ACTOR, MAX_FAMILY_CLASSES_PER_RUN } from "./family-promotion.server";
import { MAX_SCOPES_PER_RUN, SCOPE_ACTOR } from "./scope-promotion.server";
import { FLIGHT_PROFILE_ACTOR, MAX_PROFILES_PER_RUN } from "./flight-profile-promotion.server";
import { MAX_RETIRE_PER_RUN, RETIRE_ACTOR } from "./retire-promotion.server";
import {
  MAX_TAXONOMY_MAPPINGS_PER_RUN,
  TAXONOMY_ACTOR,
} from "@/shared/infra/taxonomy/taxonomy-healing.server";
import { openBreakerIssue } from "./breaker-issue.server";
import {
  HINTS_ACTOR,
  MAX_HINTS_PER_RUN,
} from "@/shared/infra/autonomy/extraction-hint-loop.server";
import { decisionKey, decisionWithdrawal, type DecisionRef } from "./withdraw-decision.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { readHeldSet } from "@/shared/infra/evaluation/verifier-path-brake.server";

/**
 * The nightly check of the catalogue (docs/self-healing-identity-plan.md, section 9), and the
 * breaker that stops and then reverts a category of autonomous decisions whose reversal rate says
 * it is wrong.
 *
 * Why it may act without an analyst: it only ever takes back what a loop did on its own, through
 * that loop's own withdrawal (the same function, the same ledger event kind, the same re-filing of
 * claims), and it never touches a decision an analyst made: a violation whose every candidate is
 * an analyst's has no owner and is only counted. It is bounded: at most `MAX_WITHDRAWALS` an
 * invariant run and `MAX_BREAKER_WITHDRAWALS` for the breaker. It writes stored documents only,
 * never a catalogue view. Every withdrawal is a ledger event with the invariant or the breaker as
 * its reason and \`identity:invariants\` as its actor, and one heartbeat event says what the run found.
 */

export const MAX_WITHDRAWALS = 20;
export const MAX_BREAKER_WITHDRAWALS = 50;
/** The breaker reverts what was applied since this long ago: what the paused category did last. */
export const BREAKER_WINDOW_MS = 24 * 3_600_000;
/** Report-only violations the run's ledger event lists in full. */
const OPEN_LISTED = 25;
export const INVARIANTS_ACTOR = "identity:invariants";

interface Category {
  name:
    | "aliases"
    | "alias_demotions"
    | "scope_read"
    | "retire_read"
    | "relations"
    | "relation_demotions"
    | "maker_quotes"
    | "merges"
    | "splits"
    | "families"
    | "scope"
    | "flight_profile"
    | "retire"
    | "origin"
    | "spec_keys"
    | "distinct"
    | "taxonomy"
    | "extraction_hints";
  loop: string;
  applied: AutonomyEventKind;
  max: number;
  /** The decision a ledger event of this category is about, from its target id. */
  refOf(targetId: string): DecisionRef | undefined;
}

const split = (targetId: string) => {
  const at = targetId.lastIndexOf("/");
  return at > 0 ? { droneId: targetId.slice(0, at), claimId: targetId.slice(at + 1) } : undefined;
};

export const BREAKER_CATEGORIES: readonly Category[] = [
  {
    name: "aliases",
    loop: "identity:aliases",
    applied: "alias_auto_applied",
    max: MAX_ALIASES,
    refOf: (id) => {
      const s = split(id);
      return s && { kind: "alias", ...s };
    },
  },
  {
    // Stored aliases returned to candidate (alias-demotion.ts): the withdrawal makes the name an
    // alias again and reads the posts it handed back once more.
    name: "alias_demotions",
    loop: DEMOTION_ACTOR,
    applied: "alias_auto_demoted",
    max: MAX_DEMOTIONS_PER_RUN,
    refOf: (id) => {
      const s = split(id);
      return s && { kind: "alias_demotion", ...s };
    },
  },
  {
    name: "relations",
    loop: "identity:relations",
    applied: "relation_auto_applied",
    max: MAX_RELATIONS_PER_RUN,
    refOf: (id) => {
      const s = split(id);
      return s && { kind: "relation", ...s };
    },
  },
  {
    // Stored relations returned to candidate (relation-auto.ts): the withdrawal puts the relation,
    // the entry's own link and the parent's listing back.
    name: "relation_demotions",
    loop: RELATION_DEMOTION_ACTOR,
    applied: "relation_auto_demoted",
    max: MAX_RELATION_DEMOTIONS_PER_RUN,
    refOf: (id) => {
      const s = split(id);
      return s && { kind: "relation_demotion", ...s };
    },
  },
  {
    // Quotes found in the stored posts for who makes a system: the withdrawal takes one off its link.
    name: "maker_quotes",
    loop: MAKER_QUOTES_ACTOR,
    applied: "maker_quote_added",
    max: MAX_MAKER_QUOTES_PER_RUN,
    refOf: (id) => {
      const s = split(id);
      return s && { kind: "maker_quote", ...s };
    },
  },
  {
    name: "merges",
    loop: "identity:merges",
    applied: "merge_auto_applied",
    max: MAX_MERGES,
    refOf: (id) => ({ kind: "merge", droneId: id }),
  },
  {
    name: "splits",
    loop: SPLITS_ACTOR,
    applied: "split_auto_applied",
    max: MAX_SPLITS_PER_RUN,
    refOf: (id) => ({ kind: "split", droneId: id }),
  },
  {
    name: "families",
    loop: FAMILIES_ACTOR,
    applied: "family_class_auto_applied",
    max: MAX_FAMILY_CLASSES_PER_RUN,
    refOf: (id) => ({ kind: "family", droneId: id }),
  },
  {
    name: "scope",
    loop: SCOPE_ACTOR,
    applied: "scope_auto_applied",
    max: MAX_SCOPES_PER_RUN,
    refOf: (id) => ({ kind: "scope", droneId: id }),
  },
  {
    // The same decisions made by two readers (entry-kind.server.ts), on a record of their own.
    name: "scope_read",
    loop: ENTRY_KIND_ACTOR,
    applied: "scope_auto_applied",
    max: MAX_READ_SCOPES_PER_RUN,
    refOf: (id) => ({ kind: "scope", droneId: id }),
  },
  {
    name: "flight_profile",
    loop: FLIGHT_PROFILE_ACTOR,
    applied: "flight_profile_auto_applied",
    max: MAX_PROFILES_PER_RUN,
    refOf: (id) => ({ kind: "flight_profile", droneId: id }),
  },
  {
    name: "retire",
    loop: RETIRE_ACTOR,
    applied: "entry_auto_retired",
    max: MAX_RETIRE_PER_RUN,
    refOf: (id) => ({ kind: "retire", droneId: id }),
  },
  {
    name: "retire_read",
    loop: ENTRY_KIND_ACTOR,
    applied: "entry_auto_retired",
    max: MAX_READ_RETIREMENTS_PER_RUN,
    refOf: (id) => ({ kind: "retire", droneId: id }),
  },
  {
    name: "origin",
    loop: "identity:origin",
    applied: "origin_auto_applied",
    max: MAX_ORIGIN_FILLS_PER_RUN,
    refOf: (id) => ({ kind: "origin", droneId: id }),
  },
  {
    name: "distinct",
    loop: DUPLICATE_JURY_ACTOR,
    applied: "duplicate_marked_distinct",
    max: MAX_DISTINCT_PER_RUN,
    refOf: (id) => {
      const s = split(id);
      return s && { kind: "distinct", ...s };
    },
  },
  {
    name: "spec_keys",
    loop: "identity:spec-keys",
    applied: "spec_key_mapped",
    max: MAX_KEYS_PER_RUN,
    refOf: (key) => ({ kind: "spec_key", key }),
  },
  {
    // Propulsion strings mapped onto a term (taxonomy-healing.server.ts): the target id is the
    // taxonomy candidate's, and the withdrawal takes the alias out and clears what it filled.
    name: "taxonomy",
    loop: TAXONOMY_ACTOR,
    applied: "taxonomy_alias_applied",
    max: MAX_TAXONOMY_MAPPINGS_PER_RUN,
    refOf: (candidateId) => ({ kind: "taxonomy", candidateId }),
  },
  {
    // Extraction hints (autonomy/extraction-hint-loop.server.ts): the target id is the hint's
    // instance, and the withdrawal is the one event that turns it off.
    name: "extraction_hints",
    loop: HINTS_ACTOR,
    applied: "extraction_hint_applied",
    max: MAX_HINTS_PER_RUN,
    refOf: (instance) => ({ kind: "hint", instance }),
  },
];

export interface InvariantsReport {
  ran: boolean;
  reason: string;
  /** Violations found, per invariant. */
  violations: Record<InvariantName, number>;
  /** Decisions taken back, by the invariants and by the breaker. */
  withdrawn: string[];
  /** Violations nobody's decision explains: counted, not fixed. */
  reportOnly: number;
  /** Categories whose cap is 0. */
  paused: string[];
  /** Withdrawals that could not be written (the document moved on, or the decision was gone). */
  skipped: number;
}

const emptyViolations = () =>
  Object.fromEntries(INVARIANT_NAMES.map((n) => [n, 0])) as Record<InvariantName, number>;

const skipped = (reason: string): InvariantsReport => ({
  ran: false,
  reason,
  violations: emptyViolations(),
  withdrawn: [],
  reportOnly: 0,
  paused: [],
  skipped: 0,
});

export async function runInvariantsAndBreaker(
  opts: { now?: Date; maxWithdrawals?: number; maxBreaker?: number } = {},
): Promise<InvariantsReport> {
  const services = serverServices();
  if (!autonomySwitchEnabled("identity_invariants")) return skipped("switched off");
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const documents = await services.backend.documents();

  const rows = new Map<string, { doc: Drone; rev: number }>();
  for (const r of (await documents.load("drones")) ?? []) rows.set(r.doc.id, r);
  const stored = () => [...rows.values()].map((r) => r.doc);

  const report: InvariantsReport = { ...skipped("ok"), ran: true };
  const withdrawer = decisionWithdrawal(documents, rows, at, INVARIANTS_ACTOR);
  const withdraw = withdrawer.withdraw;

  const take = async (ref: DecisionRef, reason: string): Promise<boolean> => {
    const done = await withdraw(ref, reason);
    if (done) report.withdrawn.push(decisionKey(ref));
    else report.skipped++;
    return done;
  };

  // (i) Invariants: a violation with an owner has the owner's decision taken back.
  const maxWithdrawals = opts.maxWithdrawals ?? MAX_WITHDRAWALS;
  const tried = new Set<string>();
  let byInvariants = 0;
  const held = await readHeldSet();
  const violations = catalogInvariants(stored(), catalogueView(stored()), {
    origin: await originEvidenceFor(documents, stored(), now),
    ...(held ? { held } : {}),
  });
  const open: Pick<Violation, "invariant" | "targets" | "detail">[] = [];
  for (const v of violations) {
    report.violations[v.invariant]++;
    if (!v.owner) {
      report.reportOnly++;
      if (open.length < OPEN_LISTED)
        open.push({ invariant: v.invariant, targets: v.targets, detail: v.detail });
      continue;
    }
    const ref = ownerRef(v.owner);
    if (byInvariants >= maxWithdrawals || tried.has(decisionKey(ref))) continue;
    tried.add(decisionKey(ref));
    if (await take(ref, `invariant ${v.invariant}: ${v.detail}`)) byInvariants++;
  }

  // (ii) Breaker: a paused category stopped applying (its cap is 0), so what it applied in the
  // last day and that still stands is taken back, newest first.
  let byBreaker = 0;
  const maxBreaker = opts.maxBreaker ?? MAX_BREAKER_WITHDRAWALS;
  const pausedCaps: { category: string; reason: string; withdrawn: string[] }[] = [];
  for (const category of BREAKER_CATEGORIES) {
    const cap = await readLoopCap(category.loop, [category.applied], category.max, now);
    if (cap.cap > 0) continue;
    report.paused.push(category.name);
    const paused = { category: category.name, reason: cap.reason, withdrawn: [] as string[] };
    pausedCaps.push(paused);
    const recent = ownEvents(
      category.loop,
      await services.ledger.byActions([category.applied], 2000),
    )
      .filter((e) => {
        const age = now.getTime() - Date.parse(e.at);
        return !e.reversedBy && age <= BREAKER_WINDOW_MS;
      })
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    for (const e of recent) {
      if (byBreaker >= maxBreaker) break;
      const ref = category.refOf(e.targetId);
      if (!ref || tried.has(decisionKey(ref))) continue;
      tried.add(decisionKey(ref));
      if (await take(ref, `breaker: ${cap.reason}`)) {
        byBreaker++;
        paused.withdrawn.push(decisionKey(ref));
      }
    }
  }

  // Taking decisions back must also take back what they filed: the posts read through a withdrawn
  // alias, and those filed under a keeper since a merge.
  await withdrawer.settle();

  // A paused category is reported where the code is worked on (breaker-issue.server.ts), when set up.
  for (const p of pausedCaps)
    await openBreakerIssue({
      category: p.category,
      capReason: p.reason,
      withdrawn: p.withdrawn,
      violations: report.violations,
      at,
    });

  await recordAutonomyEvent({
    action: "identity_invariants_run",
    actor: INVARIANTS_ACTOR,
    actorKind: "system",
    targetCollection: "drones",
    targetId: "catalogue",
    verdict: report.withdrawn.length ? "withdrew" : "clean",
    after: {
      violations: report.violations,
      withdrawn: report.withdrawn.length,
      byInvariants,
      byBreaker,
      reportOnly: report.reportOnly,
      // Which ones stay, and why: a count alone tells the reader of the ledger nothing to act on.
      open,
      paused: report.paused,
    },
    reason:
      `${violations.length} violation(s), ${report.withdrawn.length} decision(s) withdrawn, ` +
      `${report.reportOnly} report-only, ${report.paused.length} categor${report.paused.length === 1 ? "y" : "ies"} paused` +
      (open.length ? `. Open: ${open.map((v) => v.detail).join("; ")}` : ""),
    reversible: false,
  });
  return report;
}

/**
 * What the origin invariant may know: the run's independence context and the posts behind the
 * origin claims of the entries whose origin the repair filled from the reports. The archive is
 * read only when there is such a fill; when it cannot be read, the count is by outlet and context.
 */
async function originEvidenceFor(
  documents: ServerDocumentStore,
  drones: readonly Drone[],
  now: Date,
): Promise<OriginEvidence> {
  const wanted = new Set<string>();
  const byId = new Map(drones.map((d) => [d.id, d]));
  for (const d of drones) {
    // A majority counts the reports of the entries merged into the one it decided.
    const fill = byId.get(canonicalId(d.id, byId))?.originAuto ?? d.originAuto;
    if (!fill || fill.basis || fill.revokedAt) continue;
    for (const c of d.originClaims ?? []) if (c.sourceId) wanted.add(c.sourceId);
  }
  if (!wanted.size) return {};
  const { ctx } = await loadIndependence(documents, now);
  try {
    const posts = ((await documents.load("dispatches")) ?? [])
      .map((r) => r.doc)
      .filter((p) => wanted.has(p.id));
    return originEvidence(ctx, posts);
  } catch (e) {
    console.error(`[${INVARIANTS_ACTOR}] could not read the posts behind the origin claims`, e);
    return { ctx };
  }
}

function ownerRef(o: Owner): DecisionRef {
  return o.kind === "alias" || o.kind === "relation" || o.kind === "distinct"
    ? { kind: o.kind, droneId: o.droneId, claimId: o.claimId! }
    : o.kind === "origin" && o.recount
      ? { kind: "origin", droneId: o.droneId, recount: true }
      : { kind: o.kind, droneId: o.droneId };
}
