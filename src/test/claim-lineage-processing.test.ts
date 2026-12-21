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
  captureFixture,
  droneFixture,
  extraction,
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
    for (const occurrence of persistedClaims) {
      const marker = occurrence.claim.processingLineage!;
      expect(marker).toMatchObject({
        attempt: { attemptId: attempt.attemptId },
        droneId: occurrence.droneId,
        specKey: occurrence.key,
        claimId: occurrence.claim.id,
      });
      const row = data.candidates.find(({ doc }) => doc.id === marker.candidateId)!.doc;
      expect(row.processingLineage?.attemptId).toBe(attempt.attemptId);
      expect(attempt.outputs.map(({ candidateId }) => candidateId)).toContain(marker.candidateId);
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
    mergeInto(candidate, "private-lark", queued.deps);
    queued.deps.candidates.update(candidate.id, { resolvedBy: "analyst" });
    await queued.flush();
    const later = await queued.persisted();
    const match = allClaims(later.drones[0]!.doc)[0]!;
    expect(match.claim.processingLineage).toMatchObject({
      candidateId: candidate.id,
      application: "later_resolution",
    });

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
    app.deps.candidates.update(first.id, { resolvedBy: "analyst" });
    const authored = addAnalystClaim(before.drones[0]!.doc, old.key, "3 kg", observedAt)!;
    app.deps.drones.upsert(authored);
    app.dispatches.update(rawDispatch.id, { status: "pending", reanalyze: true });
    await app.flush();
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
    // The candidate an analyst kept stays with the attempt that made it.
    const kept = after.candidates.find(({ doc }) => doc.id === first.id)!.doc;
    expect(kept.processingLineage?.attemptId).toBe(first.processingLineage?.attemptId);
  });

  it("clears the current manifest when a later analysis runs with instrumentation disabled", async () => {
    const app = await setup();
    await app.run();
    await app.flush();
    const first = await app.persisted();
    const id = first.candidates[0]!.doc.id;
    app.dispatches.update(rawDispatch.id, { status: "pending", reanalyze: true });
    await app.flush();
    await app.run(false);
    await app.flush();
    const next = await app.persisted();
    expect(next.dispatches[0]?.doc.processingLineage).toBeUndefined();
    expect(next.candidates.map(({ doc }) => doc.id)).not.toContain(id);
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
        expect(occurrence.claim.processingLineage?.candidateId).toBe(id);
      } finally {
        release();
        await app.flush();
      }
      const after = await app.persisted();
      expect(allClaims(after.drones[0]!.doc)[0]?.claim.processingLineage?.candidateId).toBe(id);
      expect(after.candidates.map(({ doc }) => doc.id)).toEqual(fail ? [] : [id]);
    },
  );

  it("stores a marker for the claim UUID that survived a revision conflict and replay", async () => {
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
    expect(match.claim.processingLineage).toMatchObject({
      candidateId: id,
      claimId: match.claim.id,
    });
  });
});
