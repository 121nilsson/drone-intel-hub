// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { catalogueView } from "@/entities/drone/identity-group";
import type { AliasClaim, Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { CatalogAction, CatalogActionRepo } from "@/shared/contracts/catalog-action-repo";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import { unmergeDrone } from "@/shared/infra/catalog/merge";
import { runMergePromotion } from "@/shared/infra/identity/merge-promotion.server";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullVerificationRepo } from "@/shared/infra/null-repos/verification";
import { setServerServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";

const NOW = new Date("2026-12-06T12:00:00Z");
const DAY = 24 * 3_600_000;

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

/** A system review proposed that the entry is the same as `otherId`: what makes the pair a candidate. */
const sameAs = (other: string, otherId: string): Partial<Drone> => ({
  identityReview: {
    at: "2026-12-01T00:00:00Z",
    claims: 1,
    posts: 2,
    aliases: 0,
    relations: [{ kind: "same_as", other, otherId, quote: "q", postId: "p1" }],
  },
});
const wiki = (id: string): Partial<Drone> => ({
  reference: {
    wikidataId: id,
    alsoIds: [],
    lang: "en",
    title: id,
    revisionId: 1,
    url: `https://www.wikidata.org/wiki/${id}`,
    license: "CC BY-SA 4.0",
    importedAt: "2026-01-01T00:00:00.000Z",
  },
});
const row = (id: string, sourceName: string, text: string): VerificationPostRow => ({
  id,
  sourceName,
  url: `https://example.test/${id}`,
  text,
  contentHash: null,
});
const supportive = [
  row("p1", "Militarnyi", "Geran-2 (Shahed-136) struck Kyiv overnight."),
  row("p2", "TWZ", "Iran's Shahed-136, also known as Geran-2, was used again."),
];

function memoryJournal(): CatalogActionRepo & { rows: Map<string, CatalogAction> } {
  const rows = new Map<string, CatalogAction>();
  let n = 0;
  const move = (id: string, from: CatalogAction["status"], patch: Partial<CatalogAction>) => {
    const r = rows.get(id);
    if (!r || r.status !== from) return false;
    rows.set(id, { ...r, ...patch });
    return true;
  };
  return {
    rows,
    async begin(a) {
      const id = `act-${++n}`;
      rows.set(id, {
        ...a,
        id,
        at: NOW.toISOString(),
        status: "intent",
        ledgerEventId: null,
        revertedAt: null,
        revertedBy: null,
      });
      return id;
    },
    async markApplied(id, left) {
      const r = rows.get(id);
      return move(id, "intent", { status: "applied", forward: { ...r!.forward, left } });
    },
    async markFailed(id) {
      return move(id, "intent", { status: "failed" });
    },
    async markReverted(id, by) {
      return move(id, "applied", { status: "reverted", revertedBy: by });
    },
    async linkLedgerEvent() {},
    async get(id) {
      return rows.get(id) ?? null;
    },
    async openIntents() {
      return [];
    },
  };
}

/** The catalogue, the archive and the ledger faked; returns what the loop wrote. */
async function setup(
  drones: Drone[],
  posts: VerificationPostRow[] = [],
  dispatches: RawDispatch[] = [],
) {
  const store = new LocalStorageStore();
  await store.seed("drones", drones);
  await store.seed("candidates", []);
  await store.seed("dispatches", dispatches);
  Object.assign(store, {
    loadByIds: async (c: "drones" | "dispatches", ids: string[]) =>
      ((await store.load(c)) ?? []).filter((v) => ids.includes((v.doc as { id: string }).id)),
  });
  const events: LedgerRecord[] = [];
  const journal = memoryJournal();
  const writes: string[] = [];
  const put = store.put.bind(store);
  Object.assign(store, {
    put: async (c: string, doc: { id: string; viewOf?: unknown }, rev: number | null) => {
      if (c === "drones") writes.push(doc.id);
      return (put as (...a: unknown[]) => Promise<number>)(c, doc, rev);
    },
  });
  const backend = {
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () => store as unknown as ServerDocumentStore,
    archiveCounts: async () => null,
  } satisfies StorageBackend;
  const services = {
    backend,
    verification: { ...nullVerificationRepo, postsMentioning: async () => posts },
    ledger: { ...nullLedgerRepo, append: async (e: LedgerRecord) => (events.push(e), null) },
    catalogActions: journal,
  };
  setServerServices(services);
  return {
    /** What the archive says from now on. */
    reports: (now: VerificationPostRow[]) =>
      setServerServices({
        ...services,
        verification: { ...nullVerificationRepo, postsMentioning: async () => now },
      }),
    events,
    journal,
    writes,
    store,
    stored: async (id: string) =>
      ((await store.load("drones")) ?? []).find((d) => d.doc.id === id)!.doc,
    all: async () => ((await store.load("drones")) ?? []).map((d) => d.doc),
  };
}

beforeEach(() => vi.unstubAllEnvs());
afterEach(() => {
  vi.unstubAllEnvs();
  setServerServices(null);
});

describe("runMergePromotion", () => {
  it("merges a pair that shares a Wikidata item as a redirect on the donor, with a ledger event", async () => {
    const env = await setup([
      drone("tb2", "Bayraktar TB2", wiki("Q1")),
      drone("tb-2", "TB-2", wiki("Q1")),
    ]);
    const r = await runMergePromotion({ now: NOW });
    expect(r.applied).toHaveLength(1);
    const keeperId = r.applied[0]!.split("->")[1]!;
    const donorId = r.applied[0]!.split("->")[0]!;
    const donor = await env.stored(donorId);
    expect(donor).toMatchObject({ mergedInto: keeperId, mergedBy: "auto" });
    expect(donor.mergeAuto).toMatchObject({ into: keeperId, evidence: { wikidata: "Q1" } });
    expect(donor.mergeReview).toBeUndefined();
    // The keeper's document is untouched, and only the donor's document was written.
    expect((await env.stored(keeperId)).mergedInto).toBeUndefined();
    expect(env.writes).toEqual([donorId]);
    expect(env.events).toHaveLength(1);
    expect(env.events[0]).toMatchObject({
      action: "merge_auto_applied",
      actorKind: "system",
      targetId: donorId,
      reversible: true,
    });
    // The journal holds the donor as it was, so the merge has an exact inverse.
    const [action] = [...env.journal.rows.values()];
    expect(action).toMatchObject({ kind: "merge_auto", status: "applied" });
    expect(action!.inverse.ops[0]!.doc!.mergedInto).toBeUndefined();
  });

  it("merges on two independent sources stating the names equivalent", async () => {
    const env = await setup(
      [
        drone("shahed-136", "Shahed-136", {
          ...sameAs("Geran-2", "geran-2"),
          specs: [
            {
              key: "speed",
              label: "Speed",
              unit: "km/h",
              discoveredBy: "ai",
              claims: [{ id: "c1", value: 185, source: "A", date: "2026-02-01" } as SpecClaim],
            } as SpecAttribute,
          ],
        }),
        drone("geran-2", "Geran-2"),
      ],
      supportive,
    );
    const r = await runMergePromotion({ now: NOW });
    expect(r.applied).toEqual(["geran-2->shahed-136"]);
    expect((await env.stored("geran-2")).mergeAuto?.evidence).toMatchObject({
      equivalenceSources: 2,
      rivalSources: 0,
    });
  });

  it("reads the reports under the donor's verified alias when its own name settles nothing", async () => {
    const alias = (name: string, over: Partial<AliasClaim> = {}): AliasClaim => ({
      id: `alias-${name}`,
      alias: name,
      status: "verified",
      firstSeen: "2026-01-01T00:00:00.000Z",
      ...over,
    });
    const env = await setup([
      drone("shahed-136", "Shahed-136", sameAs("Герань-2", "x-geran")),
      drone("x-geran", "Герань-2", {
        aliasClaims: [alias("Geran-2"), alias("Geran-5", { status: "candidate" }), alias("Drone")],
      }),
    ]);
    const read: string[] = [];
    const { serverServices } = await import("@/shared/infra/server-services.server");
    const services = serverServices();
    setServerServices({
      ...services,
      verification: {
        ...services.verification,
        postsMentioning: async (name: string) => {
          read.push(name);
          return name === "Geran-2" ? supportive : [];
        },
      },
    });
    const r = await runMergePromotion({ now: NOW });
    expect(read).toEqual(["Герань-2", "Geran-2"]);
    expect(r.applied).toEqual(["x-geran->shahed-136"]);
    const marker = (await env.stored("x-geran")).mergeAuto!;
    expect(marker.evidence).toMatchObject({ equivalenceSources: 2, readUnder: "Geran-2" });
    expect(marker.reasons.join()).toMatch(/"Geran-2" \(a verified alias of Герань-2\)/);
  });

  it("changes nothing when the switch is off", async () => {
    vi.stubEnv("IDENTITY_MERGE", "off");
    const env = await setup([drone("a", "Alpha", wiki("Q1")), drone("b", "Beta", wiki("Q1"))]);
    const r = await runMergePromotion({ now: NOW });
    expect(r).toMatchObject({ ran: false, applied: [] });
    expect(env.writes).toEqual([]);
    expect(env.events).toEqual([]);
  });

  it("refuses a pair with a hard block, whatever the reports say", async () => {
    const env = await setup(
      [
        drone("shahed-136", "Shahed-136", { distinctFrom: ["geran-2"] }),
        drone("geran-2", "Geran-2"),
      ],
      supportive,
    );
    const r = await runMergePromotion({ now: NOW });
    expect(r.applied).toEqual([]);
    expect(env.writes).toEqual([]);
  });

  it("does not merge when the keeper gains a hard block while the run reads the reports", async () => {
    const env = await setup(
      [
        drone("shahed-136", "Shahed-136", sameAs("Geran-2", "geran-2")),
        drone("geran-2", "Geran-2"),
      ],
      supportive,
    );
    const { serverServices } = await import("@/shared/infra/server-services.server");
    const services = serverServices();
    setServerServices({
      ...services,
      verification: {
        ...services.verification,
        postsMentioning: async () => {
          // An analyst marks the keeper (the lower id) as a different system while the archive is read.
          const keeper = ((await env.store.load("drones")) ?? []).find(
            (r) => r.doc.id === "geran-2",
          )!;
          await env.store.put(
            "drones",
            { ...keeper.doc, distinctFrom: ["shahed-136"] },
            keeper.rev,
          );
          return supportive;
        },
      },
    });
    const r = await runMergePromotion({ now: NOW });
    expect(r.applied).toEqual([]);
    expect((await env.stored("shahed-136")).mergedInto).toBeUndefined();
    expect(env.events.filter((e) => e.action === "merge_auto_applied")).toEqual([]);
  });

  it("applies no more than the cap in one run", async () => {
    const env = await setup([
      drone("a1", "Alpha One", wiki("Q1")),
      drone("a2", "Alpha Uno", wiki("Q1")),
      drone("b1", "Bravo One", wiki("Q2")),
      drone("b2", "Bravo Uno", wiki("Q2")),
      drone("c1", "Charlie One", wiki("Q3")),
      drone("c2", "Charlie Uno", wiki("Q3")),
    ]);
    // A fresh ledger gives cap 1.
    const first = await runMergePromotion({ now: NOW });
    expect(first.applied).toHaveLength(1);
    const second = await runMergePromotion({
      now: new Date(NOW.getTime() + 3_600_000),
      maxApply: 2,
    });
    expect(second.applied).toHaveLength(2);
    expect(env.events.filter((e) => e.action === "merge_auto_applied")).toHaveLength(3);
  });

  it("reads the pair with the most tension first, and does not read a refused pair again for a day", async () => {
    const env = await setup([
      drone("x1", "Xray 5", sameAs("Xray-5", "x2")),
      drone("x2", "Xray-5", { origin: "RU" }),
      drone("y1", "Yankee 7"),
      drone("y2", "Yankee-7", { origin: "RU" }),
    ]);
    // An hour whose rotation would start at the other pair: tension has to be what moves x first.
    let now = NOW;
    while (Math.floor(now.getTime() / 3_600_000) % 2 === 0)
      now = new Date(now.getTime() + 3_600_000);
    const first = await runMergePromotion({ now, maxChecks: 1 });
    expect(first).toMatchObject({ checked: 1, applied: [] });
    expect((await env.stored("x1")).mergeChecks).toEqual([
      { pair: "x1|x2", at: now.toISOString() },
    ]);
    expect((await env.stored("y1")).mergeChecks).toBeUndefined();

    // The refused pair is left alone, so the next hour reads the other one.
    const later = new Date(now.getTime() + 3_600_000);
    await runMergePromotion({ now: later, maxChecks: 1 });
    expect((await env.stored("y1")).mergeChecks).toEqual([
      { pair: "y1|y2", at: later.toISOString() },
    ]);
    expect((await env.stored("x1")).mergeChecks?.[0]?.at).toBe(now.toISOString());

    // Both were refused within the day: nothing is read. A day on, the tense pair is read again.
    const third = await runMergePromotion({
      now: new Date(now.getTime() + 2 * 3_600_000),
      maxChecks: 1,
    });
    expect(third.checked).toBe(0);
    const nextDay = new Date(now.getTime() + 25 * 3_600_000);
    const fourth = await runMergePromotion({ now: nextDay, maxChecks: 1 });
    expect(fourth.checked).toBe(1);
    expect((await env.stored("x1")).mergeChecks?.[0]?.at).toBe(nextDay.toISOString());
    expect(env.events).toEqual([]);
  });

  it("merges a pair the catalogue alone settles, although its reports were refused within the day", async () => {
    const nicknamed = drone("fp-5", "FP-5", {
      origin: "UA",
      aliasClaims: [
        { id: "alias-f", alias: "Фламинго", status: "verified", firstSeen: "2026-11-01T00:00:00Z" },
      ],
      mergeChecks: [
        { pair: "fp-5|fp-5-flamingo", at: new Date(NOW.getTime() - 3_600_000).toISOString() },
      ],
    });
    const env = await setup([nicknamed, drone("fp-5-flamingo", "FP-5 Flamingo", { origin: "??" })]);
    const r = await runMergePromotion({ now: NOW });
    expect(r).toMatchObject({ checked: 0, applied: ["fp-5-flamingo->fp-5"], cautioned: 1 });
    expect((await env.stored("fp-5-flamingo")).mergedInto).toBe("fp-5");
  });

  it("applies at most one cautioned merge in a run", async () => {
    const env = await setup([
      drone("a1", "Alpha One", { ...wiki("Q1"), domain: "Air" }),
      drone("a2", "Alpha Uno", { ...wiki("Q1"), domain: "Sea" }),
      drone("b1", "Bravo One", { ...wiki("Q2"), domain: "Air" }),
      drone("b2", "Bravo Uno", { ...wiki("Q2"), domain: "Sea" }),
      drone("c1", "Charlie One", wiki("Q3")),
      drone("c2", "Charlie Uno", wiki("Q3")),
    ]);
    const r = await runMergePromotion({ now: NOW, maxApply: 10 });
    expect(r.cautioned).toBe(1);
    // One cautioned merge, and the plain one beside it.
    expect(r.applied).toHaveLength(2);
    const cautionedDonors = (await env.all()).filter((d) => d.mergeAuto?.cautions.length);
    expect(cautionedDonors).toHaveLength(1);
  });

  it("does not look at a recent merge, and withdraws one whose reason is gone", async () => {
    const env = await setup(
      [
        drone("shahed-136", "Shahed-136", {
          ...sameAs("Geran-2", "geran-2"),
          createdAt: "2025-01-01T00:00:00.000Z",
        }),
        drone("geran-2", "Geran-2"),
      ],
      supportive,
    );
    expect((await runMergePromotion({ now: NOW })).applied).toEqual(["geran-2->shahed-136"]);

    // Within a day: not rechecked.
    const soon = await runMergePromotion({ now: new Date(NOW.getTime() + 3_600_000) });
    expect(soon).toMatchObject({ checked: 0, withdrawn: [] });

    // A day on the archive still says so: the merge stands and the check is dated.
    const later = new Date(NOW.getTime() + DAY + 1000);
    const kept = await runMergePromotion({ now: later });
    expect(kept.withdrawn).toEqual([]);
    expect((await env.stored("geran-2")).mergeAuto?.checkedAt).toBe(later.toISOString());

    // The reports go away: the reason is gone, so the merge is withdrawn.
    env.reports([]);
    const gone = await runMergePromotion({ now: new Date(later.getTime() + DAY + 1000) });
    expect(gone.withdrawn).toEqual(["geran-2"]);
    const donor = await env.stored("geran-2");
    expect(donor.mergedInto).toBeUndefined();
    expect(donor.mergeAuto).toMatchObject({ revokedAt: expect.any(String) });
    expect(donor.mergeAuto?.revokedReason).toMatch(/no reason holds/);
    const unapplied = env.events.filter((e) => e.action === "merge_auto_unapplied");
    expect(unapplied).toHaveLength(1);
    expect(unapplied[0]).toMatchObject({ actorKind: "system", targetId: "geran-2" });
    // The settle step removed the marker once it had re-filed.
    expect(donor.mergeUndone).toBeUndefined();
  });

  it("withdraws a merge when a hard block appears, and leaves an analyst's merge alone", async () => {
    const env = await setup(
      [
        drone("a1", "Alpha One", wiki("Q1")),
        drone("a2", "Alpha Uno", wiki("Q1")),
        drone("m1", "Mike One", { mergedInto: "m2", mergedAt: "2026-02-01", mergedBy: "analyst" }),
        drone("m2", "Mike Two"),
      ],
      [],
    );
    const first = await runMergePromotion({ now: NOW });
    expect(first.applied).toHaveLength(1);
    const donorId = first.applied[0]!.split("->")[0]!;
    const keeperId = first.applied[0]!.split("->")[1]!;
    // An analyst now says the two are different systems.
    const keeper = await env.stored(keeperId);
    const row = ((await env.store.load("drones")) ?? []).find((d) => d.doc.id === keeperId)!;
    await env.store.put("drones", { ...keeper, distinctFrom: [donorId] }, row.rev);
    const later = await runMergePromotion({ now: new Date(NOW.getTime() + DAY + 1000) });
    expect(later.withdrawn).toEqual([donorId]);
    expect((await env.stored(donorId)).mergeAuto?.revokedReason).toMatch(/different system/);
    // The analyst's merge was never rechecked.
    expect((await env.stored("m1")).mergedInto).toBe("m2");
    expect(later.checked).toBe(1);
  });

  it("an analyst's undo of an automatic merge blocks that pair for good and writes the ledger event", async () => {
    const drones = [drone("a", "Alpha", wiki("Q1")), drone("b", "Beta", wiki("Q1"))];
    const env = await setup(drones);
    const first = await runMergePromotion({ now: NOW });
    const [donorId, keeperId] = first.applied[0]!.split("->") as [string, string];

    // The analyst unmerges through the catalogue operation.
    const repo = new LocalDroneRepository();
    await repo.attach(
      (await (
        await import("@/shared/infra/server-services.server")
      )
        .serverServices()
        .backend.documents()) as never,
    );
    await unmergeDrone(donorId, { drones: repo }, new Date(NOW.getTime() + 1000).toISOString());
    await repo.flush();
    const undone = await env.stored(donorId);
    expect(undone.mergedInto).toBeUndefined();
    expect(undone.mergeReview).toMatchObject({
      verdict: "rejected",
      by: "analyst",
      with: keeperId,
    });
    expect(undone.mergeUndone).toMatchObject({ by: "analyst", from: keeperId, unrecorded: true });

    // The next run records it as a reversal, then never merges the pair again.
    const next = await runMergePromotion({ now: new Date(NOW.getTime() + 2 * 3_600_000) });
    expect(next.applied).toEqual([]);
    const unapplied = env.events.filter((e) => e.action === "merge_auto_unapplied");
    expect(unapplied).toHaveLength(1);
    expect(unapplied[0]).toMatchObject({
      actor: "analyst",
      actorKind: "analyst",
      targetId: donorId,
    });
    expect((await env.stored(donorId)).mergeUndone).toBeUndefined();
    const again = await runMergePromotion({ now: new Date(NOW.getTime() + 10 * DAY) });
    expect(again.applied).toEqual([]);
    expect(env.events.filter((e) => e.action === "merge_auto_unapplied")).toHaveLength(1);
  });

  it("finishes an analyst's undo with the switch off: the ledger event, and no merge", async () => {
    const env = await setup([drone("a", "Alpha", wiki("Q1")), drone("b", "Beta", wiki("Q1"))]);
    const first = await runMergePromotion({ now: NOW });
    const [donorId] = first.applied[0]!.split("->") as [string, string];
    const repo = new LocalDroneRepository();
    await repo.attach(env.store as never);
    await unmergeDrone(donorId, { drones: repo }, new Date(NOW.getTime() + 1000).toISOString());
    await repo.flush();

    vi.stubEnv("IDENTITY_MERGE", "off");
    const next = await runMergePromotion({ now: new Date(NOW.getTime() + 2 * 3_600_000) });
    expect(next).toMatchObject({ ran: false, reason: "switched off", applied: [] });
    expect(env.events.filter((e) => e.action === "merge_auto_unapplied")).toMatchObject([
      { actorKind: "analyst", targetId: donorId },
    ]);
    expect((await env.stored(donorId)).mergeUndone).toBeUndefined();
  });

  it("hands back the posts filed under the keeper since the merge that name only the donor", async () => {
    const dispatch = (id: string, status: RawDispatch["status"] = "processed"): RawDispatch =>
      ({
        id,
        sourceId: "s",
        sourceName: "Outlet",
        externalId: id,
        url: "https://example.test",
        text: "text",
        createdAt: "2026-03-01",
        status,
      }) as RawDispatch;
    const filed = (id: string, quote: string, sourceId: string): SpecClaim =>
      ({
        id,
        value: 100,
        source: "Outlet",
        sourceId,
        evidence: quote,
        date: "2026-12-07",
      }) as SpecClaim;
    const keeper = drone("shahed-136", "Shahed-136", {
      ...sameAs("Geran-2", "geran-2"),
      specs: [
        {
          key: "speed",
          label: "Speed",
          unit: "km/h",
          discoveredBy: "ai",
          claims: [
            filed("c-donor", "The Geran-2 flew at 100 km/h.", "post-donor"),
            filed("c-keeper", "The Shahed-136 flew at 100 km/h.", "post-keeper"),
          ],
        } as SpecAttribute,
      ],
    });
    const env = await setup([keeper, drone("geran-2", "Geran-2")], supportive, [
      dispatch("post-donor"),
      dispatch("post-keeper"),
    ]);
    expect((await runMergePromotion({ now: NOW })).applied).toEqual(["geran-2->shahed-136"]);
    // The reports stop supporting it: the merge is withdrawn and the donor-only post is re-read.
    env.reports([]);
    const r = await runMergePromotion({ now: new Date(NOW.getTime() + DAY + 1000) });
    expect(r.withdrawn).toEqual(["geran-2"]);
    expect(r.requeued).toBe(1);
    const posts = ((await env.store.load("dispatches")) ?? []).map((d) => d.doc as RawDispatch);
    expect(posts.find((p) => p.id === "post-donor")).toMatchObject({
      status: "pending",
      reanalyze: true,
    });
    expect(posts.find((p) => p.id === "post-keeper")?.status).toBe("processed");
  });

  it("never writes a catalogue view, and touches only the donor's document", async () => {
    const env = await setup([
      drone("a", "Alpha", wiki("Q1")),
      drone("b", "Beta", wiki("Q1")),
      drone("old", "Old", { mergedInto: "a", mergedAt: "2026-02-01", mergedBy: "analyst" }),
    ]);
    const before = await env.all();
    const r = await runMergePromotion({ now: NOW });
    expect(r.applied).toHaveLength(1);
    const after = await env.all();
    expect(after.some((d) => d.viewOf !== undefined)).toBe(false);
    const changed = after.filter(
      (d) => JSON.stringify(d) !== JSON.stringify(before.find((b) => b.id === d.id)),
    );
    expect(changed.map((d) => d.id)).toEqual([r.applied[0]!.split("->")[0]]);
    // The union reads as one entry, and the donor's id is no longer listed.
    expect(catalogueView(after).map((d) => d.id)).toHaveLength(1);
  });
});

describe("an automatic merge on the same name in another spelling", () => {
  const pair = () => [drone("lancet-3", "Lancet-3"), drone("lanset-3", "Ланцет-3")];
  const later = new Date(NOW.getTime() + DAY + 1000);
  const edit = async (env: Awaited<ReturnType<typeof setup>>, id: string, over: Partial<Drone>) => {
    const row = ((await env.store.load("drones")) ?? []).find((d) => d.doc.id === id)!;
    await env.store.put("drones", { ...row.doc, ...over }, row.rev);
  };

  it("merges without reading any report, and keeps the reason in the marker", async () => {
    const env = await setup(pair());
    const r = await runMergePromotion({ now: NOW });
    expect(r.applied).toEqual(["lanset-3->lancet-3"]);
    expect(r.checked).toBe(0);
    const marker = (await env.stored("lanset-3")).mergeAuto!;
    expect(marker.evidenceCount).toBe(1);
    expect(marker.evidence.sameName).toMatch(/Lancet-3/);
    expect(marker.cautions).toEqual([]);
  });

  it("stays merged at the daily recheck, which reads the two names as they were", async () => {
    const env = await setup(pair());
    await runMergePromotion({ now: NOW });
    const again = await runMergePromotion({ now: later });
    expect(again.withdrawn).toEqual([]);
    expect((await env.stored("lanset-3")).mergedInto).toBe("lancet-3");
  });

  it("is withdrawn when an analyst marks the pair different, or an origin turns out to differ", async () => {
    const env = await setup(pair());
    await runMergePromotion({ now: NOW });
    await edit(env, "lancet-3", { distinctFrom: ["lanset-3"] });
    const out = await runMergePromotion({ now: later });
    expect(out.withdrawn).toEqual(["lanset-3"]);

    const env2 = await setup(pair());
    await runMergePromotion({ now: NOW });
    await edit(env2, "lanset-3", { origin: "UA" });
    const out2 = await runMergePromotion({ now: later });
    expect(out2.withdrawn).toEqual(["lanset-3"]);
    expect((await env2.stored("lanset-3")).mergeAuto?.revokedReason).toMatch(/no reason holds/);
  });
});
