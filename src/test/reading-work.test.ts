import { describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { MAX_RESEMBLANCE_CANDIDATES } from "@/entities/media/image-reading";
import { imagesToRead, resemblanceCandidates } from "@/entities/media/reading-work";
import type { DispatchMedia, MediaAsset } from "@/entities/media/types";
import type { Drone } from "@/entities/drone/types";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const days = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
const A = (c: string) => c.repeat(64);

const img = (asset: string, over: Partial<DispatchMedia> = {}): DispatchMedia => ({
  url: `https://x/${asset.slice(0, 4)}`,
  kind: "photo",
  asset,
  width: 800,
  height: 600,
  ...over,
});
const post = (id: string, over: Partial<RawDispatch> = {}, ...media: DispatchMedia[]) =>
  ({
    id,
    sourceId: "s",
    sourceName: "S",
    externalId: id,
    url: `https://x/${id}`,
    text: "some text",
    createdAt: days(1),
    status: "processed",
    media,
    ...over,
  }) as RawDispatch;
const records = (over: Record<string, Partial<MediaAsset>> = {}) =>
  new Map(
    ["a", "b", "c", "d", "e"].map((c) => [A(c), { ...over[c] } as Pick<MediaAsset, "reading">]),
  );
const ids = (w: { asset: string }[]) => w.map((x) => x.asset[0]);

describe("imagesToRead", () => {
  it("reads processed posts first, then newest post first, each asset once", () => {
    const work = imagesToRead(
      [
        post("old-processed", { createdAt: days(5) }, img(A("a"))),
        post("new-led", { status: "pending", mediaLed: true, createdAt: days(0) }, img(A("b"))),
        post("new-processed", { createdAt: days(2) }, img(A("c")), img(A("a"))),
      ],
      records(),
      NOW,
    );
    expect(ids(work)).toEqual(["c", "a", "b"]);
    expect(work[1]!.dispatchId).toBe("new-processed");
  });

  it("skips read, removed and twice-failed assets and images that are not evidence", () => {
    const work = imagesToRead(
      [
        post(
          "p",
          {},
          img(A("a")),
          img(A("b")),
          img(A("c")),
          img(A("d")),
          img(A("e"), { width: 100 }),
        ),
      ],
      records({
        a: { reading: { text: "" } as never },
        b: { removed: { at: "x", by: "analyst" } },
        c: { readAttempts: 2 },
        d: { readAttempts: 1 },
      }),
      NOW,
    );
    expect(ids(work)).toEqual(["d"]);
  });

  it("takes media-led pending and unexpired irrelevant posts, not other posts", () => {
    const led = { mediaLed: true as const };
    const work = imagesToRead(
      [
        post("irr", { ...led, status: "irrelevant", processedAt: days(3) }, img(A("a"))),
        post("expired", { ...led, status: "irrelevant", processedAt: days(20) }, img(A("b"))),
        post("plain-pending", { status: "pending" }, img(A("c"))),
        post("failed", { ...led, status: "failed" }, img(A("d"))),
        post("dup", { ...led, status: "duplicate" }, img(A("e"))),
      ],
      records(),
      NOW,
    );
    expect(ids(work)).toEqual(["a"]);
  });

  it("an asset with no record is left alone", () => {
    expect(imagesToRead([post("p", {}, img(A("z")))], records(), NOW)).toEqual([]);
  });
});

const drone = (id: string, name: string, claims: number, over: Partial<Drone> = {}) =>
  ({
    id,
    name,
    aliases: [],
    domain: "Air",
    origin: "UA",
    specs: [{ key: "k", label: "K", discoveredBy: "ai", claims: new Array(claims).fill({}) }],
    ...over,
  }) as unknown as Drone;

describe("resemblanceCandidates", () => {
  it("lists entries the post names first, then those with the most figures", () => {
    const list = resemblanceCandidates(
      [
        drone("1", "Alpha", 9),
        drone("2", "Bravo", 5),
        drone("3", "Lancet", 1, { aliases: ["Ланцет"] }),
        drone("4", "Merged", 99, { mergedInto: "1" }),
      ],
      "Pictures of a lancet over the field",
    );
    expect(list.map((c) => c.id)).toEqual(["3", "1", "2"]);
    expect(list[0]!.note).toContain("UA");
  });

  it("is bounded", () => {
    const many = Array.from({ length: 40 }, (_, i) => drone(`d${i}`, `Name${i}`, i));
    expect(resemblanceCandidates(many, "")).toHaveLength(MAX_RESEMBLANCE_CANDIDATES);
  });
});
