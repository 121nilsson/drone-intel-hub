import { describe, expect, it } from "vitest";
import {
  archiveTerms,
  buildRecallReport,
  inceptionBucket,
  matchReference,
  ratio,
  type ArchiveState,
  type ReferenceSystem,
} from "@/entities/drone/recall";
import type { Drone } from "@/entities/drone/types";

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "IR",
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

const system = (qid: string, en: string, over: Partial<ReferenceSystem> = {}): ReferenceSystem => ({
  qid,
  labels: { en },
  aliases: [],
  origin: "IR",
  class: "Air",
  ...over,
});

const META = { generatedAt: "2026-12-14T01:40:00Z", truncated: false, asked: 0, answered: true };

describe("matchReference", () => {
  it("matches by alias, by Cyrillic spelling and by stored Wikidata id", () => {
    const catalogue = [
      drone("a", "Geran-2", { aliases: ["Shahed-136"] }),
      drone("b", "Lancet-3", { cyrillic: "Ланцет-3" }),
      drone("c", "Some other name", {
        reference: {
          wikidataId: "Q300",
          alsoIds: [],
          lang: "en",
          title: "X",
          revisionId: 1,
          url: "",
          license: "CC BY-SA 4.0",
          importedAt: "",
        },
      }),
    ];
    const m = matchReference(
      [
        system("Q1", "Shahed-136"),
        system("Q2", "ZALA Lancet", { labels: { ru: "Ланцет-3" } }),
        system("Q300", "Unrelated label"),
      ],
      catalogue,
    );
    expect(m.map((x) => x.droneId)).toEqual(["a", "b", "c"]);
    expect(m.map((x) => x.by)).toEqual(["name", "name", "wikidata"]);
  });

  it("does not match a numbered sibling", () => {
    const m = matchReference([system("Q4", "Shahed-131")], [drone("a", "Shahed-136")]);
    expect(m[0]?.droneId).toBeUndefined();
  });

  it("counts an entry the reference import made as imported, not earned", () => {
    const imported = drone("a", "Bayraktar TB2", {
      evolution: [
        {
          date: "2026-01-01",
          kind: "other",
          description: "Imported from Wikipedia (Bayraktar TB2)",
          source: "https://en.wikipedia.org/wiki/Bayraktar_TB2",
        },
      ],
    });
    const earned = drone("b", "Orlan-10");
    const matches = matchReference(
      [system("Q5", "Bayraktar TB2", { origin: "TR" }), system("Q6", "Orlan-10", { origin: "RU" })],
      [imported, earned],
    );
    const report = buildRecallReport(matches, new Map(), META);
    expect(report.overall.catalogued_by_import).toBe(1);
    expect(report.overall.catalogued).toBe(1);
    expect(report.overall.recall).toEqual({ num: 1, den: 2, ratio: 0.5 });
  });
});

describe("buildRecallReport", () => {
  const matches = matchReference(
    [
      system("Q1", "Geran-2", { inceptionYear: 2022 }),
      system("Q2", "Mohajer-6", { origin: "IR", inceptionYear: 2018 }),
      system("Q3", "Skyguard", { origin: "UA" }),
      system("Q4", "Ghostline", { origin: "UA", inceptionYear: 2024 }),
    ],
    [drone("a", "Geran-2")],
  );

  it("tells a pipeline miss from a collection miss and keeps archive-unknown apart", () => {
    const archive = new Map<string, ArchiveState>([
      ["Q2", "named"],
      ["Q3", "not_named"],
    ]);
    const r = buildRecallReport(matches, archive, META);
    const byQid = Object.fromEntries(r.missing.map((m) => [m.qid, m.outcome]));
    expect(byQid).toEqual({ Q2: "seen_not_catalogued", Q3: "never_seen", Q4: "missing" });
    expect(r.overall.recall).toEqual({ num: 1, den: 4, ratio: 0.25 });
    expect(r.overall.seen).toEqual({ num: 2, den: 4, ratio: 0.5 });
    expect(r.overall.missing).toBe(1);
  });

  it("with no archive answer nothing is called never seen", () => {
    const r = buildRecallReport(matches, new Map(), { ...META, answered: false });
    expect(r.missing.every((m) => m.outcome === "missing")).toBe(true);
    expect(r.overall.never_seen).toBe(0);
  });

  it("breaks down by country and inception bucket with numerator and denominator", () => {
    const r = buildRecallReport(matches, new Map(), META);
    const ua = r.byCountry.find((c) => c.key === "UA")!;
    expect(ua.recall).toEqual({ num: 0, den: 2, ratio: 0 });
    expect(r.byInception.find((b) => b.key === "2020-2022")?.recall.num).toBe(1);
    expect(r.byInception.find((b) => b.key === "unknown")?.total).toBe(1);
  });

  it("gives no ratio for an empty denominator", () => {
    expect(ratio(0, 0)).toEqual({ num: 0, den: 0, ratio: null });
    const r = buildRecallReport(matches, new Map(), META);
    const empty = r.byInception.find((b) => b.key === "before 2015")!;
    expect(empty.total).toBe(0);
    expect(empty.recall.ratio).toBeNull();
    expect(empty.seen.ratio).toBeNull();
  });
});

describe("helpers", () => {
  it("buckets years", () => {
    expect([2014, 2015, 2019, 2020, 2022, 2023, undefined].map(inceptionBucket)).toEqual([
      "before 2015",
      "2015-2019",
      "2015-2019",
      "2020-2022",
      "2020-2022",
      "2023+",
      "unknown",
    ]);
  });

  it("does not ask the archive about names too short or generic to mean anything", () => {
    const s = system("Q9", "X-1", { aliases: ["Interceptor drones", "Nemesis-9"] });
    expect(archiveTerms(s)).toEqual(["Nemesis-9"]);
  });
});
