// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addKindAnswer,
  ENTRY_KIND_ACTOR,
  ENTRY_KINDS,
  kindCase,
  kindControlNames,
  kindControlsEnough,
  kindReadIsFresh,
  kindStanding,
  kindVerdict,
  namesEntry,
  readKindReply,
  type KindTally,
} from "@/entities/drone/entry-kind";
import { ENTRY_KIND_ANSWERS } from "@/entities/drone/entry-kind-answers";
import { restoredByAnalyst } from "@/entities/drone/entry-retirement";
import type { Drone, EntryKind, SpecClaim } from "@/entities/drone/types";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import { loopCap, ownEvents } from "@/shared/infra/autonomy/loop-cap";
import { setScope } from "@/shared/infra/catalog/classification";
import { runEntryKind } from "@/shared/infra/identity/entry-kind.server";
import { BREAKER_CATEGORIES } from "@/shared/infra/identity/invariants.server";
import { runRetirePromotion } from "@/shared/infra/identity/retire-promotion.server";
import { runScopePromotion } from "@/shared/infra/identity/scope-promotion.server";
import { setServerServices } from "@/shared/infra/server-services.server";
import { ask } from "@/shared/infra/verification/entailment.server";
import { identityLoopSetup } from "./fixtures/identity-loop";

let switchedOn = true;
vi.mock("@/shared/infra/autonomy/stored-switches.server", () => ({
  switchOn: async () => switchedOn,
}));
vi.mock("@/shared/infra/verification/entailment.server", async (original) => ({
  ...(await original<typeof import("@/shared/infra/verification/entailment.server")>()),
  ask: vi.fn(),
}));
vi.mock("@/shared/infra/ai-providers", async (original) => ({
  ...(await original<typeof import("@/shared/infra/ai-providers")>()),
  getAvailableProviders: () => [
    { name: "deeprelay", baseUrl: "", apiKeyEnv: "", defaultModel: "" },
  ],
  getProviderModel: (_p: unknown, tier: string) =>
    tier === "tier1" ? "deeprelay/deepseek-v4.1-flash" : "deeprelay/glm-5.3-flash",
}));

const NOW = new Date("2026-12-25T07:33:00Z");
const AT = NOW.toISOString();
const DEEPSEEK = "deeprelay/deepseek-v4.1-flash";
const GLM = "deeprelay/glm-5.3-flash";
const READERS = [`deeprelay:${DEEPSEEK}`, `deeprelay:${GLM}`];

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "Unknown",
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
const post = (id: string, text: string): VerificationPostRow => ({
  id,
  sourceName: "Outlet",
  url: null,
  text,
  contentHash: null,
});

const KESTREL = "The Kestrel K7 is a small reconnaissance drone built for the border guard.";
const HARBOUR = "Harbour Wire reported on Tuesday that the talks had been put off again.";
const FILED = { k7: [post("p1", KESTREL)], hw: [post("p2", HARBOUR)] };
const texts = () => [
  { id: "p1", text: KESTREL },
  { id: "p2", text: HARBOUR },
];

/** A run that asked known names: `errors` wrong with each answer of 40, or as given. */
const past = (over: Partial<Record<EntryKind, KindTally["other"]>> = {}): AutonomyEvent => ({
  id: "past",
  at: "2026-12-24T07:33:00.000Z",
  action: "entry_kind_run",
  actor: ENTRY_KIND_ACTOR,
  actorKind: "system",
  targetCollection: "drones",
  targetId: "catalogue",
  reversible: false,
  after: {
    asked: [],
    controls: Object.fromEntries(
      READERS.map((r) => [
        r,
        {
          ...Object.fromEntries(ENTRY_KINDS.map((k) => [k, { decided: 40, errors: 0 }])),
          ...over,
        },
      ]),
    ),
  } as never,
});

type Reply = { answer: string; quote: string };
const say = (first: Reply, second: Reply = first) =>
  vi.mocked(ask).mockImplementation(async (reader) => ({
    ok: true,
    content: JSON.stringify(reader.model === DEEPSEEK ? first : second),
  }));
const setup = (drones: Drone[], history: AutonomyEvent[] = [past()], posts = texts) =>
  identityLoopSetup(drones, { filed: FILED, at: AT, history, texts: posts });
const kestrel = (over: Partial<Drone> = {}) => drone("k7", "Kestrel K7", over);
const harbour = (over: Partial<Drone> = {}) => drone("hw", "Harbour Wire", over);

beforeEach(() => {
  switchedOn = true;
  vi.mocked(ask).mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  setServerServices(null);
});

describe("whether a text names the entry", () => {
  it("does not take a common word for a name spelled the same", () => {
    expect(namesEntry("through a dedicated grant program", "GrANT")).toBe(false);
    expect(namesEntry("проще предложить аргумент", "Аргумент")).toBe(false);
    expect(namesEntry("the GrANT ground robot", "GrANT")).toBe(true);
    expect(namesEntry("DRAGONFIRE was fired", "DragonFire")).toBe(true);
    expect(namesEntry("two Raptor USVs", "Raptor USV")).toBe(true);
  });
  it("takes case endings, and a name with a number however it is written", () => {
    expect(namesEntry("удар Ланцетом по позиции", "Ланцет")).toBe(true);
    expect(namesEntry("a kestrel k7 was seen", "Kestrel K7")).toBe(true);
  });
  it("picks the name the reports use, and shows one of two identical reports", () => {
    const posts = ["a", "b"].map((id) => ({ id, text: "The Osprey flew." }));
    expect(kindCase(["Kestrel", "Osprey"], posts)).toEqual({ name: "Osprey", posts: [posts[0]] });
    expect(kindCase(["Kestrel"], posts)).toBeUndefined();
  });
});

describe("reading a reply", () => {
  const posts = [{ id: "p1", text: KESTREL }];
  it("needs a quote that is in a report and names the entry", () => {
    const read = (quote: string) =>
      readKindReply({ answer: "unmanned", quote }, ["Kestrel K7"], posts).answer;
    expect(read(KESTREL)).toBe("unmanned");
    expect(read("The Kestrel K7 is a small armed drone.")).toBe("unclear");
    expect(read("a small reconnaissance drone built for the border guard")).toBe("unclear");
    expect(readKindReply({ answer: "drone", quote: KESTREL }, ["Kestrel K7"], posts).answer).toBe(
      "unclear",
    );
  });
  it("counts an answer against the answer given, so a vote is per answer", () => {
    let t: KindTally = {};
    for (let i = 0; i < 40; i++) t = addKindAnswer(t, "unmanned", "unmanned");
    for (let i = 0; i < 30; i++) t = addKindAnswer(t, "other", i < 5 ? "counter_uas" : "other");
    t = addKindAnswer(t, "other", "unclear");
    expect(kindStanding(t, "unmanned").votes).toBe(true);
    expect(kindStanding(t, "counter_uas")).toMatchObject({ decided: 5, errors: 5, votes: false });
    expect(kindStanding(t, "other")).toMatchObject({ decided: 25, errors: 0, votes: false });
  });
  it("asks on while one wrong answer keeps the vote away", () => {
    const enough = (decided: number, errors: number) =>
      kindControlsEnough({ other: { decided, errors } }, "other");
    expect(enough(40, 0)).toBe(true);
    expect(enough(40, 1)).toBe(false);
    expect(kindStanding({ other: { decided: 76, errors: 3 } }, "other").votes).toBe(true);
    expect(enough(76, 3)).toBe(true);
    expect(enough(100, 20)).toBe(true);
  });
  it("gives a verdict only when both readers gave the same answer", () => {
    const yes = readKindReply({ answer: "unmanned", quote: KESTREL }, ["Kestrel K7"], posts);
    const tallies = new Map(READERS.map((r) => [r, { unmanned: { decided: 40, errors: 0 } }]));
    const both = (second: typeof yes) =>
      kindVerdict(
        READERS,
        new Map([
          [READERS[0]!, yes],
          [READERS[1]!, second],
        ]),
        tallies,
      );
    expect(both(yes)).toMatchObject({ kind: "unmanned", votes: true });
    expect(both({ ...yes, answer: "other" })).toBeUndefined();
    expect(kindVerdict(READERS, new Map([[READERS[0]!, yes]]), tallies)).toBeUndefined();
  });
});

describe("the names whose kind is known", () => {
  it("has enough for every answer, each once, with a Wikidata item", () => {
    const names = ENTRY_KINDS.flatMap((k) => Object.keys(ENTRY_KIND_ANSWERS[k]));
    expect(new Set(names).size).toBe(names.length);
    for (const k of ENTRY_KINDS) {
      const items = Object.values(ENTRY_KIND_ANSWERS[k]);
      expect(items.length).toBeGreaterThanOrEqual(20);
      expect(items.every((q) => /^Q\d+$/.test(q))).toBe(true);
    }
  });
  it("takes the names asked least often first, in an order that changes by the day", () => {
    const first = kindControlNames("2026-12-25");
    expect(kindControlNames("2026-12-26").other).not.toEqual(first.other);
    const again = kindControlNames("2026-12-25", new Map([[first.other[0]!, 1]]));
    expect(again.other.at(-1)).toBe(first.other[0]);
    expect(again.other[0]).toBe(first.other[1]);
  });
});

describe("the loop", () => {
  it("does nothing while it is switched off", async () => {
    switchedOn = false;
    const w = await setup([kestrel()]);
    expect(await runEntryKind({ now: NOW })).toMatchObject({ ran: false, reason: "switched off" });
    expect(ask).not.toHaveBeenCalled();
    expect(w.events).toEqual([]);
  });

  it("sets the scope both readers gave, with their quotes, and does not ask again", async () => {
    const w = await setup([kestrel()]);
    say({ answer: "unmanned", quote: KESTREL });
    expect(await runEntryKind({ now: NOW })).toMatchObject({ scoped: ["k7"], controls: 0 });
    const d = (await w.stored("k7"))!;
    expect(d.scope).toBe("unmanned");
    expect(d.scopeAuto).toMatchObject({
      sources: 0,
      basis: { readers: READERS, quotes: [{ postId: "p1", quote: KESTREL }, { postId: "p1" }] },
    });
    expect(d.kindRead?.outcome).toBe("scoped");
    expect(w.events.map((e) => [e.action, e.actor])).toEqual([
      ["scope_auto_applied", ENTRY_KIND_ACTOR],
      ["entry_kind_run", ENTRY_KIND_ACTOR],
    ]);
    vi.mocked(ask).mockClear();
    await runEntryKind({ now: NOW });
    expect(ask).not.toHaveBeenCalled();
  });

  it("leaves an entry the readers disagree about, or one did not answer about", async () => {
    const w = await setup([kestrel()]);
    say({ answer: "unmanned", quote: KESTREL }, { answer: "other", quote: KESTREL });
    expect(await runEntryKind({ now: NOW })).toMatchObject({ scoped: [], rested: 1 });
    expect((await w.stored("k7"))!.scope).toBeUndefined();
    const half = await setup([kestrel()]);
    vi.mocked(ask).mockImplementation(async (r) =>
      r.model === GLM
        ? { ok: false, outage: true, error: "down" }
        : { ok: true, content: JSON.stringify({ answer: "unmanned", quote: KESTREL }) },
    );
    expect(await runEntryKind({ now: NOW })).toMatchObject({ scoped: [], read: 0 });
    expect((await half.stored("k7"))!.kindRead?.outcome).toBe("unanswered");
  });

  it("does not act on an answer a reader has no vote for", async () => {
    const w = await setup([kestrel()], [past({ unmanned: { decided: 40, errors: 3 } })]);
    say({ answer: "unmanned", quote: KESTREL });
    expect(await runEntryKind({ now: NOW })).toMatchObject({ scoped: [], kept: 1 });
    expect((await w.stored("k7"))!.kindRead?.why).toContain('vote for "unmanned"');
  });

  it("asks known names first, and decides nothing while no answer has a vote", async () => {
    const name = Object.keys(ENTRY_KIND_ANSWERS.other)[0]!;
    const text = `The ${name} was shown at the fair on Monday.`;
    const w = await identityLoopSetup([kestrel()], {
      filed: FILED,
      reports: { [name]: [post("c1", text)] },
      at: AT,
      history: [],
    });
    say({ answer: "other", quote: text });
    expect(await runEntryKind({ now: NOW })).toMatchObject({ controls: 1, read: 0 });
    expect(ask).toHaveBeenCalledTimes(2);
    expect(w.events).toHaveLength(1);
    expect(w.events[0]!.after).toMatchObject({
      asked: [`${name}|c1`],
      controls: { [READERS[0]!]: { other: { decided: 1, errors: 0 } } },
    });
  });

  it("asks every kind as often while one answer still needs more", async () => {
    // "other" is short of answers; a wrong "other" can only come from a name of another kind.
    await identityLoopSetup([], {
      reports: Object.fromEntries(
        ENTRY_KINDS.flatMap((k) => Object.keys(ENTRY_KIND_ANSWERS[k])).map((n, i) => [
          n,
          [post(`c${i}`, `The ${n} was shown at the fair.`)],
        ]),
      ),
      at: AT,
      history: [past({ other: { decided: 40, errors: 1 } })],
    });
    say({ answer: "unclear", quote: "" });
    expect(await runEntryKind({ now: NOW, maxControls: 12 })).toMatchObject({ controls: 12 });
    const asked = vi.mocked(ask).mock.calls.map((c) => c[2]);
    for (const kind of ENTRY_KINDS)
      expect(
        new Set(
          asked.filter((p) =>
            Object.keys(ENTRY_KIND_ANSWERS[kind]).some((n) => p.includes(`The ${n} was`)),
          ),
        ).size,
      ).toBe(3);
  });

  it("records which known name a reader got wrong", async () => {
    const name = Object.keys(ENTRY_KIND_ANSWERS.other)[0]!;
    const text = `The ${name} was shown at the fair on Monday.`;
    const w = await identityLoopSetup([], {
      reports: { [name]: [post("c1", text)] },
      at: AT,
      history: [],
    });
    say({ answer: "unmanned", quote: text }, { answer: "other", quote: text });
    await runEntryKind({ now: NOW });
    expect(w.events[0]!.after).toMatchObject({
      wrong: [{ name, postId: "c1", expect: "other", reader: READERS[0], answer: "unmanned" }],
    });
  });

  it("does not count the same known name with the same report twice", async () => {
    const name = Object.keys(ENTRY_KIND_ANSWERS.other)[0]!;
    const before = past();
    (before.after as { asked: string[] }).asked = [`${name}|c1`];
    (before.after as { controls: object }).controls = {};
    await identityLoopSetup([], {
      reports: { [name]: [post("c1", `The ${name} was shown.`)] },
      at: AT,
      history: [before],
    });
    expect(await runEntryKind({ now: NOW })).toMatchObject({ controls: 0 });
    expect(ask).not.toHaveBeenCalled();
  });

  it("does not show a post that is flagged as an instruction", async () => {
    await identityLoopSetup([kestrel()], {
      filed: { k7: [{ ...post("p1", KESTREL), injectionSuspect: true }] },
      at: AT,
      history: [past()],
    });
    expect(await runEntryKind({ now: NOW })).toMatchObject({ noReports: 1, read: 0 });
    expect(ask).not.toHaveBeenCalled();
  });

  it("never shows a report about another thing with the same name", async () => {
    const w = await identityLoopSetup([kestrel()], {
      reports: { "Kestrel K7": [post("x", "Kestrel K7, the robotics company, moved to Oslo.")] },
      at: AT,
      history: [past()],
    });
    say({ answer: "not_a_system", quote: "Kestrel K7, the robotics company, moved to Oslo." });
    expect(await runEntryKind({ now: NOW })).toMatchObject({ noReports: 1, read: 0, retired: [] });
    expect((await w.stored("k7"))!.retiredAuto).toBeUndefined();
  });

  it("reads an entry left open again after a week when it has a new report", async () => {
    const at = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
    const open = (days: number) =>
      kestrel({
        kindRead: { at: at(days), signature: "older", answers: {}, outcome: "rested" },
      });
    say({ answer: "unclear", quote: "" });
    await setup([open(10)]);
    expect(await runEntryKind({ now: NOW })).toMatchObject({ read: 1, rested: 1 });
    await setup([open(3)]);
    expect(await runEntryKind({ now: NOW })).toMatchObject({ read: 0 });
  });

  it("does not spend a known name on one reader, and stops when one is silent", async () => {
    const names = ENTRY_KINDS.flatMap((k) => Object.keys(ENTRY_KIND_ANSWERS[k]));
    const w = await identityLoopSetup([], {
      reports: Object.fromEntries(
        names.map((n, i) => [n, [post(`c${i}`, `The ${n} was shown at the fair.`)]]),
      ),
      at: AT,
      history: [],
    });
    vi.mocked(ask).mockImplementation(async (r) =>
      r.model === GLM
        ? { ok: false, outage: true, error: "down" }
        : { ok: true, content: JSON.stringify({ answer: "unclear", quote: "" }) },
    );
    const r = await runEntryKind({ now: NOW });
    expect(r).toMatchObject({ controls: 0 });
    expect(r.reason).toContain("unanswered");
    expect(ask).toHaveBeenCalledTimes(6);
    expect(w.events[0]!.after).toMatchObject({ asked: [], controls: {} });
  });

  it("never touches an entry an analyst scoped or cleared", async () => {
    await setup([kestrel({ scopeReview: { scope: null, at: AT, by: "analyst" } })]);
    say({ answer: "unmanned", quote: KESTREL });
    expect(await runEntryKind({ now: NOW })).toMatchObject({ read: 0, scoped: [] });
  });
});

describe("retiring what is no system", () => {
  const no = { answer: "not_a_system", quote: HARBOUR };
  const claim = (over: Partial<SpecClaim> = {}) =>
    ({
      id: "c",
      value: 5,
      raw: "5 km",
      source: "Outlet",
      date: "2026-12-01",
      ...over,
    }) as SpecClaim;

  it("retires it with the readers as the rule, and the name rules leave it retired", async () => {
    const w = await setup([harbour()]);
    say(no);
    expect(await runEntryKind({ now: NOW })).toMatchObject({ retired: ["hw"], scoped: [] });
    expect((await w.stored("hw"))!.retiredAuto).toMatchObject({
      rule: "readers",
      basis: { readers: READERS },
    });
    expect(await runRetirePromotion({ now: NOW })).toMatchObject({ withdrawn: [] });
    expect((await w.stored("hw"))!.retiredAuto?.revokedAt).toBeUndefined();
  });

  it("keeps an entry with a figure that counts, or a protection", async () => {
    const figure = { key: "range", label: "Range", category: "performance", claims: [claim()] };
    const w = await setup([harbour({ specs: [figure as never] })]);
    say(no);
    expect(await runEntryKind({ now: NOW })).toMatchObject({ retired: [], kept: 1 });
    expect((await w.stored("hw"))!.kindRead?.why).toContain("figure");
    await setup([harbour({ originReview: { origin: "US", at: AT, by: "analyst" } as never })]);
    expect(await runEntryKind({ now: NOW })).toMatchObject({ retired: [], kept: 1 });
  });

  it("reads one that met the cap again the next day", async () => {
    const second = drone("hx", "Harbour Wire Two");
    const w = await identityLoopSetup([harbour(), second], {
      filed: { ...FILED, hx: [post("p3", HARBOUR.replace("Wire", "Wire Two"))] },
      at: AT,
      history: [past()],
    });
    vi.mocked(ask).mockImplementation(async (_r, _s, prompt) => ({
      ok: true,
      content: JSON.stringify({
        ...no,
        quote: prompt.includes("Wire Two") ? HARBOUR.replace("Wire", "Wire Two") : HARBOUR,
      }),
    }));
    expect(await runEntryKind({ now: NOW })).toMatchObject({ retired: ["hw"], kept: 1 });
    expect((await w.stored("hx"))!.kindRead?.outcome).toBe("waiting");
  });

  it("is restored when it gains a protection, by either loop, and never again after an analyst", async () => {
    const w = await setup([harbour(), kestrel()]);
    say(no);
    await runEntryKind({ now: NOW });
    const gone = (await w.stored("hw"))!;
    const linked = { ...gone, variantOfId: "k7" };
    const again = await setup([linked, kestrel()]);
    expect(await runRetirePromotion({ now: NOW })).toMatchObject({ withdrawn: ["hw"] });
    expect(again.events.at(-1)!.action).toBe("entry_auto_restored");
    await setup([restoredByAnalyst(gone, AT)!]);
    expect(await runEntryKind({ now: NOW })).toMatchObject({ retired: [] });
  });
});

describe("taking a reading back", () => {
  const scoped = async () => {
    const w = await setup([kestrel()]);
    say({ answer: "unmanned", quote: KESTREL });
    await runEntryKind({ now: NOW });
    return (await w.stored("k7"))!;
  };

  it("withdraws when the quoted report is gone, was taken out, or says something else", async () => {
    const d = await scoped();
    say({ answer: "unclear", quote: "" });
    for (const posts of [
      [],
      [{ id: "p1", text: KESTREL, status: "irrelevant" }],
      [{ id: "p1", text: "Corrected: the K7 is a radio." }],
    ]) {
      const w = await setup([d], [past()], () => posts);
      expect(await runEntryKind({ now: NOW })).toMatchObject({ withdrawn: ["k7"] });
      expect((await w.stored("k7"))!.scope).toBeUndefined();
      expect(w.events[0]).toMatchObject({
        action: "scope_auto_unapplied",
        actor: ENTRY_KIND_ACTOR,
      });
    }
  });

  it("withdraws when a reader is proven wrong about the answer, not when it has few cases", async () => {
    const d = await scoped();
    say({ answer: "unclear", quote: "" });
    await setup([d], [past({ unmanned: { decided: 40, errors: 5 } })]);
    expect(await runEntryKind({ now: NOW })).toMatchObject({ withdrawn: ["k7"] });
    await setup([d], [past({ unmanned: { decided: 2, errors: 1 } })]);
    expect(await runEntryKind({ now: NOW })).toMatchObject({ withdrawn: [] });
  });

  it("stands when the sources still settle nothing, and yields when two settle another", async () => {
    const d = await scoped();
    const old = { ...d, scopeAuto: { ...d.scopeAuto!, checkedAt: "2026-12-01T00:00:00Z" } };
    const silent = await setup([old]);
    expect(await runScopePromotion({ now: NOW })).toMatchObject({ withdrawn: [] });
    expect((await silent.stored("k7"))!.scope).toBe("unmanned");
    const said = (id: string, outlet: string, text: string) => ({
      ...post(id, text),
      sourceName: outlet,
    });
    const w = await identityLoopSetup([old], {
      reports: {
        "Kestrel K7": [
          said(
            "q1",
            "Alpha",
            "The Kestrel K7 air defense system was delivered in May to the coast.",
          ),
          said(
            "q2",
            "Beta",
            "Troops moved a Kestrel K7 air defense system north on Friday evening.",
          ),
        ],
      },
      at: AT,
    });
    expect(await runScopePromotion({ now: NOW })).toMatchObject({ withdrawn: ["k7"] });
    expect((await w.stored("k7"))!.scope).toBeUndefined();
  });

  it("records an analyst's other scope as a reversal, once, and an equal one not at all", async () => {
    const d = await scoped();
    const by = (scope: "other" | "unmanned", from = d) => {
      let doc = from;
      const drones = {
        get: () => doc,
        upsert: (next: Drone) => {
          doc = next;
        },
      };
      setScope("k7", scope, { drones } as never, AT);
      return doc;
    };
    const w = await setup([by("other")]);
    await runEntryKind({ now: NOW });
    await runEntryKind({ now: NOW });
    const undone = w.events.filter((e) => e.action === "scope_auto_unapplied");
    expect(undone).toHaveLength(1);
    expect(undone[0]).toMatchObject({ actorKind: "analyst", targetId: "k7" });
    expect((await w.stored("k7"))!.scope).toBe("other");
    const same = await setup([by("unmanned")]);
    await runEntryKind({ now: NOW });
    expect(same.events.filter((e) => e.action === "scope_auto_unapplied")).toEqual([]);
    // Confirmed first and changed later, while the loop is off: still a reversal.
    switchedOn = false;
    const later = await setup([by("other", (await same.stored("k7"))!)]);
    await runEntryKind({ now: NOW });
    expect(later.events.map((e) => e.action)).toEqual(["scope_auto_unapplied"]);
  });
});

describe("the loop's own record", () => {
  const event = (id: string, actor: string, reversed = false): AutonomyEvent => ({
    id,
    at: "2026-12-20T00:00:00.000Z",
    action: "scope_auto_applied",
    actor,
    actorKind: "system",
    targetCollection: "drones",
    targetId: id,
    reversible: true,
    ...(reversed ? { reversedBy: `w${id}` } : {}),
  });
  it("neither earns its cap on the rule's decisions nor pauses the rule by its own", () => {
    const events = [
      ...Array.from({ length: 50 }, (_, i) => event(`r${i}`, "identity:scope")),
      ...Array.from({ length: 10 }, (_, i) => event(`k${i}`, ENTRY_KIND_ACTOR, true)),
    ];
    const cap = (loop: string) => loopCap(ownEvents(loop, events), NOW, { max: 20 }).cap;
    expect(cap("identity:scope")).toBe(6);
    expect(cap(ENTRY_KIND_ACTOR)).toBe(0);
  });
  it("has breaker categories of its own", () => {
    const own = BREAKER_CATEGORIES.filter((c) => c.loop === ENTRY_KIND_ACTOR);
    expect(own.map((c) => c.applied)).toEqual(["scope_auto_applied", "entry_auto_retired"]);
  });
});

describe("when an entry is read again", () => {
  const read = (outcome: "rested" | "kept" | "unanswered", days: number) => ({
    at: new Date(NOW.getTime() - days * 86_400_000).toISOString(),
    signature: "a",
    answers: {},
    outcome,
  });
  it("waits a month with the same reports, a week with new ones, a day without an answer", () => {
    const fresh = (r: ReturnType<typeof read>, s: string | undefined) =>
      kindReadIsFresh(r, s, NOW.getTime());
    expect(fresh(read("rested", 20), "a")).toBe(true);
    expect(fresh(read("rested", 20), "b")).toBe(false);
    expect(fresh(read("rested", 5), "b")).toBe(true);
    expect(fresh(read("kept", 8), "a")).toBe(false);
    expect(fresh(read("unanswered", 1), "a")).toBe(false);
    expect(fresh(read("rested", 8), undefined)).toBe(false);
  });
});
