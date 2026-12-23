// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  aliasView,
  demoteAlias,
  extendDemotionPosts,
  markNameChecked,
  rejectAlias,
  restoreDemotedAlias,
  settleDemotionOverruled,
  unsetAliasVerdict,
} from "@/entities/drone/alias-claims";
import {
  aliasHolderIndex,
  demotionGate,
  demotionInForce,
  demotionLapsed,
  describedNameOwner,
  familyNameIndex,
  demotionMarker,
  distinctiveNames,
  isStoredAlias,
  nameOwner,
  ownNameIndex,
  postsThroughAlias,
  sharedNameOwner,
  statedSources,
} from "@/entities/drone/alias-demotion";
import { aliasClock } from "@/entities/drone/alias-standing";
import { aliasSupport, type AliasSupport } from "@/entities/drone/alias-support";
import { catalogueView } from "@/entities/drone/identity-group";
import { chooseKeeper, mergeGate } from "@/entities/drone/merge-gate";
import type { AliasClaim, AliasDemotion, Drone, SpecClaim } from "@/entities/drone/types";
import { AUTONOMY_EVENT_KINDS, WITHDRAWAL_OF } from "@/shared/contracts/verification";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import {
  DEMOTION_ACTOR,
  MAX_DEMOTIONS_PER_RUN,
  runAliasPromotion,
} from "@/shared/infra/identity/alias-promotion.server";
import { BREAKER_CATEGORIES } from "@/shared/infra/identity/invariants.server";
import { decisionWithdrawal } from "@/shared/infra/identity/withdraw-decision.server";
import { serverServices, setServerServices } from "@/shared/infra/server-services.server";
import { identityLoopSetup } from "./fixtures/identity-loop";

const NOW = new Date("2026-12-17T12:00:00Z");
const AT = NOW.toISOString();
const DAY = 86_400_000;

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

/** A stored alias: verified, with no analyst's verdict and no approval by the alias loop. */
const storedAlias = (alias: string, over: Partial<AliasClaim> = {}): AliasClaim => ({
  id: `alias-${alias.toLowerCase().replace(/\W+/g, "")}`,
  alias,
  status: "verified",
  kind: "legacy",
  firstSeen: "2026-01-01T00:00:00.000Z",
  ...over,
});

const filed = (id: string, post: string, via?: string): SpecClaim =>
  ({
    id,
    value: 900,
    source: "Outlet",
    sourceId: post,
    ...(via
      ? { lineage: { promptVersion: "t", ruleIds: [], matchedVia: "alias", matchedName: via } }
      : {}),
  }) as unknown as SpecClaim;

const post = (id: string, outlet: string, text: string): VerificationPostRow => ({
  id,
  sourceName: outlet,
  url: `https://example.test/${id}`,
  text,
  contentHash: null,
});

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

/** Geran-2 carries "Shahed-131" as a stored alias; Shahed-131 is an entry of its own. */
const geran = (over: Partial<Drone> = {}, claim: Partial<AliasClaim> = {}) =>
  drone("geran-2", "Geran-2", {
    aliases: ["Shahed-131"],
    aliasClaims: [storedAlias("Shahed-131", claim)],
    specs: [
      {
        key: "range",
        label: "Range",
        unit: "km",
        discoveredBy: "ai",
        claims: [filed("c1", "p1", "Shahed-131"), filed("c2", "p2"), filed("c3", "p3")],
      },
    ],
    ...over,
  });
/** What the merge gate says of the pair below: an analyst marked them as two systems. */
const APART = ["Shahed-131 is marked as a different system"];
const shahed = (over: Partial<Drone> = {}) =>
  drone("shahed-131", "Shahed-131", { distinctFrom: ["geran-2"], ...over });

/** The alias is used, and no report says the two names are one system. */
const USED = [
  post("p1", "Militarnyi", "A Shahed-131 was shot down over Odesa last night."),
  post("p2", "TWZ", "Debris of the Shahed-131 was recovered near the port."),
  post("p3", "Defense Express", "The Geran-2 and the Shahed-131 flew in the same wave."),
];
/** Two outlets state the equivalence. */
const EQUATED = [
  post("p1", "Militarnyi", "The Geran-2 (Shahed-131) was shot down over Odesa."),
  post("p2", "TWZ", "Iran's Shahed-131, also known as Geran-2, was used again."),
];

const setup = (drones: Drone[], posts: VerificationPostRow[] = USED) =>
  identityLoopSetup(drones, {
    reports: { "Shahed-131": posts },
    dispatches: ["p1", "p2", "p3"].map(dispatch),
    at: AT,
  });

const support = (over: Partial<AliasSupport> = {}): AliasSupport => ({
  reports: 3,
  equivalenceSources: 0,
  rivalSources: 0,
  rivals: [],
  quotes: [],
  ...over,
});

const marker = (over: Partial<AliasDemotion> = {}): AliasDemotion => ({
  at: AT,
  ownerId: "shahed-131",
  ownerName: "Shahed-131",
  apart: APART,
  reports: 3,
  equivalenceSources: 0,
  posts: ["p1", "p2"],
  ...over,
});

beforeEach(() => vi.unstubAllEnvs());
afterEach(() => {
  vi.unstubAllEnvs();
  setServerServices(null);
});

describe("whose name an alias is", () => {
  const index = ownNameIndex([
    geran(),
    shahed(),
    drone("lancet", "Lancet", { cyrillic: "Ланцет" }),
  ]);

  it("finds the other entry called that, by name or Cyrillic name, never by its aliases", () => {
    expect(nameOwner("Shahed-131", geran(), index)).toEqual({
      id: "shahed-131",
      name: "Shahed-131",
    });
    expect(nameOwner("Shahed 131", geran(), index)?.id).toBe("shahed-131");
    expect(nameOwner("Ланцет", geran(), index)?.id).toBe("lancet");
    expect(nameOwner("Witness-131", geran(), index)).toBeUndefined();
    // Geran-2 answers to "Shahed-131" as an alias: that makes it nobody's own name.
    expect(ownNameIndex([geran()]).size).toBe(1);
  });

  it("is nobody else's when it is the entry's own name, or the name of an entry merged into it", () => {
    expect(nameOwner("Geran 2", geran(), index)).toBeUndefined();
    const view = catalogueView([geran(), shahed({ mergedInto: "geran-2" })]);
    const merged = view.find((d) => d.id === "geran-2")!;
    expect(nameOwner("Shahed-131", merged, ownNameIndex(view))).toBeUndefined();
  });
});

describe("the demotion gate", () => {
  const owner = { id: "shahed-131", name: "Shahed-131" };
  const claim = storedAlias("Shahed-131");

  it("passes when the name is another entry's and fewer than two sources say they are one system", () => {
    expect(demotionGate(claim, owner, APART, support())).toMatchObject({ pass: true, blocks: [] });
    expect(demotionGate(claim, owner, APART, support({ equivalenceSources: 1 })).pass).toBe(true);
    expect(demotionGate(claim, owner, APART, support()).reasons).toEqual([
      "it is the name of Shahed-131",
      "the two cannot be one entry: Shahed-131 is marked as a different system",
      "0 of 2 independent sources say the two names are one system",
    ]);
  });

  it("leaves a pair the merge gate holds nothing against to the merge loop", () => {
    const open = demotionGate(claim, owner, [], support());
    expect(open.pass).toBe(false);
    expect(open.blocks).toEqual([
      "the merge gate does not hold the two entries apart: the merge loop decides",
    ]);
    // Not asked yet: no verdict either way.
    expect(demotionGate(claim, owner, undefined, support()).pass).toBe(false);
  });

  it("leaves a name two sources equate to a merge, and decides nothing without the reports", () => {
    const equated = demotionGate(claim, owner, APART, support({ equivalenceSources: 2 }));
    expect(equated.pass).toBe(false);
    expect(equated.blocks[0]).toMatch(/2 of 2 independent sources.*the reports back the alias/);
    expect(demotionGate(claim, owner, APART)).toMatchObject({ pass: false, blocks: [] });
    expect(demotionGate(claim, undefined, APART, support()).blocks).toEqual([
      "no other entry is called this",
    ]);
  });

  it("never passes for an analyst's alias, one the alias loop approved, or one acted on before", () => {
    const reviewed = storedAlias("Shahed-131", {
      review: { verdict: "confirmed", by: "analyst", at: AT },
    });
    const approved = storedAlias("Shahed-131", {
      auto: { at: AT, reports: 3, equivalenceSources: 2, rivalSources: 0, quotes: [] },
    });
    const before = storedAlias("Shahed-131", { demotedAuto: marker({ revokedAt: AT }) });
    for (const c of [reviewed, approved, before]) {
      expect(demotionGate(c, owner, APART, support()).pass).toBe(false);
    }
    expect(isStoredAlias(reviewed)).toBe(false);
    expect(isStoredAlias(approved)).toBe(false);
    expect(isStoredAlias(storedAlias("X", { status: "candidate" }))).toBe(false);
  });

  it("counts the sources that state the equivalence, not the use a short form earns", () => {
    // "Geran" on Geran-2: both forms appear together in many posts, which is no statement.
    const posts = [
      { id: "a", outlet: "Militarnyi", text: "The Geran-2 struck. A second Geran followed." },
      { id: "b", outlet: "TWZ", text: "Geran-2 debris was found; the Geran had a new warhead." },
    ];
    const s = aliasSupport("Geran", ["Geran-2"], [], posts);
    expect(s.shortFormOf).toBe("Geran-2");
    expect(s.equivalenceSources).toBe(2);
    expect(statedSources(s)).toBe(0);
    expect(statedSources(support({ equivalenceSources: 2 }))).toBe(2);
  });
});

describe("the posts that reached an entry only through the name", () => {
  const posts = USED.map((p) => ({ id: p.id, outlet: p.sourceName ?? "", text: p.text }));

  it("are the ones a claim matched through the alias, and the ones that name the entry no other way", () => {
    expect(postsThroughAlias(geran(), "Shahed-131", ["Geran-2", "Shahed-131"], posts)).toEqual([
      "p1",
      "p2",
    ]);
  });

  it("leave out a post that fed nothing on the entry", () => {
    const bare = geran({ specs: [] });
    expect(postsThroughAlias(bare, "Shahed-131", ["Geran-2"], posts)).toEqual([]);
  });
});

describe("the claim", () => {
  it("goes back to candidate with its marker, and leaves the view", () => {
    const next = demoteAlias(geran(), "alias-shahed131", marker(), AT)!;
    const c = next.aliasClaims![0]!;
    expect(c).toMatchObject({ status: "candidate", demotedAuto: marker() });
    expect(c.review).toBeUndefined();
    expect(aliasView(next)).toEqual([]);
    expect(demotionInForce(c)).toBe(true);
    // A candidate from now, not from when the list was first stored.
    expect(aliasClock(c)).toBe(NOW.getTime());
  });

  it("is restored as it was stored, and the rule does not act on it twice", () => {
    const demoted = demoteAlias(geran(), "alias-shahed131", marker(), AT)!;
    const back = restoreDemotedAlias(demoted, "alias-shahed131", "breaker: paused", AT)!;
    const c = back.aliasClaims![0]!;
    expect(c).toMatchObject({
      status: "verified",
      demotedAuto: { revokedAt: AT, revokedReason: "breaker: paused" },
    });
    expect(aliasView(back)).toEqual(["Shahed-131"]);
    expect(demoteAlias(back, "alias-shahed131", marker(), AT)).toBe(back);
    expect(restoreDemotedAlias(back, "alias-shahed131", "x", AT)).toBe(back);
  });

  it("is never touched once an analyst has ruled, except to record that the demotion is over", () => {
    const reviewed = geran({}, { review: { verdict: "confirmed", by: "analyst", at: AT } });
    expect(demoteAlias(reviewed, "alias-shahed131", marker(), AT)).toBe(reviewed);
    expect(markNameChecked(reviewed, "alias-shahed131", AT)).toBe(reviewed);
    const approved = geran(
      {},
      { demotedAuto: marker(), review: { verdict: "confirmed", by: "analyst", at: AT } },
    );
    const settled = settleDemotionOverruled(approved, "alias-shahed131", AT)!;
    expect(settled.aliasClaims![0]).toMatchObject({
      status: "verified",
      review: { verdict: "confirmed" },
      demotedAuto: { revokedAt: AT, revokedReason: "an analyst approved the alias" },
    });
    expect(restoreDemotedAlias(approved, "alias-shahed131", "x", AT)).toBe(approved);
  });

  it("lapses when no other entry is called that any more", () => {
    const c = demoteAlias(geran(), "alias-shahed131", marker(), AT)!.aliasClaims![0]!;
    const view = [geran(), shahed()];
    expect(demotionLapsed(c, view[0]!, ownNameIndex(view))).toBeUndefined();
    expect(demotionLapsed(c, geran(), ownNameIndex([geran()]))).toBe(
      'no other entry is called "Shahed-131" any more',
    );
    // The merge gate no longer holds the two apart: the alias is the merge loop's reason again.
    expect(demotionLapsed(c, view[0]!, ownNameIndex(view), () => APART)).toBeUndefined();
    expect(demotionLapsed(c, view[0]!, ownNameIndex(view), () => [])).toMatch(
      /nothing holds Geran-2 and Shahed-131 apart any more/,
    );
  });

  it("keeps what it rested on, and counts the posts one run does not hand back", () => {
    const o = { id: "o", name: "O" };
    expect(demotionMarker(o, APART, support({ reports: 9 }), ["a"], AT)).toEqual({
      at: AT,
      ownerId: "o",
      ownerName: "O",
      apart: APART,
      reports: 9,
      equivalenceSources: 0,
      posts: ["a"],
    });
    const many = Array.from({ length: 30 }, (_, i) => `p${i}`);
    const m = demotionMarker(o, APART, support(), many, AT);
    expect(m.posts).toHaveLength(25);
    expect(m.postsLeft).toBe(5);
    const demoted = demoteAlias(geran(), "alias-shahed131", m, AT)!;
    const more = extendDemotionPosts(demoted, "alias-shahed131", many.slice(25), 0, AT)!;
    expect(more.aliasClaims![0]!.demotedAuto!.posts).toHaveLength(30);
    expect(more.aliasClaims![0]!.demotedAuto!.postsLeft).toBeUndefined();
  });

  it("stays a candidate when an analyst's verdict on it is undone", () => {
    const demoted = demoteAlias(geran(), "alias-shahed131", marker(), AT)!;
    const rejected = rejectAlias(demoted, "alias-shahed131", AT)!;
    const undone = unsetAliasVerdict(rejected, "alias-shahed131", AT)!;
    expect(undone.aliasClaims![0]).toMatchObject({ status: "candidate" });
    expect(undone.aliasClaims![0]!.review).toBeUndefined();
    expect(demotionInForce(undone.aliasClaims![0]!)).toBe(true);
    expect(aliasView(undone)).toEqual([]);
  });
});

describe("the alias loop works stored aliases", () => {
  const demotedEvents = (events: { action: string }[]) =>
    events.filter((e) => e.action === "alias_auto_demoted");

  it("returns one that is another entry's name to candidate, and hands the posts back", async () => {
    const env = await setup([geran(), shahed()]);
    const r = await runAliasPromotion({ now: NOW });
    expect(r.demoted).toEqual(["geran-2/alias-shahed131"]);
    expect(r.requeued).toBe(2);
    const saved = (await env.stored("geran-2"))!;
    expect(saved.aliasClaims![0]).toMatchObject({
      status: "candidate",
      demotedAuto: {
        ownerId: "shahed-131",
        ownerName: "Shahed-131",
        apart: APART,
        reports: 3,
        equivalenceSources: 0,
        posts: ["p1", "p2"],
      },
    });
    expect(saved.aliasClaims![0]!.review).toBeUndefined();
    expect(aliasView(saved)).toEqual([]);
    expect(demotedEvents(env.events)).toHaveLength(1);
    expect(demotedEvents(env.events)[0]).toMatchObject({
      actor: DEMOTION_ACTOR,
      actorKind: "system",
      targetId: "geran-2/alias-shahed131",
      category: "alias:demotion",
      reversible: true,
    });
    const posts = await env.dispatches();
    expect(posts.filter((p) => p.status === "pending").map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(posts.find((p) => p.id === "p1")?.reanalyze).toBe(true);
    // Nothing is set aside or approved in the same run, and the next run leaves it alone.
    const again = await runAliasPromotion({ now: new Date(NOW.getTime() + DAY) });
    expect(again.demoted).toEqual([]);
    expect(again.applied).toEqual([]);
  });

  it("leaves one two independent sources equate, and does not read the archive again that week", async () => {
    const env = await setup([geran(), shahed()], EQUATED);
    const r = await runAliasPromotion({ now: NOW });
    expect(r).toMatchObject({ demoted: [], checked: 1 });
    const saved = (await env.stored("geran-2"))!;
    expect(saved.aliasClaims![0]).toMatchObject({ status: "verified", nameCheckedAt: AT });
    expect(env.events).toEqual([]);
    const again = await runAliasPromotion({ now: new Date(NOW.getTime() + DAY) });
    expect(again.checked).toBe(0);
    const later = await runAliasPromotion({ now: new Date(NOW.getTime() + 8 * DAY) });
    expect(later.checked).toBe(1);
  });

  it("leaves a pair the merge gate holds nothing against to the merge loop, without reading the archive", async () => {
    const open = drone("shahed-131", "Shahed-131");
    const env = await setup([geran(), open]);
    const r = await runAliasPromotion({ now: NOW });
    expect(r).toMatchObject({ demoted: [], checked: 0 });
    expect(env.read).toEqual([]);
    expect(env.events).toEqual([]);
    expect((await env.stored("geran-2"))!.aliasClaims![0]).toMatchObject({
      status: "verified",
      nameCheckedAt: AT,
    });
    // The two gates read one fact one way: the alias the merge gate rests on is still there.
    const stored = await env.all();
    const pair = chooseKeeper(
      stored.find((d) => d.id === "geran-2")!,
      stored.find((d) => d.id === "shahed-131")!,
    );
    const merge = mergeGate(pair.keep, pair.donor, { stored, now: NOW.getTime() });
    expect(merge).toMatchObject({ pass: true, blocks: [] });
    expect(merge.reasons.join(" ")).toMatch(/is a verified alias of Geran-2/);
  });

  it("does not demote on figures that differ: re-filing them would undo the reason", async () => {
    const at = (id: string, value: number, source: string) =>
      ({ id, value, raw: `${value} km/h`, source, date: "2026-02-01" }) as SpecClaim;
    const speed = (...claims: SpecClaim[]) => ({
      key: "speed",
      label: "Speed",
      unit: "km/h",
      discoveredBy: "ai" as const,
      claims,
    });
    const fast = geran({ specs: [speed(at("a1", 300, "TWZ"), at("a2", 305, "Militarnyi"))] });
    const slow = drone("shahed-131", "Shahed-131", {
      specs: [speed(at("b1", 110, "TWZ"), at("b2", 112, "Militarnyi"))],
    });
    const pair = chooseKeeper(fast, slow);
    const merge = mergeGate(pair.keep, pair.donor, { stored: [fast, slow], now: NOW.getTime() });
    expect(merge.blocks.join()).toMatch(/consensus figures differ/);
    expect(merge.liftable).toEqual(merge.blocks);

    const env = await setup([fast, slow]);
    const r = await runAliasPromotion({ now: NOW });
    expect(r).toMatchObject({ demoted: [], checked: 0 });
    expect(env.read).toEqual([]);
    expect((await env.stored("geran-2"))!.aliasClaims![0]!.status).toBe("verified");
  });

  it("does not approve a demoted alias again on the reports", async () => {
    const env = await setup([geran(), shahed()]);
    expect((await runAliasPromotion({ now: NOW })).demoted).toHaveLength(1);
    env.setReports({ "Shahed-131": EQUATED });
    const later = await runAliasPromotion({ now: new Date(NOW.getTime() + 8 * DAY) });
    expect(later).toMatchObject({ applied: [], demoted: [], demotionsWithdrawn: [] });
    const saved = (await env.stored("geran-2"))!.aliasClaims![0]!;
    expect(saved.status).toBe("candidate");
    expect(saved.auto).toBeUndefined();
    expect(demotionInForce(saved)).toBe(true);
  });

  it("takes a demotion back when the merge gate stops holding the two apart", async () => {
    const demoted = demoteAlias(geran(), "alias-shahed131", marker(), AT)!;
    const env = await setup([demoted, drone("shahed-131", "Shahed-131")]);
    const r = await runAliasPromotion({ now: new Date(NOW.getTime() + DAY) });
    expect(r.demotionsWithdrawn).toEqual(["geran-2/alias-shahed131"]);
    expect((await env.stored("geran-2"))!.aliasClaims![0]).toMatchObject({ status: "verified" });
    expect(env.events.map((e) => e.action)).toEqual(["alias_demotion_withdrawn"]);
    // Restored once, it is not demoted again.
    const again = await runAliasPromotion({ now: new Date(NOW.getTime() + 9 * DAY) });
    expect(again.demoted).toEqual([]);
  });

  it("hands back on a later run the posts one run left", async () => {
    const left = demoteAlias(
      geran(),
      "alias-shahed131",
      marker({ posts: ["p1"], postsLeft: 1 }),
      AT,
    )!;
    const env = await setup([left, shahed()]);
    const r = await runAliasPromotion({ now: new Date(NOW.getTime() + DAY) });
    expect(r).toMatchObject({ demoted: [], demotionsWithdrawn: [], requeued: 1 });
    const m = (await env.stored("geran-2"))!.aliasClaims![0]!.demotedAuto!;
    expect(m.posts).toEqual(["p1", "p2"]);
    expect(m.postsLeft).toBeUndefined();
    expect(env.events).toEqual([]);
    const posts = await env.dispatches();
    expect(posts.filter((p) => p.status === "pending").map((p) => p.id)).toEqual(["p2"]);
  });

  it("changes nothing when the switch is off", async () => {
    vi.stubEnv("IDENTITY_AUTOAPPLY", "off");
    const env = await setup([geran(), shahed()]);
    const r = await runAliasPromotion({ now: NOW });
    expect(r).toMatchObject({ ran: false, demoted: [] });
    expect((await env.stored("geran-2"))!.aliasClaims![0]!.status).toBe("verified");
    expect(env.events).toEqual([]);
  });

  it("never touches an alias an analyst approved, one the loop approved, or one no other entry is called", async () => {
    const analyst = geran({}, { review: { verdict: "confirmed", by: "analyst", at: AT } });
    const env = await setup([analyst, shahed()]);
    expect((await runAliasPromotion({ now: NOW })).demoted).toEqual([]);
    expect((await env.stored("geran-2"))!.aliasClaims![0]!.status).toBe("verified");
    expect(env.read).toEqual([]);

    const alone = await setup([geran()]);
    expect((await runAliasPromotion({ now: NOW })).demoted).toEqual([]);
    expect(alone.read).toEqual([]);
    expect(alone.events).toEqual([]);
  });

  it("demotes at most its cap a run, which starts at one", async () => {
    const second = drone("garpiya", "Garpiya-A1", {
      aliases: ["Shahed-131"],
      aliasClaims: [storedAlias("Shahed-131")],
    });
    const apartFromBoth = shahed({ distinctFrom: ["geran-2", "garpiya"] });
    const env = await setup([geran(), second, apartFromBoth]);
    const r = await runAliasPromotion({ now: NOW });
    expect(r.demoted).toHaveLength(1);
    expect(demotedEvents(env.events)).toHaveLength(1);
    expect(MAX_DEMOTIONS_PER_RUN).toBe(3);
    const both = await setup([geran(), second, apartFromBoth]);
    expect((await runAliasPromotion({ now: NOW, maxDemote: 3 })).demoted).toHaveLength(2);
    expect(demotedEvents(both.events)).toHaveLength(2);
  });

  it("takes a demotion back when the other entry is merged into this one, and reads the posts again", async () => {
    const demoted = demoteAlias(geran(), "alias-shahed131", marker(), AT)!;
    const env = await setup([demoted, shahed({ mergedInto: "geran-2", mergedBy: "analyst" })]);
    const r = await runAliasPromotion({ now: new Date(NOW.getTime() + DAY) });
    expect(r.demotionsWithdrawn).toEqual(["geran-2/alias-shahed131"]);
    expect(r.requeued).toBe(2);
    const saved = (await env.stored("geran-2"))!;
    expect(saved.aliasClaims![0]).toMatchObject({
      status: "verified",
      demotedAuto: { revokedReason: 'no other entry is called "Shahed-131" any more' },
    });
    expect(env.events.map((e) => e.action)).toEqual(["alias_demotion_withdrawn"]);
    expect(env.events[0]).toMatchObject({ actor: DEMOTION_ACTOR, actorKind: "system" });
  });

  it("records an analyst's approval of a demoted alias once, and never demotes it again", async () => {
    const approved = geran(
      {},
      { demotedAuto: marker(), review: { verdict: "confirmed", by: "analyst", at: AT } },
    );
    const env = await setup([approved, shahed()]);
    const r = await runAliasPromotion({ now: NOW });
    expect(r.demotionsWithdrawn).toEqual(["geran-2/alias-shahed131"]);
    expect(r.demoted).toEqual([]);
    expect(env.events).toHaveLength(1);
    expect(env.events[0]).toMatchObject({
      action: "alias_demotion_withdrawn",
      actor: "analyst",
      actorKind: "analyst",
    });
    // The posts the demotion handed back are read once more, to file under the entry again.
    expect(r.requeued).toBe(2);
    const again = await runAliasPromotion({ now: new Date(NOW.getTime() + 8 * DAY) });
    expect(again).toMatchObject({ demoted: [], demotionsWithdrawn: [] });
    expect((await env.stored("geran-2"))!.aliasClaims![0]).toMatchObject({
      status: "verified",
      review: { verdict: "confirmed" },
    });
  });
});

describe("the breaker and the ledger", () => {
  it("takes a demotion back through the shared withdrawal, with the posts read again", async () => {
    expect(BREAKER_CATEGORIES.find((c) => c.name === "alias_demotions")).toMatchObject({
      loop: DEMOTION_ACTOR,
      applied: "alias_auto_demoted",
      max: MAX_DEMOTIONS_PER_RUN,
    });
    const category = BREAKER_CATEGORIES.find((c) => c.name === "alias_demotions")!;
    expect(category.refOf("geran-2/alias-shahed131")).toEqual({
      kind: "alias_demotion",
      droneId: "geran-2",
      claimId: "alias-shahed131",
    });
    const demoted = demoteAlias(geran(), "alias-shahed131", marker(), AT)!;
    const env = await setup([demoted, shahed()]);
    const rows = new Map(((await env.store.load("drones")) ?? []).map((r) => [r.doc.id, r]));
    const documents = await serverServices().backend.documents();
    const w = decisionWithdrawal(documents, rows as never, AT, "identity:invariants");
    const ref = { kind: "alias_demotion", droneId: "geran-2", claimId: "alias-shahed131" } as const;
    expect(await w.withdraw(ref, "breaker: paused")).toBe(true);
    expect(await w.withdraw(ref, "breaker: paused")).toBe(false);
    await w.settle();
    expect(env.events.map((e) => e.action)).toEqual(["alias_demotion_withdrawn"]);
    expect((await env.stored("geran-2"))!.aliasClaims![0]!.status).toBe("verified");
    const posts = await env.dispatches();
    expect(posts.filter((p) => p.status === "pending").map((p) => p.id)).toEqual(["p1", "p2"]);
  });

  it("has both event kinds, and the withdrawal reverses the demotion", () => {
    expect(AUTONOMY_EVENT_KINDS).toContain("alias_auto_demoted");
    expect(AUTONOMY_EVENT_KINDS).toContain("alias_demotion_withdrawn");
    expect(WITHDRAWAL_OF.alias_demotion_withdrawn).toBe("alias_auto_demoted");
  });
});

describe("a name two entries store and neither is called", () => {
  const family = (over: Partial<Drone> = {}) =>
    drone("geran", "Geran", { systemClass: "family", ...over });
  const member = (over: Partial<Drone> = {}) =>
    drone("geran-2", "Geran-2", { variantOfId: "geran", ...over });
  const owner = (alias: string, entry: Drone, view: Drone[]) =>
    sharedNameOwner(alias, entry, aliasHolderIndex(view), view);
  const holds = (...names: string[]) => ({ aliasClaims: names.map((n) => storedAlias(n)) });

  it("is the member's when it has a number, the family's when it has none", () => {
    const view = [family(holds("Shahed", "Shahed-136")), member(holds("Shahed", "Shahed-136"))];
    const [top, below] = view as [Drone, Drone];
    expect(owner("Shahed-136", top, view)).toMatchObject({ id: "geran-2" });
    expect(owner("Shahed-136", below, view)).toBeUndefined();
    expect(owner("Shahed", below, view)).toMatchObject({ id: "geran" });
    expect(owner("Shahed", top, view)).toBeUndefined();
  });

  it("is the entry's it is built on, by a name the other does not have", () => {
    const dan = drone("dan", "Dan", holds("Dan-T"));
    const view = [family(holds("Dan-T")), dan];
    expect(owner("Dan-T", view[0]!, view)).toMatchObject({ id: "dan" });
    expect(owner("Dan-T", dan, view)).toBeUndefined();
  });

  it("is the entry's whose variant is named after it", () => {
    const view = [
      drone("fp-1", "FP-1", holds("AN-196")),
      drone("lyutyi", "Lyutyi", holds("AN-196")),
      drone("rs", "Ан-196 RS", { variantOfId: "lyutyi" }),
    ];
    expect(owner("AN-196", view[0]!, view)).toMatchObject({ id: "lyutyi" });
    expect(owner("AN-196", view[1]!, view)).toBeUndefined();
  });

  it("is nobody's when the catalogue says nothing, or says it of two entries", () => {
    const plain = [drone("a", "Alpha", holds("Zephyr")), drone("b", "Bravo", holds("Zephyr"))];
    expect(owner("Zephyr", plain[0]!, plain)).toBeUndefined();
    const two = [
      drone("x", "Xray", holds("Dan Orlan")),
      drone("dan", "Dan", holds("Dan Orlan")),
      drone("orlan", "Orlan", holds("Dan Orlan")),
    ];
    expect(owner("Dan Orlan", two[0]!, two)).toBeUndefined();
  });

  it("counts a report only by the names no other entry answers to", () => {
    const view = [family(holds("Shahed")), member(holds("Shahed", "Geranium-2"))];
    const names = ["Geran-2", "Shahed", "Geranium-2", "Geran"];
    expect(distinctiveNames(view[1]!, names, ownNameIndex(view), aliasHolderIndex(view))).toEqual([
      "Geran-2",
      "Geranium-2",
    ]);
  });

  it("does not take a name for the entry's own because the fold drops its Roman numeral", () => {
    const view = [
      drone("base", "Precision Weapon", holds("APKWS")),
      drone("ii", "APKWS-II", holds("APKWS")),
    ];
    const names = ["APKWS-II", "APKWS"];
    expect(distinctiveNames(view[1]!, names, ownNameIndex(view), aliasHolderIndex(view))).toEqual([
      "APKWS-II",
    ]);
  });

  const run = (drones: Drone[], reports: Record<string, VerificationPostRow[]> = {}) =>
    identityLoopSetup(drones, { reports, dispatches: [], at: AT });

  it("goes back to candidate on the entry it does not belong to, and stays there", async () => {
    const env = await run([family(holds("Shahed-136")), member(holds("Shahed-136"))]);
    expect((await runAliasPromotion({ now: NOW })).demoted).toEqual(["geran/alias-shahed136"]);
    const c = (await env.stored("geran"))!.aliasClaims![0]!;
    expect(c).toMatchObject({ status: "candidate", demotedAuto: { ownerId: "geran-2" } });
    expect(c.demotedAuto!.because).toMatch(/numbered name is the member's/);
    expect((await env.stored("geran-2"))!.aliasClaims![0]!.status).toBe("verified");
    expect(env.events[0]).toMatchObject({ action: "alias_auto_demoted", reversible: true });
    // The other entry still holds it, so the reason stands.
    const again = await runAliasPromotion({ now: new Date(NOW.getTime() + DAY) });
    expect(again).toMatchObject({ demoted: [], demotionsWithdrawn: [] });
  });

  it("is an alias again when the other entry no longer holds it", async () => {
    const env = await run([family(holds("Shahed-136")), member(holds("Shahed-136"))]);
    await runAliasPromotion({ now: NOW });
    const rows = (await env.store.load("drones"))!;
    const after = rows.map((r) =>
      r.doc.id === "geran-2"
        ? { ...r.doc, aliasClaims: r.doc.aliasClaims!.map((c) => ({ ...c, status: "rejected" })) }
        : r.doc,
    ) as Drone[];
    const env2 = await run(after);
    const r = await runAliasPromotion({ now: new Date(NOW.getTime() + DAY) });
    expect(r.demotionsWithdrawn).toEqual(["geran/alias-shahed136"]);
    expect((await env2.stored("geran"))!.aliasClaims![0]!.status).toBe("verified");
  });

  it("is the family's when it only describes the family, and stays with it", async () => {
    const owe = drone("owe", "OWE 500+", holds("jet Shahed", "OWE-500"));
    const env = await run([owe, family({ ...holds("Shahed"), aliases: ["Shahed"] })]);
    expect((await runAliasPromotion({ now: NOW, maxDemote: 9 })).demoted).toEqual([
      "owe/alias-jetshahed",
    ]);
    expect((await env.stored("owe"))!.aliasClaims![0]).toMatchObject({
      status: "candidate",
      demotedAuto: { ownerId: "geran", because: expect.stringMatching(/describes that family/) },
    });
    const again = await runAliasPromotion({ now: new Date(NOW.getTime() + DAY), maxDemote: 9 });
    expect(again).toMatchObject({ demoted: [], demotionsWithdrawn: [] });
  });

  it("is kept when two independent sources say the described name is this entry's", async () => {
    const tied = [
      post("j1", "Militarnyi", "The OWE 500+, also known as jet Shahed, was shown."),
      post("j2", "TWZ", "OWE 500+ (jet Shahed) flew again."),
    ];
    await run(
      [
        drone("owe", "OWE 500+", holds("jet Shahed")),
        family({ ...holds("Shahed"), aliases: ["Shahed"] }),
      ],
      {
        "jet Shahed": tied,
      },
    );
    expect((await runAliasPromotion({ now: NOW })).demoted).toEqual([]);
  });

  it("is another entry's when every name in a list of names is that entry's", () => {
    const dan = drone("dan", "Dan", holds("Dan-T"));
    const orlan = drone("orlan", "Orlan");
    const view = [family(), dan, orlan];
    const by = (alias: string, entry: Drone) =>
      describedNameOwner(
        alias,
        entry,
        familyNameIndex(view),
        ownNameIndex(view),
        aliasHolderIndex(view),
      );
    expect(by("Dan / Дань / Dan‑T", view[0]!)).toMatchObject({ id: "dan" });
    expect(by("Dan / Dan-T", dan)).toBeUndefined();
    expect(by("Dan / Orlan", view[0]!)).toBeUndefined();
    expect(by("Dan / Zephyr", view[0]!)).toBeUndefined();
    expect(by("Geran / Dan", view[0]!)).toBeUndefined();
    // A number, or a word nobody knows, makes it a name and not a description.
    expect(by("jet Geran", dan)).toMatchObject({ id: "geran" });
    expect(by("jet Geran-3", dan)).toBeUndefined();
    expect(by("Geran Zephyr", dan)).toBeUndefined();
    expect(by("Geran Air", dan)).toBeUndefined();
    expect(by("Geran attack drones", dan)).toMatchObject({ id: "geran" });
    expect(by("jet Orlan", dan)).toBeUndefined();
  });

  it("is decided by the reports when the catalogue says nothing, and left when they do not", async () => {
    const pair = () => [
      drone("apkws", "Precision Kill Weapon", { ...holds("Zephyr"), distinctFrom: ["apkws-ii"] }),
      drone("apkws-ii", "Hatchet-II", holds("Zephyr")),
    ];
    const tied = [
      post("z1", "Militarnyi", "The Precision Kill Weapon (Zephyr) was fired at a drone."),
      post("z2", "TWZ", "Precision Kill Weapon, also known as Zephyr, entered service."),
    ];
    const env = await run(pair(), { Zephyr: tied });
    expect((await runAliasPromotion({ now: NOW })).demoted).toEqual(["apkws-ii/alias-zephyr"]);
    expect((await env.stored("apkws"))!.aliasClaims![0]!.status).toBe("verified");
    const env2 = await run(pair(), { Zephyr: tied.slice(0, 1) });
    expect((await runAliasPromotion({ now: NOW })).demoted).toEqual([]);
    expect((await env2.stored("apkws-ii"))!.aliasClaims![0]).toMatchObject({
      status: "verified",
      nameCheckedAt: AT,
    });
  });

  it("is left to the merge loop when nothing holds the two entries apart", async () => {
    await run([drone("a", "Dan", holds("Dan-T")), drone("b", "Bravo", holds("Dan-T"))]);
    expect((await runAliasPromotion({ now: NOW })).demoted).toEqual([]);
  });
});
