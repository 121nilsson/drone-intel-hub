import { describe, expect, it } from "vitest";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import { readsVerified } from "@/entities/drone/entailment";
import { HEADLINE_MEASURES } from "@/entities/drone/headline-count";
import type { ShownFigure } from "@/entities/radar/figures";
import { radarResult } from "@/entities/radar/result";
import { apart } from "@/entities/radar/figures";
import { consensus } from "@/entities/drone/consensus";
import { figuresReadText, proofText } from "@/features/radar/copy";
import { changeText, figureLabel } from "@/shared/ui/radar-words";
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
const model = { model: "m" };
const steers = { on: true, search: true, reader: true };
const hold = (at: number) => ({
  readerHold: { at: new Date(at).toISOString(), claimFingerprint: "f", family: "m" },
});

describe("figures that changed or disagree", () => {
  it("lists a confirmed figure that one later outlet contradicts", () => {
    const list = night([old, now], [system(says(old, 50, model), says(now, 160, model))]);
    expect(list.rows).toMatchObject([
      {
        key: "x|range|range.max",
        label: "Range",
        semantic: "range.max",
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
    expect(changeText(list.rows[0]!)).toBe("50 km against 160 km");
    expect(figuresReadText(list.rows, steers)).toMatch(
      /^In 1 of 1 row the second reader \(.*\) has not read every value; it takes those in turn/,
    );
  });

  it("counts as unread only what the second reader will read", () => {
    const review = { ...model, review: { verdict: "confirmed" } } as Partial<SpecClaim>;
    const list = night([old, now], [system(says(old, 50, review), says(now, 160, review))]);
    expect(list.rows).toMatchObject([{ unread: 0 }]);
    expect(figuresReadText(list.rows, steers)).toMatch(/^The second reader has read every value/);
    expect(readsVerified(says(old, 50, model))).toBe(true);
    for (const over of [
      { review: { verdict: "confirmed" } },
      { extractionEngine: "reference" },
      { autoCorrection: { applied: true } },
      { model: undefined },
      { sourceId: undefined },
      { verification: { state: "uncertain", checks: [] } },
    ])
      expect(readsVerified({ ...says(old, 50, model), ...over } as SpecClaim)).toBe(false);
  });

  it("judges a move the same up and down, by the higher value", () => {
    const [low, high] = [600, 1000].map((v) => consensus(range(says(old, v))));
    const spec = range(says(old, 600));
    for (const rel of [0.39, 0.41]) {
      const tolerance = { rel, abs: 0 };
      expect(apart(spec, low!, high!, tolerance)).toBe(rel < 0.4);
      expect(apart(spec, high!, low!, tolerance)).toBe(rel < 0.4);
    }
    // One outlet that restates its own figure: no dispute, so only the size of the move lists it.
    const own = (a: number, b: number) => {
      const again = post("a", 0, ["x"]);
      return night([old, again], [system(says(old, a), says(again, b))]);
    };
    for (const [a, b] of [
      [600, 1000],
      [1000, 600],
    ] as const)
      expect(own(a, b).rows, `${a} to ${b}`).toMatchObject([{ state: "replaced" }]);
    expect(changeText(own(600, 1000).rows[0]!)).toBe("600 km, then 1,000 km");
    for (const [a, b] of [
      [300, 400],
      [400, 300],
    ] as const)
      expect(own(a, b), `${a} to ${b}`).toMatchObject({ rows: [], leftOut: { small: 1 } });
  });

  it("does not list a figure that has gone back, or gone on, as another one now", () => {
    const [then, since] = [post("a", 1, ["x"]), post("a", 0, ["x"])];
    const restated = (last: number) =>
      night([old, then, since], [system(says(old, 1000), says(then, 600), says(since, last))]);
    // Read as 600 for a week, and 1,000 before and since: neither step is a change.
    expect(restated(1000)).toMatchObject({ rows: [], leftOut: { past: 2 } });
    // It went on: only the newest move holds.
    expect(restated(200)).toMatchObject({
      rows: [{ before: "600 km", after: "200 km" }],
      leftOut: { past: 1 },
    });
  });

  it("counts apart a change that cannot be compared", () => {
    const vague = { value: "over the horizon", raw: "over the horizon", sourceUnit: undefined };
    const again = post("a", 0, ["x"]);
    const list = night([old, again], [system(says(old, 50, vague as never), says(again, 160))]);
    expect(list).toMatchObject({ rows: [], leftOut: { uncompared: 1, small: 0 } });
  });

  it("keeps two attributes with one stored key apart", () => {
    const [a, b] = [post("a", 0, ["x"]), post("b", 0, ["x"])];
    const load = (semantic: string, ...claims: SpecClaim[]) => ({
      ...range(...claims.map((c) => ({ ...c, raw: `${String(c.value)} kg`, sourceUnit: "kg" }))),
      key: "payload",
      label: semantic,
      semantic,
      unit: "kg",
    });
    const specs = [
      load("payload.warhead", says(old, 50), says(a, 160)),
      load("payload.capacity", says({ ...old, postId: "o2" }, 20), says(b, 90)),
      load(
        "payload.capacity",
        says({ ...old, postId: "o3" }, 10),
        says({ ...b, postId: "b3" }, 70),
      ),
    ] as Drone["specs"];
    expect(night([old, a, b], [entry("x", { specs })]).rows.map((r) => r.key)).toEqual([
      "x|payload|payload.capacity",
      "x|payload|payload.capacity|2",
      "x|payload|payload.warhead",
    ]);
  });

  it("names a figure in English, with a label in another script under it", () => {
    expect(figureLabel({ label: "Range (one way)", semantic: "range.max" })).toEqual({
      name: "Range (one way)",
    });
    expect(figureLabel({ label: "Запас ходу водою", semantic: "range.max" })).toEqual({
      name: "Range",
      stored: "Запас ходу водою",
    });
    for (const semantic of HEADLINE_MEASURES)
      expect(figureLabel({ label: "Дальність", semantic }).stored, semantic).toBe("Дальність");
  });

  it("calls it a step when two later outlets agree on the new one", () => {
    const list = night([old, now, more], [system(says(old, 50), says(now, 160), says(more, 160))]);
    expect(list.rows).toMatchObject([{ state: "step", before: "50 km", after: "160 km" }]);
    expect(changeText(list.rows[0]!)).toBe("50 km, then 160 km");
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
    // Which of the two came first is not known, so the row does not say it.
    expect(row!.ordered).toBe(false);
    expect(changeText(row!)).toBe("50 km against 160 km");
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
      /held 5 of them within 14 days: 20.*%, between .* and .* with 95%/,
    );
    expect(proofText({ ...p, nights: 0 })).toMatch(/takes 20 decided figures to tell/);
  });

  it("says that the list steers nothing when a switch is off", () => {
    const { rows } = night([old, now], [system(says(old, 50, model), says(now, 160, model))]);
    expect(figuresReadText(rows, { ...steers, on: false })).toContain("radar_steering");
    expect(figuresReadText(rows, { ...steers, reader: false })).toContain("reader_hold");
    expect(figuresReadText(rows, steers)).toMatch(/takes those in turn with the newest/);
  });
});
