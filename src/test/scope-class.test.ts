// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  scopeAutoInForce,
  scopeGate,
  scopeUse as scopeUseOf,
  settledScope,
  withdrawScope,
  withScope,
} from "@/entities/drone/scope-class";
import { scopeAwaited } from "@/entities/drone/collection-gaps";
import type { Drone, DroneScope } from "@/entities/drone/types";
import { outletKey } from "@/entities/source/outlet-record";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import { setScope } from "@/shared/infra/catalog/classification";
import { BREAKER_CATEGORIES } from "@/shared/infra/identity/invariants.server";
import { runScopePromotion } from "@/shared/infra/identity/scope-promotion.server";
import { setServerServices } from "@/shared/infra/server-services.server";
import { identityLoopSetup } from "./fixtures/identity-loop";

const NOW = new Date("2026-12-08T12:00:00Z");
const DAY = 24 * 3_600_000;
const AT = NOW.toISOString();

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "RU",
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

const post = (id: string, outlet: string, text: string): VerificationPostRow => ({
  id,
  sourceName: outlet,
  url: `https://example.test/${id}`,
  text,
  contentHash: null,
});

const readScope = (names: string[], rows: VerificationPostRow[]) =>
  scopeUseOf(
    names,
    rows.map((r) => ({ id: r.id, outlet: r.sourceName ?? "", text: r.text })),
  );

/** Two posts from two outlets, one sentence each. */
const two = (a: string, b: string) => [
  post("p1", "Militarnyi", a),
  post("p2", "Defense Express", b),
];

const scopeOf = (names: string[], rows: VerificationPostRow[]) =>
  settledScope(readScope(names, rows));

describe("what a bound descriptor says", () => {
  const cases: [string, DroneScope, string, string, string[]][] = [
    [
      "Sting",
      "unmanned",
      "The Sting interceptor drone downed a Geran.",
      "A Ukrainian pilot flew a Sting drone.",
      ["Sting"],
    ],
    [
      "Shahed-136",
      "unmanned",
      "Shahed-136 is an Iranian one-way attack drone.",
      "Russia launched Shahed-136 UAVs overnight.",
      ["Shahed-136"],
    ],
    [
      "Lancet-3",
      "unmanned",
      "A Russian loitering munition Lancet-3 hit a gun.",
      "Lancet-3, a loitering munition, was filmed.",
      ["Lancet-3"],
    ],
    [
      "Magura V5",
      "unmanned",
      "The Magura V5 naval drone struck a ship.",
      "Magura V5, a Ukrainian sea drone, is in service.",
      ["Magura V5"],
    ],
    [
      "Patriot",
      "counter_uas",
      "Patriot air defense systems arrived in Kyiv.",
      "Patriot, a US-made surface-to-air missile system, was used.",
      ["Patriot"],
    ],
    [
      "EDM4S SkyWiper",
      "counter_uas",
      "The EDM4S SkyWiper jammer was shown.",
      "EDM4S SkyWiper is an electronic warfare system.",
      ["EDM4S SkyWiper"],
    ],
    [
      "Gepard",
      "counter_uas",
      "The Gepard anti-aircraft gun covers the city.",
      "Gepard, a self-propelled anti-aircraft gun, was sent.",
      ["Gepard"],
    ],
    [
      "F-16",
      "other",
      "The F-16 fighter jet was delivered.",
      "F-16, a multirole fighter aircraft, flew a mission.",
      ["F-16"],
    ],
    [
      "HIMARS",
      "other",
      "HIMARS multiple launch rocket system hit a depot.",
      "HIMARS is a rocket artillery system.",
      ["HIMARS"],
    ],
    [
      "Iskander-M",
      "other",
      "An Iskander-M ballistic missile hit Sumy.",
      "Iskander-M, a short-range ballistic missile, was fired.",
      ["Iskander-M"],
    ],
    [
      "Leopard 2",
      "other",
      "The Leopard 2 main battle tank arrived.",
      "Leopard 2 is a battle tank used by many armies.",
      ["Leopard 2"],
    ],
    // Ukrainian
    [
      "Орлан-10",
      "unmanned",
      "Російський БпЛА Орлан-10 збили над Сумами.",
      "Орлан-10 — розвідувальний дрон.",
      ["Орлан-10"],
    ],
    [
      "Patriot",
      "counter_uas",
      "ЗРК Patriot прикриває Київ.",
      "Patriot — це зенітний ракетний комплекс.",
      ["Patriot"],
    ],
    [
      "Кинджал",
      "other",
      "Балістична ракета Кинджал влучила у склад.",
      "Кинджал — аеробалістична ракета.",
      ["Кинджал"],
    ],
    // Russian
    [
      "Ланцет",
      "unmanned",
      "Беспилотник Ланцет поразил гаубицу.",
      "Ланцет — барражирующий боеприпас.",
      ["Ланцет"],
    ],
    [
      "Тор-М2",
      "counter_uas",
      "ЗРК Тор-М2 сбил дрон.",
      "Тор-М2 — зенитный ракетный комплекс.",
      ["Тор-М2"],
    ],
    [
      "Су-34",
      "other",
      "Истребитель Су-34 нанёс удар.",
      "Су-34 — фронтовой бомбардировщик.",
      ["Су-34"],
    ],
    ["Зубр", "counter_uas", "Станція РЕБ Зубр працює на фронті.", "Зубр — комплекс РЭБ.", ["Зубр"]],
    ["Піон", "other", "Самохідна гаубиця Піон вела вогонь.", "Піон — гаубиця.", ["Піон"]],
    ["Ураган", "other", "РСЗВ Ураган вела вогонь.", "Ураган — РСЗО.", ["Ураган"]],
  ];
  it.each(cases)("%s is %s from two bound phrases", (name, scope, a, b, names) => {
    const u = readScope(names, two(a, b));
    expect(u.sources[scope]).toBe(2);
    expect(settledScope(u)).toBe(scope);
  });

  it("a descriptor that is only near the name sets nothing", () => {
    const near = (name: string, text: string) =>
      readScope([name], [post("p1", "A", text), post("p2", "B", text)]);
    for (const [name, text] of [
      ["Patriot", "Patriot shot down 12 drones overnight."],
      ["Patriot", "Patriot, which shot down a drone, was moved."],
      ["F-16", "F-16 pilots hunt Shahed drones over Odesa."],
      ["HIMARS", "A drone struck the HIMARS launcher near the front."],
      ["Patriot", "Patriot is blamed for the drone swarm that got through."],
      ["Shahed-136", "Shahed-136 was hit by a missile defense system."],
      ["Gepard", "Gepard, a system that has shot down every drone it met, is rare."],
    ] as const) {
      const u = near(name, text);
      expect(u.sources, text).toEqual({ unmanned: 0, counter_uas: 0, other: 0 });
    }
  });

  it("an unmanned interceptor is unmanned, not counter-UAS", () => {
    expect(
      scopeOf(
        ["Sting"],
        two(
          "The Sting interceptor drone downed a Shahed.",
          "Sting, an interceptor drone, was shown.",
        ),
      ),
    ).toBe("unmanned");
  });
});

describe("what the counts settle", () => {
  const counts = (unmanned: number, counter_uas: number, other: number, inScope?: number) => ({
    sources: { unmanned, counter_uas, other },
    inScope: inScope ?? Math.max(unmanned + counter_uas, 0),
    quotes: [],
  });

  it("needs two sources, and rivals at most a quarter as many", () => {
    expect(settledScope(counts(1, 0, 0))).toBeUndefined();
    expect(settledScope(counts(2, 0, 0))).toBe("unmanned");
    expect(settledScope(counts(8, 0, 2))).toBe("unmanned");
    expect(settledScope(counts(8, 0, 3))).toBeUndefined();
    expect(settledScope(counts(0, 0, 2))).toBe("other");
    expect(settledScope(counts(1, 0, 8))).toBe("other");
    expect(settledScope(counts(2, 0, 8))).toBe("other");
    expect(settledScope(counts(3, 0, 8))).toBeUndefined();
  });

  it("class between the in-scope scopes: unmanned wins on two of its own", () => {
    expect(settledScope(counts(2, 5, 0))).toBe("unmanned");
    expect(settledScope(counts(1, 5, 0))).toBe("counter_uas");
    expect(settledScope(counts(1, 1, 0))).toBeUndefined();
  });

  it("two posts that are one witness count once", () => {
    const sameOutlet = [
      post("p1", "Militarnyi", "Shahed-136 is an attack drone."),
      post("p2", "Militarnyi", "The Shahed-136 drone was seen."),
    ];
    expect(readScope(["Shahed-136"], sameOutlet).sources.unmanned).toBe(1);
    expect(scopeOf(["Shahed-136"], sameOutlet)).toBeUndefined();
    const relayed = [
      post("p1", "Militarnyi", "Shahed-136 is an attack drone."),
      post("p2", "Defense Express", "Shahed-136 is an attack drone."),
    ];
    // Different outlets, same text: still two outlets without an echo context, which is the
    // loop's job (sourceCount with the run's IndependenceContext).
    expect(readScope(["Shahed-136"], relayed).sources.unmanned).toBe(2);
  });
});

describe("scopeGate and the marker", () => {
  const rows = two("Shahed-136 is an attack drone.", "The Shahed-136 drone was seen.");
  const u = readScope(["Shahed-136"], rows);

  it("passes, marks what it rested on, and is withdrawn by clearing the scope", () => {
    const d = drone("shahed", "Shahed-136");
    const gate = scopeGate(d, u);
    expect(gate).toMatchObject({ pass: true, scope: "unmanned" });
    const set = withScope(d, gate, u, AT);
    expect(set.scope).toBe("unmanned");
    expect(set.scopeAuto).toMatchObject({ scope: "unmanned", sources: 2 });
    expect(set.scopeAuto!.quotes.length).toBeGreaterThan(0);
    expect(scopeAutoInForce(set)).toBe(true);
    const back = withdrawScope(set, "gone", AT)!;
    expect(back.scope).toBeUndefined();
    expect(back.scopeAuto?.revokedAt).toBe(AT);
    expect(withdrawScope(back, "again", AT)).toBeUndefined();
  });

  it("refuses an entry an analyst has ruled on", () => {
    const d = setScope("shahed", null, {
      drones: { get: () => drone("shahed", "Shahed-136"), upsert: () => {} } as never,
    });
    expect(d?.scopeReview).toMatchObject({ scope: null, by: "analyst" });
    expect(scopeGate(d!, u).blocks).toContain("an analyst has set the scope");
    expect(scopeGate(drone("x", "Shahed-136", { scope: "other" }), u).pass).toBe(false);
  });
});

describe("runScopePromotion", () => {
  beforeEach(() => vi.unstubAllEnvs());
  afterEach(() => {
    vi.unstubAllEnvs();
    setServerServices(null);
  });

  const drones = () => [drone("shahed", "Shahed-136"), drone("patriot", "Patriot")];
  const reports = {
    "Shahed-136": two("Shahed-136 is an attack drone.", "The Shahed-136 drone was seen."),
    Patriot: two(
      "Patriot air defense systems arrived.",
      "Patriot, an air defense system, was used.",
    ),
  };

  it("sets scopes, records them, and withdraws one whose evidence is gone", async () => {
    const env = await identityLoopSetup(drones(), { reports, at: AT });
    const r = await runScopePromotion({ now: NOW, maxApply: 5 });
    expect(r.applied.sort()).toEqual(["patriot", "shahed"]);
    expect((await env.stored("shahed"))?.scope).toBe("unmanned");
    expect((await env.stored("patriot"))?.scope).toBe("counter_uas");
    expect(env.events.map((e) => e.action)).toEqual(["scope_auto_applied", "scope_auto_applied"]);
    expect(env.events[0]).toMatchObject({ category: "scope:auto", reversible: true });
    env.setReports({ "Shahed-136": [], Patriot: reports.Patriot });
    // Not rechecked within a week; after it, withdrawn where the reports no longer say so.
    expect((await runScopePromotion({ now: new Date(NOW.getTime() + 6 * DAY) })).withdrawn).toEqual(
      [],
    );
    const later = await runScopePromotion({ now: new Date(NOW.getTime() + 8 * DAY) });
    expect(later.withdrawn).toEqual(["shahed"]);
    const back = (await env.stored("shahed"))!;
    expect(back.scope).toBeUndefined();
    expect(back.scopeAuto?.revokedAt).toBeDefined();
    expect((await env.stored("patriot"))?.scope).toBe("counter_uas");
    expect(env.events.map((e) => e.action)).toContain("scope_auto_unapplied");
    expect(JSON.stringify(await env.all())).not.toMatch(/"by":"analyst"/);
  });

  it("applies at most the cap, the most recently reported first", async () => {
    const list = [
      drone("old", "Shahed-136", { updatedAt: "2026-01-01T00:00:00.000Z" }),
      drone("new", "Patriot", { updatedAt: "2026-12-01T00:00:00.000Z" }),
    ];
    const env = await identityLoopSetup(list, { reports, at: AT });
    const r = await runScopePromotion({ now: NOW, maxApply: 1 });
    expect(r.applied).toEqual(["new"]);
    expect((await env.stored("old"))?.scope).toBeUndefined();
  });

  it("notes what an unsettled look found, for the search for a second source", async () => {
    const one = {
      "Shahed-136": [post("p1", "Militarnyi (War)", "Shahed-136 is an attack drone.")],
    };
    const env = await identityLoopSetup([drone("shahed", "Shahed-136")], { reports: one, at: AT });
    const r = await runScopePromotion({ now: NOW });
    expect(r.applied).toEqual([]);
    const stored = (await env.stored("shahed"))!;
    expect(stored.scope).toBeUndefined();
    expect(stored.scopeSeen).toEqual({
      at: AT,
      sources: { unmanned: 1, counter_uas: 0, other: 0 },
      inScope: 1,
      outlets: [outletKey("Militarnyi")],
    });
    expect(scopeAwaited(stored)).toBe("unmanned");
    // A note, not a decision: no event, no marker, nothing an analyst would have written.
    expect(env.events).toEqual([]);
    expect(stored.scopeAuto).toBeUndefined();
  });

  it("does not read an unsettled entry again within the week", async () => {
    const env = await identityLoopSetup([drone("quiet", "Quiet")], { reports: {}, at: AT });
    await runScopePromotion({ now: NOW });
    const first = env.read.length;
    await runScopePromotion({ now: new Date(NOW.getTime() + DAY) });
    expect(env.read.length).toBe(first);
    await runScopePromotion({ now: new Date(NOW.getTime() + 8 * DAY) });
    expect(env.read.length).toBeGreaterThan(first);
  });

  it("never overwrites an analyst's scope", async () => {
    const list = drones();
    list[0] = {
      ...list[0]!,
      scope: "other",
      scopeReview: { scope: "other", at: AT, by: "analyst" },
    };
    const env = await identityLoopSetup(list, { reports, at: AT });
    const r = await runScopePromotion({ now: NOW, maxApply: 5 });
    expect(r.applied).toEqual(["patriot"]);
    expect((await env.stored("shahed"))?.scope).toBe("other");
    expect((await env.stored("shahed"))?.scopeAuto).toBeUndefined();
  });

  it("changes nothing when switched off", async () => {
    vi.stubEnv("IDENTITY_SCOPE", "off");
    const env = await identityLoopSetup(drones(), { reports, at: AT });
    const r = await runScopePromotion({ now: NOW, maxApply: 5 });
    expect(r).toMatchObject({ ran: false, reason: "switched off" });
    expect((await env.stored("shahed"))?.scope).toBeUndefined();
    expect(env.events).toEqual([]);
  });

  it("is in the nightly breaker's categories", () => {
    expect(BREAKER_CATEGORIES.find((c) => c.name === "scope")).toMatchObject({
      applied: "scope_auto_applied",
      refOf: expect.any(Function),
    });
  });
});

describe("the Catalog scope filter", () => {
  it("round-trips through the URL and leaves the default view alone", async () => {
    const { emptyFacets, fromSearchParams, toCatalogSearch, DEFAULT_SORT } =
      await import("@/features/catalog/catalog-state");
    expect(toCatalogSearch({ q: "", sort: DEFAULT_SORT, facets: emptyFacets() })).toEqual({});
    const facets = { ...emptyFacets(), scope: ["unmanned" as const, "none" as const] };
    const url = toCatalogSearch({ q: "", sort: DEFAULT_SORT, facets });
    expect(url).toEqual({ scope: "unmanned,none" });
    expect(fromSearchParams(url).facets.scope).toEqual(["unmanned", "none"]);
  });
});
