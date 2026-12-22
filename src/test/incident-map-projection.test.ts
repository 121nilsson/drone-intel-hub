import { describe, expect, it } from "vitest";
import { projectRing, readGeometry } from "@/shared/ui/map/geometry";
import { kindCounts, markName, marksOf, openingBox, UKRAINE_BOX } from "@/shared/ui/map/marks";
import { areasOf, layOut } from "@/shared/ui/map/layout";
import {
  MAX_K,
  WORLD,
  boxAround,
  clampView,
  fitView,
  inView,
  kmToWorld,
  minK,
  panBy,
  project,
  toScreen,
  unproject,
  zoomAt,
} from "@/shared/ui/map/projection";
import { incident, place } from "./incident-ui-fixtures";

const SIZE = { w: 700, h: 500 };

describe("the map's projection", () => {
  it("puts the equator and the prime meridian in the middle and reads back what it projected", () => {
    expect(project(0, 0)[0]).toBeCloseTo(WORLD / 2);
    expect(project(0, 0)[1]).toBeCloseTo(WORLD / 2);
    const { lon, lat } = unproject(project(36.23, 49.99));
    expect(lon).toBeCloseTo(36.23, 6);
    expect(lat).toBeCloseTo(49.99, 6);
  });

  it("keeps the poles inside the square world", () => {
    expect(project(180, 90)).toEqual([WORLD, expect.closeTo(0, 2)]);
    expect(project(-180, -90)[1]).toBeCloseTo(WORLD, 2);
  });

  it("stretches a distance with the latitude, so 20 km is 20 km where it is drawn", () => {
    expect(kmToWorld(40_075, 0)).toBeCloseTo(WORLD);
    expect(kmToWorld(20, 60)).toBeCloseTo(2 * kmToWorld(20, 0));
    // One degree of latitude is about 111 km.
    const [, y0] = project(36, 49.5);
    const [, y1] = project(36, 50.5);
    expect(y0 - y1).toBeCloseTo(kmToWorld(111.3, 50), 1);
  });

  it("fits a box inside the frame, and does not zoom to a street for one town", () => {
    const box = boxAround(36.23, 49.99, 100);
    const v = fitView(box, SIZE);
    for (const p of [
      [box[0], box[1]],
      [box[2], box[3]],
    ] as const)
      expect(inView(v, p, SIZE)).toBe(true);
    expect(fitView(boxAround(36.23, 49.99, 0), SIZE).k).toBe(40);
  });

  it("zooms around the pointer and stays within its limits", () => {
    const v = fitView(UKRAINE_BOX, SIZE);
    const at = [200, 150] as const;
    const world = [(at[0] - v.x) / v.k, (at[1] - v.y) / v.k] as const;
    const closer = zoomAt(v, at, 2, SIZE);
    expect(toScreen(closer, world)[0]).toBeCloseTo(at[0]);
    expect(toScreen(closer, world)[1]).toBeCloseTo(at[1]);
    expect(zoomAt(v, at, 1e6, SIZE).k).toBe(MAX_K);
    expect(zoomAt(v, at, 1e-6, SIZE).k).toBe(minK(SIZE));
  });

  it("never shows past the edge of the world", () => {
    const v = panBy(clampView({ k: 1, x: 0, y: 0 }, SIZE), 5_000, 5_000, SIZE);
    expect([v.x, v.y]).toEqual([0, 0]);
    const w = panBy(v, -50_000, -50_000, SIZE);
    expect([w.x, w.y]).toEqual([SIZE.w - WORLD, SIZE.h - WORLD]);
  });
});

describe("the outlines", () => {
  it("closes a ring and finds its middle", () => {
    const ring = projectRing([0, 0, 10, 0, 10, 10, 0, 10]);
    expect(ring.d).toMatch(/^M500 500L.*Z$/);
    expect(ring.middle[0]).toBeCloseTo(project(5, 0)[0], 3);
  });

  it("reads the file the build script writes, and leaves out what has no name", async () => {
    const raw = (await import("@/shared/ui/map/geometry.json")).default;
    const g = readGeometry(raw as never);
    expect(g.regions.get("UA.07")?.name).toBe("Kharkiv");
    expect(g.disputed).toMatch(/^M/);
    expect([...g.regions.keys()]).not.toContain("RU.");
  });
});

describe("marks", () => {
  const kharkivRegion = place({ id: "r:UA.07", name: "Kharkiv", precision: "region" });
  const outline = () => [0, 0, 1, 1] as const;

  it("draws one place once, with how many incidents it has", () => {
    const at = place({ id: "1", name: "Kherson", precision: "town" });
    const marks = marksOf([
      incident({ id: "a", place: at }),
      incident({ id: "b", place: at }),
      incident({ id: "c", place: place({ id: "2", name: "Sumy" }) }),
      incident({ id: "d", unplaced: "no_place" }),
    ]);
    expect(marks.map((m) => [m.id, m.incidents.length])).toEqual([
      ["1", 2],
      ["2", 1],
    ]);
  });

  it("is as vague as the vaguest report of the place", () => {
    const [m] = marksOf([
      incident({ id: "a", place: place({ id: "1", precision: "town" }) }),
      incident({ id: "b", place: place({ id: "1", precision: "near" }) }),
    ]);
    expect(m!.form).toBe("near");
  });

  it("gives each precision its own form, and an area is never a dot", () => {
    const form = (p: Parameters<typeof place>[0], box = false) =>
      marksOf([incident({ place: place(p) })], box ? outline : undefined)[0]!.form;
    expect(form({ precision: "facility" })).toBe("point");
    expect(form({ precision: "town" })).toBe("point");
    expect(form({ precision: "near" })).toBe("near");
    expect(form({ precision: "district" })).toBe("circle");
    expect(form({ precision: "region", region: "UA.07" }, true)).toBe("outline");
    // A region the file has no outline for, and a sea.
    expect(form({ precision: "region", region: "IR.11" })).toBe("circle");
    expect(form({ precision: "region", radiusKm: 260 })).toBe("circle");
    // A town in a region with an outline stays a dot.
    expect(form({ precision: "town", region: "UA.07" }, true)).toBe("point");
  });

  it("draws an area at its own size", () => {
    const radius = (p: Parameters<typeof place>[0]) =>
      marksOf([incident({ place: place({ lat: 0, ...p }) })])[0]!.radius;
    expect(radius({ precision: "near" })).toBeCloseTo(kmToWorld(20, 0));
    expect(radius({ precision: "district" })).toBeCloseTo(kmToWorld(30, 0));
    expect(radius({ precision: "region" })).toBeCloseTo(kmToWorld(80, 0));
    expect(radius({ precision: "region", radiusKm: 260 })).toBeCloseTo(kmToWorld(260, 0));
  });

  it("calls a place with several kinds mixed instead of picking one", () => {
    const at = place({ id: "1", name: "Kyiv" });
    const [m] = marksOf([
      incident({ id: "a", kind: "strike", place: at }),
      incident({ id: "b", kind: "shootdown", place: at }),
      incident({ id: "c", kind: "strike", place: at }),
    ]);
    expect(m!.kind).toBe("mixed");
    expect(kindCounts(m!.incidents)).toBe("Strike 2, Shot down 1");
    expect(markName(m!)).toBe("Kyiv. 3 events: Strike 2, Shot down 1.");
  });

  it("names an area as an area and a sector as near", () => {
    const [area] = marksOf([incident({ place: kharkivRegion })], outline);
    expect(markName(area!)).toBe("Kharkiv region. Strike. Only the area is stated.");
    const [near] = marksOf([incident({ place: place({ name: "Robotyne", precision: "near" }) })]);
    expect(markName(near!)).toBe("near Robotyne. Strike. The exact spot is not stated.");
  });
});

describe("the opening view", () => {
  const at = (id: string, lat: number, lon: number) =>
    incident({ id, place: place({ id, lat, lon }) });
  const ukraine = Array.from({ length: 20 }, (_, i) => at(`u${i}`, 47 + (i % 5), 31 + (i % 7)));

  it("is Ukraine when there is nothing to show", () => {
    expect(openingBox([])).toEqual(UKRAINE_BOX);
  });

  it("is not stretched to another continent by one incident", () => {
    const box = openingBox(marksOf([...ukraine, at("china", 22.3, 113.6)]));
    expect(box[2]).toBeLessThan(project(45, 0)[0]);
  });

  it("holds all of them when they lie together", () => {
    const marks = marksOf(ukraine);
    const box = openingBox(marks);
    for (const m of marks) {
      expect(m.at[0]).toBeGreaterThanOrEqual(box[0]);
      expect(m.at[0]).toBeLessThanOrEqual(box[2]);
    }
  });
});

describe("areas that lie in each other", () => {
  it("are drawn largest first, whatever number of events they have", () => {
    const district = place({ id: "district", precision: "district", lat: 48, lon: 37 });
    const region = place({ id: "region", precision: "region", lat: 48, lon: 37 });
    const sea = place({ id: "sea", precision: "region", radiusKm: 260, lat: 48, lon: 37 });
    const marks = marksOf([
      incident({ id: "a", place: district }),
      incident({ id: "b", place: district }),
      incident({ id: "c", place: region }),
      incident({ id: "d", place: sea }),
      incident({ id: "e", place: place({ id: "town" }) }),
    ]);
    expect(marks[0]!.id).toBe("district");
    expect(areasOf(layOut(marks, 10).placed).map((p) => p.mark.id)).toEqual([
      "sea",
      "region",
      "district",
    ]);
  });
});

describe("the count on an area", () => {
  it("makes way for a town's dot, and is left out where there is no room", () => {
    const area = place({ id: "r", precision: "region", radiusKm: 50, lat: 48, lon: 37 });
    const dot = place({ id: "t", lat: 48, lon: 37 });
    const { placed } = layOut(
      marksOf([incident({ id: "a", place: area }), incident({ id: "b", place: dot })]),
      10,
    );
    const p = placed.find((x) => x.mark.id === "r")!;
    expect(p.tag).toBeDefined();
    expect([p.tag!.x, p.tag!.y]).not.toEqual([p.x, p.y]);
    const crowd = Array.from({ length: 6 }, (_, i) =>
      incident({ id: `c${i}`, place: { ...area, id: `r${i}` } }),
    );
    const tags = layOut(marksOf(crowd), 10).placed.filter((x) => x.tag);
    expect(tags).toHaveLength(5);
  });
});
