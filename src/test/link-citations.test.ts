import { describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { combineExtractions } from "@/entities/drone/extraction-gates";
import { catalogueView } from "@/entities/drone/identity-group";
import {
  addCitation,
  MAX_CITATIONS,
  passageNamingBoth,
  relationCitationsOf,
} from "@/entities/drone/link-citations";
import { withoutRelationsTo } from "@/entities/drone/system-hierarchy";
import type { Candidate, Drone, Extraction, LinkCitation } from "@/entities/drone/types";
import type { AIProviderSettings, IntelExtractor } from "@/shared/contracts/ai";
import extractionPrompt from "@/shared/contracts/extraction-prompt.json";
import { AIExtractionSchema } from "@/shared/contracts/extraction.schema";
import type { DroneRepository } from "@/shared/contracts/repository";
import type { ChatInput } from "@/shared/infra/ai-proxy.server";
import { promote, runTwoTier, type PipelineDeps } from "@/shared/infra/ingest/pipeline";
import { mergeInto } from "@/shared/infra/ingest/pipeline-actions";
import { stageReanalysis } from "@/shared/infra/ingest/retraction";
import { undoMerges } from "@/shared/infra/ingest/undo-merge";
import { OpenAICompatibleExtractor } from "@/shared/infra/openai-compatible-ai";

const AT = "2026-12-29T00:00:00.000Z";
const MAKER = "The Zorka-9 is built by Antares Works.";
const VARIANT = "The Zorka-9 is a jet-powered variant of the Zorka-7.";
const BOTH = "The Zorka-9 was seen beside a Bober-3.";
const TEXT = `${MAKER} ${VARIANT} ${BOTH}`;
const REASON = "The report names the maker.";

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "UA",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: AT,
  updatedAt: AT,
  ...over,
});

const catalogue = (zorka: Partial<Drone> = {}) => [
  drone("zorka-9", "Zorka-9", zorka),
  drone("zorka-7", "Zorka-7"),
  drone("bober-3", "Bober-3"),
];

function repo(seed: Drone[]): DroneRepository {
  const items = new Map(seed.map((d) => [d.id, d]));
  return {
    list: () => [...items.values()],
    get: (id) => items.get(id),
    upsert: (d) => void items.set(d.id, d),
    remove: (id) => void items.delete(id),
    search: () => [...items.values()],
  };
}

const reading = (over: Partial<Extraction> = {}): Extraction => ({
  name: "Zorka-9",
  matchId: "zorka-9",
  aliases: [],
  operators: [],
  specs: [],
  rfBands: [],
  systems: [{ name: "Zorka-9", matchId: "zorka-9" }],
  confidence: 0.95,
  rationale: REASON,
  metadata: { schemaVersion: 2, engine: "ai", analyzedAt: AT },
  ...over,
});

const reader = (e: Extraction): IntelExtractor => ({
  tier: 1,
  label: "ai",
  extract: async () => structuredClone(e),
});

function deps(drones: DroneRepository, e: Extraction): PipelineDeps {
  const candidates: Candidate[] = [];
  return {
    drones,
    candidates: {
      list: () => candidates,
      add: (c) => void candidates.push(c),
      update: (id, patch) => {
        const c = candidates.find((x) => x.id === id);
        if (c) Object.assign(c, patch);
      },
      remove: () => {},
    },
    tier1: reader(e),
    tier2: reader(e),
    escalationThreshold: 0.6,
    autoMergeThreshold: 0.85,
  };
}

const source = (post: string) => `Feed · https://example.com/${post}`;

/** Read `text` as post `post` into the catalogue. */
async function read(drones: DroneRepository, e: Partial<Extraction>, post = "p1", text = TEXT) {
  await runTwoTier(text, source(post), deps(drones, reading(e)), { dispatchId: post });
  return drones.get("zorka-9")!;
}

const maker = (d: Drone, name = "Antares Works") =>
  d.organizationLinks?.find((l) => l.name === name);
const QUOTED = { manufacturer: "Antares Works", manufacturerEvidence: MAKER };
const VARIANT_OF = (variantOfEvidence?: string): Partial<Extraction> => ({
  systems: [
    {
      name: "Zorka-9",
      matchId: "zorka-9",
      variantOf: "zorka-7",
      ...(variantOfEvidence ? { variantOfEvidence } : {}),
    },
  ],
});

describe("the post behind a maker", () => {
  it("is stored with its words when they stand in the post", async () => {
    const link = maker(await read(repo(catalogue()), QUOTED))!;
    expect(link.citations).toEqual([
      { sourceId: "p1", source: source("p1"), quote: MAKER, at: expect.any(String) },
    ]);
    // The old field held a model's reason; nothing writes it any more.
    expect(link.evidence).toBeUndefined();
  });

  it("is stored with the reason, marked as one, when the words are not in the post", async () => {
    const e = { ...QUOTED, manufacturerEvidence: "Antares Works makes the Zorka-9." };
    const [cited] = maker(await read(repo(catalogue()), e))!.citations!;
    expect(cited).toMatchObject({ sourceId: "p1", reasoning: REASON });
    expect(cited).not.toHaveProperty("quote");
  });

  it("does not take words read in an image for the post's own", async () => {
    const drones = repo(catalogue());
    const own = "New Zorka-9 photo.";
    await runTwoTier(`${own}\n${MAKER}`, source("p1"), deps(drones, reading(QUOTED)), {
      dispatchId: "p1",
      ownText: own,
      imageText: MAKER,
    });
    const [cited] = maker(drones.get("zorka-9")!)!.citations!;
    expect(cited).toHaveProperty("reasoning");
    expect(cited).not.toHaveProperty("quote");
  });

  it("is found when the model gave the words in its other listing of the system", async () => {
    const e = {
      manufacturer: "Antares Works",
      systemExtractions: [
        { name: "Zorka-9", matchId: "zorka-9", ...QUOTED, specs: [], rfBands: [], confidence: 0.9 },
      ],
    };
    expect(maker(await read(repo(catalogue()), e))!.citations![0]!.quote).toBe(MAKER);
  });

  it("joins other posts on the link and leaves an older reason where it is", async () => {
    const old = {
      organizationId: "antares-works",
      name: "Antares Works",
      role: "manufacturer" as const,
      evidence: "An old reason.",
    };
    const drones = repo(catalogue({ organizationLinks: [old] }));
    await read(drones, QUOTED);
    const link = maker(await read(drones, { manufacturer: "Antares Works" }, "p2"))!;
    expect(link.evidence).toBe("An old reason.");
    expect(link.citations!.map((c) => [c.sourceId, c.quote, c.reasoning])).toEqual([
      ["p1", MAKER, undefined],
      ["p2", undefined, REASON],
    ]);
  });

  it("is stored for a new entry too, and nothing is stored without a post", () => {
    const candidate = (dispatchId?: string, over: Partial<Extraction> = {}): Candidate => ({
      id: "c1",
      raw: TEXT,
      source: source("p1"),
      ...(dispatchId ? { dispatchId } : {}),
      createdAt: AT,
      tier: 1,
      status: "pending",
      extraction: reading({
        ...QUOTED,
        name: "Zorka-11",
        systems: [{ name: "Zorka-11", variantOf: "zorka-7", variantOfEvidence: VARIANT }],
        ...over,
      }),
    });
    const file = (c: Candidate) => {
      const drones = repo(catalogue());
      return drones.get(promote(c, deps(drones, reading())).id)!;
    };
    const slice = {
      name: "Zorka-11",
      specs: [],
      rfBands: [],
      variantOf: "zorka-7",
      variantOfEvidence: VARIANT,
      confidence: 1,
    };
    for (const over of [{}, { systems: [{ name: "Zorka-11" }], systemExtractions: [slice] }]) {
      const cited = file(candidate("p1", over));
      expect(maker(cited)!.citations).toMatchObject([{ sourceId: "p1", quote: MAKER }]);
      expect(cited.variantOfId).toBe("zorka-7");
      expect(cited.relationCitations).toMatchObject([
        { targetSystemId: "zorka-7", kind: "variant_of", sourceId: "p1", quote: VARIANT },
      ]);
    }
    const bare = file(candidate());
    expect(maker(bare)).not.toHaveProperty("citations");
    expect(bare.variantOfId).toBe("zorka-7");
    expect(bare).not.toHaveProperty("relationCitations");
  });
});

describe("the post behind a relation", () => {
  const variant = (d: Drone, drones: DroneRepository) =>
    relationCitationsOf(d, drones.get("zorka-7")!, "variant_of");

  it("carries the words that state the variant, or the reason without them", async () => {
    for (const [quote, expected] of [
      [VARIANT, { quote: VARIANT }],
      ["Zorka-9, a version of Zorka-7", { reasoning: expect.stringContaining(REASON) }],
    ] as const) {
      const drones = repo(catalogue());
      const d = await read(drones, VARIANT_OF(quote));
      expect(d.variantOfId).toBe("zorka-7");
      expect(variant(d, drones)).toEqual([
        expect.objectContaining({ sourceId: "p1", ...expected }),
      ]);
      expect("quote" in variant(d, drones)[0]!).toBe("quote" in expected);
    }
  });

  it("is stored under the parent the link points at, also when that one is merged away", async () => {
    const drones = repo([
      ...catalogue({ variantOfId: "old" }),
      drone("old", "Zorka 7", { mergedInto: "zorka-7" }),
    ]);
    const d = await read(drones, VARIANT_OF(VARIANT));
    expect(d.relationCitations).toMatchObject([{ targetSystemId: "old", quote: VARIANT }]);
    const view = catalogueView(drones.list());
    const seen = (id: string) => view.find((x) => x.id === id)!;
    expect(relationCitationsOf(seen("zorka-9"), seen("zorka-7"), "variant_of")).toHaveLength(1);
  });

  /** The parent and its passage in the system's own slice, where the prompt asks for them. */
  const IN_SLICE = (name = "Zorka-9"): Partial<Extraction> => ({
    systems: [{ name }],
    systemExtractions: [
      {
        name,
        specs: [],
        rfBands: [],
        variantOf: "zorka-7",
        variantOfEvidence: VARIANT,
        confidence: 1,
      },
    ],
  });

  it.each([
    ["in the list of systems", VARIANT_OF(VARIANT)],
    ["in the system's own slice", IN_SLICE()],
  ])("is stored when the rules list the system without its parent, given %s", async (_, said) => {
    const drones = repo(catalogue());
    const rules = reader({
      ...reading({ confidence: 0.3 }),
      metadata: { schemaVersion: 2, engine: "heuristic", analyzedAt: AT },
    });
    const heuristic = { ...rules, label: "rules" };
    const extract = vi.fn(async () => reading(said));
    const run = { ...deps(drones, reading(said)), heuristic };
    run.tier2 = { tier: 2, label: "deep", extract };
    await runTwoTier(TEXT, source("p1"), run, { dispatchId: "p1" });
    // A variant the catalogue knows is no conflict that a second reading must settle.
    expect(extract).not.toHaveBeenCalled();
    const d = drones.get("zorka-9")!;
    expect(d.variantOfId).toBe("zorka-7");
    expect(variant(d, drones)).toMatchObject([{ sourceId: "p1", quote: VARIANT }]);
  });

  it("is stored when the entry is merged into another while the post is read", async () => {
    const drones = repo([...catalogue(), drone("old", "Zorka 9M")]);
    const listed = {
      name: "Zorka-9M",
      matchId: "old",
      variantOf: "zorka-7",
      variantOfEvidence: VARIANT,
    };
    const e = reading({ name: "Zorka-9M", matchId: "old", systems: [listed] });
    const run = deps(drones, e);
    run.tier1 = {
      ...reader(e),
      extract: async () => {
        drones.upsert({ ...drones.get("old")!, mergedInto: "zorka-9" });
        return structuredClone(e);
      },
    };
    await runTwoTier(TEXT, source("p1"), run, { dispatchId: "p1" });
    expect(variant(drones.get("zorka-9")!, drones)).toMatchObject([{ quote: VARIANT }]);
  });

  it("does not make the parent a counterpart as well when only the slice names it", async () => {
    const drones = repo(catalogue());
    const both = [
      { name: "Zorka-9", matchId: "zorka-9" },
      { name: "Zorka-7", matchId: "zorka-7" },
    ];
    const d = await read(drones, { ...IN_SLICE(), systems: both });
    expect(d.variantOfId).toBe("zorka-7");
    expect(d.counterpartIds).toEqual([]);
  });

  it("is not stored where the relation is turned down", async () => {
    const drones = repo(
      catalogue({
        relations: [
          { id: "r", targetSystemId: "zorka-7", kind: "variant_of", status: "rejected", date: AT },
        ],
      }),
    );
    expect(await read(drones, VARIANT_OF(VARIANT))).not.toHaveProperty("relationCitations");
  });

  it("is the sentence that names both counterparts, seen from either side", async () => {
    const drones = repo(catalogue());
    const e = {
      systems: [...VARIANT_OF(VARIANT).systems!, { name: "Bober-3", matchId: "bober-3" }],
    };
    const d = await read(drones, e);
    const other = drones.get("bober-3")!;
    const expected = [expect.objectContaining({ sourceId: "p1", quote: BOTH })];
    expect(relationCitationsOf(d, other, "counterpart_to")).toEqual(expected);
    expect(relationCitationsOf(other, d, "counterpart_to")).toEqual(expected);
    // Writing the counterparts keeps the variant link written just before.
    expect(d.variantOfId).toBe("zorka-7");
    expect(variant(d, drones)).toHaveLength(1);
  });

  it("names the post alone when no sentence names both counterparts", async () => {
    const drones = repo(catalogue());
    const e = { systems: [{ name: "Bober-3", matchId: "bober-3" }] };
    const d = await read(drones, e, "p1", "The Zorka-9 flew. A Bober-3 was seen.");
    const [cited] = relationCitationsOf(d, drones.get("bober-3")!, "counterpart_to");
    expect(cited).toMatchObject({ sourceId: "p1", source: source("p1") });
    expect(cited).not.toHaveProperty("quote");
    expect(cited).not.toHaveProperty("reasoning");
  });

  it("does not take one mention for two names", () => {
    const tb2 = drone("tb2", "Bayraktar TB2", { aliases: ["TB2"] });
    const family = drone("bayraktar", "Bayraktar");
    expect(passageNamingBoth("A Bayraktar TB2 was lost.", tb2, family)).toBeUndefined();
    expect(passageNamingBoth("A Bayraktar TB2 was lost.", family, tb2)).toBeUndefined();
  });

  it("goes with the link to an entry that is taken away", async () => {
    const d = await read(repo(catalogue()), VARIANT_OF(VARIANT));
    expect(withoutRelationsTo(d, "zorka-7", AT)).not.toHaveProperty("relationCitations");
  });
});

describe("two readers of one post", () => {
  it("never put one's words behind the other's maker", () => {
    const joined = combineExtractions(
      reading(QUOTED),
      reading({ manufacturer: "Vega Plant", systems: [] }),
    );
    expect(joined.manufacturer).toBe("Vega Plant");
    expect(joined).not.toHaveProperty("manufacturerEvidence");
  });

  it("keep the words of the one that gave them for the same maker and parent", () => {
    const slice = { name: "Zorka-9", matchId: "zorka-9", specs: [], rfBands: [], confidence: 0.9 };
    const joined = combineExtractions(
      reading({ ...QUOTED, ...VARIANT_OF(), systemExtractions: [{ ...slice, ...QUOTED }] }),
      reading({
        manufacturer: "Antares works",
        ...VARIANT_OF(VARIANT),
        systemExtractions: [{ ...slice, manufacturer: "Antares works" }],
      }),
    );
    expect(joined.manufacturerEvidence).toBe(MAKER);
    expect(joined.systemExtractions![0]!.manufacturerEvidence).toBe(MAKER);
    expect(joined.systems![0]!.variantOfEvidence).toBe(VARIANT);
  });

  it("do not lose a quote to the other's misquote", async () => {
    const drones = repo(catalogue());
    const d = deps(drones, reading({ ...QUOTED, confidence: 0.5 }));
    d.tier2 = {
      ...reader(reading({ ...QUOTED, manufacturerEvidence: "Built by Antares." })),
      tier: 2,
    };
    await runTwoTier(TEXT, source("p1"), d, { dispatchId: "p1" });
    expect(maker(drones.get("zorka-9")!)!.citations![0]!.quote).toBe(MAKER);
  });
});

describe("reading a post again", () => {
  const post = (text = TEXT) =>
    ({
      id: "p1",
      sourceName: "Feed",
      url: "https://example.com/p1",
      text,
      status: "processed",
      droneIds: ["zorka-9"],
    }) as RawDispatch;

  /** Two posts state the maker and the parent; the first is then read again as `e`. */
  async function again(
    e: Partial<Extraction>,
    { text = TEXT, then }: { text?: string; then?: (drones: DroneRepository) => void } = {},
  ) {
    const drones = repo(catalogue());
    const first = { ...QUOTED, ...VARIANT_OF(VARIANT) };
    await read(drones, first, "p1", text);
    await read(drones, first, "p2");
    then?.(drones);
    const staged = stageReanalysis(post(text), drones);
    const run = deps(staged.drones, reading(e));
    await runTwoTier(text, source("p1"), run, { dispatchId: "p1" });
    await staged.commit(run.candidates.list());
    const d = drones.get("zorka-9")!;
    const posts = (list: readonly LinkCitation[] = []) => list.map((c) => c.sourceId).sort();
    return {
      d,
      maker: posts(maker(d)?.citations),
      variant: posts(relationCitationsOf(d, drones.get("zorka-7")!, "variant_of")),
    };
  }

  it("does not count the post twice", async () => {
    const r = await again({ ...QUOTED, ...VARIANT_OF(VARIANT) });
    expect([r.maker, r.variant]).toEqual([
      ["p1", "p2"],
      ["p1", "p2"],
    ]);
  });

  // The post holds both sentences, so only what the new reading states can turn the old quote away.
  const VEGA = "Vega Plant builds the Zorka-9.";
  const OTHERWISE = { manufacturer: "Vega Plant", manufacturerEvidence: VEGA };
  const SAID_BOTH = `${TEXT} ${VEGA}`;

  it("takes back the maker when the post is now read as naming another, and only that", async () => {
    const r = await again(OTHERWISE, { text: SAID_BOTH });
    expect([r.maker, r.variant]).toEqual([["p2"], ["p1", "p2"]]);
    expect(maker(r.d, "Vega Plant")!.citations).toMatchObject([{ sourceId: "p1", quote: VEGA }]);
  });

  it("takes it back also when the other maker's list of posts is full", async () => {
    const full = Array.from({ length: MAX_CITATIONS }, (_, i) => ({
      sourceId: `v${i}`,
      quote: VEGA,
      at: AT,
    }));
    const r = await again(OTHERWISE, {
      text: SAID_BOTH,
      then: (drones) => {
        const d = drones.get("zorka-9")!;
        drones.upsert({
          ...d,
          organizationLinks: [
            ...d.organizationLinks!,
            {
              organizationId: "vega-plant",
              name: "Vega Plant",
              role: "manufacturer",
              citations: full,
            },
          ],
        });
      },
    });
    expect(r.maker).toEqual(["p2"]);
  });

  it("takes back the parent when another is now read, though the entry keeps its first", async () => {
    const r = await again({
      systems: [{ name: "Zorka-9", matchId: "zorka-9", variantOf: "bober-3" }],
    });
    expect(r.d.variantOfId).toBe("zorka-7");
    expect([r.maker, r.variant]).toEqual([["p1", "p2"], ["p2"]]);
  });

  it("takes back the parent when the reply lists the system under two spellings", async () => {
    const r = await again({
      name: "Zorka-9 drone",
      matchId: "zorka-9",
      systems: [{ name: "Zorka-9", variantOf: "bober-3" }],
    });
    expect(r.variant).toEqual(["p2"]);
  });

  it("takes it back on an entry merged into the one the post is now filed on", async () => {
    let stored: DroneRepository | undefined;
    await again(
      { ...OTHERWISE, name: "Zorka-9M", matchId: "keep", systems: [] },
      {
        text: SAID_BOTH,
        then: (drones) => {
          stored = drones;
          drones.upsert(drone("keep", "Zorka-9M"));
          drones.upsert({ ...drones.get("zorka-9")!, mergedInto: "keep" });
        },
      },
    );
    const posts = (id: string, name?: string) =>
      maker(stored!.get(id)!, name)!.citations!.map((c) => c.sourceId);
    expect(posts("zorka-9")).toEqual(["p2"]);
    expect(posts("keep", "Vega Plant")).toEqual(["p1"]);
  });

  it("drops a quote the post no longer holds", async () => {
    const r = await again({}, { text: TEXT });
    expect(r.maker).toEqual(["p1", "p2"]);
    const drones = repo([r.d]);
    const staged = stageReanalysis(post("The Zorka-9 flew."), drones);
    const run = deps(staged.drones, reading());
    await runTwoTier("The Zorka-9 flew.", source("p1"), run, { dispatchId: "p1" });
    await staged.commit(run.candidates.list());
    expect(maker(drones.get("zorka-9")!)!.citations!.map((c) => c.sourceId)).toEqual(["p2"]);
  });

  it("keeps a quote that still stands where the new reading says nothing of it", async () => {
    const r = await again({});
    expect([r.maker, r.variant]).toEqual([
      ["p1", "p2"],
      ["p1", "p2"],
    ]);
    expect(maker(r.d)!.citations!.every((c) => c.quote === MAKER)).toBe(true);
  });

  it("keeps none of it on an entry the new reading is not about", async () => {
    const r = await again({ name: "Bober-3", matchId: "bober-3", systems: [] });
    expect([r.maker, r.variant]).toEqual([["p2"], ["p2"]]);
  });
});

describe("taking a queued reading back", () => {
  it("takes its citation and leaves the other post's", async () => {
    const drones = repo(catalogue());
    await read(drones, QUOTED, "p1");
    const queued: Candidate = {
      id: "c2",
      raw: TEXT,
      source: source("p2"),
      dispatchId: "p2",
      createdAt: AT,
      tier: 1,
      status: "pending",
      extraction: reading(QUOTED),
    };
    mergeInto(queued, "zorka-9", deps(drones, reading()));
    const merged = drones.get("zorka-9")!;
    expect(maker(merged)!.citations).toHaveLength(2);
    const undone = undoMerges(merged, new Set(["c2"]), [queued])!;
    expect(maker(undone)!.citations!.map((c) => c.sourceId)).toEqual(["p1"]);
  });
});

describe("merged entries", () => {
  it("show every member's posts, under the entry a target answers to", () => {
    const cited = (sourceId: string): LinkCitation => ({ sourceId, quote: MAKER, at: AT });
    const links = (sourceId: string) => [
      {
        organizationId: "antares-works",
        name: "Antares Works",
        role: "manufacturer" as const,
        citations: [cited(sourceId)],
      },
    ];
    const to = (targetSystemId: string, sourceId: string) => [
      { ...cited(sourceId), targetSystemId, kind: "variant_of" as const },
    ];
    const view = catalogueView([
      drone("keep", "Zorka-9", {
        organizationLinks: links("p1"),
        variantOfId: "parent",
        relationCitations: to("parent", "p1"),
      }),
      drone("donor", "Zorka 9", {
        mergedInto: "keep",
        organizationLinks: links("p2"),
        variantOfId: "old-parent",
        relationCitations: to("old-parent", "p2"),
      }),
      drone("other", "Zorka-10", {
        variantOfId: "old-parent",
        relationCitations: to("old-parent", "p3"),
      }),
      drone("parent", "Zorka"),
      drone("old-parent", "Zorka family", { mergedInto: "parent" }),
    ]);
    const get = (id: string) => view.find((d) => d.id === id)!;
    const posts = (id: string) =>
      relationCitationsOf(get(id), get("parent"), "variant_of").map((c) => c.sourceId);
    expect(maker(get("keep"))!.citations!.map((c) => c.sourceId)).toEqual(["p1", "p2"]);
    expect(posts("keep")).toEqual(["p1", "p2"]);
    expect(posts("other")).toEqual(["p3"]);
  });
});

describe("the posts one link keeps", () => {
  it("are limited, and a quote takes the place of a reason", () => {
    const reasons = Array.from({ length: MAX_CITATIONS }, (_, i) => ({
      sourceId: `r${i}`,
      reasoning: "x",
      at: AT,
    }));
    expect(addCitation(reasons, { sourceId: "new", reasoning: "x", at: AT })).toEqual(reasons);
    const quoted = addCitation<LinkCitation>(reasons, { sourceId: "new", quote: "x", at: AT });
    expect(quoted).toHaveLength(MAX_CITATIONS);
    expect(quoted[0]!.sourceId).toBe("new");
  });
});

describe("a reply that files its readings under `systems`", () => {
  const parsed = (top: object, own: object) =>
    AIExtractionSchema.parse({
      name: "Zorka-9",
      confidence: 0.9,
      ...top,
      systems: [
        {
          name: "Zorka-9",
          specs: [{ key: "range", label: "Range", value: 40, unit: "km" }],
          ...own,
        },
      ],
    }).systemExtractions[0]!;

  it("has each maker's words behind that maker only", () => {
    const vega = { manufacturer: "Vega" };
    expect(parsed({ manufacturerEvidence: MAKER }, vega).manufacturerEvidence).toBeUndefined();
    expect(parsed(vega, QUOTED).manufacturerEvidence).toBeUndefined();
    expect(parsed({ manufacturer: "ANTARES works" }, QUOTED).manufacturerEvidence).toBe(MAKER);
  });
});

describe("asking the model for the words", () => {
  const cfg: AIProviderSettings = {
    baseUrl: "https://x.test",
    apiKey: "test-key",
    tier1Model: "tier1",
    tier2Model: "tier2",
    translateModel: "tier2",
    escalationThreshold: 0.6,
    autoMergeThreshold: 0.85,
    autoPromoteThreshold: 0.9,
    autoDiscardThreshold: 0.2,
    heuristicFirst: true,
  };

  it("is done beside the versioned prompt, which would have the archive read again", async () => {
    let asked: ChatInput | undefined;
    const reply = {
      name: "Zorka-9",
      ...QUOTED,
      confidence: 0.9,
      rationale: "",
      systems: [{ name: "Zorka-9", variantOf: "zorka-7", variantOfEvidence: VARIANT }],
      systemExtractions: [
        { name: "Zorka-9", variantOf: "not-offered", variantOfEvidence: VARIANT, ...QUOTED },
      ],
    };
    const e = await new OpenAICompatibleExtractor(1, cfg, async (input) => {
      asked = input;
      return { ok: true, content: JSON.stringify(reply), model: "m" };
    }).extract(TEXT, catalogue());
    expect(asked!.system).toBe(extractionPrompt.system);
    expect(asked!.prompt).toContain("manufacturerEvidence");
    expect(e.manufacturerEvidence).toBe(MAKER);
    expect(e.systems![0]).toMatchObject({ variantOf: "zorka-7", variantOfEvidence: VARIANT });
    expect(e.systemExtractions![0]!.manufacturerEvidence).toBe(MAKER);
    // A parent the catalogue did not offer is dropped, and its passage with it.
    expect(e.systemExtractions![0]).not.toHaveProperty("variantOfEvidence");
  });
});
