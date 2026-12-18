// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  flightProfileAutoInForce,
  flightProfileGate,
  withdrawFlightProfile,
  withFlightProfile,
} from "@/entities/drone/flight-profile-class";
import { missileUse, scopeUse, type MissileUse } from "@/entities/drone/scope-class";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { verifyDrone } from "@/entities/drone/verification";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import { AUTONOMY_EVENT_KINDS, WITHDRAWAL_OF } from "@/shared/contracts/verification";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import { AUTONOMY_SWITCHES } from "@/shared/infra/autonomy/switches.server";
import { setFlightProfile } from "@/shared/infra/catalog/classification";
import {
  FLIGHT_PROFILE_ACTOR,
  MAX_PROFILES_PER_RUN,
  runFlightProfilePromotion,
} from "@/shared/infra/identity/flight-profile-promotion.server";
import { BREAKER_CATEGORIES } from "@/shared/infra/identity/invariants.server";
import { decisionWithdrawal } from "@/shared/infra/identity/withdraw-decision.server";
import { serverServices, setServerServices } from "@/shared/infra/server-services.server";
import { identityLoopSetup } from "./fixtures/identity-loop";

const NOW = new Date("2026-12-17T12:00:00Z");
const DAY = 24 * 3_600_000;
const AT = NOW.toISOString();

const fast: SpecClaim = {
  id: "c-fast",
  value: 6_125,
  source: "Outlet",
  sourceId: "p1",
  date: "2026-10-01T00:00:00.000Z",
  evidence: "at 6125 km/h",
  normalized: { raw: "6125 km/h", canonicalValue: 6_125, canonicalUnit: "km/h", confidence: 1 },
};

const speed: SpecAttribute = {
  key: "speed_max",
  label: "speed.max",
  unit: "km/h",
  semantic: "speed.max",
  canonicalUnit: "km/h",
  discoveredBy: "ai",
  claims: [fast],
};

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Land",
  origin: "RU",
  operators: [],
  propulsion: "Solid fuel",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  scope: "other",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

/** An entry scoped as other whose one speed figure the default bounds reject. */
const iskander = (over: Partial<Drone> = {}) =>
  verifyDrone(
    drone("iskander", "Iskander-M", { specs: [speed], ...over }),
    () => "It flies at 6125 km/h.",
    [],
    AT,
  );

const post = (id: string, outlet: string, text: string): VerificationPostRow => ({
  id,
  sourceName: outlet,
  url: `https://example.test/${id}`,
  text,
  contentHash: null,
});

const read = (names: string[], rows: VerificationPostRow[]) =>
  missileUse(
    names,
    rows.map((r) => ({ id: r.id, outlet: r.sourceName ?? "", text: r.text })),
  );

const BALLISTIC = [
  post("p1", "Militarnyi", "An Iskander-M ballistic missile hit the depot."),
  post("p2", "Defense Express", "The Iskander-M ballistic missile was launched from Crimea."),
];

const use = (over: Partial<MissileUse> = {}): MissileUse => ({
  ballistic: 2,
  otherMissile: 0,
  unmanned: 0,
  quotes: [{ postId: "p1", passage: "An Iskander-M ballistic missile hit the depot." }],
  ...over,
});

const stateOf = (d: Drone | undefined) => d?.specs[0]?.claims[0]?.verification?.state;

describe("what the reports call a missile", () => {
  it("counts a ballistic descriptor bound to the name, per independent source", () => {
    const u = read(["Iskander-M"], BALLISTIC);
    expect(u).toMatchObject({ ballistic: 2, otherMissile: 0, unmanned: 0 });
    expect(u.quotes.map((q) => q.postId)).toEqual(["p1", "p2"]);
  });

  it("reads Ukrainian and Russian", () => {
    const u = read(
      ["Іскандер-М", "Искандер-М"],
      [
        post("p1", "Militarnyi", "Балістична ракета Іскандер-М влучила у склад."),
        post("p2", "Defense Express", "Баллистическая ракета Искандер-М была запущена."),
      ],
    );
    expect(u).toMatchObject({ ballistic: 2, otherMissile: 0 });
  });

  it("counts another kind of missile and an unmanned descriptor apart", () => {
    const u = read(
      ["Iskander-K"],
      [
        post("p1", "Militarnyi", "An Iskander-K cruise missile hit the depot."),
        post("p2", "Defense Express", "The Iskander-K drone was seen."),
      ],
    );
    expect(u).toMatchObject({ ballistic: 0, otherMissile: 1, unmanned: 1 });
  });

  it("takes 'hypersonic missile' alone as neither kind", () => {
    const alone = read(
      ["Kinzhal"],
      [post("p1", "Militarnyi", "A Kinzhal hypersonic missile hit.")],
    );
    expect(alone).toMatchObject({ ballistic: 0, otherMissile: 0 });
    const said = read(
      ["Kinzhal"],
      [post("p1", "Militarnyi", "A Kinzhal hypersonic ballistic missile hit.")],
    );
    expect(said.ballistic).toBe(1);
  });

  it("takes a descriptor that is only near the name as nothing", () => {
    const u = read(
      ["Iskander-M"],
      [
        post("p1", "Militarnyi", "Iskander-M was launched. A ballistic missile hit Kyiv later."),
        post("p2", "Defense Express", "Iskander-M launchers moved. Ballistic missiles are rare."),
      ],
    );
    expect(u).toMatchObject({ ballistic: 0, quotes: [] });
  });

  it("takes a name followed by a hyphen and a letter as another name", () => {
    const rows = [
      post("p1", "Militarnyi", "The ballistic missile Iskander-M hit the depot."),
      post("p2", "Defense Express", "An Iskander-M ballistic missile was launched."),
      post("p3", "Ukrinform", "An Iskander-K cruise missile was launched."),
    ];
    expect(read(["Iskander"], rows)).toMatchObject({ ballistic: 0, otherMissile: 0 });
    // Other dashes and a spaced letter name the variant as well.
    const dashed = [
      post("p1", "Militarnyi", "The ballistic missile Iskander\u2013M hit the depot."),
      post("p2", "Defense Express", "The ballistic missile Iskander\u2011M hit again."),
      post("p3", "Ukrinform", "An Iskander M ballistic missile was launched."),
    ];
    expect(read(["Iskander"], dashed).ballistic).toBe(0);
    const plain = [post("p1", "Militarnyi", "The Iskander ballistic missile hit the depot.")];
    expect(read(["Iskander"], plain).ballistic).toBe(1);
    expect(read(["Iskander-M"], rows)).toMatchObject({ ballistic: 2, otherMissile: 0 });
    expect(read(["Iskander-K"], rows)).toMatchObject({ ballistic: 0, otherMissile: 1 });
  });

  it("settles no scope with the profile's wider wording", () => {
    const rows = [post("p1", "Militarnyi", "A Kinzhal air-launched ballistic missile hit.")];
    const posts = rows.map((r) => ({ id: r.id, outlet: r.sourceName ?? "", text: r.text }));
    expect(missileUse(["Kinzhal"], posts).ballistic).toBe(1);
    expect(scopeUse(["Kinzhal"], posts).sources.other).toBe(0);
  });

  it("counts one outlet once", () => {
    const u = read(
      ["Iskander-M"],
      [
        post("p1", "Militarnyi", "An Iskander-M ballistic missile hit the depot."),
        post("p2", "Militarnyi", "The Iskander-M ballistic missile was launched again."),
      ],
    );
    expect(u.ballistic).toBe(1);
  });
});

describe("flightProfileGate", () => {
  it("passes on two sources, an entry scoped as other and no rival", () => {
    const g = flightProfileGate(drone("i", "Iskander-M"), use(), NOW.getTime());
    expect(g).toMatchObject({ pass: true, blocks: [] });
    expect(g.reasons[0]).toMatch(/2 ballistic/);
  });

  it("says only whether the entry may be looked at when given no reports", () => {
    expect(flightProfileGate(drone("i", "Iskander-M"), undefined)).toMatchObject({
      pass: false,
      blocks: [],
    });
  });

  it("needs the scope other", () => {
    for (const scope of ["unmanned", "counter_uas", undefined] as const) {
      const { scope: _scope, ...bare } = drone("i", "Iskander-M");
      void _scope;
      const d: Drone = scope ? { ...bare, scope } : bare;
      expect(flightProfileGate(d, use()).blocks).toContain("its scope is not settled as other");
    }
  });

  it("refuses one source, a rival missile kind and an unmanned descriptor", () => {
    const d = drone("i", "Iskander-M");
    expect(flightProfileGate(d, use({ ballistic: 1 })).pass).toBe(false);
    expect(flightProfileGate(d, use({ ballistic: 5, otherMissile: 1 })).pass).toBe(false);
    expect(flightProfileGate(d, use({ ballistic: 5, unmanned: 1 })).pass).toBe(false);
  });

  it("refuses an entry an analyst has ruled on, a profile set by hand and a merged entry", () => {
    const cleared = drone("i", "Iskander-M", {
      flightProfileReview: { profile: null, at: AT, by: "analyst" },
    });
    expect(flightProfileGate(cleared, use()).blocks).toContain(
      "an analyst has set the flight profile",
    );
    const byHand = drone("i", "Iskander-M", { flightProfile: "ballistic" });
    expect(flightProfileGate(byHand, use()).blocks).toContain(
      "the flight profile is already ballistic",
    );
    expect(flightProfileGate(drone("i", "Iskander-M", { mergedInto: "k" }), use()).pass).toBe(
      false,
    );
  });

  it("refuses a family and an entry with variants", () => {
    const family = drone("i", "Iskander", { systemClass: "family" });
    expect(flightProfileGate(family, use()).blocks).toContain(
      "a family entry covers several systems",
    );
    const parent = drone("i", "Iskander");
    expect(flightProfileGate(parent, use(), NOW.getTime(), true).blocks).toContain(
      "it has variants, which may fly differently",
    );
    expect(flightProfileGate(drone("i", "Iskander", { variantIds: ["m"] }), use()).pass).toBe(
      false,
    );
  });

  it("does not set a withdrawn profile again on the evidence it was withdrawn with", () => {
    const set = withFlightProfile(drone("i", "Iskander-M"), use(), AT);
    const back = withdrawFlightProfile(set, "breaker: paused", AT, 2)!;
    const again = flightProfileGate(back, use(), NOW.getTime() + 60 * DAY);
    expect(again.pass).toBe(false);
    expect(again.blocks.join(" ")).toMatch(/earlier ballistic profile/);
  });
});

describe("the marker and the bounds", () => {
  it("sets the profile with what it rested on and changes the bounds; the withdrawal undoes both", () => {
    const before = iskander();
    expect(stateOf(before)).toBe("rejected");

    const set = withFlightProfile(before, use(), AT);
    expect(set.flightProfile).toBe("ballistic");
    expect(set.flightProfileAuto).toMatchObject({ at: AT, profile: "ballistic", sources: 2 });
    expect(set.flightProfileAuto?.quotes).toHaveLength(1);
    expect(flightProfileAutoInForce(set)).toBe(true);
    expect(stateOf(set)).not.toBe("rejected");

    const back = withdrawFlightProfile(set, "no longer said", AT)!;
    expect(back.flightProfile).toBeUndefined();
    expect(back.flightProfileAuto).toMatchObject({
      revokedAt: AT,
      revokedReason: "no longer said",
    });
    expect(stateOf(back)).toBe("rejected");
    expect(withdrawFlightProfile(back, "again", AT)).toBeUndefined();
  });

  it("takes nothing back from an analyst", () => {
    const mine = drone("i", "Iskander-M", {
      flightProfile: "ballistic",
      flightProfileReview: { profile: "ballistic", at: AT, by: "analyst" },
    });
    expect(withdrawFlightProfile(mine, "breaker", AT)).toBeUndefined();
  });
});

describe("runFlightProfilePromotion", () => {
  beforeEach(() => vi.unstubAllEnvs());
  afterEach(() => {
    vi.unstubAllEnvs();
    setServerServices(null);
  });

  const reports = { "Iskander-M": BALLISTIC };

  it("sets the profile, records it, and withdraws it when the reports stop saying so", async () => {
    const env = await identityLoopSetup([iskander()], { reports, at: AT });
    const r = await runFlightProfilePromotion({ now: NOW, maxApply: 5 });
    expect(r).toMatchObject({ ran: true, applied: ["iskander"], withdrawn: [] });
    const set = (await env.stored("iskander"))!;
    expect(set.flightProfile).toBe("ballistic");
    expect(set.flightProfileAuto).toMatchObject({ sources: 2, checkedAt: AT });
    expect(stateOf(set)).not.toBe("rejected");
    expect(env.events.map((e) => e.action)).toEqual(["flight_profile_auto_applied"]);
    expect(env.events[0]).toMatchObject({
      actor: FLIGHT_PROFILE_ACTOR,
      category: "flight_profile:auto",
      targetId: "iskander",
      reversible: true,
    });

    env.setReports({
      "Iskander-M": [...BALLISTIC, post("p3", "Ukrinform", "The Iskander-M cruise missile hit.")],
    });
    // Not rechecked within a week; after it, withdrawn because a source names another kind.
    const soon = await runFlightProfilePromotion({ now: new Date(NOW.getTime() + 6 * DAY) });
    expect(soon.withdrawn).toEqual([]);
    const later = await runFlightProfilePromotion({ now: new Date(NOW.getTime() + 8 * DAY) });
    expect(later.withdrawn).toEqual(["iskander"]);
    const back = (await env.stored("iskander"))!;
    expect(back.flightProfile).toBeUndefined();
    expect(back.flightProfileAuto?.revokedAt).toBeDefined();
    expect(stateOf(back)).toBe("rejected");
    expect(env.events.map((e) => e.action)).toEqual([
      "flight_profile_auto_applied",
      "flight_profile_auto_unapplied",
    ]);
    expect(JSON.stringify(await env.all())).not.toMatch(/"by":"analyst"/);
  });

  it("sets nothing on one source, and does not read the entry again within the week", async () => {
    const env = await identityLoopSetup([iskander()], {
      reports: { "Iskander-M": [BALLISTIC[0]!] },
      at: AT,
    });
    const r = await runFlightProfilePromotion({ now: NOW, maxApply: 5 });
    expect(r).toMatchObject({ checked: 1, applied: [] });
    const stored = (await env.stored("iskander"))!;
    expect(stored.flightProfile).toBeUndefined();
    expect(stored.flightProfileAuto).toBeUndefined();
    expect(stored.flightProfileCheckedAt).toBe(AT);
    expect(env.events).toEqual([]);
    const first = env.read.length;
    await runFlightProfilePromotion({ now: new Date(NOW.getTime() + DAY), maxApply: 5 });
    expect(env.read.length).toBe(first);
    await runFlightProfilePromotion({ now: new Date(NOW.getTime() + 8 * DAY), maxApply: 5 });
    expect(env.read.length).toBeGreaterThan(first);
  });

  it("leaves an entry that is not scoped as other alone, without reading the archive", async () => {
    const env = await identityLoopSetup([iskander({ scope: "unmanned" })], { reports, at: AT });
    const r = await runFlightProfilePromotion({ now: NOW, maxApply: 5 });
    expect(r).toMatchObject({ ran: true, checked: 0, applied: [] });
    expect(env.read).toEqual([]);
  });

  it("never touches a profile an analyst set or cleared", async () => {
    const cleared = iskander({ flightProfileReview: { profile: null, at: AT, by: "analyst" } });
    const mine = drone("kn23", "KN-23", {
      flightProfile: "ballistic",
      flightProfileReview: { profile: "ballistic", at: AT, by: "analyst" },
    });
    const env = await identityLoopSetup([cleared, mine], {
      reports: { ...reports, "KN-23": [] },
      at: AT,
    });
    const r = await runFlightProfilePromotion({ now: new Date(NOW.getTime() + 30 * DAY) });
    expect(r).toMatchObject({ applied: [], withdrawn: [] });
    expect((await env.stored("iskander"))?.flightProfile).toBeUndefined();
    expect((await env.stored("kn23"))?.flightProfile).toBe("ballistic");
    expect(env.events).toEqual([]);
  });

  it("records that an analyst cleared a profile the system had set, once", async () => {
    const set = withFlightProfile(iskander(), use(), AT);
    const { flightProfile: _profile, ...bare } = set;
    void _profile;
    const cleared: Drone = {
      ...bare,
      flightProfileReview: { profile: null, at: AT, by: "analyst" },
    };
    const env = await identityLoopSetup([cleared], { reports, at: AT });
    const r = await runFlightProfilePromotion({ now: new Date(NOW.getTime() + DAY) });
    expect(r).toMatchObject({ applied: [], withdrawn: ["iskander"] });
    expect(env.events).toHaveLength(1);
    expect(env.events[0]).toMatchObject({
      action: "flight_profile_auto_unapplied",
      actor: "analyst",
      actorKind: "analyst",
      targetId: "iskander",
    });
    const stored = (await env.stored("iskander"))!;
    expect(stored.flightProfile).toBeUndefined();
    expect(stored.flightProfileAuto?.revokedReason).toBe("an analyst cleared the flight profile");
    const again = await runFlightProfilePromotion({ now: new Date(NOW.getTime() + 30 * DAY) });
    expect(again).toMatchObject({ applied: [], withdrawn: [] });
    expect(env.events).toHaveLength(1);
  });

  it("leaves an entry other entries are variants of alone", async () => {
    const parent = iskander();
    const variant = drone("iskander-k", "Iskander-K", { variantOfId: "iskander" });
    const env = await identityLoopSetup([parent, variant], {
      reports: { ...reports, "Iskander-K": [] },
      at: AT,
    });
    const r = await runFlightProfilePromotion({ now: NOW, maxApply: 5 });
    expect(r.applied).toEqual([]);
    expect((await env.stored("iskander"))?.flightProfile).toBeUndefined();
  });

  it("applies at most the cap, which starts at one", async () => {
    const two = [iskander(), drone("kn23", "KN-23")];
    const both = {
      ...reports,
      "KN-23": [
        post("p3", "Militarnyi", "A KN-23 ballistic missile hit the depot."),
        post("p4", "Defense Express", "The KN-23 ballistic missile was launched."),
      ],
    };
    const env = await identityLoopSetup(two, { reports: both, at: AT });
    const r = await runFlightProfilePromotion({ now: NOW });
    expect(r.applied).toHaveLength(1);
    expect((await env.all()).filter((d) => d.flightProfile)).toHaveLength(1);
  });

  it("changes nothing when switched off", async () => {
    vi.stubEnv("IDENTITY_FLIGHT_PROFILE", "off");
    const env = await identityLoopSetup([iskander()], { reports, at: AT });
    const r = await runFlightProfilePromotion({ now: NOW, maxApply: 5 });
    expect(r).toMatchObject({ ran: false, reason: "switched off" });
    expect((await env.stored("iskander"))?.flightProfile).toBeUndefined();
    expect(env.events).toEqual([]);
    expect(env.read).toEqual([]);
  });
});

describe("the breaker, the analyst and the registry", () => {
  afterEach(() => setServerServices(null));

  it("takes a profile back through the shared withdrawal", async () => {
    const category = BREAKER_CATEGORIES.find((c) => c.name === "flight_profile")!;
    expect(category).toMatchObject({
      loop: FLIGHT_PROFILE_ACTOR,
      applied: "flight_profile_auto_applied",
      max: MAX_PROFILES_PER_RUN,
    });
    expect(category.refOf("iskander")).toEqual({ kind: "flight_profile", droneId: "iskander" });

    const env = await identityLoopSetup([withFlightProfile(iskander(), use(), AT)], { at: AT });
    const rows = new Map(((await env.store.load("drones")) ?? []).map((r) => [r.doc.id, r]));
    const documents = await serverServices().backend.documents();
    const w = decisionWithdrawal(documents, rows as never, AT, "identity:invariants");
    const ref = { kind: "flight_profile", droneId: "iskander" } as const;
    expect(await w.withdraw(ref, "breaker: paused")).toBe(true);
    expect(await w.withdraw(ref, "breaker: paused")).toBe(false);
    await w.settle();
    expect(env.events.map((e) => e.action)).toEqual(["flight_profile_auto_unapplied"]);
    const back = (await env.stored("iskander"))!;
    expect(back.flightProfile).toBeUndefined();
    expect(stateOf(back)).toBe("rejected");
  });

  it("an analyst who sets or clears the profile owns it", () => {
    let items = [withFlightProfile(iskander(), use(), AT)];
    const repo = {
      list: () => items,
      get: (id: string) => items.find((d) => d.id === id),
      upsert: (d: Drone) => {
        items = items.map((x) => (x.id === d.id ? d : x));
      },
      remove: () => {},
      search: () => items,
    };
    const cleared = setFlightProfile("iskander", null, { drones: repo as never })!;
    expect(cleared.flightProfile).toBeUndefined();
    expect(cleared.flightProfileReview).toMatchObject({ profile: null, by: "analyst" });
    expect(flightProfileAutoInForce(cleared)).toBe(false);
    expect(flightProfileGate(cleared, use()).pass).toBe(false);

    const set = setFlightProfile("iskander", "ballistic", { drones: repo as never })!;
    expect(set.flightProfileReview).toMatchObject({ profile: "ballistic", by: "analyst" });
    expect(withdrawFlightProfile(set, "breaker", AT)).toBeUndefined();
  });

  it("has a switch, a task that names it, and both event kinds", () => {
    expect(AUTONOMY_SWITCHES.identity_flight_profile).toBeDefined();
    const task = SCHEDULED_TASKS.find((t) => t.name === "identity:flight-profile");
    expect(task?.switch).toBe("identity_flight_profile");
    expect(AUTONOMY_EVENT_KINDS).toContain("flight_profile_auto_applied");
    expect(AUTONOMY_EVENT_KINDS).toContain("flight_profile_auto_unapplied");
    expect(WITHDRAWAL_OF.flight_profile_auto_unapplied).toBe("flight_profile_auto_applied");
  });
});
