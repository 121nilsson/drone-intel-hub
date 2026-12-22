// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { afterReread, type ReadingPart, type Reread } from "@/entities/drone/reread-keep";
import { claimGrade } from "@/entities/drone/claim-review";
import type { Candidate, Drone, ExtractedSpec, SpecClaim } from "@/entities/drone/types";
import { mergeSpecs } from "@/entities/drone/spec-engine";
import { normalizeExtraction } from "@/entities/normalization/apply";
import type { ProcurementRepository } from "@/shared/contracts/repository";
import { repairCatalog, repairLedgerEntry } from "@/shared/infra/ingest/repair-catalog";
import { stageReanalysis } from "@/shared/infra/ingest/retraction";
import { withoutUnrepeated } from "@/entities/drone/reread-keep";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";

const AT = "2026-12-22T00:00:00.000Z";
const TEXT =
  "The Zorka-9 strike drone was shown on Monday. The Zorka-9 has a range of 40 km. " +
  "The Zorka-9 has a top speed of 180 km/h. The Bober-3 carries a payload of 25 kg.";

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

const read = (key: string, label: string, value: number, unit: string, evidence: string) =>
  ({ key, label, value, unit, raw: String(value), evidence }) as unknown as ExtractedSpec;
const RANGE = read("range", "Range", 40, "km", "The Zorka-9 has a range of 40 km");
const SPEED = read("speed", "Top speed", 180, "km/h", "The Zorka-9 has a top speed of 180 km/h");
const LOAD = read(
  "payload",
  "Payload capacity",
  25,
  "kg",
  "The Bober-3 carries a payload of 25 kg",
);

/** A reading's part about one system, as its candidate stores it. */
const part = (name: string, specs: ExtractedSpec[], over: Partial<Candidate> = {}): Candidate =>
  ({
    id: `c-${name}`,
    raw: TEXT,
    source: "Feed · https://example.com/p",
    dispatchId: "post",
    createdAt: "2026-10-14T00:00:00.000Z",
    status: "merged",
    extraction: normalizeExtraction({
      name,
      aliases: [],
      rfBands: [],
      components: [],
      specs,
      confidence: 0.9,
      summary: "",
    } as unknown as Candidate["extraction"]).extraction,
    ...over,
  }) as Candidate;

/** The entry with what a reading states, filed from the post. */
const filed = (d: Drone, specs: ExtractedSpec[]) =>
  mergeSpecs(d, part(d.name, specs).extraction.specs, "Feed · https://example.com/p", {
    sourceId: "post",
    extractionEngine: "model",
  } as Parameters<typeof mergeSpecs>[3]);

const post = {
  id: "post",
  sourceName: "Feed",
  url: "https://example.com/p",
  text: TEXT,
  status: "processed",
} as RawDispatch;

const claimsOf = (d: Drone | undefined) =>
  (d?.specs ?? []).flatMap((s) => s.claims.map((c) => ({ key: s.key, claim: c })));

describe("afterReread", () => {
  const entry = filed(drone("zorka-9", "Zorka-9"), [RANGE]);
  const other = drone("bober-3", "Bober-3");
  const judge = (
    reading: ReadingPart[],
    over: { text?: string; entry?: Drone; claim?: Partial<SpecClaim>; now?: Partial<Reread> } = {},
  ) => {
    const d = over.entry ?? entry;
    const spec = d.specs[0]!;
    return afterReread(
      d,
      spec,
      { ...spec.claims[0]!, ...over.claim },
      {
        reading,
        text: over.text ?? TEXT,
        catalog: [d, other],
        canonical: (id) => id,
        at: AT,
        ...over.now,
      },
    ).verdict;
  };

  it("keeps a verified figure the new reading does not mention", () => {
    expect(judge([part("Zorka-9", [SPEED], { resolvedInto: "zorka-9" })])).toBe("stands");
    expect(judge([])).toBe("stands");
  });

  it("gives way to the new reading's figure for the attribute, and to the figure elsewhere", () => {
    const mine = { resolvedInto: "zorka-9" };
    expect(judge([part("Zorka-9", [{ ...RANGE, value: 400, raw: "400" }], mine)])).toBe("restated");
    const operational = { ...RANGE, key: "combat_radius", label: "Combat radius" };
    expect(judge([part("Zorka-9", [operational], mine)])).toBe("restated");
    // A figure of this system whose quote is a paraphrase is taken as the same one.
    expect(judge([part("Zorka-9", [{ ...operational, evidence: "forty-ish" }], mine)])).toBe(
      "restated",
    );
  });

  it("goes when the new reading files the sentence's figure under another system", () => {
    expect(judge([part("Bober-3", [RANGE], { resolvedInto: "bober-3" })])).toBe("other_system");
    // A part an analyst refused as this entry says the post is not about it.
    expect(
      judge([part("Zorka-9", [RANGE], { status: "pending", refusedEntryId: "zorka-9" })]),
    ).toBe("other_system");
  });

  it("does not take a name that only sounds like this one as support", () => {
    const text = "Raaven is a kit. It has a range of 40 km.";
    const e = drone("raven", "Raven");
    const spec = { ...RANGE, evidence: "range of 40 km" };
    const d = filed(e, [spec]);
    const parked = part("Raaven", [spec], { status: "pending" });
    expect(judge([parked], { entry: d, text })).toBe("restated");
  });

  it("goes when the quote has left the post or today's checks reject it", () => {
    expect(judge([], { text: "The Zorka-9 was shown on Monday." })).toBe("no_quote");
    // The quote stands, and it is about another catalogued system.
    const text = "The Bober-3 has a range of 40 km.";
    const spec = { ...RANGE, evidence: "The Bober-3 has a range of 40 km" };
    expect(judge([], { entry: filed(drone("zorka-9", "Zorka-9"), [spec]), text })).toBe("rejected");
  });

  it("goes when the checks are not sure, unless the new reading reads the same and is waiting", () => {
    const text = "The Zorka-9 and the Bober-3 were shown. A range of 40 km is claimed.";
    const spec = { ...RANGE, evidence: "A range of 40 km is claimed" };
    const d = filed(drone("zorka-9", "Zorka-9"), [spec]);
    expect(judge([], { entry: d, text })).toBe("unsupported");
    const parked = part("Zorka-9", [spec], { status: "pending" });
    expect(judge([parked], { entry: d, text })).toBe("stands");
    const unsure = { ...parked, extraction: { ...parked.extraction, confidence: 0.4 } };
    expect(judge([unsure], { entry: d, text })).not.toBe("stands");
  });

  it("leaves a fact that is no measurement to the new reading", () => {
    expect(judge([], { claim: { normalized: undefined as never } })).toBe("no_figure");
  });
});

describe("a re-read", () => {
  beforeEach(() => localStorage.clear());

  /** One more reading of the post, filed the way the pipeline files it. */
  async function reread(drones: LocalDroneRepository, specs: ExtractedSpec[]) {
    const staged = stageReanalysis(post, drones);
    const apply = (d: Drone) => filed(d, specs);
    if (specs.length) staged.drones.upsert(apply(staged.drones.get("zorka-9")!), apply);
    await staged.commit([part("Zorka-9", specs, { resolvedInto: "zorka-9" })]);
  }
  const setup = (d: Drone) => {
    const drones = new LocalDroneRepository();
    for (const old of drones.list()) drones.remove(old.id);
    drones.upsert(d);
    return drones;
  };

  it("keeps what it does not repeat, says so, and drops the mark once it is stated again", async () => {
    const drones = setup(filed(drone("zorka-9", "Zorka-9"), [RANGE, SPEED]));
    const id = claimsOf(drones.get("zorka-9")).find((c) => c.key === "range")!.claim.id;
    await reread(drones, [SPEED]);
    let range = claimsOf(drones.get("zorka-9")).filter((c) => c.key === "range");
    expect(range).toHaveLength(1);
    // The same claim, so what the second reader said of it still belongs to it.
    expect(range[0]!.claim.id).toBe(id);
    expect(range[0]!.claim.unrepeated).toMatchObject({ readings: 1 });
    expect(claimGrade(range[0]!.claim)).toBe("confirmed");
    await reread(drones, [SPEED]);
    range = claimsOf(drones.get("zorka-9")).filter((c) => c.key === "range");
    expect(range[0]!.claim.unrepeated).toMatchObject({ readings: 2 });
    await reread(drones, [RANGE]);
    range = claimsOf(drones.get("zorka-9")).filter((c) => c.key === "range");
    expect(range).toHaveLength(1);
    expect(range[0]!.claim.unrepeated).toBeUndefined();
  });

  it("holds one claim a figure after ten readings that differ", async () => {
    const drones = setup(filed(drone("zorka-9", "Zorka-9"), [RANGE, SPEED]));
    const worded = { ...RANGE, label: "Operational range", evidence: "a range of 40 km" };
    const variants = [[SPEED], [RANGE], [], [worded], [SPEED, worded]];
    for (let i = 0; i < 10; i++) await reread(drones, variants[i % variants.length]!);
    const all = claimsOf(drones.get("zorka-9")).map((c) => String(c.claim.raw ?? c.claim.value));
    expect(all.sort()).toEqual(["180", "40"]);
  });

  it("collapses the copies earlier readings left of one figure", async () => {
    const twice = filed(filed(drone("zorka-9", "Zorka-9"), [RANGE]), [RANGE]);
    const drones = setup(twice);
    await reread(drones, [SPEED]);
    expect(claimsOf(drones.get("zorka-9")).filter((c) => c.key === "range")).toHaveLength(1);
  });

  it("never takes away a claim an analyst ruled on", async () => {
    const review = { verdict: "rejected", issue: "value", by: "analyst", at: AT } as const;
    const d = filed(drone("zorka-9", "Zorka-9"), [RANGE]);
    d.specs[0]!.claims[0] = { ...d.specs[0]!.claims[0]!, review };
    const drones = setup(d);
    await reread(drones, [{ ...RANGE, value: 400, raw: "400" }]);
    const reviewed = claimsOf(drones.get("zorka-9")).filter((c) => c.claim.review);
    expect(reviewed.map((c) => c.claim.review)).toEqual([review]);
    // Also when the post turns out to be irrelevant and nothing machine-read is kept.
    await stageReanalysis(post, drones).commit();
    expect(claimsOf(drones.get("zorka-9")).map((c) => c.claim.review)).toEqual([review]);
  });

  it("gives way when the reading that waited is filed or taken back", async () => {
    const drones = setup(filed(drone("zorka-9", "Zorka-9"), [RANGE, SPEED]));
    await reread(drones, []);
    const kept = drones.get("zorka-9")!;
    expect(claimsOf(kept)).toHaveLength(2);
    const range = part("Zorka-9", [RANGE]).extraction.specs;
    expect(claimsOf(withoutUnrepeated(kept, "post", range)).map((c) => c.key)).toEqual(["speed"]);
    expect(claimsOf(withoutUnrepeated(kept, "post"))).toEqual([]);
    expect(withoutUnrepeated(kept, "another post")).toBe(kept);
  });
});

describe("the repair of what re-reads dropped", () => {
  const procurements = {
    list: () => [],
    add: () => {},
    update: () => {},
  } as unknown as ProcurementRepository;
  const run = (
    drones: LocalDroneRepository,
    old: Candidate[],
    over: { apply?: boolean; maxEntries?: number; latest?: Candidate[]; status?: string } = {},
  ) => {
    const latest = over.latest ?? [
      part("Zorka-9", [SPEED], { id: "latest", resolvedInto: "zorka-9" }),
    ];
    return repairCatalog(drones, procurements, {
      apply: over.apply ?? true,
      candidates: { list: () => [...old, ...latest] },
      ...(over.maxEntries === undefined ? {} : { maxEntries: over.maxEntries }),
      reread: {
        posts: [
          {
            ...post,
            ...(over.status ? { status: over.status as RawDispatch["status"] } : {}),
            candidateIds: latest.map((c) => c.id),
          },
        ],
      },
    });
  };
  const first = part("Zorka-9", [RANGE], { status: "promoted", resolvedInto: "zorka-9" });
  let drones: LocalDroneRepository;
  beforeEach(() => {
    localStorage.clear();
    drones = new LocalDroneRepository();
    for (const old of drones.list()) drones.remove(old.id);
    drones.upsert(drone("zorka-9", "Zorka-9"));
  });

  it("puts a figure back once, marked, and lists it in the ledger event", () => {
    const rep = run(drones, [first]);
    expect(rep.restored).toHaveLength(1);
    const [back] = claimsOf(drones.get("zorka-9"));
    expect(back!.claim).toMatchObject({
      id: rep.restored[0]!.claimId,
      sourceId: "post",
      date: first.createdAt,
      unrepeated: { restoredFrom: first.id },
    });
    const event = repairLedgerEntry(rep)!;
    expect(event.after.restored).toEqual(rep.restored);
    expect(event.after.byKind.reread).toBe(1);
    expect(run(drones, [first]).restored).toEqual([]);
    expect(claimsOf(drones.get("zorka-9"))).toHaveLength(1);
  });

  it("does not put back what an analyst rejected", () => {
    run(drones, [first]);
    const d = drones.get("zorka-9")!;
    const review = { verdict: "rejected", issue: "value", by: "analyst", at: AT } as const;
    drones.upsert({
      ...d,
      specs: d.specs.map((s) => ({ ...s, claims: s.claims.map((c) => ({ ...c, review })) })),
    });
    expect(run(drones, [first]).restored).toEqual([]);
    expect(claimsOf(drones.get("zorka-9"))).toHaveLength(1);
  });

  it("writes nothing in a preview and leaves a full run's rest for later", () => {
    expect(run(drones, [first], { apply: false }).restored).toHaveLength(1);
    expect(claimsOf(drones.get("zorka-9"))).toEqual([]);
    const full = run(drones, [first], { maxEntries: 0 });
    expect(full.restored).toEqual([]);
    expect(full.deferred).toBe(1);
    expect(claimsOf(drones.get("zorka-9"))).toEqual([]);
  });

  it("leaves out what the rule refuses, the current reading, and a post not read to the end", () => {
    const elsewhere = part("Bober-3", [RANGE], { id: "b", resolvedInto: "bober-3" });
    expect(run(drones, [first], { latest: [elsewhere] }).restored).toEqual([]);
    expect(run(drones, [], { latest: [first] }).restored).toEqual([]);
    expect(run(drones, [first], { status: "irrelevant" }).restored).toEqual([]);
    const byAnalyst = { ...first, status: "merged", resolvedBy: "analyst" } as Candidate;
    expect(run(drones, [byAnalyst]).restored).toEqual([]);
    expect(run(drones, [part("Bober-3", [LOAD], { resolvedInto: "gone" })]).restored).toEqual([]);
  });
});
