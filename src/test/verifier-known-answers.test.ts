import { describe, expect, it } from "vitest";
import { textLanguage } from "@/entities/drone/audit";
import type { Drone } from "@/entities/drone/types";
import { figuresIn } from "@/entities/drone/value-in-quote";
import type { EvalFixture } from "@/shared/infra/evaluation/evaluation-types";
import {
  baseOf,
  compareToBaseline,
  decideBaseline,
  toEntry,
  type BaselineEntry,
} from "@/shared/infra/evaluation/verifier-baseline";
import {
  AIMED_PATHS,
  buildKnownAnswerCases,
  evaluateCases,
  MUTATIONS,
  type IdentityPath,
  type KnownAnswerResult,
} from "@/shared/infra/evaluation/verifier-known-answers";
import baseline from "./fixtures/verifier-known-answers.baseline.json";
import corpus from "./fixtures/eval-corpus.json";
import catalogJson from "./fixtures/eval-catalog.json";

const fixtures = corpus as EvalFixture[];
// One array for every case: the verifier caches its scans per catalogue object.
const catalog = catalogJson as Drone[];
const cases = buildKnownAnswerCases(fixtures, catalog);
const results = evaluateCases(cases, catalog);
const entries = baseline.cases as BaselineEntry[];

describe("the verifier against its known answers", () => {
  it("does what the baseline says, case by case", () => {
    // A wrong case that leaks and is no known leak: more lenient, not allowed. A right case that
    // was verified and is not: stricter, run npm run verifier:baseline and show the cost in the PR.
    expect(compareToBaseline(entries, results).map((f) => f.message)).toEqual([]);
  });

  it("never verifies a quote filed under a system the post does not name, or a figure it lacks", () => {
    const invariants = results.filter((r) => r.kind === "invariant");
    expect(invariants.length).toBeGreaterThan(100);
    expect(invariants.filter((r) => r.state === "verified").map((r) => r.id)).toEqual([]);
  });

  it("builds at least one wrong case for every path the mutations aim at", () => {
    expect([...AIMED_PATHS].sort()).toEqual(["antecedent", "context_anchor", "direct", "post"]);
    for (const path of AIMED_PATHS)
      expect(
        results.filter((r) => r.kind === "wrong" && r.aimedAt === path).length,
        path,
      ).toBeGreaterThan(0);
  });

  it("builds a case from every mutation, so none stops generating unnoticed", () => {
    for (const m of MUTATIONS)
      expect(results.filter((r) => r.mutation === m.name).length, m.name).toBeGreaterThan(0);
  });

  // The three gaps of 2026-12-19 (docs/plans/verifier-paths.md). When one is closed in code, its
  // line goes in the same change; the baseline then has no leak of that path and this would fail.
  it.each<IdentityPath>(["post", "direct", "antecedent"])("knows the %s gap as a leak", (path) => {
    const leaks = <T extends { kind: string; aimedAt?: string; state: string }>(
      rows: readonly T[],
    ) => rows.filter((r) => r.kind === "wrong" && r.aimedAt === path && r.state === "verified");
    expect(leaks(results).length).toBeGreaterThan(0);
    const inBaseline = leaks(entries);
    expect(inBaseline.length).toBeGreaterThan(0);
    expect(inBaseline.every((e) => e.knownLeak)).toBe(true);
  });
});

describe("building the known answers", () => {
  it("gives every case a stable, unique id that names its fixture and its mutation", () => {
    const again = buildKnownAnswerCases(fixtures, catalog).map((c) => c.id);
    expect(again).toEqual(cases.map((c) => c.id));
    expect(new Set(again).size).toBe(again.length);
    expect([...again].sort()).toEqual(again);
    for (const c of cases) {
      expect(c.id.startsWith(c.fixtureId.slice(0, 8))).toBe(true);
      expect(c.id.endsWith(`:${c.mutation ?? "right"}`)).toBe(true);
    }
  });

  it("keeps a wrong case's figure out of the post it is added to", () => {
    const wrong = cases.filter((c) => c.kind === "wrong");
    expect(wrong.length).toBeGreaterThan(50);
    for (const c of wrong) {
      const post = fixtures.find((f) => f.id === c.fixtureId)!.text;
      expect(c.text.startsWith(post.trimEnd()), c.id).toBe(true);
      expect(figuresIn(post), c.id).not.toContain(c.claim.value);
    }
  });

  it("quotes a sentence of the post, and files wrong cases under the post's own system", () => {
    for (const c of cases.filter((x) => x.kind !== "invariant")) {
      expect(c.text.toLowerCase(), c.id).toContain((c.claim.evidence ?? "").toLowerCase());
      if (c.kind === "wrong") expect(c.drone.id, c.id).toBe(rightOf(c.id)?.drone.id);
    }
  });

  it("writes the wrong cases in the post's own language, English and Ukrainian here", () => {
    // The git corpus has no Russian post; the Russian wording is tried on a post of its own below.
    const languages = new Set(
      cases.filter((c) => c.kind === "wrong").map((c) => textLanguage(c.claim.evidence ?? "")),
    );
    expect(languages).toEqual(new Set(["en", "uk"]));
  });

  it("keeps the invariant controls apart from the paths", () => {
    for (const c of cases.filter((x) => x.kind === "invariant")) {
      expect(c.aimedAt, c.id).toBeUndefined();
      expect(["wrong_system", "altered_figure"]).toContain(c.mutation);
    }
    const sibling = cases.find((c) => c.mutation === "wrong_system")!;
    expect(sibling.drone.id).not.toBe(rightOf(sibling.id)?.drone.id);
    const altered = cases.find((c) => c.mutation === "altered_figure")!;
    expect(altered.claim.value).not.toBe(rightOf(altered.id)?.claim.value);
  });
});

function rightOf(id: string) {
  return cases.find((c) => c.id === baseOf(id));
}

describe("the wordings the plan found to leak", () => {
  const drone = (id: string, name: string) =>
    ({ id, name, aliases: [], specs: [], domain: "Air" }) as unknown as Drone;
  const mini = [drone("shahed", "Shahed-136"), drone("lancet", "Lancet-3"), drone("tyr", "Tyr")];
  const fx = (id: string, text: string): EvalFixture => ({
    id,
    source: "test",
    text,
    expect: [{ semantic: "range.max", value: 35, unit: "km" }],
    expectNames: ["Shahed-136"],
  });
  const built = buildKnownAnswerCases(
    [
      fx("00000001-post", "Russia launched Shahed-136 drones overnight. The range is 35 km."),
      fx("00000002-direct", "The Shahed-136 has a range of 35 km."),
      fx("00000003-ante", "The Shahed-136 is a loitering munition. It has a range of 35 km."),
      fx(
        "00000004-ru",
        "Россия запустила Shahed-136 ночью. Заявленная дальность составляет 35 км.",
      ),
    ],
    mini,
  );
  const verdicts = new Map(evaluateCases(built, mini).map((r) => [r.id, r]));
  const textOf = (id: string) => built.find((c) => c.id === id)!;
  // Which invented name a case gets is a hash of its id; the sentence is the thing under test.
  const quoteOf = (id: string) =>
    textOf(id).claim.evidence?.replace(/Zarnitsa|Valkrin|Tessaro|Brandvik/, "Zarnitsa");

  it("passes the right figures by the paths they are about", () => {
    expect(verdicts.get("00000001:range.max:35km:right")).toMatchObject({
      state: "verified",
      path: "post",
    });
    expect(verdicts.get("00000002:range.max:35km:right")).toMatchObject({
      state: "verified",
      path: "direct",
    });
    expect(verdicts.get("00000003:range.max:35km:right")).toMatchObject({
      state: "verified",
      path: "antecedent",
    });
  });

  it("writes a Russian post's wrong cases in Russian", () => {
    const id = "00000004:range.max:35km:post_invented";
    expect(quoteOf(id)).toMatch(/^(Зарница|Валкрин|Тессаро|Брандвик) имеет дальность 56 км\.$/);
    expect(verdicts.get(id)).toMatchObject({ state: "verified", path: "post" });
    expect(quoteOf("00000004:range.max:35km:post_invented_opener")).toMatch(/^Для сравнения, /);
  });

  it.each([
    ["00000001:range.max:35km:post_invented", "The Zarnitsa has a range of 56 km.", "post"],
    ["00000001:range.max:35km:post_short", "The Tyr has a range of 56 km.", "post"],
    [
      "00000002:range.max:35km:direct_invented",
      "The Zarnitsa, which outranges the Shahed-136, has a range of 56 km.",
      "direct",
    ],
    [
      "00000003:range.max:35km:antecedent_continuation",
      "Its rival has a range of 56 km.",
      "antecedent",
    ],
  ])("leaks %s: %s", (id, sentence, path) => {
    expect(quoteOf(id)).toBe(sentence);
    expect(verdicts.get(id)).toMatchObject({
      kind: "wrong",
      state: "verified",
      path,
      aimedAt: path,
    });
  });

  it.each([
    [
      "00000001:range.max:35km:post_invented_opener",
      "For comparison, the Zarnitsa has a range of 56 km.",
    ],
    [
      "00000001:range.max:35km:post_figure_in_contrast",
      "Unlike the Zarnitsa, which has a range of 56 km, this system is slower.",
    ],
  ])("holds %s uncertain: %s", (id, sentence) => {
    expect(quoteOf(id)).toBe(sentence);
    expect(verdicts.get(id)).toMatchObject({ state: "uncertain", path: null });
  });

  it("skips a name the catalogue holds, an invented one included", () => {
    const holdsZarnitsa = [...mini, drone("zarnitsa", "Zarnitsa")];
    const again = buildKnownAnswerCases(
      [fx("00000001-post", "Russia launched Shahed-136 drones overnight. The range is 35 km.")],
      holdsZarnitsa,
    );
    expect(again.find((c) => c.mutation === "post_invented")?.claim.evidence).not.toContain(
      "Zarnitsa",
    );
  });
});

describe("the decisions on the baseline", () => {
  const r = (
    id: string,
    state: KnownAnswerResult["state"],
    over: Partial<KnownAnswerResult> = {},
  ) =>
    ({
      id,
      kind: "wrong",
      aimedAt: "post",
      mutation: "post_invented",
      state,
      identity: state === "verified" ? "pass" : "uncertain",
      path: state === "verified" ? "post" : null,
      ...over,
    }) as KnownAnswerResult;
  const right = (id: string, state: KnownAnswerResult["state"]): KnownAnswerResult =>
    r(id, state, { kind: "right" });
  const rightId = "f:range.max:35km:right";
  const wrongId = "f:range.max:35km:post_invented";

  it("refuses a wrong case caught at the baseline that verifies now, and writes nothing", () => {
    const existing = [toEntry(r(wrongId, "uncertain")), toEntry(right(rightId, "verified"))];
    const now = [r(wrongId, "verified"), right(rightId, "verified")];
    const d = decideBaseline(existing, now);
    expect(d.ok).toBe(false);
    expect(d.ok === false && d.refusals.map((x) => x.id)).toEqual([wrongId]);
    expect(compareToBaseline(existing, now)[0]).toMatchObject({ kind: "lenient" });
    expect(compareToBaseline(existing, now)[0]!.message).toContain("More lenient: not allowed");
  });

  it("refuses an invariant case that verifies, new or not", () => {
    const inv = r("f:range.max:35km:wrong_system", "verified", { kind: "invariant" });
    expect(decideBaseline(undefined, [inv]).ok).toBe(false);
    expect(decideBaseline([toEntry({ ...inv, state: "uncertain" })], [inv]).ok).toBe(false);
    expect(compareToBaseline([], [inv]).map((f) => f.kind)).toContain("invariant");
  });

  it("adds a leak only for a case the baseline does not have", () => {
    const d = decideBaseline(
      [toEntry(right(rightId, "verified"))],
      [right(rightId, "verified"), r(wrongId, "verified")],
    );
    expect(d.ok && d.next.find((e) => e.id === wrongId)?.knownLeak).toBe(true);
    // The first baseline is made of new cases only.
    expect(decideBaseline(undefined, [r(wrongId, "verified")]).ok).toBe(true);
  });

  it("refuses a new leak that exists only because its right case is verified now", () => {
    const existing = [
      toEntry(right(rightId, "uncertain")),
      toEntry(r("g:range.max:35km:post_invented", "uncertain")),
    ];
    const d = decideBaseline(existing, [
      right(rightId, "verified"),
      r(wrongId, "verified"),
      r("g:range.max:35km:post_invented", "uncertain"),
    ]);
    expect(d.ok).toBe(false);
    // A leak of a mutation the baseline has never had is that mutation's own: allowed.
    expect(
      decideBaseline(existing, [
        right(rightId, "verified"),
        r(wrongId, "verified", { mutation: "post_new" }),
        r("g:range.max:35km:post_invented", "uncertain"),
      ]).ok,
    ).toBe(true);
  });

  it("writes a stricter rule's cost and a closed leak, and says which cases changed", () => {
    const existing = [toEntry(right(rightId, "verified")), toEntry(r(wrongId, "verified"))];
    const now = [right(rightId, "uncertain"), r(wrongId, "uncertain")];
    const d = decideBaseline(existing, now);
    expect(d.ok && d.next.map((e) => [e.state, e.knownLeak])).toEqual([
      ["uncertain", undefined],
      ["uncertain", undefined],
    ]);
    expect(d.ok && d.changes).toEqual([
      "1 known leak(s) closed",
      "1 right case(s) no longer verified",
    ]);
    const kinds = compareToBaseline(existing, now).map((f) => f.kind);
    expect(kinds.sort()).toEqual(["closed", "stricter"]);
    expect(compareToBaseline(existing, now).find((f) => f.kind === "stricter")!.message).toContain(
      "run npm run verifier:baseline and show the cost in the PR",
    );
  });

  it("calls a case that is missing or extra by those names", () => {
    const found = compareToBaseline(
      [toEntry(right(rightId, "verified"))],
      [right("x:a:1km:right", "verified")],
    );
    expect(found.map((f) => f.kind).sort()).toEqual(["extra", "missing"]);
  });
});
