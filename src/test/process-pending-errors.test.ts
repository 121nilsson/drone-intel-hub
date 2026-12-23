// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { processPending } from "@/shared/infra/ingest/auto-ingest";
import type { PipelineDeps } from "@/shared/infra/ingest/pipeline";
import type { DispatchRepository } from "@/shared/contracts/repository";
import type { RawDispatch } from "@/entities/dispatch/types";
import { ProviderOutageError, type IntelExtractor } from "@/shared/contracts/ai";
import { PROVIDER_OUTAGE_KINDS, providerErrorKind } from "@/shared/infra/ingest/auto-ingest";
import type { Candidate, Drone, Extraction, SpecClaim } from "@/entities/drone/types";
import {
  LocalCandidateRepository,
  LocalDroneRepository,
} from "@/shared/infra/storage/local-repository";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";

const row = (id: string, text: string): RawDispatch => ({
  id,
  sourceId: "s1",
  sourceName: "Source",
  externalId: id,
  url: `https://example.com/${id}`,
  text,
  createdAt: new Date().toISOString(),
  status: "pending",
});

const makeDispatches = (rows: RawDispatch[]) =>
  ({
    list: () => rows,
    pending: (n: number) => rows.filter((r) => r.status === "pending").slice(0, n),
    update: (id: string, patch: Partial<RawDispatch>) => {
      const r = rows.find((x) => x.id === id);
      if (r) Object.assign(r, patch);
    },
    add: () => true,
  }) as unknown as DispatchRepository;

const okExtraction = (name: string): Extraction =>
  ({
    name,
    aliases: [],
    operators: [],
    specs: [],
    rfBands: [],
    systems: [],
    confidence: 0.9,
    rationale: "test",
  }) as Extraction;

/** Throws for posts containing `failMarker`, extracts a normal system for everything else. */
const extractor = (failMarker: string, msg: string): IntelExtractor => ({
  tier: 1,
  label: "mixed",
  extract: async (raw: string) => {
    if (raw.includes(failMarker)) throw new Error(msg);
    return okExtraction("Geran-2");
  },
});

const deps = (tier1: IntelExtractor): PipelineDeps =>
  ({
    drones: {
      list: () => [] as Drone[],
      get: () => undefined,
      upsert: () => {},
      remove: () => {},
      search: () => [] as Drone[],
    },
    candidates: {
      list: () => [] as Candidate[],
      add: () => {},
      update: () => {},
      remove: () => {},
    },
    tier1,
    tier2: tier1,
    escalationThreshold: 0.6,
    autoMergeThreshold: 0.85,
  }) as PipelineDeps;

describe("processPending error handling", () => {
  it("publishes a rerun that moves a post from one catalog entry to another, and retries a failed write", async () => {
    localStorage.clear();
    const dispatch: RawDispatch = {
      ...row("rerun", "A drone report about fixture systems"),
      reanalyze: true,
      candidateIds: ["prior"],
      droneIds: ["first"],
      analysisFingerprint: "previous",
    };
    const original: SpecClaim = {
      id: "original",
      value: 30,
      source: "Fixture",
      sourceId: dispatch.id,
      date: dispatch.createdAt,
      evidence: "First passage",
    };
    const first: Drone = {
      id: "first",
      name: "First Fixture",
      aliases: [],
      domain: "Air",
      origin: "SE",
      operators: [],
      propulsion: "Unknown",
      summary: "",
      rf: [],
      components: [],
      evolution: [],
      counterpartIds: [],
      createdAt: dispatch.createdAt,
      updatedAt: dispatch.createdAt,
      specs: [{ key: "speed", label: "Maximum speed", claims: [original], discoveredBy: "ai" }],
    };
    const second: Drone = { ...first, id: "second", name: "Second Fixture", specs: [] };
    const prior: Candidate = {
      id: "prior",
      raw: dispatch.text,
      source: "Fixture",
      createdAt: dispatch.createdAt,
      dispatchId: dispatch.id,
      tier: 1,
      status: "discarded",
      extraction: okExtraction(first.name),
    };
    const store = new LocalStorageStore();
    await store.seed("drones", [first, second]);
    await store.seed("candidates", [prior]);
    const drones = new LocalDroneRepository();
    const candidates = new LocalCandidateRepository();
    await drones.attach(store);
    await candidates.attach(store);
    const dispatches = makeDispatches([dispatch]);
    const run = (target: Drone) =>
      processPending(
        dispatches,
        {
          ...deps({
            tier: 1,
            label: "local fixture",
            extract: async () => ({ ...okExtraction(target.name), matchId: target.id }),
          }),
          drones,
          candidates,
        },
        1,
      );
    // The write that retires the post's claim on the first entry fails: nothing is lost, the
    // post stays queued as a reanalysis with its previous links, and it spends an attempt.
    const put = vi
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .spyOn(drones as any, "editConfirmed")
      .mockRejectedValueOnce(new Error("Injected write failure"));
    expect(await run(second)).toMatchObject({ failed: 1, processed: 0 });
    expect(put).toHaveBeenCalled();
    await candidates.flush();
    expect(dispatch).toMatchObject({
      status: "pending",
      error: expect.stringMatching(/Injected/),
      attempts: 1,
      reanalyze: true,
      candidateIds: ["prior"],
      droneIds: ["first"],
      analysisFingerprint: "previous",
    });
    expect((await store.load("drones"))?.map(({ doc }) => doc)).toEqual([first, second]);
    expect((await store.load("candidates"))?.map(({ doc }) => doc)).toEqual([prior]);

    // The retry publishes to both entries: the claim leaves the first, and the post now files
    // under the second.
    expect(await run(second)).toMatchObject({ failed: 0, processed: 1 });
    await candidates.flush();
    expect(dispatch).toMatchObject({ status: "processed", reanalyze: false, droneIds: ["second"] });
    const drones2 = (await store.load("drones"))?.map(({ doc }) => doc) ?? [];
    expect(drones2.find((d) => d.id === "first")?.specs).toEqual([]);
    const saved = (await store.load("candidates"))?.map(({ doc }) => doc) ?? [];
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ dispatchId: dispatch.id, resolvedInto: "second" });
    expect(dispatch.candidateIds).toEqual([saved[0]!.id]);
  });

  it("keeps the original placements and concurrent reviews stored through a failed reanalysis and retry", async () => {
    localStorage.clear();
    const dispatch = { ...row("rerun", "A drone report about fixture system"), reanalyze: true };
    const verdict = { verdict: "confirmed", by: "analyst", at: "2026-10-01" } as const;
    const original: SpecClaim = {
      id: "original",
      value: 30,
      source: "Fixture",
      sourceId: dispatch.id,
      date: "2026-10-01",
      evidence: "First passage",
      sourceUnit: "km/h",
      review: verdict,
      lineage: { promptVersion: "fixture" },
    };
    const another: SpecClaim = {
      id: "independent",
      value: original.value,
      source: original.source,
      sourceId: "another",
      date: original.date,
      evidence: "Second passage",
    };
    const system: Drone = {
      id: "fixture",
      name: "Fixture",
      aliases: [],
      domain: "Air",
      origin: "SE",
      operators: [],
      propulsion: "Unknown",
      summary: "",
      rf: [],
      components: [],
      evolution: [],
      counterpartIds: [],
      createdAt: dispatch.createdAt,
      updatedAt: dispatch.createdAt,
      specs: [
        {
          key: "speed",
          label: "Maximum speed",
          semantic: "speed.max",
          claims: [original],
          discoveredBy: "ai",
        },
        {
          key: "speed",
          label: "Cruise speed",
          semantic: "speed.cruise",
          claims: [another],
          discoveredBy: "ai",
        },
      ],
    };
    const store = new LocalStorageStore();
    await store.seed("drones", [system]);
    const drones = new LocalDroneRepository();
    const analyst = new LocalDroneRepository();
    await drones.attach(store);
    await analyst.attach(store);
    const tier1: IntelExtractor = {
      tier: 1,
      label: "failure fixture",
      extract: async (_text, catalog) => {
        expect(catalog[0]?.specs.map((s) => s.claims)).toEqual([
          [expect.objectContaining({ id: "independent" })],
        ]);
        expect((await store.load("drones"))?.[0]?.doc.specs[0]?.claims).toEqual([original]);
        await analyst.confirmed.edit(system.id, (fresh) => ({
          ...fresh,
          specs: [
            fresh.specs[0]!,
            { ...fresh.specs[1]!, claims: [{ ...another, review: verdict }] },
          ],
        }));
        throw new Error("Injected extraction failure after the analyst edit");
      },
    };
    const dispatches = makeDispatches([dispatch]);
    for (let attempt = 0; attempt < 2; attempt++) {
      const report = await processPending(dispatches, { ...deps(tier1), drones }, 1);
      expect(report.failed).toBe(1);
      expect(dispatch.error).toMatch(/Injected extraction failure/);
      const saved = (await store.load("drones"))?.[0]?.doc;
      expect(saved?.specs.map(({ semantic, claims }) => [semantic, claims])).toEqual([
        ["speed.max", [original]],
        ["speed.cruise", [{ ...another, review: verdict }]],
      ]);
    }
  });

  it("continues the batch after a document-specific failure", async () => {
    // A parse bug or unexpected extraction shape says nothing about the next document:
    // only that post is retried, the rest of the queue is not starved.
    const rows = [
      row("a", "Alpha drone post about a Lancet strike"),
      row("b", "Bravo drone post about a Geran strike"),
    ];
    const dispatches = makeDispatches(rows);
    const rep = await processPending(
      dispatches,
      deps(extractor("Alpha", "Extraction produced an unexpected shape")),
      10,
    );
    expect(rep.processed).toBe(1);
    expect(rep.failed).toBe(1);
    // The batch did not stop, so there is no stopReason for the cooldown logic to key off.
    expect(rep.stopReason).toBeUndefined();
    expect(rows[0]!.status).toBe("pending");
    expect(rows[0]!.attempts).toBe(1);
    expect(rows[1]!.status).toBe("processed");
  });

  it.each(["Provider rate limit (429)", "Provider credits (402)", "Provider auth (401)"])(
    "stops the batch on a provider outage: %s",
    async (msg) => {
      const rows = [
        row("a", "Alpha drone post about a Lancet strike"),
        row("b", "Bravo drone post about a Geran strike"),
      ];
      const dispatches = makeDispatches(rows);
      const rep = await processPending(dispatches, deps(extractor("Alpha", msg)), 10);
      expect(rep.processed).toBe(0);
      expect(rep.failed).toBe(1);
      expect(rep.stopReason).toBeTruthy();
      // The outage also applies to the rest of the batch: it was never started.
      expect(rows[1]!.status).toBe("pending");
    },
  );

  it("does not stop the batch on a document-level timeout or network error", async () => {
    const rows = [
      row("a", "Alpha drone post, oversized and slow"),
      row("b", "Bravo drone post about a Geran strike"),
    ];
    const dispatches = makeDispatches(rows);
    const rep = await processPending(dispatches, deps(extractor("Alpha", "Provider timeout")), 10);
    expect(rep.processed).toBe(1);
    expect(rep.failed).toBe(1);
    expect(rows[1]!.status).toBe("processed");
  });
});

describe("processPending when every provider is out", () => {
  const outage = (msg: string): IntelExtractor => ({
    tier: 1,
    label: "outage",
    extract: async () => {
      throw new ProviderOutageError(msg);
    },
  });

  it.each([
    "All providers unavailable. Last error: Provider rate limit (429). Tried: nvidia:x, groq:y.",
    // The last provider's error alone would not read as an outage; the stop reason still must.
    "All providers unavailable. Cooling down: nvidia (credits, 900s), groq (auth, 300s).",
  ])("keeps the post pending without spending an attempt, and stops: %s", async (msg) => {
    const rows = [
      row("a", "Alpha drone post about a Lancet strike"),
      row("b", "Bravo drone post about a Geran strike"),
    ];
    const dispatches = makeDispatches(rows);
    const rep = await processPending(dispatches, { ...deps(outage(msg)), deferOnOutage: true }, 10);

    expect(rep.processed).toBe(0);
    expect(rows[0]!.status).toBe("pending");
    expect(rows[0]!.attempts).toBeUndefined();
    expect(rows[1]!.status).toBe("pending");
    // source-sync keys its cooldown off this.
    const kind = providerErrorKind(rep.stopReason ?? "");
    expect(kind && PROVIDER_OUTAGE_KINDS.has(kind)).toBe(true);
  });
});
it("stops extraction at its own share without a reason that cools the whole sync down", async () => {
  const rows = [row("a", "Alpha drone post about a Lancet strike"), row("b", "Bravo drone post")];
  const tier1 = extractor("never", "unused");
  const retry = new Date(Date.now() + 3600000).toISOString();
  tier1.extract = async () => {
    throw new ProviderOutageError("All providers unavailable.", retry, false, true);
  };
  const rep = await processPending(
    makeDispatches(rows),
    { ...deps(tier1), deferOnOutage: true },
    10,
  );
  expect(rep).toMatchObject({ processed: 0, failed: 1, extractionSpent: true });
  expect(rep.stopReason).toContain("share of the day");
  // source-sync writes a cooldown for these two, and a cooldown stops triage as well.
  expect(providerErrorKind(rep.stopReason!)).toBeNull();
  expect(rep.stopReason).not.toMatch(/^AI budget deferred until/);
  expect(rows[0]).toMatchObject({ status: "pending" });
  expect(rows[0]!.attempts).toBeUndefined();
});
it("defers just the oversized post and keeps the remaining batch moving", async () => {
  const rows = [row("a", "Alpha drone report"), row("b", "Bravo drone report")];
  const tier1 = extractor("never", "unused");
  const retry = new Date(Date.now() + 3600000).toISOString();
  tier1.extract = async (raw) => {
    if (raw.includes("Alpha")) throw new ProviderOutageError("AI budget deferred", retry, true);
    return okExtraction("Bravo");
  };
  const report = await processPending(
    makeDispatches(rows),
    { ...deps(tier1), deferOnOutage: true },
    10,
  );
  expect(report.stopReason).toBeUndefined();
  expect(rows[0]!.status).toBe("pending");
  expect(rows[0]!.attempts).toBeUndefined();
  expect(rows[0]!.budgetRetryMs).toBeGreaterThan(Date.now());
  expect(rows[1]!.status).toBe("processed");
});
