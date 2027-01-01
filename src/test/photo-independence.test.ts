import { describe, expect, it } from "vitest";
import { aliasGate, aliasSupport, type SupportPost } from "@/entities/drone/alias-support";
import {
  corroborated,
  outletsOf,
  queueStandings,
  type QueuedCandidate,
} from "@/entities/drone/queue-standing";
import {
  clusterObservations,
  explainVoiceGroups,
  groupVoices,
  independentVoices,
  type Voice,
} from "@/entities/drone/verification-sources";
import type { Candidate, Drone, Extraction, SpecClaim } from "@/entities/drone/types";
import { outletKey } from "@/entities/source/outlet-record";
import { lineageOf } from "@/shared/infra/ingest/pipeline-internal";
import { dispatchPhotosResolver, stampPhotos } from "@/shared/infra/verification/backfill";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { DispatchMedia } from "@/entities/media/types";

const PHOTO = "a5a5a5a5a5a5a5a5";
const SAME_PHOTO = "a5a5a5a5a5a5a5a4"; // one bit off: a recompression of it
const OTHER = "3c3c3c3c3c3c3c3c";
const FLAT = "0000000000000000";
const DAY = 86_400_000;
const T0 = Date.parse("2026-12-01T12:00:00Z");
const at = (days: number) => new Date(T0 + days * DAY).toISOString();

const voice = (outlet: string, over: Partial<Voice> = {}): Voice => ({
  outlet,
  contentHash: undefined,
  ...over,
});

describe("one photo, one witness", () => {
  it("joins two outlets with different text that carry one photo within a week", () => {
    const voices = [
      voice("alpha", { photos: [PHOTO], publishedAt: at(0) }),
      voice("beta", { photos: [SAME_PHOTO], publishedAt: at(3) }),
    ];
    expect(groupVoices(voices)).toEqual([[0, 1]]);
    expect(explainVoiceGroups(voices)[0]!.why).toEqual(["same photo"]);
  });

  it("keeps them apart forty days later: a file photo is not one report", () => {
    const voices = [
      voice("alpha", { photos: [PHOTO], publishedAt: at(0) }),
      voice("beta", { photos: [PHOTO], publishedAt: at(40) }),
    ];
    expect(groupVoices(voices)).toHaveLength(2);
  });

  it("never joins on a flat hash, nor a different photo", () => {
    const flat = [
      voice("alpha", { photos: [FLAT], publishedAt: at(0) }),
      voice("beta", { photos: [FLAT], publishedAt: at(1) }),
    ];
    expect(groupVoices(flat)).toHaveLength(2);
    const different = [
      voice("alpha", { photos: [PHOTO], publishedAt: at(0) }),
      voice("beta", { photos: [OTHER], publishedAt: at(1) }),
    ];
    expect(groupVoices(different)).toHaveLength(2);
  });

  it("never joins a voice without a date", () => {
    const voices = [
      voice("alpha", { photos: [PHOTO], publishedAt: at(0) }),
      voice("beta", { photos: [PHOTO] }),
      voice("gamma", { photos: [PHOTO], publishedAt: "not a date" }),
    ];
    expect(groupVoices(voices)).toHaveLength(3);
  });

  it("is transitive with the other reasons", () => {
    const hash = "1".repeat(16);
    const voices = [
      voice("alpha", { photos: [PHOTO], publishedAt: at(0) }),
      voice("beta", { photos: [PHOTO], publishedAt: at(1), contentHash: hash }),
      voice("gamma", { contentHash: hash }),
    ];
    expect(groupVoices(voices)).toEqual([[0, 1, 2]]);
  });

  it("lowers what an identity gate counts as witnesses, and never raises it", () => {
    const apart = [
      voice("alpha", { photos: [PHOTO], publishedAt: at(0) }),
      voice("beta", { photos: [PHOTO], publishedAt: at(2) }),
      voice("gamma"),
    ];
    expect(independentVoices(apart, undefined, "witness")).toBe(2);
    expect(independentVoices(apart, undefined, "blocker")).toBe(2);
    const noPhotos = apart.map(({ photos: _p, publishedAt: _t, ...v }) => v);
    expect(independentVoices(noPhotos, undefined, "witness")).toBe(3);
  });

  it("reads the photos and the date from a claim", () => {
    const claim = (source: string, days: number): SpecClaim =>
      ({
        value: "120",
        source,
        publishedAt: at(days),
        lineage: { photos: [PHOTO] },
      }) as unknown as SpecClaim;
    expect(clusterObservations([claim("Alpha", 0), claim("Beta", 2)])).toHaveLength(1);
    expect(clusterObservations([claim("Alpha", 0), claim("Beta", 40)])).toHaveLength(2);
  });
});

describe("an identity gate and a shared photo", () => {
  const drone = (id: string, name: string): Drone =>
    ({
      id,
      name,
      aliases: [],
      specs: [],
      rf: [],
      components: [],
      operators: [],
    }) as unknown as Drone;
  const shahed = drone("shahed-136", "Shahed-136");
  const own = ["Shahed-136"];
  const post = (id: string, outlet: string, text: string, over: Partial<SupportPost> = {}) => ({
    id,
    outlet,
    text,
    ...over,
  });
  const tie1 = "Geran-2 (Shahed-136) struck Kyiv overnight.";
  const tie2 = "Iran's Shahed-136, also known as Geran-2, was used again.";

  it("passes with two photos, or none, and fails when both posts carry one photo that week", () => {
    const claim = { alias: "Geran-2" };
    const run = (a: Partial<SupportPost>, b: Partial<SupportPost>) =>
      aliasGate(
        claim,
        shahed,
        aliasSupport(
          "Geran-2",
          own,
          [],
          [post("p1", "Militarnyi", tie1, a), post("p2", "TWZ", tie2, b)],
        ),
      );
    expect(run({}, {}).pass).toBe(true);
    expect(
      run({ photos: [PHOTO], publishedAt: at(0) }, { photos: [OTHER], publishedAt: at(1) }).pass,
    ).toBe(true);
    expect(
      run({ photos: [PHOTO], publishedAt: at(0) }, { photos: [SAME_PHOTO], publishedAt: at(2) })
        .pass,
    ).toBe(false);
    expect(
      run({ photos: [PHOTO], publishedAt: at(0) }, { photos: [PHOTO], publishedAt: at(60) }).pass,
    ).toBe(true);
  });

  it("does not let a photo shared with a post that ties nothing make a failing gate pass", () => {
    const claim = { alias: "Geran-2" };
    const support = aliasSupport(
      "Geran-2",
      own,
      [],
      [
        post("p1", "Militarnyi", tie1, { photos: [PHOTO], publishedAt: at(0) }),
        post("p2", "TWZ", "Geran-2 was seen again.", { photos: [PHOTO], publishedAt: at(1) }),
      ],
    );
    expect(support.equivalenceSources).toBe(1);
    expect(aliasGate(claim, shahed, support).pass).toBe(false);
  });

  it("does not let a photo shared by two rival posts clear the block", () => {
    const lancet = drone("lancet-3", "Lancet-3");
    const rival = (id: string, outlet: string) =>
      post(id, outlet, "Geran-2 (Lancet-3) was hit.", { photos: [PHOTO], publishedAt: at(0) });
    const support = aliasSupport(
      "Geran-2",
      own,
      [lancet],
      [
        post("p1", "Militarnyi", tie1),
        post("p2", "TWZ", tie2),
        rival("p3", "Rybar"),
        rival("p4", "Other"),
      ],
    );
    expect(support.rivalSources).toBe(1);
    expect(aliasGate({ alias: "Geran-2" }, shahed, support).pass).toBe(false);
  });
});

describe("a new name in the queue", () => {
  const extraction = (): Extraction =>
    ({
      aliases: [],
      operators: [],
      specs: [],
      rfBands: [],
      confidence: 0.9,
      rationale: "",
      name: "Vampire",
      metadata: { schemaVersion: 2, engine: "combined", analyzedAt: "" },
    }) as unknown as Extraction;
  const cand = (id: string, outlet: string, dispatchId: string): Candidate => ({
    id,
    raw: "report",
    source: `${outlet} · https://example.com/${id}`,
    createdAt: at(0),
    tier: 2,
    extraction: extraction(),
    status: "pending",
    dispatchId,
  });
  const pair = [cand("c1", "Alpha News", "d1"), cand("c2", "Beta Wire", "d2")];
  const lookup =
    (photos: Record<string, string>, days: Record<string, number> = { d1: 0, d2: 2 }) =>
    (c: QueuedCandidate) => ({
      photos: [photos[c.dispatchId!]!],
      publishedAt: at(days[c.dispatchId!]!),
    });

  it("is not corroborated by two outlets that repost one photo", () => {
    const photosOf = lookup({ d1: PHOTO, d2: SAME_PHOTO });
    expect(corroborated(pair, undefined, photosOf)).toBe(false);
    expect(outletsOf(pair, photosOf).size).toBe(1);
  });

  it("is corroborated with different photos, far-apart dates, or no lookup", () => {
    expect(corroborated(pair, undefined, lookup({ d1: PHOTO, d2: OTHER }))).toBe(true);
    expect(corroborated(pair, undefined, lookup({ d1: PHOTO, d2: PHOTO }, { d1: 0, d2: 60 }))).toBe(
      true,
    );
    expect(corroborated(pair)).toBe(true);
  });

  it("keeps the stronger outlet's weight", () => {
    const photosOf = lookup({ d1: PHOTO, d2: PHOTO });
    const weights = new Map([
      [outletKey(pair[0]!.source), 0.5],
      [outletKey(pair[1]!.source), 1.5],
    ]);
    const kept = outletsOf(pair, photosOf, weights);
    expect([...kept]).toHaveLength(1);
    expect(weights.get([...kept][0]!)).toBe(1.5);
  });

  it("shows it as waiting for a second outlet when the page's post states carry one photo", () => {
    const state = (id: string) => ({
      hasText: true,
      handedBack: false,
      queued: false,
      photos: [PHOTO],
      publishedAt: at(id === "d1" ? 0 : 1),
    });
    const standings = queueStandings({
      candidates: pair,
      drones: [],
      now: T0 + DAY,
      posts: state,
    });
    expect(standings.get("c1")?.standing).toBe("awaiting_second_outlet");
    const without = queueStandings({ candidates: pair, drones: [], now: T0 + DAY });
    expect(without.get("c1")?.standing).toBe("ready");
  });
});

describe("lineage photos", () => {
  const media = (phash: string | undefined, over: Partial<DispatchMedia> = {}): DispatchMedia =>
    ({
      url: "https://example.com/a.jpg",
      kind: "image",
      asset: "a".repeat(64),
      width: 800,
      height: 600,
      ...(phash ? { phash } : {}),
      ...over,
    }) as DispatchMedia;
  const extraction = {} as Extraction;

  it("carries a post's evidence hashes onto the claim, capped, and omits the key when none", () => {
    expect(lineageOf(extraction, { photos: [PHOTO] }).photos).toEqual([PHOTO]);
    const many = Array.from(
      { length: 12 },
      (_, i) => `a5a5a5a5a5a5a5${i.toString(16).padStart(2, "0")}`,
    );
    expect(lineageOf(extraction, { photos: many }).photos).toHaveLength(8);
    expect("photos" in lineageOf(extraction, { photos: [] })).toBe(false);
    expect("photos" in lineageOf(extraction, {})).toBe(false);
  });

  it("stamps a claim written before its photos were fetched, and only from evidence images", () => {
    const withPhoto = { id: "d1", media: [media(PHOTO), media(OTHER, { width: 10 })] };
    const without = { id: "d2", media: [media(undefined)] };
    const photosFor = dispatchPhotosResolver([withPhoto, without] as unknown as RawDispatch[]);
    const claim = (sourceId: string) => ({ value: "1", source: "x", sourceId }) as SpecClaim;
    const drone = {
      specs: [{ key: "range", claims: [claim("d1"), claim("d2")] }],
    } as unknown as Drone;
    const stamped = stampPhotos(drone, photosFor);
    expect(stamped.specs[0]!.claims[0]!.lineage?.photos).toEqual([PHOTO]);
    expect(stamped.specs[0]!.claims[1]!.lineage).toBeUndefined();
    expect(stampPhotos(stamped, photosFor)).toBe(stamped);
  });
});
