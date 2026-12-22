// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { stillStands, type ReadingPart, type Reread } from "@/entities/drone/reread-keep";
import { claimGrade } from "@/entities/drone/claim-review";
import type { Candidate, Drone, ExtractedSpec, SpecClaim } from "@/entities/drone/types";
import { mergeSpecs } from "@/entities/drone/spec-engine";
import { normalizeExtraction } from "@/entities/normalization/apply";
import type { ProcurementRepository } from "@/shared/contracts/repository";
import { repairCatalog, repairLedgerEntry } from "@/shared/infra/ingest/repair-catalog";
import { stageReanalysis } from "@/shared/infra/ingest/retraction";
import { undoMerges } from "@/shared/infra/ingest/undo-merge";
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

describe("stillStands", () => {
  const entry = filed(drone("zorka-9", "Zorka-9"), [RANGE]);
  const other = drone("bober-3", "Bober-3");
  const judge = (
    reading: ReadingPart[],
    over: { text?: string; entry?: Drone; claim?: Partial<SpecClaim>; now?: Partial<Reread> } = {},
  ) => {
    const d = over.entry ?? entry;
    const spec = d.specs[0]!;
    return stillStands(
      d,
      spec,
      { ...spec.claims[0]!, ...over.claim },
      {
        reading,
        text: over.text ?? TEXT,
        catalog: [d, other],
        canonical: (id: string) => id,
        at: AT,
        ...over.now,
      },
    )?.state;
  };

  it("verifies a figure the latest reading does not mention", () => {
    expect(judge([part("Zorka-9", [SPEED], { resolvedInto: "zorka-9" })])).toBe("verified");
    expect(judge([])).toBe("verified");
  });

  it("gives way to the latest reading's figure for the attribute, and to the figure elsewhere", () => {
    const mine = { resolvedInto: "zorka-9" };
    expect(judge([part("Zorka-9", [{ ...RANGE, value: 400, raw: "400" }], mine)])).toBeUndefined();
    const operational = { ...RANGE, key: "combat_radius", label: "Combat radius" };
    expect(judge([part("Zorka-9", [operational], mine)])).toBeUndefined();
    // A figure of this system whose quote is a paraphrase is taken as the same one.
    expect(
      judge([part("Zorka-9", [{ ...operational, evidence: "forty-ish" }], mine)]),
    ).toBeUndefined();
    // Also when that reading waits in the Queue: the extractor saying it twice is no evidence.
    expect(judge([part("Zorka-9", [RANGE], { status: "pending" })])).toBeUndefined();
  });

  it("gives way when the sentence's figure is filed under another system or the post was refused", () => {
    expect(judge([part("Bober-3", [RANGE], { resolvedInto: "bober-3" })])).toBeUndefined();
    expect(
      judge([part("Else", [SPEED], { status: "pending", refusedEntryId: "zorka-9" })]),
    ).toBeUndefined();
  });

  it("needs the quote in the post and every check passed", () => {
    expect(judge([], { text: "The Zorka-9 was shown on Monday." })).toBeUndefined();
    expect(judge([], { claim: { evidence: undefined as never } })).toBeUndefined();
    // About another catalogued system, and about either of two.
    for (const text of [
      "The Bober-3 has a range of 40 km.",
      "The Zorka-9 and the Bober-3 were shown. A range of 40 km is claimed.",
    ]) {
      const evidence = text.split(". ").at(-1)!.replace(/\.$/, "");
      const d = filed(drone("zorka-9", "Zorka-9"), [{ ...RANGE, evidence }]);
      expect(judge([], { entry: d, text })).toBeUndefined();
    }
  });

  it("does not take a held verifier path as a pass", () => {
    const rule = stillStands(entry, entry.specs[0]!, entry.specs[0]!.claims[0]!, {
      reading: [],
      text: TEXT,
      catalog: [entry, other],
      canonical: (id) => id,
      at: AT,
    })!.checks.find((c) => c.kind === "identity")!.rule!;
    expect(judge([], { now: { held: new Set([rule]) } })).toBeUndefined();
  });
});

const REJECTED = { verdict: "rejected", issue: "value", by: "analyst", at: AT } as const;

/** One more reading of the post, filed the way the pipeline files it. */
async function reread(drones: LocalDroneRepository, specs: ExtractedSpec[]) {
  const staged = stageReanalysis(post, drones);
  const apply = (d: Drone) => filed(d, specs);
  if (specs.length) staged.drones.upsert(apply(staged.drones.get("zorka-9")!), apply);
  await staged.commit();
}
const setup = (d: Drone) => {
  localStorage.clear();
  const drones = new LocalDroneRepository();
  for (const old of drones.list()) drones.remove(old.id);
  drones.upsert(d);
  return drones;
};

describe("a re-read and a claim an analyst ruled on", () => {
  it("keeps the claim it does not reproduce, once however often the post is read", async () => {
    const d = filed(drone("zorka-9", "Zorka-9"), [RANGE, SPEED]);
    d.specs[0]!.claims[0] = { ...d.specs[0]!.claims[0]!, review: REJECTED };
    const drones = setup(d);
    const variants = [[{ ...RANGE, value: 400, raw: "400" }], [RANGE], [], [SPEED]];
    for (let i = 0; i < 10; i++) {
      await reread(drones, variants[i % variants.length]!);
      const ruled = claimsOf(drones.get("zorka-9")).filter((c) => c.claim.review);
      expect(ruled.map((c) => c.claim.review)).toEqual([REJECTED]);
    }
    // What nobody ruled on is the new reading's to state.
    expect(claimsOf(drones.get("zorka-9")).map((c) => c.key)).toEqual(["range"]);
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
    drones = setup(drone("zorka-9", "Zorka-9"));
  });

  it("puts a figure back once, marked, and lists it in the ledger event", () => {
    const rep = run(drones, [first]);
    expect(rep.restored).toHaveLength(1);
    const [back] = claimsOf(drones.get("zorka-9"));
    expect(claimGrade(back!.claim)).toBe("confirmed");
    expect(back!.claim).toMatchObject({
      id: rep.restored[0]!.claimId,
      sourceId: "post",
      date: first.createdAt,
      restored: { candidateId: first.id },
    });
    const event = repairLedgerEntry(rep)!;
    expect(event.after.restored).toEqual(rep.restored);
    expect(event.after.byKind.reread).toBe(1);
    expect(run(drones, [first]).restored).toEqual([]);
    expect(claimsOf(drones.get("zorka-9"))).toHaveLength(1);
  });

  it("does not put back what an analyst rejected, also after the post is read again", async () => {
    run(drones, [first]);
    const d = drones.get("zorka-9")!;
    drones.upsert({
      ...d,
      specs: d.specs.map((s) => ({
        ...s,
        claims: s.claims.map((c) => ({ ...c, review: REJECTED })),
      })),
    });
    expect(run(drones, [first]).restored).toEqual([]);
    await reread(drones, [SPEED]);
    expect(run(drones, [first]).restored).toEqual([]);
    const range = claimsOf(drones.get("zorka-9")).filter((c) => c.key === "range");
    expect(range.map((c) => c.claim.review)).toEqual([REJECTED]);
  });

  it("holds one claim a figure when a re-read drops a restored figure or states it", async () => {
    for (const specs of [[SPEED], [RANGE], [], [SPEED]]) {
      run(drones, [first]);
      await reread(drones, specs);
      const latest = [part("Zorka-9", specs, { id: "latest", resolvedInto: "zorka-9" })];
      run(drones, [first], { latest });
      expect(claimsOf(drones.get("zorka-9")).filter((c) => c.key === "range")).toHaveLength(1);
    }
  });

  it("puts nothing back twice when another writer already did", () => {
    const racing = {
      list: () => [drone("zorka-9", "Zorka-9")],
      get: () => drone("zorka-9", "Zorka-9"),
      upsert: (_d: Drone, replay: (fresh: Drone) => Drone) => {
        run(drones, [first]);
        const stored = drones.get("zorka-9")!;
        expect(replay(stored)).toBe(stored);
      },
    } as unknown as LocalDroneRepository;
    run(racing, [first]);
    expect(claimsOf(drones.get("zorka-9"))).toHaveLength(1);
  });

  it("takes a restored figure out with the report when its merge is undone", () => {
    run(drones, [first]);
    const latest = part("Zorka-9", [SPEED], { id: "latest", resolvedInto: "zorka-9" });
    const d = drones.get("zorka-9")!;
    const line = { date: AT, kind: "other", description: "", source: latest.source } as const;
    const merged: Drone = {
      ...d,
      evolution: [{ ...line, intake: { candidateId: "latest", added: [] } }],
    };
    expect(undoMerges(merged, new Set(["latest"]), [first, latest])?.specs).toEqual([]);
    const elsewhere = { ...latest, dispatchId: "another" };
    expect(undoMerges(merged, new Set(["latest"]), [first, elsewhere])?.specs).toHaveLength(1);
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
