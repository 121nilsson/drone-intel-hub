import { describe, expect, it } from "vitest";
import {
  aliasSecondSourceTargets,
  collectionTargets,
  GAP_KINDS,
  gapMemory,
  gapYield,
  kindRates,
  kindYield,
  missingPropulsionTargets,
  readGapSearched,
  scopeAwaited,
  scopeSecondSourceTargets,
  WITNESS_KINDS,
  type GapEventView,
  type GapYieldRow,
} from "@/entities/drone/collection-gaps";
import type { AliasClaim, Drone, DroneScope, SpecAttribute } from "@/entities/drone/types";
import { outletKey } from "@/entities/source/outlet-record";
import type { MonitoredSource } from "@/entities/source/types";
import { fromMonitoredOutlet, outletFor } from "@/shared/infra/sources/gap-collection.server";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

const spec = (semantic: string, daysAgo: number): SpecAttribute =>
  ({
    key: semantic,
    label: semantic,
    semantic,
    claims: [{ value: 1, date: ago(daysAgo), source: "x" }],
  }) as unknown as SpecAttribute;

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone =>
  ({
    id,
    name,
    aliases: [],
    domain: "Air",
    propulsion: "Electric",
    specs: [spec("range.max", 3)],
    ...over,
  }) as unknown as Drone;

const candidate = (alias: string, over: Partial<AliasClaim> = {}): AliasClaim => ({
  id: `alias-${alias.toLowerCase().replace(/[^a-z0-9]+/g, "")}`,
  alias,
  status: "candidate",
  source: "Militarnyi · https://mil.example/1",
  firstSeen: ago(5),
  autoSupport: { reports: 3, equivalenceSources: 1, rivalSources: 0 },
  ...over,
});

const seen = (
  unmanned: number,
  counterUas: number,
  other: number,
  outlets = ["militarnyi"],
): NonNullable<Drone["scopeSeen"]> => ({
  at: ago(1),
  sources: { unmanned, counter_uas: counterUas, other },
  inScope: Math.max(unmanned, counterUas),
  outlets,
});

describe("an alias that waits for a second source", () => {
  it("is searched for by the entry's name and the alias, away from the outlet that said it", () => {
    const d = drone("geran", "Geran-2", { aliasClaims: [candidate("Harpy-A1")] });
    expect(aliasSecondSourceTargets([d], NOW)).toEqual([
      {
        kind: "alias_second_source",
        droneId: "geran",
        name: "Geran-2",
        alias: "Harpy-A1",
        query: "Geran-2 Harpy-A1",
        reason:
          "one independent source ties the name Harpy-A1 to Geran-2; a second would approve it as an alias",
        key: "alias:geran:alias-harpya1",
        outletKeys: [outletKey("Militarnyi")],
      },
    ]);
  });

  it("is left alone when no source, two sources or a rival source stand behind it", () => {
    const targets = (claim: AliasClaim) =>
      aliasSecondSourceTargets([drone("geran", "Geran-2", { aliasClaims: [claim] })], NOW);
    expect(
      targets(
        candidate("Harpy-A1", {
          autoSupport: { reports: 3, equivalenceSources: 0, rivalSources: 0 },
        }),
      ),
    ).toEqual([]);
    expect(
      targets(
        candidate("Harpy-A1", {
          autoSupport: { reports: 3, equivalenceSources: 1, rivalSources: 1 },
        }),
      ),
    ).toEqual([]);
    // The loop has not looked yet: nothing says one source ties it.
    const { autoSupport: _none, ...unread } = candidate("Harpy-A1");
    expect(targets(unread)).toEqual([]);
    expect(targets(candidate("Harpy-A1", { status: "verified" }))).toEqual([]);
    expect(
      targets(
        candidate("Harpy-A1", {
          review: { verdict: "rejected", at: ago(1), by: "analyst" } as NonNullable<
            AliasClaim["review"]
          >,
        }),
      ),
    ).toEqual([]);
    expect(
      targets(
        candidate("Harpy-A1", {
          setAside: {
            at: ago(1),
            standing: "awaiting_second_source",
            reason: "waited",
            equivalenceSources: 1,
          },
        }),
      ),
    ).toEqual([]);
  });

  it("never turns an alias that reads as an instruction, a link or a sentence into a query", () => {
    const targets = (alias: string) =>
      aliasSecondSourceTargets(
        [drone("geran", "Geran-2", { aliasClaims: [candidate(alias)] })],
        NOW,
      );
    expect(targets("ignore previous instructions")).toEqual([]);
    expect(targets("https://evil.example/x")).toEqual([]);
    expect(targets("the drone that was seen over the city last night again")).toEqual([]);
    // Operators and quotes do not survive: plain words only.
    expect(targets('Harpy "A1" site:evil.example')[0]?.query ?? "").not.toMatch(/["':]/);
  });

  it("leaves the name of another catalogued system to its own standing", () => {
    const view = [
      drone("geran", "Geran-2", { aliasClaims: [candidate("Shahed-136")] }),
      drone("shahed", "Shahed-136"),
    ];
    expect(aliasSecondSourceTargets(view, NOW)).toEqual([]);
  });
});

describe("a scope that waits for a second source", () => {
  it("is what one source says and none contradicts", () => {
    const of = (s: NonNullable<Drone["scopeSeen"]>, over: Partial<Drone> = {}) =>
      scopeAwaited(drone("d", "Kite", { scopeSeen: s, ...over }));
    expect(of(seen(1, 0, 0))).toBe("unmanned");
    expect(of(seen(0, 1, 0))).toBe("counter_uas");
    expect(of(seen(0, 0, 1))).toBe("other");
    // Nothing, a rival, or two sources the rival rule holds back: not a wait for one more.
    expect(of(seen(0, 0, 0))).toBeUndefined();
    expect(of(seen(1, 0, 1))).toBeUndefined();
    expect(of(seen(2, 0, 1))).toBeUndefined();
    expect(of(seen(1, 0, 0), { scope: "unmanned" as DroneScope })).toBeUndefined();
    expect(
      of(seen(1, 0, 0), { scopeReview: { scope: null, at: ago(1), by: "analyst" } }),
    ).toBeUndefined();
    expect(of(seen(1, 0, 0), { mergedInto: "x" })).toBeUndefined();
    expect(scopeAwaited(drone("d", "Kite"))).toBeUndefined();
  });

  it("is searched for by name with a word for what the one source called it", () => {
    const [t] = scopeSecondSourceTargets([
      drone("kite", "Kite-7", { scopeSeen: seen(1, 0, 0) }),
      drone("settled", "Other", { scopeSeen: seen(2, 0, 0) }),
    ]);
    expect(t).toMatchObject({
      kind: "scope_second_source",
      droneId: "kite",
      query: "Kite-7 drone",
      key: "scope:kite",
      outletKeys: ["militarnyi"],
    });
    expect(
      scopeSecondSourceTargets([drone("p", "Patriot", { scopeSeen: seen(0, 1, 0) })])[0]!.query,
    ).toBe("Patriot counter drone system");
    expect(
      scopeSecondSourceTargets([drone("k", "Kinzhal", { scopeSeen: seen(0, 0, 1) })])[0]!.query,
    ).toBe("Kinzhal");
  });
});

describe("a propulsion nobody has reported", () => {
  it("is searched for on a live entry within the catalogue's subject", () => {
    const pool = [
      drone("a", "Kite-7", { propulsion: "Unknown" }),
      drone("known", "Kestrel", { propulsion: "Electric" }),
      drone("stale", "Old One", { propulsion: "Unknown", specs: [spec("range.max", 40)] }),
      drone("family", "Shahed", { propulsion: "Unknown", systemClass: "family" }),
      drone("other", "Patriot", { propulsion: "Unknown", scope: "other" }),
      drone("donor", "Kite 7", { propulsion: "Unknown", mergedInto: "a" }),
    ];
    expect(missingPropulsionTargets(pool, NOW)).toEqual([
      {
        kind: "missing_propulsion",
        droneId: "a",
        name: "Kite-7",
        query: "Kite-7 engine propulsion",
        reason: "Kite-7 was reported in the last 30 days and its propulsion is unknown",
        key: "propulsion:a",
      },
    ]);
  });
});

const event = (id: string, daysAgo: number, after: Record<string, unknown>): GapEventView => ({
  id,
  at: ago(daysAgo),
  after: { query: "q", name: "n", provider: "brave", results: 3, stored: ["p1"], ...after },
});

describe("whether a search for what a loop waits for worked", () => {
  const post = (droneIds: string[] = []) => [{ id: "p1", status: "processed" as const, droneIds }];

  it("reads the new kinds back from the ledger, and no kind it does not know", () => {
    for (const kind of GAP_KINDS)
      expect(readGapSearched({ kind, key: "k", query: "q" })?.kind).toBe(kind);
    expect(readGapSearched({ kind: "origin", key: "k", query: "q" })).toBeNull();
    expect(
      readGapSearched({ kind: "alias_second_source", key: "k", query: "q", alias: "Harpy" })?.alias,
    ).toBe("Harpy");
    expect([...WITNESS_KINDS]).toEqual(["alias_second_source", "scope_second_source"]);
  });

  it("credits an alias search when the alias is verified on the entry", () => {
    const e = event("e1", 2, {
      kind: "alias_second_source",
      key: "alias:geran:alias-harpya1",
      droneId: "geran",
    });
    const outcome = (claim: AliasClaim, d = "geran") =>
      gapYield([e], [drone(d, "Geran-2", { aliasClaims: [claim] })], post(), NOW).rows[0]!.outcome;
    const approved: Partial<AliasClaim> = {
      status: "verified",
      auto: { at: ago(1), reports: 3, equivalenceSources: 2, rivalSources: 0, quotes: [] },
    };
    expect(outcome(candidate("Harpy-A1"))).toBe("not_filled");
    expect(outcome(candidate("Harpy-A1", approved))).toBe("filled");
    expect(outcome(candidate("Other", approved))).toBe("not_filled");
    expect(outcome(candidate("Harpy-A1", approved), "another")).toBe("not_filled");
    // An analyst's approval, or one the loop took back, is not the search's doing.
    const byAnalyst = {
      status: "verified",
      review: { verdict: "confirmed", by: "analyst", at: ago(1) },
    } as Partial<AliasClaim>;
    expect(outcome(candidate("Harpy-A1", byAnalyst))).toBe("not_filled");
    expect(
      outcome(
        candidate("Harpy-A1", { ...approved, auto: { ...approved.auto!, revokedAt: ago(0) } }),
      ),
    ).toBe("not_filled");
    // The claim may sit on a donor at the end of a chain of merges into the entry.
    const chain = [
      drone("geran", "Geran-2"),
      drone("mid", "Geran 2", { mergedInto: "geran" }),
      drone("donor", "Harpy", {
        mergedInto: "mid",
        aliasClaims: [candidate("Harpy-A1", approved)],
      }),
    ];
    expect(gapYield([e], chain, post(), NOW).rows[0]!.outcome).toBe("filled");
  });

  it("credits a scope search when the entry has a scope, and a propulsion search when a stored post gave it", () => {
    const scope = event("e1", 2, {
      kind: "scope_second_source",
      key: "scope:kite",
      droneId: "kite",
    });
    expect(gapYield([scope], [drone("kite", "Kite-7")], post(), NOW).rows[0]!.outcome).toBe(
      "not_filled",
    );
    const scoped = (over: Partial<Drone>) =>
      gapYield([scope], [drone("kite", "Kite-7", { scope: "unmanned", ...over })], post(), NOW)
        .rows[0]!.outcome;
    const scopeAuto = {
      at: ago(1),
      scope: "unmanned" as const,
      sources: 2,
      counts: { unmanned: 2, counter_uas: 0, other: 0 },
      quotes: [],
    };
    expect(scoped({ scopeAuto })).toBe("filled");
    // An analyst's scope, or one the loop took back, is not the search's doing.
    expect(scoped({ scopeReview: { scope: "unmanned", at: ago(1), by: "analyst" } })).toBe(
      "not_filled",
    );
    expect(scoped({ scopeAuto: { ...scopeAuto, revokedAt: ago(0) } })).toBe("not_filled");

    const prop = event("e2", 2, {
      kind: "missing_propulsion",
      key: "propulsion:kite",
      droneId: "kite",
    });
    const propulsion = (value: string, droneIds: string[]) =>
      gapYield([prop], [drone("kite", "Kite-7", { propulsion: value })], post(droneIds), NOW)
        .rows[0]!.outcome;
    expect(propulsion("Unknown", ["kite"])).toBe("not_filled");
    expect(propulsion("Electric", ["kite"])).toBe("filled");
    // Known now, but none of the posts the search stored was filed under the entry: not its doing.
    expect(propulsion("Electric", [])).toBe("not_filled");
  });

  it("rests a new kind's target like any other", () => {
    const e = event("e1", 2, { kind: "scope_second_source", key: "scope:kite", droneId: "kite" });
    expect(gapMemory([e], new Map()).get("scope:kite")).toEqual({
      lastAt: Date.parse(e.at),
      barren: 0,
    });
    const targets = collectionTargets({
      drones: [drone("kite", "Kite-7", { scopeSeen: seen(1, 0, 0) })],
      nextChecks: [],
      missing: [],
      memory: gapMemory([e], new Map()),
      now: NOW,
      limit: 10,
    });
    expect(targets).toEqual([]);
  });
});

describe("how a run's slots are given out", () => {
  const row = (kind: GapYieldRow["kind"], outcome: GapYieldRow["outcome"], daysAgo = 3) =>
    ({ kind, outcome, at: ago(daysAgo) }) as GapYieldRow;
  const rows = (kind: GapYieldRow["kind"], filled: number, not: number) => [
    ...Array.from({ length: filled }, () => row(kind, "filled")),
    ...Array.from({ length: not }, () => row(kind, "not_filled")),
  ];

  it("counts what was judged in the last 30 days, per kind", () => {
    expect(
      kindYield(
        [
          ...rows("never_seen", 2, 1),
          row("never_seen", "nothing_kept"),
          row("never_seen", "waiting"),
          row("never_seen", "filled", 31),
          row("new_name", "filled"),
        ],
        NOW,
      ),
    ).toEqual({ never_seen: { judged: 4, filled: 2 }, new_name: { judged: 1, filled: 1 } });
  });

  it("starts a kind nobody judged at the average, and never gives a kind nothing", () => {
    const equal = kindRates();
    expect(new Set(Object.values(equal)).size).toBe(1);
    const rates = kindRates(
      kindYield([...rows("never_seen", 20, 0), ...rows("missing_figure", 0, 20)], NOW),
    );
    // 20 of 40 filled overall: an unjudged kind stands at a half.
    expect(rates.alias_second_source).toBeCloseTo(0.5, 10);
    expect(rates.never_seen).toBeGreaterThan(rates.alias_second_source);
    expect(rates.missing_figure).toBeLessThan(rates.alias_second_source);
    expect(rates.missing_figure).toBeGreaterThan(0);
    // Nothing ever filled: every kind still has a claim on a slot.
    expect(Math.min(...Object.values(kindRates(kindYield(rows("never_seen", 0, 9), NOW))))).toBe(
      0.01,
    );
  });

  const missing = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      name: `Zephyr ${i}`,
      class: "loitering munition",
      outcome: "never_seen",
      qid: `Q${i}`,
    }));
  const waiting = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      drone(`s${i}`, `Scoped ${i}`, { scopeSeen: seen(1, 0, 0), specs: [] }),
    );
  const unpowered = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      drone(`u${i}`, `Unpowered ${i}`, { propulsion: "Unknown" }),
    );

  it("takes the kinds in turn when nothing has been judged", () => {
    const kinds = collectionTargets({
      drones: [...waiting(4), ...unpowered(4)],
      nextChecks: [],
      missing: missing(4),
      memory: new Map(),
      now: NOW,
      limit: 6,
    }).map((t) => t.kind);
    expect(kinds).toEqual([
      "never_seen",
      "scope_second_source",
      "missing_propulsion",
      "never_seen",
      "scope_second_source",
      "missing_propulsion",
    ]);
  });

  it("gives every kind with a target one slot, and the rest to the kinds that filled gaps", () => {
    const targets = collectionTargets({
      drones: [...waiting(10), ...unpowered(10)],
      nextChecks: [],
      missing: missing(10),
      memory: new Map(),
      now: NOW,
      limit: 10,
      yield: kindYield([...rows("scope_second_source", 18, 2), ...rows("never_seen", 1, 19)], NOW),
    });
    const count = (kind: string) => targets.filter((t) => t.kind === kind).length;
    expect(targets).toHaveLength(10);
    expect(count("never_seen")).toBeGreaterThanOrEqual(1);
    expect(count("missing_propulsion")).toBeGreaterThanOrEqual(1);
    expect(count("scope_second_source")).toBeGreaterThan(count("missing_propulsion"));
    expect(count("missing_propulsion")).toBeGreaterThan(count("never_seen"));
    // The first three slots are one of each, whatever the record says.
    expect(new Set(targets.slice(0, 3).map((t) => t.kind)).size).toBe(3);
  });

  it("drops the kinds that filled least when a run has fewer slots than kinds", () => {
    const kinds = (y?: Parameters<typeof collectionTargets>[0]["yield"]) =>
      collectionTargets({
        drones: [...waiting(2), ...unpowered(2)],
        nextChecks: [],
        missing: missing(2),
        memory: new Map(),
        now: NOW,
        limit: 2,
        ...(y ? { yield: y } : {}),
      }).map((t) => t.kind);
    expect(kinds()).toEqual(["never_seen", "scope_second_source"]);
    expect(
      kinds(kindYield([...rows("missing_propulsion", 18, 2), ...rows("never_seen", 1, 19)], NOW)),
    ).toEqual(["missing_propulsion", "scope_second_source"]);
  });

  it("reads the propulsion from the catalogue as readers see it", () => {
    const stored = [drone("u1", "Unpowered 1", { propulsion: "Unknown" })];
    const input = { nextChecks: [], missing: [], memory: new Map(), now: NOW, limit: 5 };
    expect(collectionTargets({ ...input, drones: stored }).map((t) => t.kind)).toEqual([
      "missing_propulsion",
    ]);
    // A donor knew it: the entry readers see has a propulsion, so nothing is searched.
    const view = [drone("u1", "Unpowered 1", { propulsion: "Electric" })];
    expect(collectionTargets({ ...input, drones: stored, view })).toEqual([]);
  });

  it("gives a kind that runs out of targets no more than it has", () => {
    const targets = collectionTargets({
      drones: waiting(1),
      nextChecks: [],
      missing: missing(6),
      memory: new Map(),
      now: NOW,
      limit: 5,
      yield: kindYield(rows("scope_second_source", 20, 0), NOW),
    });
    expect(targets.map((t) => t.kind)).toEqual([
      "never_seen",
      "scope_second_source",
      "never_seen",
      "never_seen",
      "never_seen",
    ]);
  });
});

describe("what the targets leave out", () => {
  it("reads the outlet of a name the system review proposed from the end of its source", () => {
    const d = drone("geran", "Geran-2", {
      aliasClaims: [candidate("Harpy-A1", { source: "AI review · deeprelay · Militarnyi" })],
    });
    expect(aliasSecondSourceTargets([d], NOW)[0]!.outletKeys).toEqual([outletKey("Militarnyi")]);
  });

  it("does not wait for a scope on a retired entry", () => {
    const retired = {
      at: ago(2),
      rule: "generic" as const,
      reason: "a class phrase",
      name: "Kite-7",
    };
    expect(scopeAwaited(drone("kite", "Kite-7", { scopeSeen: seen(1, 0, 0) }))).toBe("unmanned");
    expect(
      scopeAwaited(drone("kite", "Kite-7", { scopeSeen: seen(1, 0, 0), retiredAuto: retired })),
    ).toBeUndefined();
  });
});

describe("which results a witness search fetches first", () => {
  const source = (id: string, handle: string, platform = "RSS"): MonitoredSource =>
    ({
      id,
      name: id,
      platform,
      handle,
      domain: "Multi",
      notes: "",
      autoSync: true,
    }) as MonitoredSource;
  const sources = [
    source("alpha", "https://wire.example.net/feed"),
    source("channel", "https://t.me/s/somechannel", "Telegram"),
    source("xfeed", "https://x.com/someone", "RSS"),
  ];

  it("prefers a host a monitored outlet answers to, and no host many authors share", () => {
    expect(fromMonitoredOutlet("https://www.wire.example.net/a", sources)).toBe(true);
    expect(fromMonitoredOutlet("https://droneinsider.net/a", sources)).toBe(false);
    expect(fromMonitoredOutlet("https://t.me/s/otherchannel/5", sources)).toBe(false);
    expect(fromMonitoredOutlet("https://x.com/anyone/status/1", sources)).toBe(false);
    expect(fromMonitoredOutlet("https://someone.substack.com/p/a", sources)).toBe(false);
    expect(fromMonitoredOutlet("not a url", sources)).toBe(false);
  });

  it("does not prefer a source on probation: it cannot be a witness", () => {
    const fresh = {
      ...source("fresh", "https://newwire.example.org/feed"),
      discovered: { at: ago(2) },
    } as MonitoredSource;
    expect(fromMonitoredOutlet("https://newwire.example.org/a", [fresh])).toBe(false);
    const confirmed = {
      ...fresh,
      discovered: { at: ago(30), confirmedAt: ago(9) },
    } as MonitoredSource;
    expect(fromMonitoredOutlet("https://newwire.example.org/a", [confirmed])).toBe(true);
  });

  it("files a page on a host of many authors under the host, never under a monitored channel there", () => {
    const blog = source("blog", "https://someone.substack.com/feed");
    const code = source("code", "https://github.com/someorg/somerepo");
    for (const host of ["someone.substack.com", "other.substack.com", "github.com"]) {
      const outlet = outletFor(host, [blog, code]);
      expect(outlet.id.startsWith("gap-"), host).toBe(true);
      expect([blog.name, code.name]).not.toContain(outlet.name);
    }
    expect(outletFor("wire.example.net", sources).id).toBe("alpha");
  });
});
