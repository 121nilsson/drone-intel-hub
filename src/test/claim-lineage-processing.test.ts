// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone, Extraction } from "@/entities/drone/types";
import { addAnalystClaim } from "@/entities/drone/claim-review";
import { PermanentStoreError, type Collection, type CollectionMap } from "@/shared/contracts/store";
import { processPending } from "@/shared/infra/ingest/process-pending";
import { mergeInto } from "@/shared/infra/ingest/pipeline-actions";
import { dispatchClaimLineageEnabled } from "@/shared/infra/autonomy/switches.server";
import {
  LocalCandidateRepository,
  LocalDispatchRepository,
  LocalDroneRepository,
} from "@/shared/infra/storage/local-repository";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { captured, fixtureId, observedAt, rawDispatch } from "./fixtures/dispatch-capture";
import {
  assess,
  captureFixture,
  droneFixture,
  extraction,
  observe,
  reportText,
  spec,
  specTwo,
} from "./fixtures/claim-lineage";

class FixtureStore extends LocalStorageStore {
  constructor(private beforeWrite: (collection: Collection) => Promise<void> = async () => {}) {
    super();
  }
  override async put<C extends Collection>(
    collection: C,
    doc: CollectionMap[C],
    expectedRev: number | null,
  ) {
    await this.beforeWrite(collection);
    return super.put(collection, doc, expectedRev);
  }
  override async claim() {
    return null;
  }
}

async function setup({
  store = new FixtureStore(),
  deliveries = [captureFixture.dispatch] as RawDispatch[],
  drones = [droneFixture()] as Drone[],
  extract = async () => structuredClone(extraction) as Extraction,
} = {}) {
  const dispatches = new LocalDispatchRepository();
  const candidates = new LocalCandidateRepository();
  const catalog = new LocalDroneRepository();
  await Promise.all([
    store.seed("drones", drones),
    store.seed("candidates", []),
    store.seed("dispatches", deliveries),
  ]);
  await Promise.all([dispatches.attach(store), candidates.attach(store), catalog.attach(store)]);
  const tier = { extract, label: "synthetic", tier: 1 as const };
  const deps = {
    drones: catalog,
    candidates,
    tier1: tier,
    tier2: { ...tier, tier: 2 as const },
    heuristic: tier,
    autoMergeThreshold: 0.85,
    autoPromoteThreshold: 0.9,
    autoDiscardThreshold: 0.4,
    escalationThreshold: 0.6,
  };
  return {
    deps,
    dispatches,
    run: (claimLineage = true) => processPending(dispatches, deps, 20, { claimLineage }),
    flush: () => Promise.all([dispatches.flush(), candidates.flush(), catalog.flush()]),
    persisted: async () => ({
      dispatches: (await store.load("dispatches"))!,
      candidates: (await store.load("candidates"))!,
      drones: (await store.load("drones"))!,
    }),
  };
}
const allClaims = (drone: Drone) =>
  drone.specs.flatMap(({ key, claims }) =>
    claims.map((claim) => ({ claim, key, droneId: drone.id })),
  );
const select = (candidateId: string, match?: ReturnType<typeof allClaims>[number]) => ({
  dispatchId: rawDispatch.id,
  candidateId,
  ...(match
    ? { claim: { droneId: match.droneId, specKey: match.key, claimId: match.claim.id! } }
    : {}),
});

beforeEach(() => {
  localStorage.clear();
  let nextId = 1000;
  vi.spyOn(crypto, "randomUUID").mockImplementation(
    () => fixtureId(nextId++) as ReturnType<Crypto["randomUUID"]>,
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("forward processing declarations", () => {
  it("binds two real pipeline slices and their claims across separate drones and specs", async () => {
    const app = await setup({
      extract: async () => ({
        ...structuredClone(extraction),
        systemExtractions: [
          {
            matchId: "private-lark",
            name: "Fixture Lark",
            specs: [spec],
            rfBands: [],
            confidence: 0.96,
          },
          { name: "Swift-42", specs: [specTwo], rfBands: [], confidence: 0.96 },
        ],
      }),
    });
    expect(await app.run()).toMatchObject({ processed: 1, merged: 1 });
    await app.flush();
    const data = await app.persisted();
    const attempt = data.dispatches[0]!.doc.processingLineage!;
    expect(attempt.attemptId).not.toBe(captureFixture.event.attemptId);
    expect(attempt.execution).toBe("unavailable");
    expect(attempt.outputs.map(({ outcome }) => outcome)).toEqual(["merged", "promoted"]);
    expect(data.candidates).toHaveLength(2);
    const persistedClaims = data.drones.flatMap(({ doc }) => allClaims(doc));
    expect(new Set(persistedClaims.map(({ droneId }) => droneId)).size).toBe(2);
    const observations = await Promise.all(
      persistedClaims.map((occurrence) => {
        const marker = occurrence.claim.processingLineage!;
        expect(marker.attempt.attemptId).toBe(attempt.attemptId);
        return observe(data, select(marker.candidateId, occurrence));
      }),
    );
    const report = await assess(observations, data);
    expect(report.candidates).toHaveLength(2);
    for (const candidate of report.candidates) {
      expect(candidate.predicates.candidate_dispatch_linkage.state).toBe("corroborated");
      expect(candidate.claims[0]?.predicates.claim_candidate_lineage.state).toBe("corroborated");
      expect(candidate.predicates.processing_execution_binding.state).toBe("unavailable");
    }
  });

  it("distinguishes a queued row, its later resolution, and an unstored discard", async () => {
    const queued = await setup({
      extract: async () => ({ ...structuredClone(extraction), confidence: 0.65 }),
    });
    expect(await queued.run()).toMatchObject({ queued: 1 });
    await queued.flush();
    const prior = await queued.persisted();
    const candidate = prior.candidates[0]!.doc;
    expect(candidate.processingLineage?.outcome).toBe("queued");
    expect(prior.drones[0]?.doc.specs).toEqual([]);
    const pending = await observe(prior, select(candidate.id));
    expect((await assess([pending])).candidates[0]?.claims).toEqual([]);
    mergeInto(candidate, "private-lark", queued.deps);
    queued.deps.candidates.update(candidate.id, { resolvedBy: "analyst" });
    await queued.flush();
    const later = await queued.persisted();
    const match = allClaims(later.drones[0]!.doc)[0]!;
    expect(match.claim.processingLineage).toMatchObject({
      candidateId: candidate.id,
      application: "later_resolution",
    });
    const after = await observe(later, select(candidate.id, match));
    const result = await assess([after, pending], later);
    expect(result.candidates[0]?.claims[0]?.predicates.claim_candidate_lineage.state).toBe(
      "corroborated",
    );

    const discard = await setup({
      extract: async () => ({
        aliases: [],
        operators: [],
        rfBands: [],
        rationale: "screened",
        specs: [],
        confidence: 0.1,
      }),
    });
    expect(await discard.run()).toMatchObject({ discarded: 1 });
    await discard.flush();
    const dropped = await discard.persisted();
    const [output] = dropped.dispatches[0]!.doc.processingLineage!.outputs;
    expect(output).toMatchObject({ outcome: "discarded", writeIntent: "none" });
    expect(dropped.candidates).toEqual([]);
    expect(dropped.drones[0]?.doc.specs).toEqual([]);
    const skipped = await observe(dropped, select(output!.candidateId));
    expect(
      (await assess([skipped], dropped)).candidates[0]?.predicates.candidate_dispatch_linkage
        .reasons,
    ).toContain("candidate_created_without_row_write");

    const retained = await setup({
      extract: async () => ({ ...structuredClone(extraction), confidence: 0.1 }),
    });
    expect(await retained.run()).toMatchObject({ discarded: 1 });
    await retained.flush();
    const discarded = await retained.persisted();
    const discardedCandidate = discarded.candidates[0]!.doc;
    expect(discardedCandidate.processingLineage).toMatchObject({
      outcome: "discarded",
      writeIntent: "queued",
    });
    expect(discarded.drones[0]?.doc.specs).toEqual([]);
    const retainedEvidence = await observe(discarded, select(discardedCandidate.id));
    expect(
      (await assess([retainedEvidence], discarded)).candidates[0]?.predicates.candidate_row_observed
        .state,
    ).toBe("corroborated");
  });

  it("leaves the switch off by default and processes uncaptured history without enrolling it", async () => {
    vi.stubEnv("DISPATCH_CLAIM_LINEAGE", undefined);
    expect(dispatchClaimLineageEnabled()).toBe(false);
    vi.stubEnv("DISPATCH_CLAIM_LINEAGE", "ON");
    expect(dispatchClaimLineageEnabled()).toBe(false);
    const disabled = await setup();
    await disabled.run(dispatchClaimLineageEnabled());
    await disabled.flush();
    expect((await disabled.persisted()).candidates[0]?.doc.processingLineage).toBeUndefined();
    vi.stubEnv("DISPATCH_CLAIM_LINEAGE", "on");
    expect(dispatchClaimLineageEnabled()).toBe(true);
    const legacy = await setup({
      deliveries: [{ ...rawDispatch, text: reportText, reanalyze: true }],
    });
    await legacy.run();
    await legacy.flush();
    const data = await legacy.persisted();
    expect(data.dispatches[0]?.doc).not.toHaveProperty("capture");
    expect(data.dispatches[0]?.doc).not.toHaveProperty("processingLineage");
    expect(data.candidates[0]?.doc).not.toHaveProperty("processingLineage");
    expect(allClaims(data.drones[0]!.doc)[0]?.claim).not.toHaveProperty("processingLineage");
  });

  it("uses a separate attempt for reanalysis and identifies an analyst-retained candidate as stale", async () => {
    const app = await setup();
    await app.run();
    await app.flush();
    const before = await app.persisted();
    const first = before.candidates[0]!.doc;
    const old = allClaims(before.drones[0]!.doc)[0]!;
    const oldEvidence = await observe(before, select(first.id, old));
    app.deps.candidates.update(first.id, { resolvedBy: "analyst" });
    const authored = addAnalystClaim(before.drones[0]!.doc, old.key, "3 kg", observedAt)!;
    app.deps.drones.upsert(authored);
    app.dispatches.update(rawDispatch.id, { status: "pending", reanalyze: true });
    await app.flush();
    const pendingRows = await app.persisted();
    const pending = await observe(pendingRows, select(first.id, old));
    expect(
      (await assess([pending], before)).candidates[0]?.predicates.candidate_dispatch_linkage
        .reasons,
    ).toContain("processing_or_reanalysis_pending");
    await app.run();
    await app.flush();
    const after = await app.persisted();
    const second = after.candidates.find(({ doc }) => doc.id !== first.id)!.doc;
    const newClaims = allClaims(after.drones[0]!.doc);
    const now = newClaims.find(({ claim }) => claim.sourceId === rawDispatch.id)!;
    expect(now.claim.id).not.toBe(old.claim.id);
    expect(newClaims.some(({ claim }) => claim.extractionEngine === "analyst")).toBe(true);
    expect(second.processingLineage?.mode).toBe("reanalysis");
    expect(second.processingLineage?.attemptId).not.toBe(first.processingLineage?.attemptId);
    const stale = await observe(after, select(first.id, old));
    const newEvidence = await observe(after, select(second.id, now));
    const assessed = await assess([stale, newEvidence, oldEvidence], before);
    expect(assessed).toEqual(await assess([newEvidence, oldEvidence, stale, newEvidence], before));
    expect(
      assessed.candidates.map(({ predicates }) => predicates.candidate_dispatch_linkage.state),
    ).toEqual(["corroborated", "corroborated"]);
    expect(
      assessed.candidates.find(({ candidateId }) => candidateId === first.id)!.predicates
        .candidate_dispatch_linkage.reasons,
    ).toContain("candidate_from_separate_attempt_retained");
  });

  it("clears the current manifest when a later analysis runs with instrumentation disabled", async () => {
    const app = await setup();
    await app.run();
    await app.flush();
    const first = await app.persisted();
    const id = first.candidates[0]!.doc.id;
    const earlier = await observe(first, select(id, allClaims(first.drones[0]!.doc)[0]));
    app.dispatches.update(rawDispatch.id, { status: "pending", reanalyze: true });
    await app.flush();
    await app.run(false);
    await app.flush();
    const next = await app.persisted();
    expect(next.dispatches[0]?.doc.processingLineage).toBeUndefined();
    expect(next.candidates.map(({ doc }) => doc.id)).not.toContain(id);
    const lost = await observe(next, select(id));
    const result = await assess([earlier, lost], first);
    expect(result.candidates[0]?.predicates.candidate_dispatch_linkage).toMatchObject({
      state: "corroborated",
      reasons: expect.arrayContaining(["dispatch_processing_marker_missing"]),
    });
  });

  it("classifies failure, irrelevance and an independently captured duplicate stub without outputs", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const duplicate = captured(
      {
        ...rawDispatch,
        id: "fixture|duplicate",
        externalId: "duplicate",
        duplicateOf: rawDispatch.id,
        status: "duplicate",
        text: "",
      },
      fixtureId(800),
    ).dispatch;
    const irrelevant = captured(
      {
        ...rawDispatch,
        id: "fixture|irrelevant",
        externalId: "irrelevant",
        text: "Weather report.",
      },
      fixtureId(801),
    ).dispatch;
    const app = await setup({
      deliveries: [captureFixture.dispatch, duplicate, irrelevant],
      extract: async () => {
        throw new Error("synthetic extractor failure");
      },
    });
    expect(app.dispatches.add(duplicate)).toBe(false);
    for (let i = 0; i < 3; i++) {
      await app.run();
      await app.flush();
    }
    const data = await app.persisted();
    expect(data.candidates).toEqual([]);
    expect(
      data.dispatches.map(({ doc }) => [
        doc.status,
        doc.processingLineage?.result,
        doc.processingLineage?.outputs,
      ]),
    ).toEqual([
      ["failed", "failed", []],
      ["duplicate", undefined, undefined],
      ["irrelevant", "irrelevant", []],
    ]);
    expect(data.dispatches[1]?.doc.capture?.captureId).toBe(duplicate.capture.captureId);
  });
});

describe("independent reads across optimistic storage", () => {
  it.each([false, true])(
    "waits for the candidate row even when writes are queued, terminal failure=%s",
    async (fail) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const app = await setup({
        store: new FixtureStore(async (collection) => {
          if (collection === "candidates") {
            await gate;
            if (fail) throw new PermanentStoreError("synthetic candidate failure");
          }
        }),
      });
      await app.run();
      await Promise.all([app.dispatches.flush(), app.deps.drones.flush()]);
      const id = app.deps.candidates.list()[0]!.id;
      try {
        const before = await app.persisted();
        expect(before.candidates).toEqual([]);
        const occurrence = allClaims(before.drones[0]!.doc)[0]!;
        const report = await assess([await observe(before, select(id, occurrence))], before);
        expect(report.candidates[0]?.predicates.candidate_row_observed.state).toBe("unavailable");
        expect(report.candidates[0]?.claims[0]?.predicates.claim_candidate_lineage.state).toBe(
          "unavailable",
        );
      } finally {
        release();
        await app.flush();
      }
      const after = await app.persisted();
      const occurrence = allClaims(after.drones[0]!.doc)[0]!;
      const report = await assess([await observe(after, select(id, occurrence))], after);
      expect(report.candidates[0]?.claims[0]?.predicates.claim_candidate_lineage.state).toBe(
        fail ? "unavailable" : "corroborated",
      );
    },
  );

  it("corroborates only the claim UUID that survived a revision conflict and replay", async () => {
    const store = new FixtureStore();
    const app = await setup({ store });
    const base = droneFixture();
    await store.put("drones", { ...base, summary: "concurrent edit" }, 0);
    const observedOptimisticIds: string[] = [];
    const upsert = app.deps.drones.upsert.bind(app.deps.drones);
    vi.spyOn(app.deps.drones, "upsert").mockImplementation((doc, replay) => {
      observedOptimisticIds.push(...allClaims(doc).map(({ claim }) => claim.id!));
      upsert(doc, replay);
    });
    await app.run();
    await app.flush();
    const data = await app.persisted();
    const persistedDrone = data.drones[0]!.doc;
    const match = allClaims(persistedDrone)[0]!;
    expect(persistedDrone.summary).toBe("concurrent edit");
    expect(observedOptimisticIds).not.toContain(match.claim.id);
    const id = data.candidates[0]!.doc.id;
    const live = await observe(data, select(id, match));
    const replayed = await observe(
      data,
      select(id, { ...match, claim: { ...match.claim, id: observedOptimisticIds[0]! } }),
    );
    const report = await assess([live, replayed], data);
    const findings = report.candidates[0]!.claims;
    expect(
      findings.find(({ claim }) => claim.claimId === observedOptimisticIds[0])?.predicates
        .claim_candidate_lineage.state,
    ).toBe("unavailable");
    expect(
      findings.find(({ claim }) => claim.claimId === match.claim.id)?.predicates
        .claim_candidate_lineage.state,
    ).toBe("corroborated");
  });
});
