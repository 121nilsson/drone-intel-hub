// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import { VERIFIER_VERSION } from "@/entities/drone/verification-check";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import { nullEchoRepo } from "@/shared/infra/null-repos/echo";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullVerificationRepo } from "@/shared/infra/null-repos/verification";
import { setServerServices } from "@/shared/infra/server-services.server";
import { undoGapSearch } from "@/shared/infra/sources/gap-undo.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { runServerVerification } from "@/shared/infra/verification/verify.server";
import { stampSearched } from "@/shared/infra/verification/search-witness.server";
import { claim, drone, spec } from "./verifier-rule-cases";

const PAGE = "gap-shop-example|web:https://shop.example/k7";
const TARGET = "figure:k7:range#2026-12-25T00:03:00.000Z";

const said = (id: string, source: string, sourceId: string): SpecClaim => ({
  ...claim({ raw: "80 km", value: 80, evidence: "a range of 80 km", sourceId }),
  id,
  source,
  verification: {
    state: "verified",
    verifierVersion: VERIFIER_VERSION,
    checks: [{ kind: "identity", rule: "identity.direct", verdict: "pass", applicable: true }],
  } as never,
});

/** The store as the server has it: `load` gives the newest posts only, the rest come by id. */
class WindowedStore extends LocalStorageStore {
  override async load(c: never) {
    const rows = await super.load(c);
    return (c as string) === "dispatches" ? ([] as never) : rows;
  }
  async loadByIds(c: never, ids: string[]) {
    return ((await super.load(c)) ?? []).filter((r: { doc: { id: string } }) =>
      ids.includes(r.doc.id),
    ) as never;
  }
}

async function world(over: { store?: LocalStorageStore; page?: Partial<RawDispatch> } = {}) {
  const store = over.store ?? new LocalStorageStore();
  const k7: Drone = {
    ...drone("k7", "Kestrel K7"),
    specs: [
      spec("range.max", "km", [
        said("c1", "Alpha Wire", "alpha|1"),
        said("c2", "shop.example · https://shop.example/k7", PAGE),
      ]),
    ],
    components: [{ part: "engine", manufacturer: "Rotax", origin: "AT", sourceId: PAGE } as never],
    manufacturer: "Shop Works",
    evolution: [
      {
        ...{ date: "2026-12-25T00:04:00.000Z", kind: "report", summary: "merged" },
        intake: { candidateId: "merged", added: ["manufacturer|Shop Works"] },
      } as never,
    ],
  };
  const page = {
    ...{ id: PAGE, sourceId: "gap-shop-example", sourceName: "shop.example", externalId: "x" },
    ...{ url: "https://shop.example/k7", text: "The Kestrel K7 has a range of 80 km." },
    ...{ createdAt: "2026-12-25T00:03:00.000Z", status: "processed", droneIds: ["k7"] },
    candidateIds: ["cand", "merged"],
    ...over.page,
  } as unknown as RawDispatch;
  await store.seed("drones", [k7]);
  await store.seed("dispatches", [page]);
  await store.seed("candidates", [
    { id: "cand", dispatchId: PAGE, status: "pending", extraction: { name: "K8" } } as never,
    {
      ...{ id: "merged", dispatchId: PAGE, status: "merged", resolvedInto: "k7" },
      ...{ resolvedBy: "auto", createdAt: "2026-12-25T00:03:30.000Z" },
      extraction: { name: "Kestrel K7", manufacturer: "Shop Works", specs: [], aliases: [] },
    } as never,
  ]);
  await store.seed("procurements", [
    { id: "deal", company: "Shop Works", source: "shop.example", sourceId: PAGE } as never,
    { id: "other", company: "Alpha", source: "Alpha Wire", sourceId: "alpha|1" } as never,
  ]);
  await store.seed("sources", []);
  const events = [
    {
      ...{ id: "e1", at: "2026-12-25T00:03:00.000Z", action: "gap_searched", targetId: TARGET },
      after: {
        ...{ kind: "missing_figure", key: "figure:k7:range", name: "Kestrel K7", droneId: "k7" },
        ...{ figure: "range", query: "Kestrel K7 range km", stored: [PAGE] },
      },
      reversible: true,
    },
  ] as unknown as AutonomyEvent[];
  setServerServices({
    backend: {
      kind: "postgres",
      capabilities: { revisions: true, sql: true },
      serverStorage: true,
      documents: async () => store as unknown as ServerDocumentStore,
      archiveCounts: async () => null,
    },
    echo: {
      ...nullEchoRepo,
      outletCollection: async () => [
        { outlet: "Alpha Wire", gap: 0, other: 9 },
        { outlet: "shop.example", gap: 1, other: 0 },
      ],
    },
    verification: nullVerificationRepo,
    ledger: {
      ...nullLedgerRepo,
      append: async (e: LedgerRecord) => {
        events.push({ ...e, id: `e${events.length + 1}` } as unknown as AutonomyEvent);
        return `e${events.length}`;
      },
      page: async ({ actions, target }) => ({
        events: events.filter((e) => actions!.includes(e.action) && e.targetId === target),
        nextCursor: null,
      }),
      markReversed: async (withdrawal, applied, _c, targetId) => {
        const by = events.find((e) => e.action === withdrawal && e.targetId === targetId)!;
        events.find((e) => e.action === applied && e.targetId === targetId)!.reversedBy = by.id;
      },
    },
  });
  return { store, events };
}

afterEach(() => setServerServices(null));

describe("taking a search back", () => {
  it("removes what its pages gave, sets them aside without their text, and says so once", async () => {
    const { store, events } = await world();
    expect(await undoGapSearch("figure:other#x")).toMatchObject({ withdrawn: false });
    expect(await undoGapSearch(TARGET)).toEqual({ withdrawn: true, reason: "taken back" });
    const k7 = (await store.load("drones"))![0]!.doc;
    expect(k7.specs[0]!.claims.map((c) => c.id)).toEqual(["c1"]);
    expect(k7.components).toEqual([]);
    expect(k7.manufacturer).not.toBe("Shop Works");
    expect(k7.evolution).toEqual([]);
    expect((await store.load("candidates"))!).toEqual([]);
    expect((await store.load("procurements"))!.map((p) => p.doc.id)).toEqual(["other"]);
    const post = (await store.load("dispatches"))![0]!.doc;
    expect(post).toMatchObject({ id: PAGE, status: "irrelevant", text: "", droneIds: [] });
    expect(events.at(-1)).toMatchObject({ action: "gap_search_undone", targetId: TARGET });
    expect(await undoGapSearch(TARGET)).toEqual({
      withdrawn: false,
      reason: "it is already taken back",
    });
    expect(events).toHaveLength(2);
  });

  it("reaches a page older than the posts the repository holds", async () => {
    const { store } = await world({ store: new WindowedStore() });
    expect(await undoGapSearch(TARGET)).toMatchObject({ withdrawn: true });
    const k7 = (await store.load("drones"))![0]!.doc;
    expect(k7.specs[0]!.claims.map((c) => c.id)).toEqual(["c1"]);
  });

  it.each([{ status: "pending" }, { reanalyze: true }] as Partial<RawDispatch>[])(
    "waits while a page is to be read: %o",
    async (page) => {
      const { events } = await world({ page });
      expect((await undoGapSearch(TARGET)).reason).toContain("waits to be read");
      expect(events).toHaveLength(1);
    },
  );
});

it("marks in the hourly run what an outlet we follow vouches for", async () => {
  const { store } = await world();
  await runServerVerification();
  const drones = new LocalDroneRepository();
  await drones.attach(store as never);
  expect(drones.list()[0]!.specs[0]!.claims[1]!.searchWitness?.by).toBe("known_outlet");
  expect(await stampSearched(drones, store as never)).toBe(0);
});
