import { describe, expect, it } from "vitest";
import type { AutonomyEvent, LedgerJson } from "@/shared/contracts/verification";
import { changeOf, feedIdOf, reasonParts, sourceOf } from "@/features/autonomy/ledger-change";

const row = (
  action: string,
  before: LedgerJson | undefined,
  after: LedgerJson | undefined,
  over: Partial<AutonomyEvent> = {},
): AutonomyEvent => ({
  id: "e",
  at: "2026-12-22T00:00:00.000Z",
  action: action as AutonomyEvent["action"],
  actor: "loop",
  actorKind: "system",
  targetCollection: "drones",
  targetId: "a-0001",
  ...(before !== undefined ? { before } : {}),
  ...(after !== undefined ? { after } : {}),
  reversible: true,
  ...over,
});

describe("what a ledger row changed", () => {
  it("reads the state before and after in words", () => {
    expect(changeOf(row("scope_auto_applied", { scope: null }, { scope: "counter_uas" }))).toEqual({
      from: "no scope",
      to: "counter-uas",
    });
    expect(changeOf(row("origin_auto_applied", { origin: "??" }, { origin: "LT" }))).toEqual({
      from: "origin unknown",
      to: "LT",
    });
    expect(
      changeOf(row("merge_auto_applied", { mergedInto: null }, { mergeAuto: { into: "fp-5" } })),
    ).toEqual({ from: "its own entry", to: "part of fp-5" });
  });

  it("shows a correction both ways, and a reading no figure replaces as not counted", () => {
    const read = { value: "840 тонн", source: "x" };
    expect(changeOf(row("correction_applied", read, { value: null, unit: null }))).toEqual({
      from: "840 тонн",
      to: "not counted",
    });
    expect(changeOf(row("correction_applied", read, { value: 84, unit: "t" }))?.to).toBe("84 t");
    expect(changeOf(row("correction_unapplied", read, { value: null, unit: null }))).toEqual({
      from: "not counted",
      to: "840 тонн",
    });
  });

  it("counts what a merged report added, and says when it added nothing", () => {
    const merged = (added: string[]) =>
      changeOf(row("candidate_auto_merged", { candidateId: "c" }, { readings: [{ added }] }));
    expect(merged(["alias|a", "alias|b", "origin|UA"])).toEqual({ to: "Added 2 aliases, origin" });
    expect(merged([])).toEqual({ to: "Added nothing the entry did not have" });
    expect(changeOf(row("candidate_auto_merged", {}, { source: "x" }))).toBeUndefined();
  });

  it("claims no change the row does not store", () => {
    expect(changeOf(row("identity_jury_run", undefined, { checked: [] }))).toBeUndefined();
    expect(changeOf(row("alias_auto_unapplied", { auto: {} }, { status: "x" }))).toBeUndefined();
    expect(changeOf(row("scope_auto_applied", { scope: "other" }, { scope: "other" }))).toBe(
      undefined,
    );
  });
});

describe("the source of a ledger row", () => {
  it("is a name with its address behind it", () => {
    expect(
      sourceOf(row("entailment_vote_applied", { source: "Kyiv Post · https://k.com/1" }, {})),
    ).toEqual({ name: "Kyiv Post", url: "https://k.com/1" });
    expect(sourceOf(row("entailment_vote_applied", { source: "an analyst" }, {}))).toBeUndefined();
  });

  it("is cut out of a reason that names it by address", () => {
    expect(
      reasonParts("Report merged by pipeline, from Militarnyi (UA RSS) · https://m.com/uk/x"),
    ).toEqual([
      "Report merged by pipeline, from ",
      { name: "Militarnyi (UA RSS)", url: "https://m.com/uk/x" },
    ]);
    expect(reasonParts("two sources agree")).toEqual(["two sources agree"]);
    expect(reasonParts("Blog · https://b.com, and more")).toEqual([
      { name: "Blog", url: "https://b.com" },
      ", and more",
    ]);
  });

  it("is the feed a post's id starts with", () => {
    const post = { targetCollection: "dispatches", targetId: "feed-1|rss:https://x" };
    expect(feedIdOf(row("image_text_added", {}, {}, post))).toBe("feed-1");
    expect(feedIdOf(row("x", {}, {}, { targetCollection: "sources", targetId: "s1" }))).toBe("s1");
    expect(feedIdOf(row("x", {}, {}))).toBeUndefined();
  });
});
