// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { catalogueView } from "@/entities/drone/identity-group";
import { variantClaim } from "@/entities/drone/relation-auto";
import { isRelationActive } from "@/entities/drone/system-hierarchy";
import type { AliasClaim, Drone, SpecClaim } from "@/entities/drone/types";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import { mergeDrones } from "@/shared/infra/catalog/merge";
import { runSplitPromotion } from "@/shared/infra/identity/split-promotion.server";
import { setServerServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { identityLoopSetup } from "./fixtures/identity-loop";

const NOW = new Date("2026-12-06T12:00:00Z");
const DAY = 24 * 3_600_000;
const later = (ms: number) => new Date(NOW.getTime() + ms);

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "US",
  operators: [],
  propulsion: "Rocket",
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

const alias = (name: string): AliasClaim => ({
  id: `alias-${name.toLowerCase().replace(/\W+/g, "")}`,
  alias: name,
  status: "verified",
  firstSeen: "2026-01-01T00:00:00.000Z",
});

const filed = (id: string, via: string): SpecClaim =>
  ({
    id,
    value: 120,
    source: "Outlet",
    sourceId: `post-${id}`,
    lineage: { promptVersion: "t", ruleIds: [], matchedVia: "alias", matchedName: via },
  }) as unknown as SpecClaim;

const pac3 = () =>
  drone("pac-3", "PAC-3", {
    aliases: ["PAC-3 MSE"],
    aliasClaims: [alias("PAC-3 MSE")],
    specs: [
      {
        key: "range",
        label: "Range",
        unit: "km",
        discoveredBy: "ai",
        claims: [filed("c1", "PAC-3 MSE"), filed("c2", "PAC-3")],
      },
    ],
  });

const post = (id: string, outlet: string, text: string): VerificationPostRow => ({
  id,
  sourceName: outlet,
  url: `https://example.test/${id}`,
  text,
  contentHash: null,
});
const stating = [
  post("p1", "Defense News", "The PAC-3 MSE is an upgraded version of the PAC-3 interceptor."),
  post("p2", "Army Recognition", "Lockheed's PAC-3 MSE, an improved variant of the PAC-3, flew."),
];
const dispatch = (id: string): RawDispatch =>
  ({
    id,
    sourceId: "s",
    sourceName: "Outlet",
    externalId: id,
    url: "https://example.test",
    text: "text",
    createdAt: "2026-03-01",
    status: "processed",
  }) as RawDispatch;

const setup = (drones: Drone[] = [pac3()]) =>
  identityLoopSetup(drones, {
    reports: { "PAC-3 MSE": stating },
    dispatches: [dispatch("post-c1"), dispatch("post-c2")],
    at: NOW.toISOString(),
  });

beforeEach(() => vi.unstubAllEnvs());
afterEach(() => {
  vi.unstubAllEnvs();
  setServerServices(null);
});

describe("runSplitPromotion", () => {
  it("splits a name the reports call a variant, as one journaled action, and re-reads its posts", async () => {
    const env = await setup();
    const r = await runSplitPromotion({ now: NOW });
    expect(r.applied).toEqual(["pac-3->pac-3-mse-split"]);
    const parent = (await env.stored("pac-3"))!;
    const child = (await env.stored("pac-3-mse-split"))!;
    expect(parent.aliases).toEqual([]);
    expect(parent.aliasClaims).toEqual([]);
    expect(child.name).toBe("PAC-3 MSE");
    expect(isRelationActive(variantClaim(child, "pac-3")!)).toBe(true);
    expect(child.splitAuto).toMatchObject({ from: "pac-3", sources: 2 });
    // The two documents were one action, with the parent as it was and no child as the inverse.
    const [action] = [...env.journal.rows.values()];
    expect(action).toMatchObject({ kind: "split_auto", status: "applied" });
    expect(action!.inverse.ops.map((o) => o.doc?.id ?? null)).toEqual(["pac-3", null]);
    expect(env.events.map((e) => e.action)).toEqual(["split_auto_applied"]);
    expect(env.events[0]).toMatchObject({ targetId: "pac-3-mse-split", actorKind: "system" });
    // Only the post filed through the name is read again.
    expect(r.requeued).toBe(1);
    const posts = await env.dispatches();
    expect(posts.find((p) => p.id === "post-c1")).toMatchObject({ reanalyze: true });
    expect(posts.find((p) => p.id === "post-c2")?.reanalyze).toBeUndefined();
    // Nothing the system wrote reads as an analyst's verdict.
    expect(JSON.stringify(await env.all())).not.toMatch(/"by":"analyst"/);
  });

  it("does nothing on one source, or on a contradiction", async () => {
    const env = await setup();
    env.setReports({ "PAC-3 MSE": stating.slice(0, 1) });
    expect((await runSplitPromotion({ now: NOW })).applied).toEqual([]);
    env.setReports({
      "PAC-3 MSE": [
        ...stating,
        post("p3", "TWZ", "The PAC-3 is an upgraded version of the PAC-3 MSE."),
      ],
    });
    expect((await runSplitPromotion({ now: NOW })).applied).toEqual([]);
    expect(await env.stored("pac-3-mse-split")).toBeUndefined();
  });

  it("changes nothing when the switch is off", async () => {
    vi.stubEnv("IDENTITY_SPLIT", "off");
    const env = await setup();
    const r = await runSplitPromotion({ now: NOW });
    expect(r).toMatchObject({ ran: false, reason: "switched off", applied: [] });
    expect(await env.stored("pac-3")).toEqual(pac3());
    expect(env.events).toEqual([]);
  });

  it("withdraws a split whose reports are gone: the entry is redirected and the parent is as it was", async () => {
    const env = await setup();
    await runSplitPromotion({ now: NOW });
    // Not rechecked within a day.
    env.setReports({});
    expect((await runSplitPromotion({ now: later(DAY / 2) })).withdrawn).toEqual([]);
    const r = await runSplitPromotion({ now: later(DAY + 1000) });
    expect(r.withdrawn).toEqual(["pac-3-mse-split"]);
    const parent = (await env.stored("pac-3"))!;
    expect({ ...parent, updatedAt: "" }).toEqual({ ...pac3(), updatedAt: "" });
    const child = (await env.stored("pac-3-mse-split"))!;
    expect(child).toMatchObject({ mergedInto: "pac-3", mergedBy: "auto" });
    expect(isRelationActive(variantClaim(child, "pac-3")!)).toBe(false);
    // One entry again for a reader, answering to the name.
    const view = catalogueView(await env.all());
    expect(view.map((d) => d.id)).toEqual(["pac-3"]);
    expect(env.events.map((e) => e.action)).toEqual(["split_auto_applied", "split_auto_unapplied"]);
  });

  it("splits again only on more evidence than before, into the same entry", async () => {
    const env = await setup();
    await runSplitPromotion({ now: NOW });
    env.setReports({});
    await runSplitPromotion({ now: later(DAY + 1000) });
    env.setReports({ "PAC-3 MSE": stating });
    expect((await runSplitPromotion({ now: later(5 * DAY) })).applied).toEqual([]);
    env.setReports({
      "PAC-3 MSE": [...stating, post("p3", "TWZ", "The PAC-3 MSE, a version of the PAC-3.")],
    });
    const r = await runSplitPromotion({ now: later(5 * DAY) });
    expect(r.applied).toEqual(["pac-3->pac-3-mse-split"]);
    expect((await env.stored("pac-3-mse-split"))!.mergedInto).toBeUndefined();
  });

  it("an analyst merging the split back is recorded with the switch off, and that name is never split again", async () => {
    const env = await setup();
    await runSplitPromotion({ now: NOW });
    const repo = new LocalDroneRepository();
    await repo.attach(env.store as never);
    await mergeDrones("pac-3", "pac-3-mse-split", { drones: repo }, "same system");
    await repo.flush();

    vi.stubEnv("IDENTITY_SPLIT", "off");
    const off = await runSplitPromotion({ now: later(1000) });
    expect(off.undone).toEqual(["pac-3-mse-split"]);
    const child = (await env.stored("pac-3-mse-split"))!;
    expect(child.splitReview).toMatchObject({ verdict: "rejected", by: "analyst" });
    expect(isRelationActive(variantClaim(child, "pac-3")!)).toBe(false);
    expect(env.events.at(-1)).toMatchObject({
      action: "split_auto_unapplied",
      actorKind: "analyst",
    });

    vi.unstubAllEnvs();
    const again = await runSplitPromotion({ now: later(30 * DAY) });
    expect(again.applied).toEqual([]);
  });
});
