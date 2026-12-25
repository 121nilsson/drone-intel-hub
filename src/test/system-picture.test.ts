import { describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  MAX_PICTURE_CHOICES,
  picturesBySystem,
  pickPicture,
  systemPictures,
} from "@/entities/media/system-picture";
import type { DispatchMedia, ImageKind, MediaAsset } from "@/entities/media/types";

const post = (
  id: string,
  day: number,
  droneIds: string[],
  width = 800,
  media: Partial<DispatchMedia> = {},
): RawDispatch =>
  ({
    id,
    sourceName: "Outlet " + id,
    publishedAt: `2026-12-${String(day).padStart(2, "0")}T10:00:00.000Z`,
    createdAt: "2026-12-22T00:00:00.000Z",
    droneIds,
    media: [{ url: "", kind: "photo", asset: "img-" + id, width, height: width, ...media }],
  }) as unknown as RawDispatch;

const read = (id: string, kind: ImageKind, more: object = {}): [string, MediaAsset] => [
  "img-" + id,
  {
    id: "img-" + id,
    reading: { at: "", model: "m", promptVersion: "p", kind, graphic: false, text: "", ...more },
  } as unknown as MediaAsset,
];

const names = (posts: RawDispatch[], id = "a") =>
  picturesBySystem(posts)
    .get(id)
    ?.map((p) => p.media.asset);

describe("the pictures a system's card is chosen from", () => {
  it("are those of posts that name only that system, newest first", () => {
    const posts = [post("old", 1, ["a"]), post("new", 5, ["a"]), post("both", 9, ["a", "b"])];
    expect(names(posts)).toEqual(["img-new", "img-old"]);
    expect(names(posts, "b")).toBeUndefined();
  });

  it("are never icon-sized", () => {
    expect(names([post("tiny", 1, ["a"], 20)])).toBeUndefined();
  });

  it("hold one picture once, and stop at a fixed number", () => {
    const again = { ...post("x", 2, ["a"]), id: "y" };
    expect(names([post("x", 1, ["a"]), again])).toEqual(["img-x"]);
    const many = Array.from({ length: 20 }, (_, i) => post(`p${i}`, i + 1, ["a"]));
    expect(names(many)).toHaveLength(MAX_PICTURE_CHOICES);
    expect(names(many)![0]).toBe("img-p19");
  });

  it("count an entry's merged ids as the system, and no other", () => {
    const d = { id: "a", viewOf: ["a", "a-old"] };
    const posts = [post("m", 1, ["a-old"]), post("s", 2, ["a", "a-old"]), post("o", 3, ["a", "b"])];
    expect(systemPictures(posts, d).map((p) => p.media.asset)).toEqual(["img-s", "img-m"]);
  });
});

describe("the picture that stands for a system", () => {
  const ids = new Set(["a"]);
  const choices = picturesBySystem([
    post("1", 1, ["a"]),
    post("2", 2, ["a"]),
    post("3", 3, ["a"]),
  ]).get("a")!;
  const pick = (...known: [string, MediaAsset][]) =>
    pickPicture(choices, new Map(known), ids)?.media.asset;

  it("is the newest while nothing is known about any", () => {
    expect(pick()).toBe("img-3");
  });

  it("is never one read as people, unless the reader names this system in it", () => {
    expect(pick(read("3", "people"))).toBe("img-2");
    expect(pick(read("3", "people"), read("2", "people"), read("1", "people"))).toBeUndefined();
    const holding = { resembles: { droneId: "a", name: "A", why: "" } };
    expect(pick(read("3", "people", holding))).toBe("img-3");
  });

  it("is a photograph of a system before one nobody has read, and that before a screenshot", () => {
    expect(pick(read("1", "system_photo"))).toBe("img-1");
    expect(pick(read("3", "screenshot"))).toBe("img-2");
    expect(pick(read("3", "screenshot"), read("2", "people"), read("1", "people"))).toBe("img-3");
  });

  it("is a photo the reader names no other system in before one where it does", () => {
    const other = { resembles: { droneId: "b", name: "B", why: "" } };
    expect(pick(read("3", "system_photo", other), read("1", "system_photo"))).toBe("img-1");
    expect(pick(read("3", "system_photo", other))).toBe("img-3");
  });

  it("is the one the reader says shows this system before another photograph", () => {
    const own = { resembles: { droneId: "a", name: "A", why: "" } };
    expect(pick(read("3", "system_photo"), read("1", "system_photo", own))).toBe("img-1");
  });

  it("follows the analyst's thumb over the reader, and leaves out a removed picture", () => {
    const [id, a] = read("1", "people");
    const thumb = (verdict: "fits" | "not_this") => ({ a: { verdict, at: "2026-12-25" } });
    expect(pick([id, { ...a, verdicts: thumb("fits") }], read("3", "system_photo"))).toBe("img-1");
    const [top, photo] = read("3", "system_photo");
    expect(pick([top, { ...photo, verdicts: thumb("not_this") }])).toBe("img-2");
    expect(pick([top, { ...photo, removed: { at: "", by: "analyst" } }])).toBe("img-2");
  });
});

describe("a photo the system's own page sets aside", () => {
  const ids = new Set(["a"]);
  const hash = { phash: "f0e1d2c3b4a59687" };

  it("is not on the card when what is known is kept on another copy of it", () => {
    const [photo] = picturesBySystem([
      post("first", 1, ["a"], 400, hash),
      post("again", 2, ["a"], 800, hash),
    ]).get("a")!;
    expect(photo!.media.asset).toBe("img-again");
    const unread = ["img-again", { id: "img-again" } as MediaAsset] as const;
    const people = new Map([unread, read("first", "people")]);
    expect(pickPicture([photo!], people, ids)).toBeUndefined();
    const [id, a] = read("first", "system_photo", { graphic: true });
    const judged = { ...a, verdicts: { a: { verdict: "not_this" as const, at: "2026-12-25" } } };
    expect(pickPicture([photo!], new Map([unread, [id, judged]]), ids)).toBeUndefined();
    // A copy read as graphic keeps every copy blurred.
    const blurred = pickPicture([photo!], new Map([unread, [id, a]]), ids);
    expect(blurred?.known?.reading?.graphic).toBe(true);
  });

  it("is read from the copy that page shows, the largest, when two copies are read differently", () => {
    const [photo] = picturesBySystem([
      post("large", 1, ["a"], 800, hash),
      post("small", 2, ["a"], 400, hash),
    ]).get("a")!;
    expect(photo).toMatchObject({ media: { asset: "img-large" }, sourceName: "Outlet small" });
    const known = new Map([read("large", "people"), read("small", "system_photo")]);
    expect(pickPicture([photo!], known, ids)).toBeUndefined();
  });

  it("is judged with its crops, also one only a post about several systems carried", () => {
    const [photo] = picturesBySystem([post("own", 2, ["a"]), post("crop", 1, ["a", "b"], 400)]).get(
      "a",
    )!;
    const own = (more: object = {}) =>
      ["img-own", { id: "img-own", copies: ["img-crop"], ...more } as MediaAsset] as const;
    const b = { resembles: { droneId: "b", name: "B", why: "" } };
    expect(pickPicture([photo!], new Map([own(), read("crop", "people")]), ids)).toBeUndefined();
    const says = own({ reading: read("own", "system_photo", b)[1].reading });
    expect(pickPicture([photo!], new Map([says]), ids)).toBeUndefined();
    // Two days' maps on one base match like crops and are two pictures.
    const maps = new Map([own(), read("crop", "map")]);
    expect(pickPicture([photo!], maps, ids)?.known?.reading).toBeUndefined();
  });

  it("is not on the card when another post with it names the system the reader sees", () => {
    const same = { asset: "img-x" };
    const posts = [post("x", 2, ["a"], 800, same), post("y", 1, ["a", "b"], 800, same)];
    const known = new Map([
      read("x", "system_photo", { resembles: { droneId: "b", name: "B", why: "" } }),
    ]);
    expect(pickPicture(picturesBySystem(posts).get("a")!, known, ids)).toBeUndefined();
    expect(pickPicture(picturesBySystem(posts.slice(0, 1)).get("a")!, known, ids)).toBeDefined();
  });
});
