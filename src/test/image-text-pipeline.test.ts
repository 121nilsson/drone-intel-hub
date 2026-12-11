import { describe, expect, it } from "vitest";
import { runTwoTier } from "@/shared/infra/ingest/pipeline";
import { processPending } from "@/shared/infra/ingest/process-pending";
import { imageTextOf, postText } from "@/entities/dispatch/post-text";
import { claimGrade } from "@/entities/drone/claim-review";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Candidate, Drone, Extraction } from "@/entities/drone/types";
import type { IntelExtractor } from "@/shared/contracts/ai";
import type { DispatchRepository } from "@/shared/contracts/repository";
import type { PipelineDeps } from "@/shared/infra/ingest/pipeline-types";

const AT = "2026-12-11T12:00:00.000Z";
const OWN = "Lancet-3 seen near the front line.";
const IMAGE_LINE = "Lancet-3 has a reach of 120 km.";
const images = [{ asset: "b".repeat(64), text: IMAGE_LINE, model: "vision", at: AT }];

const lancet = {
  id: "lancet-3",
  name: "Lancet-3",
  aliases: [],
  domain: "Air",
  origin: "RU",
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
} as unknown as Drone;

const extraction = (evidence: string): Extraction =>
  ({
    name: "Lancet-3",
    matchId: "lancet-3",
    aliases: [],
    operators: [],
    specs: [{ key: "range", label: "Range", value: 120, unit: "km", evidence, provenance: "ai" }],
    rfBands: [],
    systems: [{ name: "Lancet-3" }],
    confidence: 0.95,
    rationale: "test",
    metadata: { schemaVersion: 1, engine: "ai", analyzedAt: AT },
  }) as unknown as Extraction;

function setup(evidence = "reach of 120 km") {
  const seen: string[] = [];
  const tier: IntelExtractor = {
    tier: 1,
    label: "ai",
    extract: async (raw: string) => {
      seen.push(raw);
      return structuredClone(extraction(evidence));
    },
  };
  const items = [structuredClone(lancet)];
  const cands: Candidate[] = [];
  const deps = {
    drones: {
      list: () => items,
      get: (id: string) => items.find((d) => d.id === id),
      search: () => items,
      upsert: (d: Drone) => void (items[0] = d),
      remove: () => {},
    },
    candidates: {
      list: () => cands,
      add: (c: Candidate) => void cands.push(c),
      update: () => {},
      remove: () => {},
    },
    tier1: tier,
    tier2: tier,
    escalationThreshold: 0.6,
    autoMergeThreshold: 0.85,
  } as unknown as PipelineDeps;
  return { deps, items, seen, cands };
}

const post = (over: Partial<RawDispatch> = {}): RawDispatch => ({
  id: "p1",
  sourceId: "s1",
  sourceName: "Outlet",
  externalId: "p1",
  url: "https://example.com/p1",
  text: OWN,
  createdAt: AT,
  status: "pending",
  ...over,
});
const repo = (rows: RawDispatch[]) =>
  ({
    list: () => rows,
    pending: () => rows.filter((r) => r.status === "pending"),
    update: (id: string, patch: Partial<RawDispatch>) => {
      const r = rows.find((x) => x.id === id);
      if (r) Object.assign(r, patch);
    },
    add: () => true,
  }) as unknown as DispatchRepository;

describe("image text in the pipeline", () => {
  it("lets a post through the gate on its image text and hands the extractor the joined text", async () => {
    const { deps, seen, items } = setup();
    const rows = [post({ text: "", imageText: images })];
    await processPending(repo(rows), deps, 10);
    expect(rows[0]!.status).toBe("processed");
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((s) => s === postText(rows[0]!))).toBe(true);
    expect(seen[0]).toContain(IMAGE_LINE);
    // The claim rests on the image alone: uncertain, shown unconfirmed.
    const claim = items[0]!.specs[0]!.claims[0]!;
    expect(claim.verification?.state).toBe("uncertain");
    expect(claim.verification?.checks.some((c) => c.kind === "image_text")).toBe(true);
    expect(claimGrade(claim)).toBe("unconfirmed");
  });

  it("is irrelevant without the image text: the gate reads what the post says", async () => {
    const { deps, seen } = setup();
    const rows = [post({ text: "" })];
    await processPending(repo(rows), deps, 10);
    expect(rows[0]!.status).toBe("irrelevant");
    expect(seen).toEqual([]);
  });

  it("keeps the candidate's raw and the content fingerprint on the post's own words", async () => {
    const { deps, cands } = setup();
    const own = post({ text: OWN, imageText: images, contentHash: "hash-1" });
    const run = await runTwoTier(postText(own), "Outlet", deps, {
      dispatchId: own.id,
      ownText: own.text,
      imageText: imageTextOf(own),
      contentHash: "hash-1",
    });
    expect(run.candidate.raw).toBe(OWN);
    expect(run.candidate.imageText).toBe(imageTextOf(own));
    expect(cands[0]!.raw).toBe(OWN);
  });

  it("gives the extractor exactly d.text for a post without image text, and verifies as before", async () => {
    const { deps, seen, items } = setup("Lancet-3 seen near the front line.");
    const rows = [post()];
    await processPending(repo(rows), deps, 10);
    expect(seen.every((s) => s === OWN)).toBe(true);
    expect(postText(rows[0]!)).toBe(rows[0]!.text);
    const claim = items[0]!.specs[0]!.claims[0]!;
    expect(claim.verification?.checks.some((c) => c.kind === "image_text")).toBe(false);
  });

  it("drops a figure whose quote is in neither the post nor its image text", async () => {
    const { deps, items } = setup("a reach of 999 km");
    const rows = [post({ imageText: images })];
    await processPending(repo(rows), deps, 10);
    expect(items[0]!.specs).toHaveLength(0);
  });
});
