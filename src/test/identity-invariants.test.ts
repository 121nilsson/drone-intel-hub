// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AliasClaim, Drone, RelationAutoDecision } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { LedgerRecord, LedgerRepo } from "@/shared/contracts/ledger-repo";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import { WITHDRAWAL_OF } from "@/shared/contracts/verification";
import { runInvariantsAndBreaker } from "@/shared/infra/identity/invariants.server";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { setServerServices } from "@/shared/infra/server-services.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { withAutoAlias } from "@/entities/drone/taxonomy-healing";
import { withdrawTaxonomyMapping } from "@/shared/infra/taxonomy/taxonomy-healing.server";
import { DocumentConflictError } from "@/shared/contracts/store";
import {
  SEEDED_TERMS,
  storedTerm,
  termId,
  type TaxonomyCandidate,
} from "@/entities/normalization/taxonomy";

const NOW = new Date("2026-12-06T12:00:00Z");
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "IR",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});
const autoMerge = (into: string, at: string): Partial<Drone> => ({
  mergedInto: into,
  mergedAt: at,
  mergedBy: "auto",
  mergeAuto: {
    at,
    into,
    reasons: ["same Wikidata item"],
    evidence: { equivalenceSources: 0, rivalSources: 0, quotes: [] },
    evidenceCount: 1,
    cautions: [],
  },
});
const aliasClaim = (how: "auto" | "analyst" | "legacy", at = ago(2 * HOUR)): AliasClaim => ({
  id: "alias-geran2",
  alias: "Geran-2",
  status: "verified",
  firstSeen: at,
  ...(how === "auto"
    ? { auto: { at, reports: 4, equivalenceSources: 2, rivalSources: 0, quotes: [] } }
    : how === "analyst"
      ? { review: { verdict: "confirmed" as const, at, by: "analyst" as const } }
      : { kind: "legacy" as const }),
});

/** A ledger that keeps what it is given, links withdrawals the way the real one does. */
function memoryLedger(seed: AutonomyEvent[] = []) {
  const events: AutonomyEvent[] = [...seed];
  let n = 0;
  const repo: LedgerRepo = {
    ...nullLedgerRepo,
    async append(r: LedgerRecord) {
      const id = `ev-${++n}`;
      events.push({
        id,
        at: NOW.toISOString(),
        action: r.action as AutonomyEvent["action"],
        actor: r.actor,
        actorKind: r.actorKind as AutonomyEvent["actorKind"],
        targetCollection: r.targetCollection,
        targetId: r.targetId,
        ...(r.category ? { category: r.category } : {}),
        ...(r.reason ? { reason: r.reason } : {}),
        ...(r.verdict ? { verdict: r.verdict } : {}),
        ...(r.after ? { after: r.after as NonNullable<AutonomyEvent["after"]> } : {}),
        reversible: r.reversible,
      });
      return id;
    },
    async markReversed(withdrawal, applied, collection, id) {
      const w = [...events].reverse().find((e) => e.action === withdrawal && e.targetId === id);
      const a = [...events]
        .reverse()
        .find(
          (e) =>
            e.action === applied &&
            e.targetCollection === collection &&
            e.targetId === id &&
            !e.reversedBy,
        );
      if (a && w) a.reversedBy = w.id;
    },
    async byActions(actions, limit) {
      return events
        .filter((e) => actions.includes(e.action))
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
        .slice(0, limit);
    },
  };
  return { events, repo };
}

async function setup(drones: Drone[], ledgerSeed: AutonomyEvent[] = []) {
  const store = new LocalStorageStore();
  await store.seed("drones", drones);
  await store.seed("candidates", []);
  await store.seed("dispatches", []);
  Object.assign(store, {
    loadByIds: async (c: "drones" | "dispatches", ids: string[]) =>
      ((await store.load(c)) ?? []).filter((v) => ids.includes((v.doc as { id: string }).id)),
  });
  const writes: string[] = [];
  const put = store.put.bind(store);
  Object.assign(store, {
    put: async (c: string, doc: { id: string; viewOf?: unknown }, rev: number | null) => {
      if (c === "drones") {
        expect(doc.viewOf).toBeUndefined();
        writes.push(doc.id);
      }
      return (put as (...a: unknown[]) => Promise<number>)(c, doc, rev);
    },
  });
  const ledger = memoryLedger(ledgerSeed);
  setServerServices({
    backend: {
      kind: "postgres",
      capabilities: { revisions: true, sql: true },
      serverStorage: true,
      documents: async () => store as unknown as ServerDocumentStore,
      archiveCounts: async () => null,
    } satisfies StorageBackend,
    ledger: ledger.repo,
  });
  return {
    store,
    events: ledger.events,
    writes,
    stored: async (id: string) =>
      ((await store.load("drones")) ?? []).find((d) => d.doc.id === id)!.doc,
    unapplied: () => ledger.events.filter((e) => Object.keys(WITHDRAWAL_OF).includes(e.action)),
  };
}

beforeEach(() => vi.unstubAllEnvs());
afterEach(() => {
  vi.unstubAllEnvs();
  setServerServices(null);
});

describe("the invariants", () => {
  it("withdraws an automatic merge that put a different-systems pair in one group", async () => {
    const env = await setup([
      drone("a", "Alpha", { distinctFrom: ["b"] }),
      drone("b", "Beta", autoMerge("a", ago(2 * HOUR))),
    ]);
    const r = await runInvariantsAndBreaker({ now: NOW });
    expect(r.violations.distinct_in_group).toBe(1);
    expect(r.withdrawn).toEqual(["merge:b"]);
    const donor = await env.stored("b");
    expect(donor.mergedInto).toBeUndefined();
    expect(donor.mergeAuto?.revokedAt).toBe(NOW.toISOString());
    expect(donor.mergeAuto?.flaps).toBe(1);
    // The redirect is cleared on the donor's document only, and the re-filing marker is settled.
    expect(env.writes.filter((w) => w === "a")).toEqual([]);
    expect(donor.mergeUndone).toBeUndefined();
    const withdrawal = env.events.find((e) => e.action === "merge_auto_unapplied")!;
    expect(withdrawal).toMatchObject({
      actor: "identity:invariants",
      actorKind: "system",
      targetId: "b",
    });
    expect(withdrawal.reason).toContain("invariant distinct_in_group:");
  });

  it("withdraws the automatic alias approval that put a verified alias in two groups", async () => {
    const env = await setup([
      drone("a", "Alpha", { aliasClaims: [aliasClaim("legacy")] }),
      drone("b", "Beta", { aliasClaims: [aliasClaim("auto")] }),
    ]);
    const r = await runInvariantsAndBreaker({ now: NOW });
    expect(r.withdrawn).toEqual(["alias:b/alias-geran2"]);
    const claim = (await env.stored("b")).aliasClaims![0]!;
    expect(claim.status).toBe("candidate");
    expect(claim.auto?.revokedAt).toBe(NOW.toISOString());
    // The runner's withdrawal counts a flap like the loop's own recheck does.
    expect(claim.auto?.flaps).toBe(1);
    expect((await env.stored("a")).aliasClaims![0]!.status).toBe("verified");
    expect(env.unapplied()).toHaveLength(1);
    expect(env.unapplied()[0]).toMatchObject({
      action: "alias_auto_unapplied",
      actor: "identity:invariants",
      targetId: "b/alias-geran2",
    });
    expect(env.unapplied()[0]!.reason).toContain("invariant alias_one_group:");
  });

  it("withdraws the automatic relation that made a cycle, and links the withdrawal to its event", async () => {
    const auto = (at: string): RelationAutoDecision => ({
      at,
      reports: 3,
      sources: 2,
      conflictSources: 0,
      quotes: [],
    });
    const rel = (parent: string, at: string) => ({
      id: `rel-${parent}-variant_of`,
      targetSystemId: parent,
      kind: "variant_of" as const,
      status: "verified" as const,
      date: at,
      auto: auto(at),
    });
    const applied: AutonomyEvent = {
      id: "ev-applied",
      at: ago(5 * HOUR),
      action: "relation_auto_applied",
      actor: "identity:aliases",
      actorKind: "system",
      targetCollection: "drones",
      targetId: "b/rel-a-variant_of",
      reversible: true,
    };
    const env = await setup(
      [
        drone("a", "Alpha", { relations: [rel("b", ago(30 * HOUR))] }),
        drone("b", "Beta", { relations: [rel("a", ago(5 * HOUR))] }),
      ],
      [applied],
    );
    const r = await runInvariantsAndBreaker({ now: NOW });
    expect(r.withdrawn).toEqual(["relation:b/rel-a-variant_of"]);
    expect((await env.stored("b")).relations![0]!.status).toBe("candidate");
    expect((await env.stored("a")).relations![0]!.status).toBe("verified");
    expect(applied.reversedBy).toBeDefined();
  });

  it("takes back an origin fill that no report supports, and the repair does not refill it", async () => {
    const env = await setup([
      drone("a", "Alpha", {
        origin: "IR",
        originClaims: [
          { country: "RU", source: "s0", candidateId: "c0", at: "2026-11-01T00:00:00Z" },
        ],
        originAuto: {
          at: ago(3 * HOUR),
          previous: "??",
          origin: "IR",
          reports: 2,
          sources: ["s0", "s1"],
        },
      }),
    ]);
    const r = await runInvariantsAndBreaker({ now: NOW });
    expect(r.withdrawn).toEqual(["origin:a"]);
    const after = await env.stored("a");
    expect(after.origin).toBe("??");
    expect(after.originAuto?.revokedAt).toBe(NOW.toISOString());
    expect(env.unapplied()[0]).toMatchObject({
      action: "origin_auto_unapplied",
      targetId: "a",
      actor: "identity:invariants",
    });
    // Nothing left to withdraw on the next night.
    expect((await runInvariantsAndBreaker({ now: NOW })).withdrawn).toEqual([]);
  });

  it("takes back a fill counted by reports as a recount, which does not reverse its event", async () => {
    const fill = (counted?: "sources") =>
      drone("a", "Alpha", {
        origin: "IR",
        originClaims: [
          { country: "IR", source: "Wire · u1", candidateId: "c0", at: "2026-11-01T00:00:00Z" },
          { country: "IR", source: "Wire · u2", candidateId: "c1", at: "2026-11-01T00:00:00Z" },
        ],
        originAuto: {
          at: ago(3 * HOUR),
          previous: "??",
          origin: "IR",
          reports: 2,
          sources: ["Wire · u1", "Wire · u2"],
          ...(counted ? { counted } : {}),
        },
      });
    const appliedEvent = (): AutonomyEvent => ({
      id: "applied-1",
      at: ago(3 * HOUR),
      action: "origin_auto_applied",
      actor: "catalog-repair",
      actorKind: "system",
      targetCollection: "drones",
      targetId: "a",
      reversible: true,
    });
    const before = appliedEvent();
    const env = await setup([fill()], [before]);
    expect((await runInvariantsAndBreaker({ now: NOW })).withdrawn).toEqual(["origin:a"]);
    expect((await env.stored("a")).origin).toBe("??");
    expect(env.events.find((e) => e.action === "origin_fill_recounted")).toMatchObject({
      targetId: "a",
      actor: "identity:invariants",
    });
    expect(env.unapplied()).toEqual([]);
    expect(before.reversedBy).toBeUndefined();

    // A fill made under today's count that lost a source is the loop's own: its event is reversed.
    const own = appliedEvent();
    const env2 = await setup([fill("sources")], [own]);
    expect((await runInvariantsAndBreaker({ now: NOW })).withdrawn).toEqual(["origin:a"]);
    expect(env2.unapplied()[0]).toMatchObject({ action: "origin_auto_unapplied", targetId: "a" });
    expect(own.reversedBy).toBeDefined();
  });

  it("never takes back an analyst's decision: the violation is only counted", async () => {
    const env = await setup([
      drone("a", "Alpha", { distinctFrom: ["b"] }),
      drone("b", "Beta", { mergedInto: "a", mergedAt: ago(HOUR), mergedBy: "analyst" }),
      drone("c", "Gamma", {
        aliasClaims: [aliasClaim("analyst")],
      }),
      drone("d", "Delta", { aliasClaims: [aliasClaim("analyst")] }),
    ]);
    const r = await runInvariantsAndBreaker({ now: NOW });
    expect(r.violations.distinct_in_group).toBe(1);
    expect(r.violations.alias_one_group).toBe(1);
    expect(r.reportOnly).toBe(2);
    expect(r.withdrawn).toEqual([]);
    expect(env.writes).toEqual([]);
    expect(env.unapplied()).toEqual([]);
    expect((await env.stored("b")).mergedInto).toBe("a");
  });

  it("stops at the per-run cap of withdrawals", async () => {
    const donors = ["b", "c", "d"].map((id) =>
      drone(id, id.toUpperCase(), autoMerge("a", ago(HOUR))),
    );
    const env = await setup([drone("a", "Alpha", { distinctFrom: ["b", "c", "d"] }), ...donors]);
    const r = await runInvariantsAndBreaker({ now: NOW, maxWithdrawals: 2 });
    expect(r.withdrawn).toHaveLength(2);
    expect(env.unapplied()).toHaveLength(2);
  });

  it("changes nothing when the switch is off", async () => {
    vi.stubEnv("IDENTITY_INVARIANTS", "off");
    const env = await setup([
      drone("a", "Alpha", { distinctFrom: ["b"] }),
      drone("b", "Beta", autoMerge("a", ago(HOUR))),
    ]);
    const r = await runInvariantsAndBreaker({ now: NOW });
    expect(r).toMatchObject({ ran: false, withdrawn: [] });
    expect(env.writes).toEqual([]);
    expect(env.events).toEqual([]);
  });

  it("writes one heartbeat event a run with the counts", async () => {
    const env = await setup([
      drone("a", "Alpha", { distinctFrom: ["b"] }),
      drone("b", "Beta", autoMerge("a", ago(HOUR))),
      drone("c", "Shahed-136"),
      drone("d", "Shahed 136"),
    ]);
    await runInvariantsAndBreaker({ now: NOW });
    const beats = env.events.filter((e) => e.action === "identity_invariants_run");
    expect(beats).toHaveLength(1);
    expect(beats[0]!.after).toMatchObject({
      violations: { distinct_in_group: 1, phonetic_twin: 1 },
      withdrawn: 1,
      reportOnly: 1,
      paused: [],
    });
  });
});

describe("the breaker", () => {
  const applied = (id: string, target: string, at: string, reversedBy?: string): AutonomyEvent => ({
    id,
    at,
    action: "merge_auto_applied",
    actor: "identity:merges",
    actorKind: "system",
    targetCollection: "drones",
    targetId: target,
    reversible: true,
    ...(reversedBy ? { reversedBy } : {}),
  });

  it("withdraws a paused category's last-day decisions that still stand, and keeps an older one", async () => {
    // Four of the last six merges were reversed: more than half, so the loop is paused (cap 0).
    const seed = [
      applied("m1", "old1", ago(90 * HOUR), "w1"),
      applied("m2", "old2", ago(80 * HOUR), "w2"),
      applied("m3", "old3", ago(70 * HOUR), "w3"),
      applied("m4", "old4", ago(60 * HOUR), "w4"),
      applied("m5", "fresh", ago(2 * HOUR)),
      applied("m6", "stale", ago(50 * HOUR)),
    ];
    const env = await setup(
      [
        drone("keep", "Keeper"),
        drone("fresh", "Fresh One", autoMerge("keep", ago(2 * HOUR))),
        drone("stale", "Stale One", autoMerge("keep", ago(50 * HOUR))),
      ],
      seed,
    );
    const r = await runInvariantsAndBreaker({ now: NOW });
    expect(r.paused).toEqual(["merges"]);
    expect(r.withdrawn).toEqual(["merge:fresh"]);
    expect((await env.stored("fresh")).mergedInto).toBeUndefined();
    expect((await env.stored("stale")).mergedInto).toBe("keep");
    const withdrawal = env.events.find((e) => e.action === "merge_auto_unapplied")!;
    expect(withdrawal).toMatchObject({ actor: "identity:invariants", targetId: "fresh" });
    expect(withdrawal.reason).toMatch(/^breaker: .*paused/);
    expect(seed[4]!.reversedBy).toBe(withdrawal.id);
    const beat = env.events.find((e) => e.action === "identity_invariants_run")!;
    expect(beat.after).toMatchObject({ paused: ["merges"], byBreaker: 1 });
  });

  it("leaves a category alone while its cap is above zero", async () => {
    const env = await setup(
      [drone("keep", "Keeper"), drone("fresh", "Fresh One", autoMerge("keep", ago(2 * HOUR)))],
      [applied("m5", "fresh", ago(2 * HOUR))],
    );
    const r = await runInvariantsAndBreaker({ now: NOW });
    expect(r.paused).toEqual([]);
    expect(r.withdrawn).toEqual([]);
    expect((await env.stored("fresh")).mergedInto).toBe("keep");
  });

  it("does not touch a decision an analyst has ruled on since", async () => {
    const seed = [
      applied("m1", "o1", ago(90 * HOUR), "w1"),
      applied("m2", "o2", ago(80 * HOUR), "w2"),
      applied("m3", "o3", ago(70 * HOUR), "w3"),
      applied("m4", "o4", ago(60 * HOUR), "w4"),
      applied("m5", "fresh", ago(2 * HOUR)),
    ];
    const env = await setup(
      [
        drone("keep", "Keeper"),
        drone("fresh", "Fresh One", {
          ...autoMerge("keep", ago(2 * HOUR)),
          mergeReview: { verdict: "rejected", at: ago(HOUR), by: "analyst", with: "keep" },
        }),
      ],
      seed,
    );
    const r = await runInvariantsAndBreaker({ now: NOW });
    expect(r.paused).toEqual(["merges"]);
    expect(r.withdrawn).toEqual([]);
    expect(env.writes).toEqual([]);
  });
});

describe("the breaker for spec keys", () => {
  it("restores the key everywhere it was mapped in the last day when the loop is paused", async () => {
    const mapped = (key: string) => ({
      key,
      label: key,
      unit: "km",
      discoveredBy: "ai" as const,
      semantic: "range",
      semanticAuto: { at: ago(2 * HOUR), variantOf: "range", claims: 3, entries: 2 },
      claims: [],
    });
    const event = (id: string, at: string, reversedBy?: string): AutonomyEvent => ({
      id,
      at,
      action: "spec_key_mapped",
      actor: "identity:aliases",
      actorKind: "system",
      targetCollection: "spec_keys",
      targetId: id === "k5" ? "max range" : `old-${id}`,
      reversible: true,
      ...(reversedBy ? { reversedBy } : {}),
    });
    const env = await setup(
      [
        drone("a", "Alpha", { specs: [mapped("max range")] }),
        drone("b", "Beta", { specs: [mapped("max range")] }),
      ],
      [
        event("k1", ago(90 * HOUR), "w1"),
        event("k2", ago(80 * HOUR), "w2"),
        event("k3", ago(70 * HOUR), "w3"),
        event("k4", ago(60 * HOUR), "w4"),
        event("k5", ago(2 * HOUR)),
      ],
    );
    const r = await runInvariantsAndBreaker({ now: NOW });
    expect(r.paused).toEqual(["spec_keys"]);
    expect(r.withdrawn).toEqual(["spec_key:max range"]);
    for (const id of ["a", "b"]) {
      const row = (await env.stored(id)).specs[0]!;
      expect(row.semanticAuto).toBeUndefined();
      expect(row.semantic).toBeUndefined();
    }
    expect(env.unapplied()[0]).toMatchObject({
      action: "spec_key_unmapped",
      targetId: "max range",
      actor: "identity:invariants",
    });
  });
});

describe("the breaker for the taxonomy loop", () => {
  const RAW = "Hirth 3503";
  const mapped = (id: string, at: string): TaxonomyCandidate => ({
    id,
    taxonomy: "propulsion",
    rawTerm: id === "propulsion/hirth-3503" ? RAW : `old ${id}`,
    status: "mapped",
    resolvedCanonicalId: "piston",
    occurrences: 3,
    firstSeen: at,
    lastSeen: at,
    sources: [],
    auto: { at, target: "piston", sources: 2, quotes: [], checkedAt: at },
  });
  const event = (id: string, target: string, at: string, reversedBy?: string): AutonomyEvent => ({
    id,
    at,
    action: "taxonomy_alias_applied",
    actor: "taxonomy:review",
    actorKind: "system",
    targetCollection: "taxonomy_candidates",
    targetId: target,
    reversible: true,
    ...(reversedBy ? { reversedBy } : {}),
  });

  it("takes a paused loop's last-day mapping back: alias out, filled id cleared, event linked", async () => {
    const seed = [
      event("t1", "old-1", ago(90 * HOUR), "w1"),
      event("t2", "old-2", ago(80 * HOUR), "w2"),
      event("t3", "old-3", ago(70 * HOUR), "w3"),
      event("t4", "old-4", ago(60 * HOUR), "w4"),
      event("t5", "propulsion/hirth-3503", ago(2 * HOUR)),
    ];
    const env = await setup(
      [
        drone("bird", "Bird", { propulsion: "Hirth 3503 engine", propulsionId: "piston" }),
        drone("other", "Other", { propulsion: "electric motor", propulsionId: "electric" }),
      ],
      seed,
    );
    await env.store.seed(
      "taxonomies",
      SEEDED_TERMS.map((t) => storedTerm(t)).map((t) =>
        t.id === termId("propulsion", "piston") ? withAutoAlias(t, RAW) : t,
      ),
    );
    await env.store.seed("taxonomy_candidates", [mapped("propulsion/hirth-3503", ago(2 * HOUR))]);

    const r = await runInvariantsAndBreaker({ now: NOW });
    expect(r.paused).toEqual(["taxonomy"]);
    expect(r.withdrawn).toEqual(["taxonomy:propulsion/hirth-3503"]);

    const terms = ((await env.store.load("taxonomies")) ?? []).map((x) => x.doc);
    const piston = terms.find((t) => t.id === termId("propulsion", "piston"))!;
    expect(piston.aliases).not.toContain(RAW);
    const cand = ((await env.store.load("taxonomy_candidates")) ?? [])[0]!.doc;
    expect(cand.status).toBe("candidate");
    expect(cand.auto?.revokedBy).toBe("loop");
    expect((await env.stored("bird")).propulsionId).toBeUndefined();
    expect((await env.stored("other")).propulsionId).toBe("electric");

    const withdrawal = env.events.find((e) => e.action === "taxonomy_alias_withdrawn")!;
    expect(withdrawal).toMatchObject({
      actor: "identity:invariants",
      targetId: "propulsion/hirth-3503",
    });
    expect(withdrawal.reason).toMatch(/^breaker: /);
    expect(seed[4]!.reversedBy).toBe(withdrawal.id);
  });

  it("reloads and reapplies when another writer moved the term, so the alias never stays", async () => {
    const env = await setup([
      drone("bird", "Bird", { propulsion: "Hirth 3503 engine", propulsionId: "piston" }),
    ]);
    await env.store.seed(
      "taxonomies",
      SEEDED_TERMS.map((t) => storedTerm(t)).map((t) =>
        t.id === termId("propulsion", "piston") ? withAutoAlias(t, RAW) : t,
      ),
    );
    await env.store.seed("taxonomy_candidates", [mapped("propulsion/hirth-3503", ago(2 * HOUR))]);
    // The first write to the term loses a race with another writer.
    const put = env.store.put.bind(env.store);
    let raced = false;
    Object.assign(env.store, {
      put: async (c: string, doc: unknown, rev: number | null) => {
        if (c === "taxonomies" && !raced) {
          raced = true;
          throw new DocumentConflictError(c as "taxonomies", (doc as { id: string }).id);
        }
        return (put as (...a: unknown[]) => Promise<number>)(c, doc, rev);
      },
    });
    const reads = vi.spyOn(env.store as unknown as ServerDocumentStore, "loadByIds");
    const ok = await withdrawTaxonomyMapping(
      env.store as unknown as ServerDocumentStore,
      [await env.stored("bird")],
      async () => true,
      "propulsion/hirth-3503",
      "breaker: test",
      NOW.toISOString(),
      "identity:invariants",
    );
    expect(raced).toBe(true);
    expect(ok).toBe(true);
    expect(reads.mock.calls).toEqual([
      ["taxonomy_candidates", ["propulsion/hirth-3503"]],
      ["taxonomies", [termId("propulsion", "piston")]],
      ["taxonomies", [termId("propulsion", "piston")]],
      ["taxonomy_candidates", ["propulsion/hirth-3503"]],
    ]);
    const terms = ((await env.store.load("taxonomies")) ?? []).map((x) => x.doc);
    expect(terms.find((t) => t.id === termId("propulsion", "piston"))!.aliases).not.toContain(RAW);
    const cand = ((await env.store.load("taxonomy_candidates")) ?? [])[0]!.doc;
    expect(cand.auto?.revokedBy).toBe("loop");
  });

  it("leaves the candidate in force when the term cannot be written, so the next run retries", async () => {
    const env = await setup([]);
    await env.store.seed(
      "taxonomies",
      SEEDED_TERMS.map((t) => storedTerm(t)).map((t) =>
        t.id === termId("propulsion", "piston") ? withAutoAlias(t, RAW) : t,
      ),
    );
    await env.store.seed("taxonomy_candidates", [mapped("propulsion/hirth-3503", ago(2 * HOUR))]);
    const put = env.store.put.bind(env.store);
    Object.assign(env.store, {
      put: async (c: string, doc: unknown, rev: number | null) => {
        if (c === "taxonomies")
          throw new DocumentConflictError(c as "taxonomies", (doc as { id: string }).id);
        return (put as (...a: unknown[]) => Promise<number>)(c, doc, rev);
      },
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      await withdrawTaxonomyMapping(
        env.store as unknown as ServerDocumentStore,
        [],
        async () => true,
        "propulsion/hirth-3503",
        "breaker: test",
        NOW.toISOString(),
        "identity:invariants",
      ),
    ).toBe(false);
    const cand = ((await env.store.load("taxonomy_candidates")) ?? [])[0]!.doc;
    expect(cand.auto?.revokedBy).toBeUndefined();
    expect(env.events.some((e) => e.action === "taxonomy_alias_withdrawn")).toBe(false);
  });

  it("leaves a mapping alone while the loop's cap is above zero", async () => {
    const env = await setup(
      [drone("bird", "Bird", { propulsion: "Hirth 3503 engine", propulsionId: "piston" })],
      [event("t5", "propulsion/hirth-3503", ago(2 * HOUR))],
    );
    await env.store.seed("taxonomy_candidates", [mapped("propulsion/hirth-3503", ago(2 * HOUR))]);
    const r = await runInvariantsAndBreaker({ now: NOW });
    expect(r.paused).toEqual([]);
    expect((await env.stored("bird")).propulsionId).toBe("piston");
  });
});
