import { describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { componentKey } from "@/entities/drone/component-key";
import { combineExtractions } from "@/entities/drone/extraction-gates";
import { factKeys, withoutFacts } from "@/entities/drone/intake-record";
import { withObservations, withoutObservations } from "@/entities/drone/merge-intelligence";
import { MAX_ALSO } from "@/entities/drone/observation-sources";
import { droppedReplyItems } from "@/entities/drone/reply-items";
import { isAirframeFeature, isEngineMisread } from "@/entities/drone/named-part";
import { repairCategories } from "@/entities/drone/category-repair";
import { virtualEntry } from "@/entities/drone/identity-group";
import { groupSensors } from "@/entities/drone/sensor-kind";
import type { Candidate, Drone, Extraction, SupplyComponent } from "@/entities/drone/types";
import { supplyPivot } from "@/entities/drone/supply-pivot";
import { repairRemovals } from "@/features/autonomy/repair-removals";
import { replyItemRows } from "@/features/autonomy/reply-items";
import { AIExtractionSchema, countReplyItems } from "@/shared/contracts/extraction.schema";
import type {
  CandidateRepository,
  DispatchRepository,
  DroneRepository,
  ProcurementRepository,
} from "@/shared/contracts/repository";
import { restoreComponent } from "@/shared/infra/catalog/repair-restore";
import { HeuristicExtractor } from "@/shared/infra/heuristic-ai";
import { PIPELINE_VERSION, requeueForParts } from "@/shared/infra/ingest/auto-ingest";
import { brakeObservations } from "@/shared/infra/ingest/evidence-brake";
import { mergeInto, promote } from "@/shared/infra/ingest/pipeline-actions";
import { repairCatalog, repairLedgerEntry } from "@/shared/infra/ingest/repair-catalog";
import { stageReanalysis } from "@/shared/infra/ingest/retraction";
import { undoMerges } from "@/shared/infra/ingest/undo-merge";

/**
 * Parts a model reads: kept whatever it calls the fields, held to a quote, one row per part
 * whichever post states it, and taken back with the post that stated them.
 */

const drone = (id: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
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
  createdAt: "",
  updatedAt: "",
  ...over,
});

const part = (over: Partial<SupplyComponent> = {}): SupplyComponent => ({
  part: "R500",
  manufacturer: "Unknown",
  origin: "??",
  evidence: "двигуном R500",
  ...over,
});

const post = (over: Partial<RawDispatch> = {}): RawDispatch => ({
  id: "p|1",
  sourceId: "p",
  sourceName: "Post",
  externalId: "1",
  url: "https://t.example/1",
  text: "The Garpiya is driven by a Chinese DLE60 two-stroke engine.",
  createdAt: "2026-12-20T10:00:00Z",
  status: "processed",
  droneIds: ["garpiya"],
  ...over,
});

const repo = (initial: Drone[]) => {
  let drones = initial;
  return {
    list: () => drones,
    get: (id: string) => drones.find((d) => d.id === id),
    search: () => [],
    upsert: (d: Drone) => {
      drones = drones.some((x) => x.id === d.id)
        ? drones.map((x) => (x.id === d.id ? d : x))
        : [...drones, d];
    },
  } as unknown as DroneRepository;
};
const noDeals = { list: () => [], add() {}, update() {} } as unknown as ProcurementRepository;

describe("what a reply may call its fields", () => {
  const reply = {
    name: "Garpiya",
    confidence: 0.9,
    systemExtractions: [
      {
        name: "Garpiya",
        confidence: 0.9,
        components: [
          { name: "DLE60", category: "propulsion", evidence: "a Chinese DLE60" },
          { component: "Autopilot", quote: "its autopilot" },
          { part: "Camera", name: "not this", evidence: "", evidenceQuote: "a camera" },
          "antenna",
          { category: "avionics" },
        ],
        payloads: [{ name: "Warhead", quote: "50 kg warhead" }],
        sensors: [{ name: "IR camera", evidenceQuote: "an IR camera" }],
        events: [{ kind: "strike", quote: "struck Odesa" }, { kind: "strike" }],
        specs: [{ key: "range", value: 40, unit: "km", evidenceQuote: "40 km" }],
      },
    ],
  };
  const s = AIExtractionSchema.parse(reply).systemExtractions[0]!;

  it("reads a part by any of its names, and its quote by any of the quote's", () => {
    expect(s.components.map((c) => [c.part, c.evidence])).toEqual([
      ["DLE60", "a Chinese DLE60"],
      ["Autopilot", "its autopilot"],
      ["Camera", "a camera"],
    ]);
  });

  it("reads the quote of payloads, sensors, events and figures the same way", () => {
    expect(s.payloads[0]!.evidence).toBe("50 kg warhead");
    expect(s.sensors[0]!.evidence).toBe("an IR camera");
    expect(s.events.map((e) => e.evidence)).toEqual(["struck Odesa"]);
    expect(s.specs[0]!.evidence).toBe("40 km");
  });

  it("counts what each list held and what was dropped", () => {
    const items = countReplyItems(reply);
    expect(items.components).toEqual({ listed: 5, dropped: 2 });
    expect(items.events).toEqual({ listed: 2, dropped: 1 });
    expect(items.payloads).toEqual({ listed: 1, dropped: 0 });
    expect(items.systemExtractions).toEqual({ listed: 1, dropped: 0 });
    expect(droppedReplyItems(items)).toBe(3);
    for (const odd of [null, "text", [], { components: null }])
      expect(droppedReplyItems(countReplyItems(odd))).toBe(0);
  });

  it("counts what a system it could not read listed as lost with it", () => {
    const { name: _none, ...nameless } = reply.systemExtractions[0]!;
    void _none;
    const items = countReplyItems({ ...reply, systemExtractions: [nameless] });
    expect(items.systemExtractions).toEqual({ listed: 1, dropped: 1 });
    expect(items.payloads).toEqual({ listed: 1, dropped: 1 });
  });

  describe("when it files its readings under systems", () => {
    const range = { key: "range", value: 40, unit: "km", evidence: "40 km" };
    const speed = { key: "speed", value: 185, unit: "km/h", evidence: "185 km/h" };
    const mass = { key: "warhead", value: 50, unit: "kg", evidence: "50 kg" };
    const strike = { kind: "strike", evidence: "struck Odesa" };
    const read = (reply: object) => AIExtractionSchema.parse(reply);
    const slices = (reply: object) =>
      read(reply).systemExtractions.map((x) => [x.name, ...x.specs.map((s) => s.value)]);

    it("reads those that state something, and counts what the reply itself lists", () => {
      const filed = {
        name: "Geran-2",
        specs: [speed],
        systems: [
          { name: "Geran-2", confidence: 0.9, specs: [speed] },
          { name: "Geran-3", confidence: 0.8, specs: [range, { value: 1 }] },
          { name: "Gerbera", confidence: 0.8, specs: [], events: [] },
          "Lancet",
        ],
      };
      expect(slices(filed)).toEqual([
        ["Geran-2", 185],
        ["Geran-3", 40],
      ]);
      expect(read(filed).systems.map((x) => x.name)).toEqual([
        "Geran-2",
        "Geran-3",
        "Gerbera",
        "Lancet",
      ]);
      expect(countReplyItems(filed).specs).toEqual({ listed: 4, dropped: 1 });
    });

    it("leaves a reply that has readings of its own, or only names, as it is", () => {
      const systems = [{ name: "Geran-2", specs: [speed] }];
      const own = { name: "Geran-2", systems, systemExtractions: [{ name: "Geran-3" }] };
      expect(slices(own)).toEqual([["Geran-3"]]);
      expect(slices({ name: "Geran-2", systems: [{ name: "Geran-2" }, "Geran-3"] })).toEqual([]);
    });

    it("counts them as lost in a reply that names no primary system", () => {
      const nameless = { name: null, systems: [{ name: "Geran-2", specs: [speed] }] };
      expect(slices(nameless)).toEqual([]);
      expect(countReplyItems(nameless).specs).toEqual({ listed: 1, dropped: 1 });
    });

    it("gives the primary what its entry and the top level say, but not another system's", () => {
      const other = { name: "Geran-3", specs: [{ ...range, key: "max_range" }] };
      const top = {
        name: "Geran-2",
        matchId: "geran-2",
        origin: "RU",
        events: [],
        operators: [],
        specs: [speed, range],
      };
      for (const own of [
        { name: "Geran-2", specs: [speed, mass] },
        { name: "GERAN 2", specs: [mass], events: [strike], operators: ["RU"] },
        { name: "Герань-2", matchId: "geran-2", specs: mass },
        { name: "Geranium", aliases: ["Geran-2"], specs: [{ value: 1 }, mass] },
      ]) {
        const reply = read({ ...top, systems: [other, own] });
        const [mine, theirs] = reply.systemExtractions;
        expect(mine).toMatchObject({ name: "Geran-2", origin: "RU", topLevel: true });
        expect(mine!.specs.map((s) => s.value).sort()).toEqual([185, 50]);
        expect(mine!.events).toHaveLength(own.events ? 1 : 0);
        expect(mine!.operators).toEqual(own.operators ?? []);
        expect(theirs!.specs).toHaveLength(1);
        // A post that is not split is read from the top.
        expect(reply.specs.map((s) => s.value).sort()).toEqual([185, 40, 50]);
      }
    });

    it("does not take a system that shares a family alias for the primary", () => {
      const other = { name: "Geran-3", aliases: ["Geran"], specs: [range] };
      const top = { name: "Geran-2", aliases: ["Geran", "Geranium-2"], specs: [speed] };
      for (const systems of [["Geran-2", other], [other], [{ name: "Geran-2" }, other]]) {
        expect(slices({ ...top, systems })).toEqual([
          ["Geran-2", 185],
          ["Geran-3", 40],
        ]);
        // An alias both have would join the two again (mergeSystems).
        expect(read({ ...top, systems }).systemExtractions[0]!.aliases).toEqual(["Geranium-2"]);
      }
    });

    it("gives an entry without a confidence the reply's own", () => {
      const systems = [
        { name: "Geran-3", confidence: null, specs: [range] },
        { name: "Gerbera", confidence: 0.4, specs: [range] },
      ];
      expect(
        read({ name: "Geran-2", confidence: 0.95, systems }).systemExtractions.map(
          (s) => s.confidence,
        ),
      ).toEqual([0.95, 0.95, 0.4]);
    });

    it("never leaves another system's reading alone, to pass for the whole post's", () => {
      const other = { name: "Geran-3", specs: [range], events: [strike] };
      for (const specs of [[], [range]])
        for (const systems of [[other], [{ name: "Geran-2" }, other], ["Geran-2", other]])
          expect(slices({ name: "Geran-2", specs, systems })).toEqual([
            ["Geran-2"],
            ["Geran-3", 40],
          ]);
    });

    it("lets the other tier take back a figure that only the top level gave the primary", () => {
      const extraction = (reply: object): Extraction =>
        ({ ...read(reply), metadata: { schemaVersion: 2, engine: "ai", analyzedAt: "" } }) as never;
      const first = extraction({
        name: "Geran-2",
        specs: [speed, range],
        systems: [
          { name: "Geran-2", specs: [speed] },
          { name: "Geran-3", events: [strike] },
        ],
      });
      const second = extraction({
        name: "Geran-2",
        systemExtractions: [
          { name: "Geran-2", specs: [speed] },
          { name: "Geran-3", specs: [range] },
        ],
      });
      expect(
        combineExtractions(first, second).systemExtractions!.map((s) => [
          s.name,
          ...s.specs.map((x) => x.value),
        ]),
      ).toEqual([
        ["Geran-2", 185],
        ["Geran-3", 40],
      ]);
    });
  });

  it("adds the counts up for the Operations page, for the days asked about", () => {
    const analysis = {
      schemaVersion: 2,
      engine: "ai",
      analyzedAt: "",
      droppedObservations: 2,
      replyItems: countReplyItems(reply),
    };
    const r = replyItemRows(
      [
        { analysis, processedAt: "2026-12-24T00:00:00Z" },
        { analysis, processedAt: "2026-12-23T00:00:00Z" },
        { analysis, processedAt: "2026-12-01T00:00:00Z" },
        { processedAt: "2026-12-24T00:00:00Z" },
      ],
      "2026-12-20",
    );
    expect([r.posts, r.quoteMissing]).toEqual([2, 4]);
    expect(r.rows.find((x) => x.list === "components")).toEqual({
      list: "components",
      listed: 10,
      dropped: 4,
      posts: 2,
    });
  });
});

describe("the quote a part must have", () => {
  it("drops a part without one, and keeps a payload without one", () => {
    const { evidence: _none, ...bare } = part();
    void _none;
    const e = {
      components: [bare, part(), part({ evidence: "not in the post" })],
      payloads: [{ name: "Warhead" }],
    } as unknown as Extraction;
    expect(brakeObservations("Ракета з двигуном R500.", e)).toBe(2);
    expect(e.components).toEqual([part()]);
    expect(e.payloads).toHaveLength(1);
  });
});

describe("one part, one row", () => {
  const rule = part({ part: "Engine / motor", model: "R500", category: "propulsion" });
  const named = part({ manufacturer: "Рейнольдс", origin: "RU", category: "turbojet engine" });

  it("joins the engine rule's part and a model's, and keeps the one that names the maker", () => {
    expect(componentKey(rule)).toBe(componentKey(named));
    expect(componentKey(part({ part: "Camera", model: "X" }))).not.toBe(
      componentKey(part({ part: "Radio", model: "X" })),
    );
    const { components } = withObservations({}, { components: [rule, named] }, "p|1");
    expect(components).toEqual([{ ...named, sourceId: "p|1" }]);
  });

  it("keeps the other posts that state it, so one taken back leaves the rest", () => {
    const first = withObservations({}, { components: [rule] }, "p|1");
    const both = withObservations(first, { components: [named] }, "p|2");
    expect(both.components).toHaveLength(1);
    expect(both.components[0]).toMatchObject({ sourceId: "p|2", also: [{ sourceId: "p|1" }] });
    // Read again, the post is not a third.
    expect(withObservations(both, { components: [named] }, "p|2")).toEqual(both);

    const entry = drone("s-71", both);
    const without = (id: string) => withoutObservations(entry, (o) => o.sourceId === id);
    expect(without("p|2").components).toEqual([{ ...rule, sourceId: "p|1" }]);
    expect(without("p|1").components).toEqual([{ ...named, sourceId: "p|2" }]);
    expect(without("p|3")).toBe(entry);
    // Both posts are counted as reports of the part.
    const row = supplyPivot([entry]).components.find((r) => r.key === "r500");
    expect(row?.reportCount).toBe(2);
  });

  it("knows an engine's designation in either field, and joins nothing that only looks alike", () => {
    for (const same of ["Turbojet engine R500", "R500 engine", "двигун R500", "R-500"])
      expect(componentKey({ part: same })).toBe(componentKey(rule));
    for (const other of ["R500UR", "R500 clone", "Radio R500"])
      expect(componentKey({ part: other })).not.toBe(componentKey(rule));
  });

  it("keeps two named makers of one part as two rows, in one entry and in a merged one", () => {
    const chip = (manufacturer: string) =>
      part({ part: "Microcontroller", manufacturer, evidence: "" });
    const both = [chip("STMicroelectronics"), chip("Texas Instruments")];
    const { components } = withObservations({}, { components: both }, "p|1");
    expect(components.map((c) => c.manufacturer)).toEqual(both.map((c) => c.manufacturer));
    const group = virtualEntry(both.map((c, i) => drone(`m-${i}`, { components: [c] })));
    expect(group.components).toHaveLength(2);
    // One that names no maker is the same part.
    expect(
      withObservations({ components }, { components: [chip("Unknown")] }, "p|2").components,
    ).toHaveLength(2);
  });

  it("counts every post of a merged entry's parts and sensors", () => {
    const member = (id: string, sourceId: string) =>
      drone(id, {
        components: [{ ...named, sourceId }],
        sensors: [{ name: "Camera", category: "camera", sourceId }],
      });
    const group = virtualEntry([member("a", "p|1"), member("b", "p|2")]);
    expect(supplyPivot([group]).components[0]!.reportCount).toBe(2);
    expect(groupSensors(group.sensors!)[0]!.reports).toBe(2);
  });

  it("does not count a row stored without its post as one more report", () => {
    const reports = (held: SupplyComponent, read = held) => {
      const d = drone("x", withObservations({ components: [held] }, { components: [read] }, "p|1"));
      // The row stays when the post is taken back: nobody knows that it was that post's.
      expect(withoutObservations(d, (o) => o.sourceId === "p|1").components).toEqual([held]);
      return supplyPivot([d]).components[0]!.reportCount;
    };
    expect(reports(rule)).toBe(1);
    expect(reports({ ...rule, evidence: "" }, rule)).toBe(1);
    expect(reports({ ...rule, evidence: "another quote" }, rule)).toBe(2);
    // It still says who makes the part.
    const seeded = { ...rule, manufacturer: "WB Electronics", evidence: "" };
    const d = drone("x", withObservations({ components: [seeded] }, { components: [rule] }, "p|1"));
    expect(supplyPivot([d]).components[0]!.makers).toContain("WB Electronics");
    const camera = { name: "Camera", category: "camera" as const };
    const { sensors } = withObservations({ sensors: [camera] }, { sensors: [camera] }, "p|1");
    expect(groupSensors(sensors)[0]!.reports).toBe(1);
  });

  it("holds a bounded number of other posts", () => {
    let held = withObservations({}, {}, "p|0");
    for (let i = 0; i < 20; i++) held = withObservations(held, { components: [named] }, `p|${i}`);
    expect(held.components[0]!.also).toHaveLength(MAX_ALSO);
  });

  it("undoes a merge recorded with the key parts had before", () => {
    const entry = drone("s-71", { components: [{ ...rule, sourceId: "p|1" }] });
    const old = new Set(["component|engine / motor|unknown|r500"]);
    expect(withoutFacts(entry, old).components).toEqual([]);
    expect(withoutFacts(entry, factKeys(entry)).components).toEqual([]);
    const kept = { ...entry.components[0]!, kept: { by: "analyst" as const, at: "x" } };
    expect(withoutFacts({ ...entry, components: [kept] }, old).components).toEqual([kept]);
  });
});

describe("an undone merge", () => {
  const read = (id: string, dispatchId: string, over: Partial<Extraction>): Candidate => ({
    id,
    raw: "a Chinese DLE60 two-stroke engine, 50 kg warhead",
    source: `Post ${dispatchId}`,
    dispatchId,
    createdAt: "2026-12-20T10:00:00Z",
    tier: 1,
    status: "pending",
    extraction: {
      name: "Garpiya",
      aliases: [],
      operators: [],
      specs: [],
      rfBands: [],
      components: [],
      confidence: 0.9,
      rationale: "",
      ...over,
    },
  });
  const states = {
    components: [part({ part: "DLE60", evidence: "Chinese DLE60" })],
    payloads: [{ name: "Warhead", evidence: "50 kg warhead" }],
  };
  /** The entry after the readings are merged in turn, and the readings as they are stored then. */
  const merged = (...readings: Candidate[]) => {
    const drones = repo([drone("garpiya", { name: "Garpiya" })]);
    let stored = readings;
    const candidates = {
      list: () => stored,
      update: (id: string, patch: Partial<Candidate>) => {
        stored = stored.map((c) => (c.id === id ? { ...c, ...patch } : c));
      },
    } as unknown as CandidateRepository;
    for (const c of readings) mergeInto(c, "garpiya", { drones, candidates });
    return { entry: drones.get("garpiya")!, stored };
  };
  const counts = (d: Drone | undefined) => [d?.components.length, d?.payloads?.length];

  it("leaves what another reading of the same post put there", () => {
    const { entry, stored } = merged(
      read("c-1", "p|1", states),
      read("c-2", "p|1", { operators: ["RU"] }),
    );
    expect(counts(entry)).toEqual([1, 1]);
    expect(counts(undoMerges(entry, new Set(["c-2"]), stored))).toEqual([1, 1]);
    expect(counts(undoMerges(entry, new Set(["c-1"]), stored))).toEqual([0, 0]);
  });

  it("leaves an earlier reading of the post what the undone one had said more fully", () => {
    const fuller = [{ ...states.components[0]!, manufacturer: "DLE" }];
    const { entry, stored } = merged(
      read("c-1", "p|1", states),
      read("c-2", "p|1", { components: fuller }),
    );
    expect(entry.components).toEqual([{ ...fuller[0], sourceId: "p|1" }]);
    const after = undoMerges(entry, new Set(["c-2"]), stored)!;
    expect(after.components).toEqual([{ ...states.components[0], sourceId: "p|1" }]);
    expect(undoMerges(after, new Set(["c-1"]), stored)!.components).toEqual([]);
    // The same when the pipeline merged the first as it read it, which leaves no line.
    const unlined = { ...entry, evolution: entry.evolution.slice(1) };
    const auto = stored.map((c) => (c.id === "c-1" ? { ...c, resolvedBy: "auto" as const } : c));
    expect(undoMerges(unlined, new Set(["c-2"]), auto)!.components).toHaveLength(1);
  });

  it("takes out one post's word for a part and leaves the other's", () => {
    const { entry, stored } = merged(read("c-1", "p|1", states), read("c-2", "p|2", states));
    expect(entry.components[0]).toMatchObject({ sourceId: "p|1", also: [{ sourceId: "p|2" }] });
    for (const [undone, left] of [
      ["c-1", "p|2"],
      ["c-2", "p|1"],
    ] as const) {
      const after = undoMerges(entry, new Set([undone]), stored)!;
      expect(after.components).toEqual([{ ...states.components[0], sourceId: left }]);
      expect(after.payloads).toEqual([{ ...states.payloads[0], sourceId: left }]);
    }
  });
});

describe("a post that is read again", () => {
  const mine = part({ part: "DLE60", evidence: "Chinese DLE60", sourceId: "p|1" });

  it("takes its parts, payloads and sensors back, but not an analyst's or another post's", async () => {
    const kept = part({
      part: "Autopilot",
      sourceId: "p|1",
      kept: { by: "analyst", at: "2026-12-20" },
    });
    const other = part({ part: "Radio", sourceId: "p|2" });
    const drones = repo([
      drone("garpiya", {
        components: [mine, kept, other],
        payloads: [
          { name: "Warhead", sourceId: "p|1", also: [{ name: "Warhead", sourceId: "p|2" }] },
        ],
        sensors: [{ name: "Camera", category: "camera", sourceId: "p|1" }],
      }),
    ]);
    const staged = stageReanalysis(post(), drones);
    expect(drones.get("garpiya")!.components).toHaveLength(3);
    await staged.commit();
    const after = drones.get("garpiya")!;
    expect(after.components).toEqual([kept, other]);
    expect(after.payloads).toEqual([{ name: "Warhead", sourceId: "p|2" }]);
    expect(after.sensors).toEqual([]);
  });

  it("knows a part stored without its post by the quote, only on an entry it was filed on", () => {
    const { sourceId: _none, ...orphan } = mine;
    void _none;
    const seed = part({ part: "MCU STM32", evidence: "" });
    const drones = repo([
      drone("garpiya", { components: [orphan, seed] }),
      drone("molniya", { components: [orphan] }),
    ]);
    const staged = stageReanalysis(post(), drones).drones;
    expect(staged.get("garpiya")!.components).toEqual([seed]);
    expect(staged.get("molniya")!.components).toEqual([orphan]);
  });

  it("keeps what the new reading says nothing about, while the post still holds its quote", async () => {
    const text = "The Garpiya has a Chinese DLE60 engine and a 50 kg warhead.";
    const held = [
      mine,
      part({ part: "Radio", evidence: "a radio since edited out", sourceId: "p|1" }),
    ];
    const warhead = { name: "Warhead", evidence: "50 kg warhead", sourceId: "p|1" };
    const read = (id: string, over: Partial<Extraction>) =>
      ({ resolvedInto: id, extraction: { components: [], ...over } }) as unknown as Candidate;
    const reread = async (says: Partial<Drone>, reading = [read("garpiya", says as object)]) => {
      const drones = repo([drone("garpiya", { components: held, payloads: [warhead] })]);
      const staged = stageReanalysis(post({ text }), drones);
      const write = (d: Drone): Drone => ({ ...d, ...says, summary: "read again" });
      staged.drones.upsert(write(staged.drones.get("garpiya")!), write);
      await staged.commit(reading);
      return drones.get("garpiya")!;
    };
    const silent = await reread({});
    expect(silent.components).toEqual([mine]);
    expect(silent.payloads).toEqual([warhead]);
    // A list the new reading does fill stands alone.
    const camera = part({ part: "Camera", sourceId: "p|1" });
    expect((await reread({ components: [camera] })).components).toEqual([camera]);
    // Filed on another system now: it does not stay here as well.
    const moved = read("orlan", { payloads: [warhead] });
    expect((await reread({}, [read("garpiya", {}), moved])).payloads).toEqual([]);
    // Not about this system any more.
    expect((await reread({}, [read("orlan", {})])).payloads).toEqual([]);
  });

  it("keeps it on an entry merged into the one the new reading is filed on", async () => {
    const warhead = { name: "Warhead", evidence: "DLE60", sourceId: "p|1" };
    const drones = repo([
      drone("garpiya"),
      drone("garpiya-old", { mergedInto: "garpiya", payloads: [warhead] }),
    ]);
    const filed = { resolvedInto: "garpiya", extraction: { components: [] } };
    await stageReanalysis(post(), drones).commit([filed as unknown as Candidate]);
    expect(drones.get("garpiya-old")!.payloads).toEqual([warhead]);
  });

  it("knows an entry the post was filed on from the queue", () => {
    const { sourceId: _none, ...orphan } = mine;
    void _none;
    const drones = repo([drone("garpiya", { components: [orphan] })]);
    const staged = (filedOn?: Set<string>) =>
      stageReanalysis(post({ droneIds: [] }), drones, filedOn).drones.get("garpiya")!.components;
    expect(staged()).toHaveLength(1);
    expect(staged(new Set(["garpiya"]))).toEqual([]);
  });

  it("finds the post on the parts of an entry the post created", () => {
    const drones = repo([]);
    const candidates = { list: () => [], update() {} } as unknown as CandidateRepository;
    const { sourceId: _none, ...read } = mine;
    void _none;
    const made = promote(
      {
        id: "c-1",
        raw: post().text,
        source: "Post",
        dispatchId: "p|1",
        createdAt: "",
        tier: 1,
        status: "pending",
        extraction: {
          name: "Garpiya",
          aliases: [],
          operators: [],
          specs: [],
          rfBands: [],
          components: [read],
          payloads: [{ name: "Warhead" }],
          confidence: 0.9,
          rationale: "",
        },
      },
      { drones, candidates },
    );
    expect(made.components).toEqual([mine]);
    expect(made.payloads).toEqual([{ name: "Warhead", sourceId: "p|1" }]);
    expect(made.sensors).toBeUndefined();
  });
});

describe("the engine rule", () => {
  const parts = async (text: string) =>
    (
      await new HeuristicExtractor(1).extract(text, [drone("molniya", { name: "Molniya-13" })])
    ).components!.map((c) => c.model);

  it("reads a designation as an engine, and not a class or a system the catalogue has", async () => {
    expect(await parts("The drone is powered by a Mado MD-550 engine.")).toEqual(["Mado MD-550"]);
    expect(await parts("Eurodrone is a twin-engine Large Long Endurance drone.")).toEqual([]);
    expect(await parts("The twin-engine Molniya-13 drone was shot down.")).toEqual([]);
  });

  const rule = (model: string, over: Partial<SupplyComponent> = {}) =>
    part({
      part: "Engine / motor",
      model,
      category: "propulsion",
      evidence: `engine ${model}`,
      ...over,
    });

  it("does not take a maker or a name after 'powered by' for the aircraft", async () => {
    for (const maker of ["Rolls-Royce", "Motor Sich", "Williams International"])
      expect(await parts(`The aircraft is powered by ${maker} units.`)).toHaveLength(1);
    const names = new Set<string>();
    expect(isEngineMisread(rule("SPARTAN", { evidence: "powered by SPARTAN" }), names)).toBe(false);
    expect(isEngineMisread(rule("Rolls-Royce"), names)).toBe(false);
    expect(isEngineMisread(rule("Dominion Dynamics"), names)).toBe(true);
    expect(isEngineMisread(rule("UAV", { evidence: "powered by UAV" }), names)).toBe(true);
  });

  it("reads a specification line as the engine's name", async () => {
    expect(await parts("Falcon drone. Wingspan 3 m, engine: Zongshen")).toEqual(["Zongshen"]);
  });

  it("knows a feature of the airframe from a part mounted on it", () => {
    const feature = (name: string, manufacturer = "Unknown") =>
      isAirframeFeature({ part: name, manufacturer });
    for (const yes of ["Radome", "Tail Intake", "air intakes (DSI)", "Носовий обтічник"])
      expect(feature(yes)).toBe(true);
    for (const no of ["Radome-mounted antenna", "Fuselage-mounted camera", "Camera"])
      expect(feature(no)).toBe(false);
    expect(feature("Radome", "Saint-Gobain")).toBe(false);
  });

  it("leaves a payload one of its posts states properly", () => {
    const count = {
      name: "Missiles",
      quantity: 600,
      evidence: "600 missiles were launched",
      sourceId: "p|1",
    };
    const load = {
      name: "Missiles",
      quantity: 600,
      evidence: "it carries 600 missiles",
      sourceId: "p|2",
    };
    const left = (payloads: Drone["payloads"]) =>
      repairCategories(drone("x", { payloads: payloads! })).payloads;
    // Unset: the repair has nothing to change.
    expect(left([{ ...count, also: [load] }])).toBeUndefined();
    expect(left([count])).toEqual([]);
  });

  it("is repaired where it was stored, with a way back that holds", () => {
    const wrong = rule("Molniya-13", { sourceId: "p|1" });
    const right = [rule("DLE60"), rule("Telefly jet engine", { manufacturer: "Telefly" })];
    // Not the rule's: a model named it, and its name may well have no designation.
    const models = part({ part: "Merlin", category: "propulsion" });
    const drones = repo([
      drone("molniya", { name: "Molniya-13" }),
      drone("molniya-2", { components: [wrong, ...right, models] }),
    ]);
    const rep = repairCatalog(drones, noDeals);
    expect(drones.get("molniya-2")!.components).toEqual([...right, models]);
    const event = repairLedgerEntry(rep)!;
    expect(event.after.componentsDropped).toBe(1);
    const [row] = repairRemovals(JSON.parse(JSON.stringify(event.before)));
    expect(row).toMatchObject({ kind: "component", droneId: "molniya-2", part: wrong });

    if (row?.kind !== "component") throw new Error("no part to put back");
    restoreComponent(row.droneId, row.part, { drones }, "2026-12-25T00:00:00Z");
    expect(drones.get("molniya-2")!.components).toHaveLength(4);
    expect(repairCatalog(drones, noDeals).removed.components).toEqual([]);
  });
});

describe("posts read while parts were dropped", () => {
  const read = (over: Partial<RawDispatch> = {}) =>
    post({
      pipelineVersion: PIPELINE_VERSION,
      analysis: { schemaVersion: 2, engine: "combined", analyzedAt: "" },
      ...over,
    });
  const queue = (rows: RawDispatch[]) =>
    ({
      list: () => rows,
      update: (id: string, patch: Partial<RawDispatch>) => {
        rows = rows.map((d) => (d.id === id ? { ...d, ...patch } : d));
      },
    }) as unknown as DispatchRepository;
  const handedBack = (over: Partial<RawDispatch>) => requeueForParts(queue([read(over)]), 25);

  it("are handed back once", () => {
    const d = queue([read(), read({ id: "p|2" })]);
    expect(requeueForParts(d, 1)).toBe(1);
    expect(d.list().filter((x) => x.reanalyze && x.partsRequeuedAt)).toHaveLength(1);
    expect(requeueForParts(d, 25)).toBe(1);
    // Read again under the same version, by a reading that may not have counted.
    for (const x of d.list()) d.update(x.id, { status: "processed", reanalyze: false });
    expect(requeueForParts(d, 25)).toBe(0);
    expect(requeueForParts(queue([read()]), -3)).toBe(0);
  });

  it("only when they name parts, were read by a model under this version, and lost them", () => {
    expect(handedBack({ text: "Мікросхеми з Китаю знайшли в дроні." })).toBe(1);
    expect(handedBack({ text: "A drone was shot down over Odesa." })).toBe(0);
    expect(handedBack({ pipelineVersion: "drone-osint-v8/2" })).toBe(0);
    expect(
      handedBack({ analysis: { schemaVersion: 2, engine: "heuristic", analyzedAt: "" } }),
    ).toBe(0);
    expect(
      handedBack({
        analysis: { schemaVersion: 2, engine: "ai", analyzedAt: "", replyItems: {} },
      }),
    ).toBe(0);
  });

  it("not because of who read the picture", () => {
    const image = { asset: "a".repeat(64), model: "nemotron", provider: "nvidia", at: "" };
    expect(handedBack({ text: "Over Odesa", imageText: [{ ...image, text: "Range 40 km" }] })).toBe(
      0,
    );
    expect(handedBack({ text: "Over Odesa", imageText: [{ ...image, text: "STM32F4" }] })).toBe(1);
  });
});
