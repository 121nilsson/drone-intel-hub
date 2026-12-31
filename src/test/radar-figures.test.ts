import { describe, expect, it } from "vitest";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import type { ShownFigure } from "@/entities/radar/figures";
import { radarResult } from "@/entities/radar/result";
import {
  figureReadText,
  figureReportText,
  proofText,
  readerSteerText,
} from "@/features/radar/copy";
import { DAY, NOW, entry, post, radarInput, range, says, type Post } from "./radar-input";

/**
 * The list of figures that changed: what it takes, what it leaves out by count, and what became of the
 * figures it showed before.
 */

const night = (posts: Post[], stored: Drone[], shown: ShownFigure[] = []) =>
  radarResult(radarInput(posts, stored, { shown })).figures;
const [old, now, more] = [post("a", 3, ["x"]), post("b", 0, ["x"]), post("c", 0, ["x"])];
const system = (...claims: SpecClaim[]) => entry("x", { specs: [range(...claims)] });
const uncertain = {
  verification: { state: "uncertain", checks: [] },
} as unknown as Partial<SpecClaim>;
const hold = (at: number) => ({
  readerHold: { at: new Date(at).toISOString(), claimFingerprint: "f", family: "m" },
});

describe("figures that changed or disagree", () => {
  it("lists a confirmed figure that one later outlet contradicts", () => {
    const list = night([old, now], [system(says(old, 50), says(now, 160))]);
    expect(list.rows).toMatchObject([
      {
        key: "x|range",
        label: "Range",
        before: "50 km",
        after: "160 km",
        day: "2027-03-28",
        dated: true,
        week: 0,
        state: "one_later",
        by: ["b"],
        held: false,
        unread: 2,
      },
    ]);
    expect(figureReadText(list.rows[0]!, true)).toBe(
      "2 of the 2 values behind it are not read by the second reader, which takes them first.",
    );
  });

  it("calls it a step when two later outlets agree on the new one", () => {
    const list = night([old, now, more], [system(says(old, 50), says(now, 160), says(more, 160))]);
    expect(list.rows).toMatchObject([{ state: "step", before: "50 km", after: "160 km" }]);
  });

  it("leaves out, counted, what is small, not confirmed on both sides or outside the subject", () => {
    const small = system(says(old, 1000), says(now, 1010));
    expect(night([old, now], [small])).toMatchObject({ rows: [], leftOut: { small: 1 } });
    const unsure = system(says(old, 50, uncertain), says(now, 160));
    expect(night([old, now], [unsure])).toMatchObject({ rows: [], leftOut: { unconfirmed: 1 } });
    const jet = { ...system(says(old, 50), says(now, 160)), scope: "other" as const };
    expect(night([old, now], [jet])).toMatchObject({ rows: [], leftOut: { outside: 1 } });
    // A first figure is no change.
    expect(night([now], [system(says(now, 160))])).toMatchObject({
      rows: [],
      leftOut: { small: 0, unconfirmed: 0, outside: 0 },
    });
  });

  it("keeps a row whose one side the second reader holds, and says so", () => {
    const held = system(says(old, 50), says(now, 160, hold(NOW - DAY)));
    expect(night([old, now], [held]).rows).toMatchObject([{ held: true, after: "160 km" }]);
  });

  it("says that a report without a date may be the older one", () => {
    const undated = post("b", 0, ["x"]);
    delete (undated as Partial<Post>).publishedAt;
    const [row] = night([old, undated], [system(says(old, 50), says(undated, 160))]).rows;
    expect(row).toMatchObject({ dated: false, state: "disputed" });
    expect(figureReportText(row!)).toBe(
      "b, read on 28 Mar: the report has no date, so it may be the older one.",
    );
  });

  it("goes back four weeks and counts every week", () => {
    const [first, then] = [post("a", 6, ["x"]), post("b", 5, ["x"])];
    const r = radarResult(
      radarInput([first, then, post("a", 0)], [system(says(first, 50), says(then, 160))]),
    );
    expect(r.figures.rows).toEqual([]);
    expect(r.rows.map((w) => w.figures)).toEqual([0, 0, 0, 0, 0, 1]);
  });
});

describe("what became of the figures shown before", () => {
  const nightOf = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString().slice(0, 10);
  const shown = (daysAgo: number, key: string, claims: string[], held = false): ShownFigure => ({
    night: nightOf(daysAgo),
    rows: [{ key, day: "2027-03-01", claims, held }],
  });
  const claimed = (id: string, over: Partial<SpecClaim> = {}) => ({
    ...says(old, 50),
    id,
    ...over,
  });
  const read = { entailment: { verdict: "supported" } } as unknown as Partial<SpecClaim>;

  it("counts each once, from its first night, as held, standing, unread or waiting", () => {
    const drone = system(
      claimed("held", { ...read, ...hold(NOW - 15 * DAY) }),
      claimed("late", { ...read, ...hold(NOW - DAY) }),
      claimed("stood", read),
      claimed("unread"),
      claimed("new"),
      claimed("before", hold(NOW - 40 * DAY)),
    );
    const { proof } = night(
      [old],
      [drone],
      [
        shown(20, "held", ["held"]),
        shown(19, "held", ["held"], true),
        shown(30, "late", ["late"]),
        shown(20, "stood", ["stood"]),
        shown(20, "unread", ["unread", "stood"]),
        shown(3, "new", ["new"]),
        shown(20, "before", ["before"], true),
      ],
    );
    expect(proof).toEqual({ nights: 4, shown: 5, held: 1, stood: 2, unread: 1, waiting: 1 });
    expect(proofText(proof)).toMatch(
      /3 are decided .* held 1 of them .*: too few to tell, which takes 20\./,
    );
  });

  it("gives a share with its bounds from twenty decided on", () => {
    const p = { nights: 40, shown: 30, held: 5, stood: 20, unread: 2, waiting: 3 };
    expect(proofText(p)).toMatch(
      /held 5 of them within 14 days: 20.*%, between .* and .* with 95 %/,
    );
    expect(proofText({ ...p, nights: 0 })).toMatch(/takes 20 decided figures to tell/);
  });

  it("says that the list steers nothing when a switch is off", () => {
    expect(readerSteerText({ on: false, search: true, reader: true })).toContain("radar_steering");
    expect(readerSteerText({ on: true, search: true, reader: false })).toContain("reader_hold");
    expect(readerSteerText({ on: true, search: true, reader: true })).toMatch(/^What it steers/);
  });
});
