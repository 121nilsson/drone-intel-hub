// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  foldHintEvents,
  hintStanding,
  learnableTerms,
  type HintEvent,
} from "@/entities/dispatch/relevance-sample";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  gateVerdict,
  learnedHintTerms,
  setLearnedHints,
} from "@/shared/infra/ingest/ingest-relevance";
import { setServerServices } from "@/shared/infra/server-services.server";
import { NOW, daysAgo, post, setup } from "./relevance-helpers";

const model = vi.hoisted(() => ({
  ceiling: { input: 1_000_000, output: 100_000 },
}));
vi.mock("@/shared/infra/ai-proxy.server", () => ({
  chatCompletionOnce: async () => ({
    ok: true,
    content: JSON.stringify({ named: false, name: "" }),
    usage: { input: 1, output: 1 },
    model: "m",
  }),
}));
vi.mock("@/shared/infra/provider-env.server", () => ({
  readProviderEnvConfig: async () => ({ hasKey: true, tier1Model: "m" }),
}));
vi.mock("@/shared/infra/verification/entailment.server", () => ({
  CEILING: model.ceiling,
  CHARS_PER_TOKEN: 3,
  OUTPUT_RESERVE: 2500,
  usedToday: async () => ({ input: 0, output: 0 }),
  recordUsage: async () => {},
}));
const { runRelevanceRecovery, removeLearnedHint } =
  await import("@/shared/infra/ingest/relevance-recovery.server");
const { readHintState, refreshLearnedHints, resetRelevanceHints } =
  await import("@/shared/infra/ingest/relevance-hints.server");

beforeEach(() => {
  vi.unstubAllEnvs();
  resetRelevanceHints();
});
afterEach(() => {
  vi.unstubAllEnvs();
  setServerServices(null);
});

const no = { at: daysAgo(1), verdict: "no" as const, model: "m" };
const yes = {
  at: daysAgo(1),
  verdict: "yes" as const,
  model: "m",
  recovered: { name: "Zorblax", quote: "Zorblax" },
};
/** Judged-irrelevant posts whose words are all common ones. */
const judged = (n: number, extra: Partial<RawDispatch> = {}) =>
  Array.from({ length: n }, (_, i) =>
    post({ relevanceCheck: no, sourceId: `s${i % 7}`, ...extra }),
  );
/** A true miss: recovered, then analysed into a system. */
const miss = (sourceId: string, text = "zorblax appeared today in the region") =>
  post({
    status: "processed",
    outcome: "queued",
    relevanceCheck: yes,
    sourceId,
    sourceName: sourceId,
    text,
  });

const terms = (posts: RawDispatch[], over: { barred?: string[]; known?: string[] } = {}) =>
  learnableTerms(posts, {
    isStop: (w) => ["russian", "region"].includes(w),
    gateMatches: (w) => /drone|shahed/i.test(w),
    known: new Set(over.known ?? []),
    barred: new Set(over.barred ?? []),
  });

describe("the gate for a learned term", () => {
  const three = [miss("a"), miss("a"), miss("b")];

  it("learns a word in 3 true misses from 2 outlets and under 2 % of 100 judged posts", () => {
    const r = terms([...judged(100), ...three]);
    expect(r.terms).toEqual([{ term: "zorblax", misses: 3, outlets: 2, inJudged: 0, judged: 100 }]);
  });

  it("learns nothing with fewer than 100 judged posts", () => {
    expect(terms([...judged(99), ...three])).toMatchObject({ terms: [], judged: 99 });
  });

  it("needs 3 misses, and 2 distinct outlets", () => {
    expect(terms([...judged(100), miss("a"), miss("b")]).terms).toEqual([]);
    expect(terms([...judged(100), miss("a"), miss("a"), miss("a")]).terms).toEqual([]);
  });

  it("refuses a word in 2 % or more of the judged posts, and takes one under it", () => {
    const withWord = (n: number) => [
      ...judged(n, { text: "zorblax mentioned in passing today" }),
      ...judged(100 - n),
    ];
    expect(terms([...withWord(2), ...three]).terms).toEqual([]);
    expect(terms([...withWord(1), ...three]).terms).toMatchObject([
      { term: "zorblax", inJudged: 1, judged: 100 },
    ]);
  });

  it("refuses stopwords, words the gate already matches, short words and barred terms", () => {
    const common = (word: string) => [
      miss("a", `${word} appeared`),
      miss("a", `${word} appeared`),
      miss("b", `${word} appeared`),
    ];
    for (const word of ["russian", "shahed", "abc"])
      expect(terms([...judged(100), ...common(word)]).terms).toEqual([]);
    expect(terms([...judged(100), ...three], { barred: ["zorblax"] }).terms).toEqual([]);
    expect(terms([...judged(100), ...three], { known: ["zorblax"] }).terms).toEqual([]);
  });

  it("counts only true misses: a false alarm or a post still waiting does not", () => {
    const alarm = (s: string) => ({ ...miss(s), outcome: "auto-discarded" as const });
    expect(terms([...judged(100), alarm("a"), alarm("a"), alarm("b")]).terms).toEqual([]);
    const waiting = (s: string) => ({ ...miss(s), status: "pending" as const });
    expect(terms([...judged(100), waiting("a"), waiting("a"), waiting("b")]).terms).toEqual([]);
  });

  it("learns at most two terms a run", () => {
    const many = (w: string) => [
      miss("a", `${w} appeared`),
      miss("a", `${w} appeared`),
      miss("b", `${w} appeared`),
    ];
    const r = terms([
      ...judged(100),
      ...many("alphaone"),
      ...many("betatwo"),
      ...many("gammathree"),
    ]);
    expect(r.terms).toHaveLength(2);
  });
});

describe("the ledger is the store, and a removed or withdrawn term never returns", () => {
  const ev = (action: string, targetId: string, at: string): HintEvent => ({
    action,
    targetId,
    at,
  });
  it("folds learned and withdrawn events; a withdrawn term is barred for good", () => {
    const s = foldHintEvents([
      ev("relevance_hint_learned", "zorblax", "2026-12-01T00:00:00Z"),
      ev("relevance_hint_learned", "other", "2026-12-01T00:00:00Z"),
      ev("relevance_hint_withdrawn", "zorblax", "2026-12-02T00:00:00Z"),
      // A later "learned" of a barred term is ignored.
      ev("relevance_hint_learned", "zorblax", "2026-12-03T00:00:00Z"),
    ]);
    expect(s.active).toEqual(["other"]);
    expect([...s.barred]).toEqual(["zorblax"]);
  });

  it("an analyst's remove bars the term and the gate stops reading it", async () => {
    const env = await setup([]);
    const { recordAutonomyEvent } = await import("@/shared/infra/autonomy/ledger.server");
    await recordAutonomyEvent({
      action: "relevance_hint_learned",
      actor: "t",
      actorKind: "system",
      targetCollection: "relevance_hints",
      targetId: "zorblax",
    });
    await refreshLearnedHints({ force: true });
    expect(learnedHintTerms()).toEqual(["zorblax"]);
    expect(await removeLearnedHint("Zorblax", "analyst")).toBe(true);
    expect(env.events.at(-1)).toMatchObject({
      action: "relevance_hint_withdrawn",
      actorKind: "analyst",
      targetId: "zorblax",
    });
    expect(learnedHintTerms()).toEqual([]);
    expect((await readHintState()).barred.has("zorblax")).toBe(true);
    expect(await removeLearnedHint("zorblax", "analyst")).toBe(false);
  });
});

describe("the gate reads learned terms synchronously, as literal terms", () => {
  it("admits a post only a learned term matches, and says which term", () => {
    setLearnedHints(["zorblax"]);
    expect(gateVerdict("The Zorblax appeared", null)).toEqual({
      relevant: true,
      admittedBy: "zorblax",
    });
    expect(gateVerdict("Gardening notes", null)).toEqual({ relevant: false });
    // At the start of a word only, and an existing hit is not credited to the term.
    expect(gateVerdict("xzorblax", null).relevant).toBe(false);
    expect(gateVerdict("A drone and a zorblax", null)).toEqual({ relevant: true });
    setLearnedHints([]);
    expect(gateVerdict("The Zorblax appeared", null).relevant).toBe(false);
  });

  it("never treats a term as a pattern", () => {
    setLearnedHints(["a.*b", "ab"]);
    expect(learnedHintTerms()).toEqual([]);
    setLearnedHints(["zorb"]);
    expect(gateVerdict("anything at all", null).relevant).toBe(false);
    setLearnedHints([]);
  });

  it("keeps the last list when the ledger cannot be read", async () => {
    await refreshLearnedHints({
      force: true,
      loader: async () => [
        { action: "relevance_hint_learned", targetId: "zorblax", at: "2026-12-01" },
      ],
    });
    expect(learnedHintTerms()).toEqual(["zorblax"]);
    await refreshLearnedHints({
      force: true,
      loader: async () => {
        throw new Error("db down");
      },
    });
    expect(learnedHintTerms()).toEqual(["zorblax"]);
  });
});

describe("withdrawal", () => {
  const admitted = (n: number, withSystem: number) =>
    Array.from({ length: n }, (_, i) =>
      post({
        status: "processed",
        admittedByHint: "zorblax",
        outcome: i < withSystem ? "auto-merged" : "auto-discarded",
        text: "zorblax appeared",
      }),
    );

  it("needs 20 analysed posts and under 20 % naming a system", () => {
    expect(hintStanding("zorblax", admitted(19, 0)).withdraw).toBe(false);
    expect(hintStanding("zorblax", admitted(20, 4)).withdraw).toBe(false);
    expect(hintStanding("zorblax", admitted(20, 3))).toMatchObject({
      analysed: 20,
      withSystem: 3,
      withdraw: true,
    });
  });

  it("the run withdraws the term, writes the event, bars it, and never learns it again", async () => {
    const withdrawable = admitted(20, 3);
    const env = await setup([...withdrawable, ...judged(100), miss("a"), miss("a"), miss("b")]);
    const { recordAutonomyEvent } = await import("@/shared/infra/autonomy/ledger.server");
    await recordAutonomyEvent({
      action: "relevance_hint_learned",
      actor: "t",
      actorKind: "system",
      targetCollection: "relevance_hints",
      targetId: "zorblax",
    });

    const r = await runRelevanceRecovery({ now: NOW });

    expect(r.withdrawn).toEqual(["zorblax"]);
    // It is barred in the same run, so the three true misses do not bring it back.
    expect(r.learned).toEqual([]);
    expect(env.events.map((e) => e.action)).toEqual([
      "relevance_hint_learned",
      "relevance_hint_withdrawn",
    ]);
    expect(learnedHintTerms()).toEqual([]);

    const again = await runRelevanceRecovery({ now: NOW });
    expect(again.learned).toEqual([]);
    expect((await readHintState()).barred.has("zorblax")).toBe(true);
  });

  it("the run learns a term from true misses, writes the event, and the gate reads it", async () => {
    const env = await setup([...judged(100), miss("a"), miss("a"), miss("b")]);
    const r = await runRelevanceRecovery({ now: NOW });
    expect(r.learned).toEqual(["zorblax"]);
    expect(env.events).toHaveLength(1);
    expect(env.events[0]).toMatchObject({
      action: "relevance_hint_learned",
      targetId: "zorblax",
      reversible: true,
    });
    expect(String(env.events[0]!.reason)).toContain("0 of 100");
    expect(learnedHintTerms()).toEqual(["zorblax"]);
  });
});
