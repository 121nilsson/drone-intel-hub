// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  collectiveIndex,
  entryNameFailure,
  nameFailure,
  retireGate,
  retireProtection,
  restoredByAnalyst,
  withdrawRetirement,
  withRetirement,
} from "@/entities/drone/entry-retirement";
import { catalogueView } from "@/entities/drone/identity-group";
import { phoneticKey } from "@/entities/drone/name-key";
import { queueStandings, suppressedNameKeys } from "@/entities/drone/queue-standing";
import type { Candidate, Drone } from "@/entities/drone/types";
import { AUTONOMY_EVENT_KINDS, WITHDRAWAL_OF } from "@/shared/contracts/verification";
import { restoreEntry } from "@/shared/infra/catalog/retirement";
import { BREAKER_CATEGORIES } from "@/shared/infra/identity/invariants.server";
import {
  MAX_RETIRE_PER_RUN,
  runRetirePromotion,
} from "@/shared/infra/identity/retire-promotion.server";
import { decisionWithdrawal } from "@/shared/infra/identity/withdraw-decision.server";
import { runTwoTier, type PipelineDeps } from "@/shared/infra/ingest/pipeline";
import { setServerServices } from "@/shared/infra/server-services.server";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import { AUTONOMY_SWITCHES } from "@/shared/infra/autonomy/switches.server";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import type { IntelExtractor } from "@/shared/contracts/ai";
import { identityLoopSetup } from "./fixtures/identity-loop";

const NOW = new Date("2026-12-12T12:00:00Z");
const DAY = 24 * 3_600_000;
const AT = NOW.toISOString();

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "IN",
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

const ctx = (stored: Drone[], candidates: Candidate[] = []) => ({
  stored,
  candidates,
  now: NOW.getTime(),
});

describe("the name rules", () => {
  it.each([
    ["Droni", "generic"],
    ["Interceptor drones", "generic"],
    ["Дрони", "generic"],
    ["Azov Brigade", "organisation"],
    ["Ukrinform News", "organisation"],
  ])("retires %s by the %s rule", (name, rule) => {
    expect(nameFailure(name)?.rule).toBe(rule);
  });

  it.each([
    "Bars interceptor drones",
    "Clark Interceptor",
    "Lancet-3",
    "Shahed-136",
    "Naval Strike Missile",
  ])("never retires the real name %s", (name) => {
    expect(nameFailure(name)).toBeUndefined();
  });

  it("needs the Cyrillic name to fail too when the entry has one", () => {
    expect(entryNameFailure({ name: "Droni", cyrillic: "Дрони" })?.rule).toBe("generic");
    expect(entryNameFailure({ name: "Droni", cyrillic: "Герань" })).toBeUndefined();
  });
});

describe("the gate and its protections", () => {
  it("passes a bare class name nobody has touched", () => {
    const d = drone("droni", "Droni");
    expect(retireGate(d, ctx([d])).pass).toBe(true);
  });

  const claim = { id: "c1", value: 1, raw: "1", source: "A · https://a.test", date: "2026-01-01" };
  const protections: [string, (d: Drone) => Drone, RegExp][] = [
    [
      "a restore by an analyst",
      (d) => ({ ...d, retireReview: { verdict: "restored", at: AT, by: "analyst" } }),
      /restored/,
    ],
    [
      "a reference",
      (d) => ({ ...d, reference: { wikidataId: "Q1", url: "https://w", alsoIds: [] } as never }),
      /reference/,
    ],
    [
      "an analyst's class",
      (d) => ({ ...d, classReview: { systemClass: null, at: AT, by: "analyst" } }),
      /class/,
    ],
    [
      "an analyst's origin",
      (d) => ({ ...d, originReview: { origin: "UA", turnedDown: [], at: AT, by: "analyst" } }),
      /origin/,
    ],
    [
      "a merge review",
      (d) => ({ ...d, mergeReview: { verdict: "rejected", at: AT, by: "analyst", with: "x" } }),
      /merge or split/,
    ],
    ["a different-systems mark", (d) => ({ ...d, distinctFrom: ["x"] }), /different/],
    [
      "an analyst's claim review",
      (d) => ({
        ...d,
        specs: [
          {
            key: "range",
            label: "Range",
            discoveredBy: "ai",
            claims: [{ ...claim, review: { verdict: "confirmed", at: AT, by: "analyst" } }],
          } as never,
        ],
      }),
      /claim/,
    ],
    [
      "an analyst's alias review",
      (d) => ({
        ...d,
        aliasClaims: [
          {
            id: "alias-x",
            alias: "X",
            status: "verified",
            firstSeen: AT,
            review: { verdict: "confirmed", at: AT, by: "analyst" },
          },
        ],
      }),
      /alias/,
    ],
    ["being a merge donor", (d) => ({ ...d, mergedInto: "other" }), /donor/],
    ["a variant parent", (d) => ({ ...d, variantOfId: "other" }), /variant/],
    ["variants of its own", (d) => ({ ...d, variantIds: ["other"] }), /variant/],
    [
      "a stored relation",
      (d) => ({
        ...d,
        relations: [
          { id: "r", targetSystemId: "other", kind: "variant_of", status: "verified", date: AT },
        ],
      }),
      /relation/,
    ],
  ];
  it.each(protections)("is protected by %s", (_name, apply, say) => {
    const d = apply(drone("droni", "Droni"));
    const sentence = retireProtection(d, ctx([d]));
    expect(sentence).toMatch(say);
    expect(retireGate(d, ctx([d])).pass).toBe(false);
  });

  it("is protected when it is a merge keeper, or another entry is its variant or relates to it", () => {
    const d = drone("droni", "Droni");
    expect(retireProtection(d, ctx([d, drone("x", "X", { mergedInto: "droni" })]))).toMatch(
      /keeper/,
    );
    expect(retireProtection(d, ctx([d, drone("x", "X", { variantOfId: "droni" })]))).toMatch(
      /variant/,
    );
    expect(
      retireProtection(
        d,
        ctx([
          d,
          drone("x", "X", {
            relations: [
              {
                id: "r",
                targetSystemId: "droni",
                kind: "variant_of",
                status: "verified",
                date: AT,
              },
            ],
          }),
        ]),
      ),
    ).toMatch(/relation/);
  });

  it("is protected when an analyst promoted a candidate into it, but not when the system did", () => {
    const d = drone("droni", "Droni");
    const c = (resolvedBy: "auto" | "analyst") =>
      ({ id: "c", status: "promoted", resolvedInto: "droni", resolvedBy }) as unknown as Candidate;
    expect(retireProtection(d, ctx([d], [c("analyst")]))).toMatch(/analyst promoted/);
    expect(retireProtection(d, ctx([d], [c("auto")]))).toBeUndefined();
  });

  it("is protected when it is a seed entry", () => {
    const d = drone("geran-2", "Droni");
    expect(retireProtection(d, ctx([d]))).toMatch(/seed/);
  });

  it("waits out the cool-down after the loop's own restore", () => {
    const d = drone("droni", "Droni");
    const back = withdrawRetirement(withRetirement(d, nameFailure("Droni")!, AT), "test", AT)!;
    expect(retireGate(back, ctx([back])).pass).toBe(false);
    expect(retireGate(back, { ...ctx([back]), now: NOW.getTime() + 2 * DAY }).pass).toBe(true);
  });
});

describe("a name that stands for several systems", () => {
  const verified = (alias: string) => ({
    id: `alias-${alias}`,
    alias,
    status: "verified" as const,
    firstSeen: AT,
  });
  const family = (over: Partial<Drone> = {}) =>
    drone("fam", "Geran", {
      systemClass: "family",
      aliases: ["Shahed"],
      aliasClaims: [verified("Shahed")],
      ...over,
    });
  const four = drone("g4", "Geran-4", { variantOfId: "fam" });
  const five = drone("g5", "Герань-5", { variantOfId: "fam" });
  const link = (to: string, over = {}) => ({
    id: `rel-${to}`,
    targetSystemId: to,
    kind: "variant_of" as const,
    status: "verified" as const,
    date: AT,
    ...over,
  });
  const gate = (d: Drone, others: Drone[]) =>
    retireGate(d, { ...ctx([d, ...others]), collective: collectiveIndex([d, ...others]) });

  it("retires a family's description, though it is linked to that family", () => {
    const d = drone("d", "Shahed-type drones", { variantOfId: "fam", relations: [link("fam")] });
    const others = [family({ variantIds: ["d"], counterpartIds: ["d"] }), four, five];
    expect(gate(d, others)).toMatchObject({ pass: true, failure: { rule: "collective" } });
  });

  it("retires a list of systems that all have entries, whoever is above them", () => {
    const d = drone("d", "Герань-4/5", { variantOfId: "fam" });
    expect(gate(d, [family(), four, five])).toMatchObject({ pass: true });
  });

  it("keeps a list with a member the catalogue lacks, or whose numbers are one entry's", () => {
    expect(gate(drone("d", "Geran-4/9"), [family(), four, five]).failure).toBeUndefined();
    const both = drone("both", "Kh-59", { aliasClaims: [verified("Kh-69")] });
    expect(gate(drone("d", "Kh-59/69"), [both]).failure).toBeUndefined();
  });

  it("keeps a name that adds more than a description, and one that describes no family", () => {
    for (const name of ["Shahed-238", "Shahed Kometa", "Geran", "Geran Air", "Heavy Geran"])
      expect(gate(drone("d", name), [family(), four]).failure).toBeUndefined();
    expect(gate(drone("d", "Turkish Korkut"), [drone("k", "Korkut")]).failure).toBeUndefined();
  });

  it("is still protected by a link to another system, and by an analyst's link", () => {
    const d = drone("d", "Shahed-type drones", { relations: [link("x")] });
    expect(gate(d, [family(), drone("x", "Xray")])).toMatchObject({ pass: false });
    const review = { verdict: "confirmed" as const, by: "analyst" as const, at: AT };
    const plain = drone("d", "Shahed-type drones");
    expect(gate(plain, [family({ relations: [link("d", { review })] })])).toMatchObject({
      pass: false,
    });
  });

  it("stays retired when a member hangs under the list entry itself", async () => {
    const d = drone("d", "Geran-4/5", { variantOfId: "fam" });
    const under = drone("g4", "Geran-4", { variantOfId: "d" });
    const free = drone("g5", "Geran-5");

    expect(gate(d, [family(), under, free])).toMatchObject({ pass: true });
    const env = await identityLoopSetup([d, family(), under, free], { dispatches: [], at: AT });
    for (const [day, applied] of [
      [0, ["d"]],
      [2, []],
      [4, []],
    ] as const)
      expect(await runRetirePromotion({ now: new Date(NOW.getTime() + day * DAY) })).toMatchObject({
        applied,
        withdrawn: [],
      });
    expect(env.events[0]).toMatchObject({ after: { claims: 0, events: 0 } });
  });

  it("is retired by the loop, stays retired, and comes back when a member's entry is gone", async () => {
    const d = drone("d", "Geran-4/5", { variantOfId: "fam" });
    const env = await identityLoopSetup([d, family(), four, five], { dispatches: [], at: AT });
    expect((await runRetirePromotion({ now: NOW })).applied).toEqual(["d"]);
    const later = new Date(NOW.getTime() + 2 * DAY);
    expect(await runRetirePromotion({ now: later })).toMatchObject({ applied: [], withdrawn: [] });
    const left = (await env.store.load("drones"))!.map((r) => r.doc).filter((x) => x.id !== "g5");
    await identityLoopSetup(left, { dispatches: [], at: AT });
    expect((await runRetirePromotion({ now: later })).withdrawn).toEqual(["d"]);
  });
});

describe("the view", () => {
  const retire = (d: Drone) => withRetirement(d, nameFailure(d.name)!, AT);

  it("leaves a retired entry out, drops links to it, and changes no stored document", () => {
    const droni = retire(drone("droni", "Droni"));
    const other = drone("other", "Other", {
      counterpartIds: ["droni", "x"],
      variantIds: ["droni"],
      distinctFrom: ["droni"],
      relations: [
        { id: "r1", targetSystemId: "droni", kind: "counterpart_to", status: "verified", date: AT },
        { id: "r2", targetSystemId: "x", kind: "counterpart_to", status: "verified", date: AT },
      ],
    });
    const stored = [droni, other, drone("x", "X")];
    const before = JSON.stringify(stored);
    const view = catalogueView(stored);
    expect(view.map((d) => d.id)).toEqual(["other", "x"]);
    const o = view[0]!;
    expect(o.counterpartIds).toEqual(["x"]);
    expect(o.variantIds).toEqual([]);
    expect(o.distinctFrom).toEqual([]);
    expect(o.relations?.map((r) => r.targetSystemId)).toEqual(["x"]);
    expect(JSON.stringify(stored)).toBe(before);
  });

  it("drops links to it from a merge group too", () => {
    const droni = retire(drone("droni", "Droni"));
    const keeper = drone("k", "K", { counterpartIds: ["droni"] });
    const donor = drone("d", "D", { mergedInto: "k", counterpartIds: ["droni"] });
    const [view] = catalogueView([droni, keeper, donor]);
    expect(view?.counterpartIds).toEqual([]);
  });

  it("brings the entry back whole once the marker is revoked", () => {
    const d = drone("droni", "Droni", { aliases: ["a"] });
    const stored = [retire(d), drone("x", "X")];
    expect(catalogueView(stored).map((v) => v.id)).toEqual(["x"]);
    const back = withdrawRetirement(stored[0]!, "test", AT)!;
    const view = catalogueView([back, stored[1]!]);
    expect(view.map((v) => v.id)).toEqual(["droni", "x"]);
    expect(view[0]!.aliases).toEqual(["a"]);
  });

  it("still returns the stored list itself when nothing is merged or retired", () => {
    const stored = [drone("a", "A"), drone("b", "B")];
    expect(catalogueView(stored)).toBe(stored);
    const revoked = [withdrawRetirement(retire(stored[0]!), "t", AT)!, stored[1]!];
    expect(catalogueView(revoked)).toBe(revoked);
  });

  it("an analyst's restore puts it back and marks it for good", () => {
    const stored = [retire(drone("droni", "Droni"))];
    const back = restoredByAnalyst(stored[0]!, AT)!;
    expect(catalogueView([back]).map((v) => v.id)).toEqual(["droni"]);
    expect(back.retireReview).toEqual({ verdict: "restored", at: AT, by: "analyst" });
    expect(restoredByAnalyst(back, AT)).toBeUndefined();
  });
});

describe("a report using a retired name does not promote a twin", () => {
  const retired = withRetirement(drone("droni", "Droni"), nameFailure("Droni")!, AT);

  it("is suppressed for the Queue", () => {
    expect(suppressedNameKeys([], [retired]).has(phoneticKey("Droni"))).toBe(true);
    const c = {
      id: "c1",
      source: "Outlet A",
      status: "pending",
      createdAt: AT,
      extraction: {
        name: "Droni",
        aliases: [],
        operators: [],
        specs: [],
        rfBands: [],
        systems: [],
        confidence: 0.9,
        rationale: "",
        metadata: { schemaVersion: 2, engine: "ai", analyzedAt: "" },
      },
    } as unknown as Candidate;
    const s = queueStandings({ candidates: [c], drones: [retired], now: NOW.getTime() });
    expect(s.get("c1")?.standing).toBe("suppressed");
    const without = queueStandings({ candidates: [c], drones: [], now: NOW.getTime() });
    expect(without.get("c1")?.standing).not.toBe("suppressed");
  });

  it("is not auto-promoted by the pipeline, but a free name still is", async () => {
    const items: Drone[] = [retired];
    const cands: Candidate[] = [];
    const extractor = (name: string): IntelExtractor => ({
      tier: 1,
      label: "t",
      extract: async () =>
        ({
          name,
          aliases: [],
          operators: [],
          specs: [],
          rfBands: [],
          systems: [],
          confidence: 0.95,
          rationale: "t",
        }) as never,
    });
    const deps = (name: string): PipelineDeps => ({
      drones: {
        list: () => items,
        get: (id: string) => items.find((x) => x.id === id),
        remove: () => {},
        search: () => items,
        upsert: (x: Drone) => void items.push(x),
      },
      candidates: {
        list: () => cands,
        add: (c) => void cands.push(c),
        update: () => {},
        remove: () => {},
      },
      tier1: extractor(name),
      tier2: extractor(name),
      escalationThreshold: 0.6,
      autoMergeThreshold: 0.85,
      autoPromoteThreshold: 0.8,
    });
    expect((await runTwoTier("Droni were seen.", "src", deps("Droni"))).kind).toBe("queued");
    expect(items).toHaveLength(1);
    expect((await runTwoTier("Novator T-10 seen.", "src", deps("Novator T-10"))).kind).toBe(
      "auto-promoted",
    );
  });
});

describe("the loop", () => {
  beforeEach(() => vi.unstubAllEnvs());
  afterEach(() => {
    vi.unstubAllEnvs();
    setServerServices(null);
  });

  const survived = (n: number): AutonomyEvent[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `h${i}`,
      at: new Date(NOW.getTime() - 3 * DAY).toISOString(),
      action: "entry_auto_retired",
      actor: "identity:retire",
      actorKind: "system",
      targetCollection: "drones",
      targetId: `old${i}`,
      reversible: true,
    }));

  it("retires a class name, writes the event, and leaves every claim on the document", async () => {
    const droni = drone("droni", "Droni", { aliases: ["x"] });
    const env = await identityLoopSetup([droni, drone("lancet", "Lancet-3")], { at: AT });
    const r = await runRetirePromotion({ now: NOW });
    expect(r.applied).toEqual(["droni"]);
    const stored = (await env.stored("droni"))!;
    expect(stored.retiredAuto).toMatchObject({ rule: "generic" });
    const { retiredAuto: _m, updatedAt: _u, ...rest } = stored;
    const { updatedAt: _v, ...original } = droni;
    void [_m, _u, _v];
    expect(rest).toEqual(original);
    expect(env.events.map((e) => [e.action, e.category])).toEqual([
      ["entry_auto_retired", "retire:auto"],
    ]);
    expect(env.events[0]).toMatchObject({
      before: { retired: false },
      after: { retired: true, rule: "generic" },
    });
    expect((await env.stored("lancet"))?.retiredAuto).toBeUndefined();
  });

  it("holds the cap, which starts at one and grows with the retirements that survived", async () => {
    const names = ["Droni", "Dron", "Interceptor drones", "Drony"];
    const entries = names.map((n, i) => drone(`e${i}`, n));
    const env = await identityLoopSetup(entries, { at: AT });
    expect((await runRetirePromotion({ now: NOW })).applied).toHaveLength(1);
    setServerServices(null);
    const env2 = await identityLoopSetup(entries, { at: AT, history: survived(10) });
    expect((await runRetirePromotion({ now: NOW })).applied).toHaveLength(2);
    expect(MAX_RETIRE_PER_RUN).toBe(3);
    setServerServices(null);
    const env3 = await identityLoopSetup(entries, { at: AT, history: survived(40) });
    expect((await runRetirePromotion({ now: NOW })).applied).toHaveLength(3);
    void [env, env2, env3];
  });

  it("changes nothing when switched off", async () => {
    vi.stubEnv("IDENTITY_RETIRE", "off");
    const env = await identityLoopSetup([drone("droni", "Droni")], { at: AT });
    const r = await runRetirePromotion({ now: NOW });
    expect(r.ran).toBe(false);
    expect(r.applied).toEqual([]);
    expect((await env.stored("droni"))?.retiredAuto).toBeUndefined();
    expect(env.events).toEqual([]);
  });

  it("restores an entry that gained a protection or whose name no longer fails", async () => {
    const droni = withRetirement(
      drone("droni", "Droni"),
      nameFailure("Droni")!,
      "2026-12-01T00:00:00.000Z",
    );
    const renamed = withRetirement(
      drone("ok", "Droni"),
      nameFailure("Droni")!,
      "2026-12-01T00:00:00.000Z",
    );
    const env = await identityLoopSetup(
      [
        { ...droni, variantIds: ["ok"] },
        { ...renamed, name: "Lancet-3" },
      ],
      { at: AT },
    );
    const r = await runRetirePromotion({ now: NOW });
    expect(r.withdrawn.sort()).toEqual(["droni", "ok"]);
    expect(env.events.map((e) => e.action)).toEqual(["entry_auto_restored", "entry_auto_restored"]);
    expect((await env.stored("droni"))?.retiredAuto?.revokedAt).toBeDefined();
    expect(
      catalogueView(await env.all())
        .map((d) => d.id)
        .sort(),
    ).toEqual(["droni", "ok"]);
  });

  it("never undoes an analyst's restore, and records it as a reversal", async () => {
    const stored = new Map<string, Drone>([
      [
        "droni",
        withRetirement(drone("droni", "Droni"), nameFailure("Droni")!, "2026-12-01T00:00:00.000Z"),
      ],
    ]);
    const deps = {
      drones: {
        get: (id: string) => stored.get(id),
        upsert: (d: Drone) => void stored.set(d.id, d),
      },
    } as unknown as Parameters<typeof restoreEntry>[1];
    const restored = restoreEntry("droni", deps, AT)!;
    expect(restoreEntry("droni", deps, AT)).toBeUndefined();
    expect(catalogueView([restored]).map((d) => d.id)).toEqual(["droni"]);

    const env = await identityLoopSetup([restored], { at: AT });
    const first = await runRetirePromotion({ now: new Date(NOW.getTime() + 5 * DAY) });
    expect(first.applied).toEqual([]);
    expect(first.settled).toBe(1);
    expect(env.events.map((e) => [e.action, e.actorKind])).toEqual([
      ["entry_auto_restored", "analyst"],
    ]);
    const again = await runRetirePromotion({ now: new Date(NOW.getTime() + 6 * DAY) });
    expect(again.applied).toEqual([]);
    expect(again.settled).toBe(0);
    expect(env.events).toHaveLength(1);
    expect((await env.stored("droni"))?.retiredAuto?.revokedAt).toBe(AT);
  });

  it("is taken back by the breaker's withdrawal like the other loops", async () => {
    expect(BREAKER_CATEGORIES.map((c) => c.name)).toContain("retire");
    const retiredDroni = withRetirement(drone("droni", "Droni"), nameFailure("Droni")!, AT);
    const env = await identityLoopSetup([retiredDroni], { at: AT });
    const rows = new Map(((await env.store.load("drones")) ?? []).map((r) => [r.doc.id, r]));
    const documents = await (
      await import("@/shared/infra/server-services.server")
    )
      .serverServices()
      .backend.documents();
    const w = decisionWithdrawal(documents, rows as never, AT, "identity:invariants");
    expect(await w.withdraw({ kind: "retire", droneId: "droni" }, "breaker: paused")).toBe(true);
    expect(await w.withdraw({ kind: "retire", droneId: "droni" }, "breaker: paused")).toBe(false);
    expect(env.events.map((e) => e.action)).toEqual(["entry_auto_restored"]);
  });
});

describe("the job and its event kinds", () => {
  it("names a defined switch, which is on by default, and is scheduled daily", () => {
    const job = SCHEDULED_TASKS.find((t) => t.name === "identity:retire");
    expect(job?.cron).toBe("58 2 * * *");
    expect(job?.switch).toBe("identity_retire");
    expect(Object.keys(AUTONOMY_SWITCHES)).toContain("identity_retire");
    expect(AUTONOMY_SWITCHES.identity_retire.default).toBe(true);
  });

  it("registers both event kinds and the restore as the retirement's withdrawal", () => {
    expect(AUTONOMY_EVENT_KINDS).toContain("entry_auto_retired");
    expect(AUTONOMY_EVENT_KINDS).toContain("entry_auto_restored");
    expect(WITHDRAWAL_OF.entry_auto_restored).toBe("entry_auto_retired");
  });
});
