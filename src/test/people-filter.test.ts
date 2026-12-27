import { describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  fieldRecord,
  isAnalystsAnswer,
  isSample,
  judge,
  mayReplace,
  mistakeOf,
  peopleLabel,
  scoreOf,
  screenedOut,
  splitPictures,
  standingOf,
  trainClassifier,
  withScreenInForce,
  type HeldOutResult,
  type LabelledPicture,
} from "@/entities/media/people-filter";
import { placementOf } from "@/entities/media/placement";
import { imagesToRead } from "@/entities/media/reading-work";
import { pickPicture, withAllLinked } from "@/entities/media/system-picture";
import type { ImageReading, MediaAsset, PeopleScreen } from "@/entities/media/types";
import { seedVersion } from "@/shared/infra/media/people-filter-seed";
import { answersSince } from "@/shared/infra/media/people-filter-training.server";

const T0 = "2026-12-26T00:00:00.000Z";
const T1 = "2026-12-26T06:00:00.000Z";
const T2 = "2026-12-26T12:00:00.000Z";

const reading = (kind: ImageReading["kind"], resembles?: string, at = T2): ImageReading => ({
  at,
  model: "m",
  promptVersion: "p",
  kind,
  graphic: false,
  text: "",
  regions: [],
  ...(resembles ? { resembles: { droneId: resembles, name: resembles, why: "" } } : {}),
});
const screen = (people: boolean, version = 1): PeopleScreen => ({
  version,
  score: people ? 2 : -2,
  people,
  at: T1,
  run: "people:r1",
});
const asset = (id: string, more: Partial<MediaAsset> = {}): MediaAsset => ({
  id,
  mime: "image/jpeg",
  bytes: 1,
  width: 800,
  height: 600,
  thumb: true,
  storedAt: T0,
  firstDispatchId: "p1",
  ...more,
});
const ids = new Set(["d1"]);

describe("what a picture is, for the filter to learn from", () => {
  it("takes the reader's word, and leaves out people shown with a system", () => {
    expect(peopleLabel({ reading: reading("people") })).toBe(true);
    expect(peopleLabel({ reading: reading("wreckage") })).toBe(false);
    expect(peopleLabel({ reading: reading("people", "d1") })).toBeUndefined();
    expect(peopleLabel({})).toBeUndefined();
  });

  it("puts an analyst's thumb over the reader", () => {
    const up = { value: "system", at: T2 } as const;
    const down = { value: "hide", at: T2 } as const;
    expect(peopleLabel({ reading: reading("people"), mark: up })).toBe(false);
    expect(peopleLabel({ reading: reading("system_photo"), mark: down })).toBe(true);
    expect(peopleLabel({ verdicts: { d1: { verdict: "fits", at: T2 } } })).toBe(false);
    expect(peopleLabel({ verdicts: { d1: { verdict: "not_this", at: T2 } } })).toBeUndefined();
  });

  it("does not learn that a map is a picture of people because it was hidden", () => {
    const down = { value: "hide", at: T2 } as const;
    expect(peopleLabel({ reading: reading("map"), mark: down })).toBeUndefined();
  });
});

describe("a picture marked not relevant", () => {
  const mark = { value: "irrelevant", at: T2 } as const;

  it("teaches the filter what the reader or a link says, never that it is of people", () => {
    expect(peopleLabel({ mark })).toBeUndefined();
    expect(peopleLabel({ mark, reading: reading("wreckage") })).toBe(false);
    expect(peopleLabel({ mark, reading: reading("people") })).toBe(true);
    expect(peopleLabel({ mark, verdicts: { d1: { verdict: "fits", at: T2 } } })).toBe(false);
    expect(isAnalystsAnswer({ mark })).toBe(false);
    expect(isAnalystsAnswer({ mark: { value: "hide", at: T2 } })).toBe(true);
  });

  it("does not count towards a training, though the reader's answer on it does", () => {
    expect(answersSince([{ mark }, { mark, reading: reading("wreckage") }], T0)).toEqual({
      all: 1,
      thumbs: 0,
    });
  });

  it("is hidden on every page, except where a system's own page says it fits", () => {
    const bus = asset("a", { mark });
    expect(placementOf(bus, ids)).toMatchObject({ setAside: true, by: "analyst" });
    expect(
      placementOf({ ...bus, verdicts: { d1: { verdict: "fits", at: T2 } } }, ids).setAside,
    ).toBe(false);
  });
});

describe("a set-aside picture", () => {
  it("is listed apart until a reader or an analyst has said what it is", () => {
    const flagged = asset("a", { screen: screen(true) });
    expect(placementOf(flagged, ids)).toMatchObject({ setAside: true, by: "filter" });
    expect(placementOf({ ...flagged, reading: reading("wreckage") }, ids).setAside).toBe(false);
    expect(placementOf({ ...flagged, mark: { value: "system", at: T2 } }, ids).setAside).toBe(
      false,
    );
    expect(
      placementOf({ ...flagged, verdicts: { d1: { verdict: "fits", at: T2 } } }, ids).setAside,
    ).toBe(false);
    expect(
      placementOf({ ...flagged, screen: { ...screen(true), released: T2 } }, ids).setAside,
    ).toBe(false);
    expect(placementOf(asset("a", { screen: screen(false) }), ids).setAside).toBe(false);
  });

  it("is back at once when its version no longer acts", () => {
    const flagged = asset("a", { screen: screen(true, 1) });
    expect(screenedOut(withScreenInForce(flagged, 1))).toBe(true);
    expect(screenedOut(withScreenInForce(flagged, 2))).toBe(false);
    expect(screenedOut(withScreenInForce(flagged, null))).toBe(false);
  });

  it("a thumb up beats the reader's word for people, a thumb down hides it everywhere", () => {
    const people = asset("a", { reading: reading("people") });
    expect(placementOf(people, ids).setAside).toBe(true);
    expect(placementOf({ ...people, mark: { value: "system", at: T2 } }, ids).setAside).toBe(false);
    const drone = asset("a", { reading: reading("system_photo"), mark: { value: "hide", at: T2 } });
    expect(placementOf(drone, ids)).toMatchObject({ setAside: true, by: "analyst" });
    // The thumb on one system's page still decides that page.
    expect(
      placementOf({ ...drone, verdicts: { d1: { verdict: "fits", at: T2 } } }, ids).setAside,
    ).toBe(false);
  });

  it("is read last, except the sample its mistakes are counted on", () => {
    const [plain, sample, other] = ["1".padStart(64, "0"), "5".padStart(64, "0"), "f".repeat(64)];
    expect([isSample(plain!), isSample(sample!)]).toEqual([false, true]);
    const post = {
      id: "p1",
      status: "processed",
      createdAt: T0,
      text: "t",
      media: [plain, sample, other].map((a) => ({
        url: "u",
        kind: "photo",
        asset: a,
        width: 800,
        height: 600,
      })),
    } as RawDispatch;
    const records = new Map([
      [plain!, asset(plain!, { screen: screen(true) })],
      [sample!, asset(sample!, { screen: screen(true) })],
      [other!, asset(other!)],
    ]);
    expect(imagesToRead([post], records, Date.parse(T1)).map((w) => w.asset)).toEqual([
      sample,
      other,
      plain,
    ]);
  });
});

it("the sample keeps its place whatever an analyst says, so a right version is not counted as wrong", () => {
  const [sample, other] = ["5".padStart(64, "0"), "f".repeat(64)];
  const post = {
    id: "p1",
    status: "processed",
    createdAt: T0,
    text: "t",
    media: [sample, other].map((a) => ({
      url: "u",
      kind: "photo",
      asset: a,
      width: 800,
      height: 600,
    })),
  } as RawDispatch;
  const hidden = asset(sample!, { screen: screen(true), mark: { value: "hide", at: T2 } });
  const records = new Map([
    [sample!, hidden],
    [other!, asset(other!)],
  ]);
  expect(imagesToRead([post], records, Date.parse(T1)).map((w) => w.asset)).toEqual([
    sample,
    other,
  ]);
});

it("a picture linked to a system is not set aside on any page", () => {
  const linked = asset("a", {
    screen: screen(true),
    verdicts: { x: { verdict: "fits", at: T2 } },
  });
  expect(screenedOut(linked)).toBe(false);
  expect(placementOf(linked, ids).setAside).toBe(false);
});

describe("a picture linked to a system", () => {
  const link = { droneId: "old", asset: "x", width: 400, height: 300, sourceName: "Outlet" };
  it("is its card picture though no post about the system carries it", () => {
    const all = withAllLinked(new Map(), [link], [{ id: "d1", viewOf: ["old"] }, { id: "d2" }]);
    expect([...all.keys()]).toEqual(["d1"]);
    const records = new Map([
      ["x", asset("x", { verdicts: { old: { verdict: "fits", at: T2 } } })],
    ]);
    const picked = pickPicture(all.get("d1")!, records, new Set(["d1", "old"]));
    expect(picked).toMatchObject({ linked: true, media: { asset: "x" } });
  });
});

/** Pictures in a small space: people to the right of the others, with noise. */
function pictures(n: number, seed = 7): LabelledPicture[] {
  let s = seed;
  const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
  return Array.from({ length: n }, (_, i) => {
    const people = i % 5 === 0;
    const vector = Float32Array.from({ length: 8 }, () => rnd() - 0.5);
    vector[0]! += people ? 1.2 : 0;
    const id = Array.from({ length: 64 }, () => Math.floor(rnd() * 16).toString(16)).join("");
    return {
      id,
      storedAt: new Date(Date.parse(T0) + i * 1000).toISOString(),
      people,
      hardware: !people,
      byAnalyst: false,
      vector,
    };
  });
}

const noPause = async () => {};
const split = (all: LabelledPicture[]) => splitPictures(all, all, noPause);

describe("training", () => {
  it("does not move a photograph to the other side when an older copy gets its answer", async () => {
    const base = pictures(400);
    const all = base.map((p, i) => ({ ...p, phash: base[i % 200]!.id.slice(0, 16) }));
    // Only the newer copies are answered at first, then the older ones as well.
    const before = await splitPictures(all.slice(200), all, noPause);
    const after = await splitPictures(all, all, noPause);
    const held = new Set(after.heldOut.map((p) => p.id));
    expect(before.train.filter((p) => held.has(p.id))).toEqual([]);
    expect(before.heldOut.every((p) => held.has(p.id))).toBe(true);
  });

  it("keeps copies of one photograph on one side, and a picture on the side it had", async () => {
    // Three copies of each of 100 photographs, told by the start of another picture's random id.
    const base = pictures(300);
    const some = base.map((p, i) => ({ ...p, phash: base[i % 100]!.id.slice(0, 16) }));
    const { train, heldOut, photoOf } = await split(some);
    expect(train.length + heldOut.length).toBe(300);
    expect(heldOut.length).toBeGreaterThan(0);
    const inTrain = new Set(train.map((p) => photoOf.get(p.id)));
    expect(heldOut.some((p) => inTrain.has(photoOf.get(p.id)))).toBe(false);
    const fewer = await split(some.slice(0, 200));
    const heldNow = new Set(heldOut.map((p) => p.id));
    for (const p of fewer.heldOut) expect(heldNow.has(p.id)).toBe(true);
    for (const p of fewer.train) expect(heldNow.has(p.id)).toBe(false);
  });

  it("learns to tell the two apart on pictures it has not seen, and pauses on the way", async () => {
    const { train, heldOut, photoOf } = await split(pictures(900));
    let pauses = 0;
    const c = await trainClassifier(train, photoOf, async () => void pauses++);
    if ("refused" in c) throw new Error(c.refused);
    const r = judge(c, heldOut);
    expect(pauses).toBeGreaterThan(1000);
    expect(r.caught / r.people).toBeGreaterThan(0.8);
    expect(r.wrong / r.others).toBeLessThan(0.05);
  });

  it("refuses to learn from too few", async () => {
    const { train, photoOf } = await split(pictures(100));
    expect(await trainClassifier(train, photoOf, async () => {})).toHaveProperty("refused");
  });

  it("the version the app comes with has weights that give a number", () => {
    const { classifier, heldOut } = seedVersion();
    expect(classifier.weights).toHaveLength(512);
    expect(Number.isFinite(scoreOf(classifier, new Float32Array(512).fill(0.04)))).toBe(true);
    expect(mayReplace(heldOut, null).ok).toBe(true);
  });
});

describe("what the filter is wrong about", () => {
  const said = (kind: ImageReading["kind"], more: Partial<MediaAsset> = {}) =>
    asset("a", { reading: reading(kind), ...more });
  it("goes by the answer, the analyst's before the reader's", () => {
    expect(mistakeOf(said("people"), false)).toBe("missed");
    expect(mistakeOf(said("people"), true)).toBeUndefined();
    expect(mistakeOf(said("wreckage"), true)).toBe("wrong");
    expect(mistakeOf(said("wreckage"), false)).toBeUndefined();
    const mark = (value: "system" | "hide" | "irrelevant") => ({ mark: { value, at: T2 } });
    expect(mistakeOf(said("people", mark("system")), true)).toBe("wrong");
    expect(mistakeOf(said("wreckage", mark("hide")), false)).toBe("missed");
    expect(mistakeOf(said("people", mark("irrelevant")), false)).toBe("missed");
  });
  it("wants people with a system left alone, and says nothing where nobody has said", () => {
    const both = asset("a", { reading: reading("people", "d1") });
    expect(mistakeOf(both, true)).toBe("wrong");
    expect(mistakeOf(both, false)).toBeUndefined();
    expect(mistakeOf(asset("a"), true)).toBeUndefined();
  });
});

describe("whether a new version may act", () => {
  const result = (caught: number, wrong: number): HeldOutResult => ({
    people: 100,
    caught,
    others: 400,
    wrong,
    hardware: 200,
    hardwareWrong: 0,
  });
  const rival = { result: result(80, 3), stopped: false };
  it("when it finds as many and gets no more wrong", () => {
    expect(mayReplace(result(80, 3), rival).ok).toBe(true);
    expect(mayReplace(result(85, 2), rival).ok).toBe(true);
    expect(mayReplace(result(79, 0), rival).ok).toBe(false);
  });
  it("with one mistake more only when it finds three more for it", () => {
    expect(mayReplace(result(82, 4), rival).ok).toBe(false);
    expect(mayReplace(result(83, 4), rival).ok).toBe(true);
    // Two mistakes more cost twice as much.
    const fewer = { result: result(80, 2), stopped: false };
    expect(mayReplace(result(85, 4), fewer).ok).toBe(false);
    expect(mayReplace(result(86, 4), fewer).ok).toBe(true);
    // The version refused on 2026-12-27.
    const v = (caught: number, wrong: number) => ({
      ...result(caught, wrong),
      people: 175,
      others: 546,
    });
    expect(mayReplace(v(144, 3), { result: v(140, 2), stopped: false }).ok).toBe(true);
  });
  it("never trades its way past one mistake in a hundred, however much it finds", () => {
    expect(mayReplace(result(100, 5), rival).ok).toBe(false);
    expect(mayReplace(result(100, 5), { ...rival, result: result(80, 4) }).ok).toBe(false);
  });
  it("must beat, not equal, a version stopped for its mistakes", () => {
    const stopped = { ...rival, stopped: true };
    expect(mayReplace(result(80, 3), stopped).ok).toBe(false);
    expect(mayReplace(result(80, 2), stopped).ok).toBe(true);
    expect(mayReplace(result(100, 4), stopped).ok).toBe(false);
  });
  it("never when it is bad on its own, or too few pictures say", () => {
    expect(mayReplace(result(90, 20), null).ok).toBe(false);
    expect(mayReplace(result(40, 0), null).ok).toBe(false);
    expect(mayReplace({ ...result(19, 0), people: 19 }, null).reason).toMatch(/too few/);
  });
});

describe("counting the acting version's mistakes", () => {
  const inSample = "5".padStart(64, "0");
  type Seen = Parameters<typeof fieldRecord>[0][number];
  const seen = (people: boolean, kind: ImageReading["kind"], more: Partial<Seen> = {}): Seen => ({
    id: inSample,
    screen: screen(people),
    reading: reading(kind),
    ...more,
  });
  it("counts what the reader said afterwards, with the analyst's thumb over it", () => {
    const r = fieldRecord(
      [
        seen(true, "people"),
        seen(true, "wreckage"),
        seen(true, "map"),
        seen(true, "people", { reading: reading("people", "d1") }),
        seen(true, "people", { mark: { value: "system", at: T2 } }),
        seen(false, "people"),
        seen(false, "system_photo"),
        // Read before the filter saw it, or by another version, or thumbed without a reading.
        seen(true, "wreckage", { reading: reading("wreckage", undefined, T0) }),
        { id: inSample, screen: screen(true, 2), reading: reading("wreckage") },
        { id: inSample, screen: screen(true), mark: { value: "system", at: T2 } },
        // Not of the sample: a thumb up had it read sooner than the ones the filter got right.
        seen(true, "wreckage", { id: "1".padStart(64, "0") }),
      ],
      1,
    );
    expect(r).toEqual({ flagged: 5, wrong: 4, hardwareWrong: 3, passed: 2, missed: 1 });
  });
  it("leaves out what came before the version was put to use", () => {
    expect(fieldRecord([seen(true, "wreckage")], 1, T2).flagged).toBe(0);
  });
  it("says too few to tell, then stops only what is proven over the budget", () => {
    const r = (flagged: number, wrong: number) =>
      standingOf({ flagged, wrong, hardwareWrong: 0, passed: 0, missed: 0 });
    expect(r(19, 19)).toBe("too few to tell");
    expect(r(20, 3)).toBe("not decided");
    expect(r(20, 6)).toBe("over budget");
    expect(r(60, 1)).toBe("within budget");
  });
});
