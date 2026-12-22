// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aliasView } from "@/entities/drone/alias-claims";
import type { AliasClaim, Drone } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import { runAliasPromotion } from "@/shared/infra/identity/alias-promotion.server";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullVerificationRepo } from "@/shared/infra/null-repos/verification";
import { setServerServices } from "@/shared/infra/server-services.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";

const NOW = new Date("2026-12-06T12:00:00Z");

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
  createdAt: "",
  updatedAt: "",
  ...over,
});

const claim = (alias: string, over: Partial<AliasClaim> = {}): AliasClaim => ({
  id: `alias-${alias.toLowerCase()}`,
  alias,
  status: "candidate",
  firstSeen: "2026-11-01T00:00:00Z",
  ...over,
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

/** One alias, one entry, the archive and the ledger faked; returns what the loop wrote. */
async function setup(drones: Drone[], posts: VerificationPostRow[]) {
  const store = new LocalStorageStore();
  await store.seed("drones", drones);
  await store.seed("candidates", []);
  await store.seed("dispatches", []);
  const events: LedgerRecord[] = [];
  const backend = {
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () => store as unknown as ServerDocumentStore,
    archiveCounts: async () => null,
  } satisfies StorageBackend;
  setServerServices({
    backend,
    verification: { ...nullVerificationRepo, postsMentioning: async () => posts },
    ledger: { ...nullLedgerRepo, append: async (e) => (events.push(e), null) },
  });
  return {
    events,
    stored: async (id: string) =>
      ((await store.load("drones")) ?? []).find((d) => d.doc.id === id)!.doc,
  };
}

beforeEach(() => vi.unstubAllEnvs());
afterEach(() => {
  vi.unstubAllEnvs();
  setServerServices(null);
});

describe("runAliasPromotion", () => {
  it("approves an alias two independent sources tie to the system, and says so in the ledger", async () => {
    const env = await setup(
      [drone("shahed-136", "Shahed-136", { aliasClaims: [claim("Geran-2")] })],
      supportive,
    );
    const r = await runAliasPromotion({ now: NOW });
    expect(r.applied).toEqual(["shahed-136/alias-geran-2"]);
    const saved = await env.stored("shahed-136");
    expect(saved.aliasClaims?.[0]).toMatchObject({
      status: "verified",
      auto: { equivalenceSources: 2, rivalSources: 0 },
    });
    expect(saved.aliasClaims?.[0]?.review).toBeUndefined();
    expect(aliasView(saved)).toContain("Geran-2");
    expect(env.events).toHaveLength(1);
    expect(env.events[0]).toMatchObject({
      action: "alias_auto_applied",
      actorKind: "system",
      reversible: true,
    });
  });

  it("changes nothing when the switch is off", async () => {
    vi.stubEnv("IDENTITY_AUTOAPPLY", "off");
    const env = await setup(
      [drone("shahed-136", "Shahed-136", { aliasClaims: [claim("Geran-2")] })],
      supportive,
    );
    const r = await runAliasPromotion({ now: NOW });
    expect(r).toMatchObject({ ran: false, applied: [] });
    expect((await env.stored("shahed-136")).aliasClaims?.[0]?.status).toBe("candidate");
    expect(env.events).toEqual([]);
  });

  it("leaves a claim with too little support a candidate, and does not look again the same day", async () => {
    const one = [supportive[0]!];
    const env = await setup(
      [drone("shahed-136", "Shahed-136", { aliasClaims: [claim("Geran-2")] })],
      one,
    );
    const first = await runAliasPromotion({ now: NOW });
    expect(first).toMatchObject({ checked: 1, applied: [] });
    const saved = await env.stored("shahed-136");
    expect(saved.aliasClaims?.[0]).toMatchObject({ status: "candidate" });
    expect(saved.aliasClaims?.[0]?.autoCheckedAt).toBe(NOW.toISOString());
    const again = await runAliasPromotion({ now: new Date(NOW.getTime() + 3_600_000) });
    expect(again.checked).toBe(0);
    expect(env.events.filter((e) => e.action !== "alias_set_aside")).toEqual([]);
  });

  it("never touches a claim an analyst has ruled on", async () => {
    const rejected = claim("Geran-2", {
      status: "rejected",
      review: { verdict: "rejected", by: "analyst", at: "2026-11-02T00:00:00Z" },
    });
    const env = await setup(
      [drone("shahed-136", "Shahed-136", { aliasClaims: [rejected] })],
      supportive,
    );
    const r = await runAliasPromotion({ now: NOW });
    expect(r.applied).toEqual([]);
    expect((await env.stored("shahed-136")).aliasClaims?.[0]?.status).toBe("rejected");
  });

  it("takes an approval back when a source ties the alias to another system", async () => {
    const approved = claim("Geran-2", {
      status: "verified",
      auto: {
        at: "2026-12-01T00:00:00Z",
        reports: 2,
        equivalenceSources: 2,
        rivalSources: 0,
        quotes: [],
      },
    });
    const env = await setup(
      [
        drone("shahed-136", "Shahed-136", { aliasClaims: [approved] }),
        drone("lancet-3", "Lancet-3"),
      ],
      [...supportive, row("p3", "Rybar", "Geran-2 (Lancet-3) was hit by air defence.")],
    );
    const r = await runAliasPromotion({ now: NOW });
    expect(r.revoked).toEqual(["shahed-136/alias-geran-2"]);
    const saved = await env.stored("shahed-136");
    expect(saved.aliasClaims?.[0]).toMatchObject({
      status: "candidate",
      auto: { revokedAt: NOW.toISOString() },
    });
    expect(aliasView(saved)).not.toContain("Geran-2");
    expect(env.events.map((e) => e.action)).toEqual(["alias_auto_unapplied"]);
  });

  it("re-applies a withdrawn alias on a third source once its cool-down has passed", async () => {
    const withdrawn = (days: number) =>
      claim("Geran-2", {
        auto: {
          at: "2026-11-01T00:00:00Z",
          reports: 2,
          equivalenceSources: 2,
          rivalSources: 0,
          quotes: [],
          flaps: 1,
          peakEvidence: 2,
          revokedAt: new Date(NOW.getTime() - days * 86_400_000).toISOString(),
        },
      });
    const three = [...supportive, row("p3", "Rybar", "Geran-2 (Shahed-136) hit a depot.")];
    const early = await setup(
      [drone("shahed-136", "Shahed-136", { aliasClaims: [withdrawn(0.5)] })],
      three,
    );
    expect((await runAliasPromotion({ now: NOW })).applied).toEqual([]);
    expect((await early.stored("shahed-136")).aliasClaims?.[0]?.status).toBe("candidate");

    const env = await setup(
      [drone("shahed-136", "Shahed-136", { aliasClaims: [withdrawn(3)] })],
      three,
    );
    const r = await runAliasPromotion({ now: NOW });
    expect(r.applied).toEqual(["shahed-136/alias-geran-2"]);
    const saved = await env.stored("shahed-136");
    expect(saved.aliasClaims?.[0]).toMatchObject({
      status: "verified",
      auto: { equivalenceSources: 3, flaps: 1, peakEvidence: 3 },
    });
    expect(env.events[0]).toMatchObject({
      action: "alias_auto_applied",
      after: { reapplied: true, flaps: 1 },
    });

    // Two sources are not more than it rested on before, however long it has waited.
    const same = await setup(
      [drone("shahed-136", "Shahed-136", { aliasClaims: [withdrawn(30)] })],
      supportive,
    );
    expect((await runAliasPromotion({ now: NOW })).applied).toEqual([]);
    expect((await same.stored("shahed-136")).aliasClaims?.[0]?.status).toBe("candidate");
  });

  it("does not approve a name an entry it may be one with holds, until that entry loses it", async () => {
    // FP-5 and FP-5 Flamingo: approved beside "Фламинго" twice, and taken back by the invariants
    // the same night both times.
    const holder = (over: Partial<AliasClaim> = {}) =>
      drone("shahed", "Shahed-136M", {
        aliasClaims: [claim("Герань-2", { status: "verified", ...over })],
      });
    const wants = drone("shahed-136", "Shahed-136", { aliasClaims: [claim("Geran-2")] });
    const env = await setup([wants, holder()], supportive);
    const r = await runAliasPromotion({ now: NOW });
    expect(r.applied).toEqual([]);
    expect((await env.stored("shahed-136")).aliasClaims?.[0]).toMatchObject({
      status: "candidate",
      autoCheckedAt: NOW.toISOString(),
    });
    await setup([wants, holder({ status: "candidate" })], supportive);
    expect((await runAliasPromotion({ now: NOW })).applied).toEqual(["shahed-136/alias-geran-2"]);
  });

  it("approves a name held by an entry the merge gate holds apart, so the demotion can settle it", async () => {
    // PAC-3 stores "PAC-3 Missile Segment Enhancement", which three sources tie to PAC-3 MSE: only
    // once both store it is the wrong one demoted, so waiting would leave it there for good.
    const wrong = drone("shahed", "Shahed-136M", {
      aliasClaims: [claim("Герань-2", { status: "verified" })],
      distinctFrom: ["shahed-136"],
    });
    const wants = drone("shahed-136", "Shahed-136", { aliasClaims: [claim("Geran-2")] });
    await setup([wants, wrong], supportive);
    expect((await runAliasPromotion({ now: NOW })).applied).toEqual(["shahed-136/alias-geran-2"]);
  });

  it("does not take back an approval an analyst confirmed", async () => {
    const confirmed = claim("Geran-2", {
      status: "verified",
      review: { verdict: "confirmed", by: "analyst", at: "2026-12-02T00:00:00Z" },
      auto: {
        at: "2026-12-01T00:00:00Z",
        reports: 2,
        equivalenceSources: 2,
        rivalSources: 0,
        quotes: [],
      },
    });
    const env = await setup([drone("shahed-136", "Shahed-136", { aliasClaims: [confirmed] })], []);
    const r = await runAliasPromotion({ now: NOW });
    expect(r.revoked).toEqual([]);
    expect((await env.stored("shahed-136")).aliasClaims?.[0]?.status).toBe("verified");
  });

  it("stops approving once analysts have rejected most of what it approved", async () => {
    const wrong = Array.from({ length: 10 }, (_, i) =>
      claim(`Wrong-${i}`, {
        status: "rejected",
        review: { verdict: "rejected", by: "analyst", at: "2026-12-02T00:00:00Z" },
        auto: {
          at: "2026-12-01T00:00:00Z",
          reports: 2,
          equivalenceSources: 2,
          rivalSources: 0,
          quotes: [],
        },
      }),
    );
    const env = await setup(
      [drone("shahed-136", "Shahed-136", { aliasClaims: [...wrong, claim("Geran-2")] })],
      supportive,
    );
    const r = await runAliasPromotion({ now: NOW });
    expect(r.applied).toEqual([]);
    expect(r.reason).toMatch(/distrust/);
    const saved = await env.stored("shahed-136");
    expect(saved.aliasClaims?.find((c) => c.alias === "Geran-2")?.status).toBe("candidate");
  });

  it("approves at most the per-run cap", async () => {
    const names = ["Alpha-1", "Beta-2", "Gamma-3"];
    const posts = names.flatMap((n, i) => [
      row(`a${i}`, `Outlet A${i}`, `${n} (Shahed-136) was seen.`),
      row(`b${i}`, `Outlet B${i}`, `Shahed-136, also known as ${n}, was seen.`),
    ]);
    const env = await setup(
      [drone("shahed-136", "Shahed-136", { aliasClaims: names.map((n) => claim(n)) })],
      posts,
    );
    const r = await runAliasPromotion({ now: NOW, maxApply: 2 });
    expect(r.applied).toHaveLength(2);
    expect(env.events).toHaveLength(2);
  });
});
