import { describe, expect, it } from "vitest";
import { AUDIT_BUDGET } from "@/entities/drone/audit";
import { PASS_PATH_RULES, passPathOf } from "@/entities/drone/verifier-paths";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import {
  PATH_MAX_POSTS,
  PATH_MIN_POSTS,
  type PathVerdict,
} from "@/shared/contracts/verifier-paths";
import {
  brakeState,
  countedFor,
  heldRules,
  isLaterVersion,
  parsePathEvents,
  planHold,
  planReleases,
  rulesToMeasure,
  versionNumber,
  type PathEvent,
} from "@/shared/infra/evaluation/verifier-path-brake";
import {
  aimedKinds,
  countingKinds,
  orderPostIds,
  pathVerdict,
} from "@/shared/infra/evaluation/verifier-path-measure";

const V28 = "deterministic-28";
const V29 = "deterministic-29";
const V30 = "deterministic-30";
const POST = "identity.post";
const DIRECT = "identity.direct";
const KNOWN = new Set<string>(PASS_PATH_RULES);

let n = 0;
const at = () => new Date(Date.UTC(2026, 11, 1, 0, 0, ++n)).toISOString();

const measured = (
  version: string,
  rule: string,
  verdict: PathVerdict,
  over: Partial<Extract<PathEvent, { action: "verifier_path_measured" }>> = {},
): PathEvent => ({
  action: "verifier_path_measured",
  id: `m${++n}`,
  at: at(),
  rule,
  version,
  verdict,
  posts: 100,
  leaks: verdict === "over" ? 20 : 0,
  rate: verdict === "over" ? 0.2 : 0,
  bound: verdict === "over" ? 0.29 : 0.03,
  counted: ["post_invented_opener"],
  ...over,
});
const held = (version: string, rule: string, over: Partial<PathEvent> = {}): PathEvent =>
  ({
    action: "verifier_path_held",
    id: `h${++n}`,
    at: at(),
    rule,
    version,
    measurementId: "m0",
    measurementVersion: version,
    counted: ["post_invented_opener"],
    posts: 100,
    leaks: 20,
    bound: 0.29,
    claims: 12,
    ...over,
  }) as PathEvent;
const released = (
  version: string,
  rule: string,
  basis: "within" | "owner" | "rule_gone",
): PathEvent => ({
  action: "verifier_path_released",
  id: `r${++n}`,
  at: at(),
  rule,
  version,
  basis,
  byOwner: basis === "owner",
});

describe("verifier versions", () => {
  it("reads the number at the end", () => {
    expect(versionNumber("deterministic-28")).toBe(28);
    expect(versionNumber("deterministic-x")).toBeUndefined();
    expect(isLaterVersion(V29, V28)).toBe(true);
    expect(isLaterVersion(V28, V28)).toBe(false);
    expect(isLaterVersion(V28, V29)).toBe(false);
    // 9 -> 10 is later, which a string compare gets wrong.
    expect(isLaterVersion("deterministic-10", "deterministic-9")).toBe(true);
    expect(isLaterVersion("custom", V28)).toBe(false);
  });
});

describe("the verdict of a measurement", () => {
  it("is over at 7 of 60 and 10 of 100, within at 0 of 59 and 1 of 94", () => {
    expect(pathVerdict(60, 7, true)).toBe("over");
    expect(pathVerdict(100, 10, true)).toBe("over");
    expect(pathVerdict(59, 0, true)).toBe("within");
    expect(pathVerdict(94, 1, true)).toBe("within");
  });

  it("is unproven between the two", () => {
    expect(pathVerdict(60, 0, true)).toBe("within");
    expect(pathVerdict(58, 0, true)).toBe("unproven");
    expect(pathVerdict(60, 6, true)).toBe("unproven");
    expect(pathVerdict(100, 5, true)).toBe("unproven");
  });

  it("is nothing_counts when no kind counts, whatever leaked", () => {
    expect(pathVerdict(100, 100, false)).toBe("nothing_counts");
    expect(pathVerdict(100, 0, false)).toBe("nothing_counts");
  });

  it("uses the audit's budget and the loop's own bounds on posts", () => {
    expect(AUDIT_BUDGET).toBe(0.05);
    expect(PATH_MIN_POSTS).toBe(60);
    expect(PATH_MAX_POSTS).toBe(100);
  });
});

describe("which kinds count", () => {
  it("counts only kinds the baseline does not know as leaks, so only the post path can be held today", () => {
    expect(countingKinds("identity.direct")).toEqual([]);
    expect(countingKinds("identity.anchor")).toEqual([]);
    expect(countingKinds("identity.antecedent")).toEqual([]);
    expect(countingKinds("identity.post").sort()).toEqual([
      "post_figure_in_contrast",
      "post_invented_opener",
      "post_short_opener",
    ]);
    for (const r of PASS_PATH_RULES) expect(aimedKinds(r).length).toBeGreaterThan(0);
  });

  it("makes a held path keep counting what counted when it was held", () => {
    const h = brakeState([
      held(V28, POST, { counted: ["post_short_opener", "gone_kind"] } as never),
    ]).held.get(POST);
    const aimed = ["post_short_opener", "post_invented_opener"];
    expect(countedFor(h, aimed, ["post_invented_opener"])).toEqual(["post_short_opener"]);
    // A kind the mutations no longer have drops out; with none left the current ones count.
    const none = brakeState([held(V28, POST, { counted: ["gone_kind"] } as never)]).held.get(POST);
    expect(countedFor(none, aimed, ["post_invented_opener"])).toEqual(["post_invented_opener"]);
    expect(countedFor(undefined, aimed, ["post_invented_opener"])).toEqual([
      "post_invented_opener",
    ]);
  });
});

describe("the draw order", () => {
  it("is stable, a function of version, rule and post id alone, and differs by version", () => {
    const ids = Array.from({ length: 50 }, (_, i) => `post-${i}`);
    const a = orderPostIds(V28, POST, ids);
    expect(orderPostIds(V28, POST, [...ids].reverse())).toEqual(a);
    expect(orderPostIds(V28, POST, ids.slice(10))).toEqual(
      a.filter((id) => ids.slice(10).includes(id)),
    );
    expect(orderPostIds(V29, POST, ids)).not.toEqual(a);
    expect(orderPostIds(V28, DIRECT, ids)).not.toEqual(a);
    expect(new Set(a).size).toBe(50);
  });
});

describe("what the ledger says", () => {
  it("parses the three event kinds and leaves out a row it cannot read", () => {
    const ev = (over: Partial<AutonomyEvent>): AutonomyEvent => ({
      id: "e1",
      at: at(),
      action: "verifier_path_measured",
      actor: "verification:paths",
      actorKind: "system",
      targetCollection: "verifier_paths",
      targetId: POST,
      reversible: false,
      ...over,
    });
    const parsed = parsePathEvents([
      ev({
        id: "a",
        after: {
          version: V28,
          rule: POST,
          verdict: "over",
          posts: 80,
          leaks: 12,
          rate: 0.15,
          bound: 0.22,
          counted: ["x"],
        },
      }),
      ev({ id: "b", after: { version: V28, rule: POST, verdict: "bogus" } }),
      ev({ id: "c", after: {} }),
      ev({
        id: "d",
        action: "verifier_path_held",
        reversible: true,
        after: {
          version: V28,
          rule: POST,
          measurementId: "a",
          counted: ["x"],
          claims: 9,
          posts: 80,
          leaks: 12,
          bound: 0.22,
        },
      }),
      ev({
        id: "e",
        action: "verifier_path_released",
        actor: "analyst",
        actorKind: "analyst",
        after: { version: V29, rule: POST, basis: "owner" },
      }),
      ev({
        id: "f",
        action: "verifier_path_released",
        after: { version: V29, rule: POST, basis: "within" },
      }),
    ]);
    expect(parsed.map((p) => p.id)).toEqual(["a", "d", "e", "f"]);
    expect(parsed[0]).toMatchObject({ verdict: "over", posts: 80, leaks: 12 });
    expect(parsed[1]).toMatchObject({ measurementId: "a", claims: 9 });
    expect(parsed[2]).toMatchObject({ byOwner: true, basis: "owner" });
    expect(parsed[3]).toMatchObject({ byOwner: false, basis: "within" });
  });

  it("replays in time order, a release ending the hold and the owner's release being remembered", () => {
    const chronological = [
      measured(V28, POST, "over"),
      held(V28, POST),
      released(V28, POST, "owner"),
    ];
    // The ledger returns newest first: the order of the array is not the order of events.
    const ordered = brakeState([...chronological].reverse());
    expect(ordered.held.has(POST)).toBe(false);
    expect(ordered.ownerReleased.has(`${V28}|${POST}`)).toBe(true);
    expect(heldRules(brakeState([measured(V28, POST, "over"), held(V28, POST)]))).toEqual(
      new Set([POST]),
    );
  });

  it("applies only pass rules to claims", () => {
    const s = brakeState([held(V28, "identity.gone")]);
    expect(s.held.has("identity.gone")).toBe(true);
    expect(heldRules(s)).toEqual(new Set());
  });
});

describe("one look per path and version", () => {
  it("measures every rule that has no look under this version, and none that has one", () => {
    expect(rulesToMeasure(brakeState([]), V28)).toEqual([...PASS_PATH_RULES]);
    const s = brakeState([measured(V28, POST, "within"), measured(V28, DIRECT, "nothing_counts")]);
    expect(rulesToMeasure(s, V28)).toEqual(["identity.anchor", "identity.antecedent"]);
    // A look under an earlier version does not count for this one.
    expect(rulesToMeasure(s, V29)).toEqual([...PASS_PATH_RULES]);
  });

  it("keeps the first look when a second is somehow written", () => {
    const first = measured(V28, POST, "within");
    const second = measured(V28, POST, "over");
    expect(brakeState([first, second]).measured.get(`${V28}|${POST}`)?.verdict).toBe("within");
  });
});

describe("holding", () => {
  it("holds a path measured over, and nothing else", () => {
    for (const verdict of ["within", "unproven", "nothing_counts"] as const)
      expect(planHold(brakeState([measured(V28, POST, verdict)]), V28).hold).toBeUndefined();
    const over = measured(V28, POST, "over");
    expect(planHold(brakeState([over]), V28).hold?.id).toBe(over.id);
    expect(planHold(brakeState([]), V28).hold).toBeUndefined();
  });

  it("holds one path a run, the highest rate, and leaves the rest for a later night from the stored look", () => {
    const low = measured(V28, DIRECT, "over", { rate: 0.1, leaks: 10 });
    const high = measured(V28, POST, "over", { rate: 0.3, leaks: 30 });
    const tied = measured(V28, "identity.anchor", "over", { rate: 0.3, leaks: 30 });
    const plan = planHold(brakeState([low, high, tied]), V28);
    // A tie goes to the earlier rule in the verifier's own order.
    expect(plan.hold?.rule).toBe("identity.anchor");
    expect(plan.waiting.map((m) => m.rule)).toEqual([POST, DIRECT]);
    // The next night: the held one is out of the running and the next is held from its stored look.
    const next = planHold(brakeState([low, high, tied, held(V28, "identity.anchor")]), V28);
    expect(next.hold?.rule).toBe(POST);
    expect(next.waiting.map((m) => m.rule)).toEqual([DIRECT]);
  });

  it("does not hold a held path again, or one the owner released under this version", () => {
    const over = measured(V28, POST, "over");
    expect(planHold(brakeState([over, held(V28, POST)]), V28).hold).toBeUndefined();
    const undone = brakeState([over, held(V28, POST), released(V28, POST, "owner")]);
    expect(planHold(undone, V28)).toEqual({ hold: undefined, waiting: [] });
  });

  it("holds it again under a later version when that version's look proves it over", () => {
    const undone = [measured(V28, POST, "over"), held(V28, POST), released(V28, POST, "owner")];
    const again = measured(V29, POST, "over");
    expect(planHold(brakeState([...undone, again]), V29).hold?.id).toBe(again.id);
    // A look under the later version that is not over does not.
    expect(
      planHold(brakeState([...undone, measured(V29, POST, "unproven")]), V29).hold,
    ).toBeUndefined();
  });

  it("does not hold on a look made under another version", () => {
    expect(planHold(brakeState([measured(V28, POST, "over")]), V29).hold).toBeUndefined();
  });
});

describe("releasing", () => {
  const base = [measured(V28, POST, "over"), held(V28, POST)];

  it("never releases under the version it was held under, whatever that version's look says", () => {
    const s = brakeState([...base, measured(V28, DIRECT, "within")]);
    expect(planReleases(s, KNOWN)).toEqual([]);
    // Not even a second look at the same path and version, which cannot exist but must not release.
    expect(
      planReleases(brakeState([held(V28, POST), measured(V28, POST, "within")]), KNOWN),
    ).toEqual([]);
  });

  it("releases when a later version's look is within budget, and cites it", () => {
    const later = measured(V29, POST, "within");
    expect(planReleases(brakeState([...base, later]), KNOWN)).toEqual([
      { rule: POST, basis: "within", measurementId: later.id },
    ]);
  });

  it("keeps the hold when a later look is over, unproven or counts nothing", () => {
    for (const verdict of ["over", "unproven", "nothing_counts"] as const)
      expect(planReleases(brakeState([...base, measured(V29, POST, verdict)]), KNOWN)).toEqual([]);
  });

  it("reads the newest later version", () => {
    const s = brakeState([...base, measured(V29, POST, "within"), measured(V30, POST, "unproven")]);
    expect(planReleases(s, KNOWN)).toEqual([]);
    const t = brakeState([...base, measured(V29, POST, "unproven"), measured(V30, POST, "within")]);
    expect(planReleases(t, KNOWN)).toHaveLength(1);
  });

  it("releases a rule the verifier no longer has, as found", () => {
    const s = brakeState([held(V28, "identity.gone")]);
    expect(planReleases(s, KNOWN)).toEqual([
      { rule: "identity.gone", basis: "rule_gone", measurementId: null },
    ]);
  });

  it("releases only what it held", () => {
    const s = brakeState([measured(V28, DIRECT, "over"), measured(V29, POST, "within")]);
    expect(planReleases(s, KNOWN)).toEqual([]);
  });

  it("a path released by the loop can be held again by a later version's look", () => {
    const events = [...base, measured(V29, POST, "within"), released(V29, POST, "within")];
    expect(brakeState(events).held.has(POST)).toBe(false);
    const over = measured(V30, POST, "over");
    expect(planHold(brakeState([...events, over]), V30).hold?.id).toBe(over.id);
  });
});

describe("the pass path of a verdict", () => {
  it("reads the path from the identity check's rule, not from decidedBy", () => {
    const v = {
      state: "uncertain",
      decidedBy: "bounds.range",
      confidence: 0.3,
      coverage: 0.5,
      independentSources: 1,
      verifierVersion: V28,
      at: "x",
      checks: [
        {
          id: "i",
          kind: "identity",
          rule: POST,
          verdict: "pass",
          applicable: true,
          verifierVersion: V28,
          at: "x",
        },
        {
          id: "b",
          kind: "bounds",
          rule: "bounds.range",
          verdict: "uncertain",
          applicable: true,
          verifierVersion: V28,
          at: "x",
        },
      ],
    };
    expect(passPathOf(v as never)).toBe(POST);
    const failed = { ...v, checks: [{ ...v.checks[0]!, verdict: "fail" }] };
    expect(passPathOf(failed as never)).toBeUndefined();
    expect(passPathOf(undefined)).toBeUndefined();
  });
});
