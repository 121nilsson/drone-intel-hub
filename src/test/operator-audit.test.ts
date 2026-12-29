import { describe, expect, it } from "vitest";
import { combineExtractions } from "@/entities/drone/extraction-gates";
import { factKeys, withoutFacts } from "@/entities/drone/intake-record";
import { mergeDroneIntelligence } from "@/entities/drone/merge-intelligence";
import {
  guessedOperators,
  operatorsFor,
  outvotedOperators,
  type OperatorReport,
} from "@/entities/drone/operator-audit";
import type { Candidate, Drone, Extraction, SystemExtraction } from "@/entities/drone/types";
import { repairRemovals } from "@/features/autonomy/repair-removals";
import type {
  CandidateRepository,
  DroneRepository,
  ProcurementRepository,
} from "@/shared/contracts/repository";
import { restoreOperator } from "@/shared/infra/catalog/repair-restore";
import { HeuristicExtractor } from "@/shared/infra/heuristic-ai";
import { promote } from "@/shared/infra/ingest/pipeline";
import { repairCatalog, repairLedgerEntry } from "@/shared/infra/ingest/repair-catalog";

/**
 * A country a post mentions is not one that uses the system it names. The quotes are from the posts
 * that made HACM, F-35A and others Russian in the live catalogue on 2026-12-28.
 */

const HACM =
  "ВВС США впервые провели лётное испытание перспективной HACM – Hypersonic Attack Cruise Missile. " +
  "5 октября австралийский F/A-18F «сбросил» опытный образец над полигоном в Австралии. " +
  "На этом фоне особенно хорошо видна разница в сроках. Россия... Читать полностью на ДЗЕН";
const F35A =
  "Уночі 28 грудня чотири американські F-35A скинули 32 плануючі бомби на військову верф. " +
  "Росія засудила удар.";
const HUMVEE =
  "AM General to showcase redesigned HUMVEE with new powertrain at AUSA 2026. Yandex halted " +
  "operations, disrupting services in several Russian regions.";

const drone = (id: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "US",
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

const part = (name: string, operators?: string[], matchId?: string): SystemExtraction => ({
  name,
  specs: [],
  rfBands: [],
  confidence: 0.9,
  ...(operators ? { operators } : {}),
  ...(matchId ? { matchId } : {}),
});

const reading = (over: Partial<Extraction>): Extraction => ({
  aliases: [],
  operators: [],
  specs: [],
  rfBands: [],
  confidence: 0.9,
  rationale: "",
  ...over,
});

/** How the HACM post was stored: the guess at the top, the model's own answer in the part. */
const storedHacm = reading({
  name: "HACM",
  operators: ["RU", "US", "AU"],
  systemExtractions: [part("HACM", ["US", "AU"])],
});

describe("reading an operator", () => {
  it.each([HACM, F35A, HUMVEE])("the local reader states none: %s", async (post) => {
    expect((await new HeuristicExtractor(1).extract(post, [])).operators).toEqual([]);
  });

  it("leaves the model's operators alone when the readings are combined", async () => {
    const local = await new HeuristicExtractor(1).extract(HACM, []);
    const model = reading({
      name: "HACM",
      operators: ["US", "AU"],
      systemExtractions: [part("HACM", ["US", "AU"])],
      metadata: { schemaVersion: 2, engine: "ai", analyzedAt: "" },
    });
    expect(combineExtractions(local, model).operators).toEqual(["US", "AU"]);
  });

  it.each([["PL"], ["UA"]])("keeps %s when the model states it only at the top", (code) => {
    // The local reader writes a part for a catalogue match, and it has no operators field.
    const local = reading({
      name: "Bayraktar TB2",
      matchId: "tb2",
      systemExtractions: [part("Bayraktar TB2", undefined, "tb2")],
    });
    const model = reading({
      name: "Bayraktar TB2",
      operators: [code],
      metadata: { schemaVersion: 2, engine: "ai", analyzedAt: "" },
    });
    const combined = combineExtractions(local, model);
    expect(operatorsFor(combined, { id: "tb2", name: "Bayraktar TB2" })).toEqual([code]);
  });

  it("keeps the model's answer when only another system has a part", () => {
    // Kolibri 10 Advance: the model gave UA at the top, and a part for its guidance module only.
    const model = reading({
      name: "Kolibri",
      operators: ["UA"],
      systemExtractions: [part("Aura AI", ["UA"])],
      metadata: { schemaVersion: 2, engine: "ai", analyzedAt: "" },
    });
    const combined = combineExtractions(reading({}), model);
    expect(operatorsFor(combined, { name: "Kolibri" })).toEqual(["UA"]);
    // A guess stored before the fix is still told from it when the post is read again.
    const old = reading({ name: "Kolibri", operators: ["RU"] });
    expect(operatorsFor(combineExtractions(old, model), { name: "Kolibri" })).toEqual([]);
  });

  it("reads the top when no part is the model's, without the countries the guess could name", () => {
    // Stored before the fix: "Sweden has deployed Patriot to Poland ... Russia".
    const stored = reading({
      name: "Patriot",
      operators: ["RU", "SE"],
      systemExtractions: [part("Patriot", undefined, "patriot")],
    });
    expect(operatorsFor(stored, { id: "patriot", name: "Patriot" })).toEqual(["SE"]);
  });

  it("files a promoted system with its own operators", () => {
    let filed: Drone | undefined;
    const drones = {
      list: () => [],
      get: () => undefined,
      upsert: (d: Drone) => {
        filed = d;
      },
    } as unknown as DroneRepository;
    const candidate = {
      id: "c1",
      status: "pending",
      source: "Wargonzo",
      createdAt: "",
      raw: HACM,
      extraction: storedHacm,
    } as Candidate;
    const candidates = { list: () => [candidate], update: () => {}, upsert: () => {} };
    promote(candidate, { drones, candidates: candidates as unknown as CandidateRepository });
    expect(filed?.operators).toEqual(["US", "AU"]);
  });

  it("takes the system's own part, not the list of the post", () => {
    expect(operatorsFor(storedHacm, { name: "HACM" })).toEqual(["US", "AU"]);
    // One system's part taken out of its post has no parts of its own.
    expect(operatorsFor(reading({ operators: ["UA"] }), { name: "Sting" })).toEqual(["UA"]);
    // The entry's own id finds the part whatever the post called the system.
    const digest = reading({
      operators: ["RU"],
      systemExtractions: [part("Lightning II", ["NL"], "f-35a"), part("S-400", ["RU"])],
    });
    expect(operatorsFor(digest, { id: "f-35a", name: "F-35A" })).toEqual(["NL"]);
    expect(operatorsFor(digest, { name: "HIMARS" })).toEqual([]);
  });

  it("does not merge the guess a queued reading still carries", () => {
    expect(mergeDroneIntelligence(drone("HACM"), storedHacm).operators).toEqual(["US", "AU"]);
  });
});

describe("stored operators no report states", () => {
  const hacm = { extraction: storedHacm, raw: HACM };

  it("names the guess and nothing a report states", () => {
    expect(guessedOperators(drone("HACM", { operators: ["RU", "US", "AU"] }), [hacm])).toEqual([
      "RU",
    ]);
  });

  it("keeps it when any other report states it", () => {
    const captured = { extraction: reading({ name: "HACM", operators: ["RU"] }), raw: "" };
    const d = drone("HACM", { operators: ["RU", "US", "AU"] });
    expect(guessedOperators(d, [hacm, captured])).toEqual([]);
  });

  it("finds one whose post has been read again since", () => {
    const reread = {
      extraction: reading({ name: "HUMVEE", operators: ["US"] }),
      raw: HUMVEE,
    };
    // Ukraine uses it too, but nothing here explains where that came from: left as it is.
    const d = drone("HUMVEE", { operators: ["US", "RU", "UA"] });
    expect(guessedOperators(d, [reread])).toEqual(["RU"]);
    // The country it comes from is its likeliest user, and an unknown origin settles nothing.
    expect(guessedOperators({ ...d, origin: "RU" }, [reread])).toEqual([]);
    expect(guessedOperators({ ...d, origin: "??" }, [reread])).toEqual([]);
  });

  it("leaves what a person, the starting data or a reference article may have given", () => {
    const guess = {
      extraction: reading({ operators: ["UA"], systemExtractions: [part("x", [])] }),
      raw: "Ukraine",
    };
    const kept = [{ code: "UA", by: "analyst" as const, at: "" }];
    expect(guessedOperators(drone("x", { operators: ["UA"] }), [guess])).toEqual(["UA"]);
    expect(
      guessedOperators(drone("x", { operators: ["UA"], operatorsKept: kept }), [guess]),
    ).toEqual([]);
    expect(guessedOperators(drone("magura-v5", { operators: ["UA"] }), [guess])).toEqual([]);
    const reference = {
      wikidataId: "Q1",
      alsoIds: [],
      lang: "en" as const,
      title: "",
      revisionId: 1,
      url: "",
      license: "CC BY-SA 4.0" as const,
      importedAt: "",
    };
    // Bayraktar TB2: Turkish, used by Ukraine according to its article, and no report says so.
    const tb2 = drone("tb2", { origin: "TR", operators: ["UA"], reference });
    expect(guessedOperators(tb2, [{ extraction: reading({}), raw: "Ukraine" }])).toEqual([]);
    // The import would fill an emptied list again, so the guess stands there too, also when the
    // article names both sides of the war.
    expect(guessedOperators(tb2, [guess])).toEqual([]);
    expect(guessedOperators({ ...tb2, operators: ["UA", "RU"] }, [guess])).toEqual([]);
    // Russia on a Ukrainian system Ukraine uses is the post naming the opponent.
    const sting = drone("sting", { origin: "UA", operators: ["UA", "RU"], reference });
    const strike = {
      extraction: reading({ operators: ["RU"], systemExtractions: [part("sting", ["UA"])] }),
      raw: "",
    };
    expect(guessedOperators(sting, [strike])).toEqual(["RU"]);
  });

  it("leaves the country the system comes from", () => {
    // RAVEN: "developed for Ukraine", and the model's part gives no operator.
    const guess = {
      extraction: reading({ operators: ["UA"], systemExtractions: [part("RAVEN", [])] }),
      raw: "Ukraine",
    };
    const raven = drone("RAVEN", { origin: "UA", operators: ["UA"] });
    expect(guessedOperators(raven, [guess])).toEqual([]);
    expect(guessedOperators({ ...raven, origin: "??" }, [guess])).toEqual(["UA"]);
  });

  it("says nothing about an entry with no report or a country the rule could not name", () => {
    expect(guessedOperators(drone("x", { operators: ["RU"] }), [])).toEqual([]);
    const top = reading({ operators: ["HR"], systemExtractions: [part("TOPAZ")] });
    const d = drone("TOPAZ", { operators: ["HR"] });
    expect(guessedOperators(d, [{ extraction: top, raw: "" }])).toEqual([]);
  });
});

describe("the opposing side a model read as a user", () => {
  const says = (operators: string[], raw: string): OperatorReport => ({
    extraction: reading({ operators }),
    raw,
  });
  const many = (code: string, n: number) =>
    Array.from({ length: n }, (_, i) => says([code], `report ${i}`));
  const INTERCEPTED =
    "Ukraine’s robotic air defence turrets have intercepted Geran-4 and Geran-5 drones, according " +
    "to the country’s Ministry of Defence";
  const geran = drone("Geran-5", { origin: "RU", operators: ["RU", "UA"] });

  it("names it when three reports for each that lists it give the system's own side", () => {
    const reports = [...many("RU", 3), says(["UA"], INTERCEPTED)];
    expect(outvotedOperators(geran, reports)).toEqual(["UA"]);
    expect(outvotedOperators(geran, [...reports, says(["RU", "UA"], "another")])).toEqual([]);
    expect(outvotedOperators(geran, reports.slice(1))).toEqual([]);
    // One post read three times is one report.
    const again = [says(["RU"], "x"), says(["RU"], "x"), says(["RU"], "x")];
    expect(outvotedOperators(geran, [...again, says(["UA"], INTERCEPTED)])).toEqual([]);
  });

  it("works for either side", () => {
    const hit =
      "российские FPV-дроны поразили автоматическую пулемётную турель Sky Sentinel с 12,7-мм";
    const turret = drone("Sky Sentinel", { origin: "UA", operators: ["UA", "RU"] });
    expect(outvotedOperators(turret, [...many("UA", 11), says(["UA", "RU"], hit)])).toEqual(["RU"]);
  });

  it("keeps one a post says has the system", () => {
    const radar = drone("P-18 Terek", {
      aliases: ["P-18"],
      origin: "RU",
      operators: ["UA", "RU"],
    });
    const used =
      "одним из пораженных радаров стал используемая украинской армией РЛС П-18 «Терек».";
    expect(outvotedOperators(radar, [...many("RU", 5), says(["UA"], used)])).toEqual([]);
    // Constructed: a captured one, however many reports give the other side.
    const captured = "Ukrainian forces used a captured Geran-5 against a depot.";
    const reports = [...many("RU", 90), says(["UA"], INTERCEPTED), says(["UA"], captured)];
    expect(outvotedOperators(geran, reports)).toEqual([]);
  });

  it("keeps one a reading since prompt v9 gives, however many reports give the other side", () => {
    const reads = (promptVersion: string): OperatorReport => ({
      extraction: reading({
        operators: ["UA"],
        metadata: { schemaVersion: 2, engine: "ai", analyzedAt: "", promptVersion },
      }),
      raw: "The dozen Typhoons would join MiG-29s, Su-27s and Su-24s.",
    });
    const jet = drone("Su-24", { origin: "RU", operators: ["RU", "UA"] });
    for (const version of ["drone-osint-v9", "drone-osint-v10"])
      expect(outvotedOperators(jet, [...many("RU", 90), reads(version)])).toEqual([]);
    expect(outvotedOperators(jet, [...many("RU", 90), reads("drone-osint-v8")])).toEqual(["UA"]);
  });

  it("looks for every name the entry and the reading have", () => {
    const post = "ВСУ применяют трофейные «Молнии»";
    const plane = drone("X-13", { origin: "RU", operators: ["RU", "UA"] });
    const named = (name: string) => ({
      extraction: reading({ name, operators: ["UA"] }),
      raw: post,
    });
    expect(outvotedOperators(plane, [...many("RU", 9), named("X-13")])).toEqual(["UA"]);
    expect(outvotedOperators(plane, [...many("RU", 9), named("Молния")])).toEqual([]);
    const cyrillic = { ...plane, cyrillic: "Молния" };
    expect(outvotedOperators(cyrillic, [...many("RU", 9), named("X-13")])).toEqual([]);
  });

  it("keeps one from a list of users", () => {
    const list = says(["RU", "IN", "DZ", "VN", "UA"], "Х-59 используют Россия, Индия, Алжир");
    const missile = drone("Kh-59/69", { origin: "RU", operators: ["RU", "IN", "DZ", "VN", "UA"] });
    expect(outvotedOperators(missile, [...many("RU", 5), list])).toEqual([]);
  });

  it("leaves what a person or the starting data gave, and what no reading gives", () => {
    const reports = [...many("RU", 9), says(["UA"], INTERCEPTED)];
    const operatorsKept = [{ code: "UA", by: "analyst" as const, at: "" }];
    expect(outvotedOperators({ ...geran, operatorsKept }, reports)).toEqual([]);
    expect(outvotedOperators(geran, many("RU", 9))).toEqual([]);
    expect(outvotedOperators({ ...geran, origin: "IR" }, reports)).toEqual([]);
    expect(outvotedOperators({ ...geran, operators: ["UA"] }, reports)).toEqual([]);
    const seeded = drone("magura-v5", { origin: "RU", operators: ["RU", "UA"] });
    expect(outvotedOperators(seeded, reports)).toEqual([]);
  });
});

describe("the catalogue repair", () => {
  const AT = "2026-12-29T00:00:00.000Z";
  const setup = (initial: Drone[], reports?: Candidate[]) => {
    let list = initial;
    const drones = {
      list: () => list,
      get: (id: string) => list.find((d) => d.id === id),
      upsert: (d: Drone) => {
        list = list.map((x) => (x.id === d.id ? d : x));
      },
    } as unknown as DroneRepository;
    const procurements = { list: () => [] } as unknown as ProcurementRepository;
    const candidate = {
      id: "c1",
      status: "merged",
      resolvedInto: "HACM",
      source: "Wargonzo",
      createdAt: AT,
      raw: HACM,
      extraction: storedHacm,
    } as Candidate;
    const run = (apply = true) =>
      repairCatalog(drones, procurements, {
        apply,
        now: Date.parse(AT),
        candidates: { list: () => reports ?? [candidate] },
      });
    return { drones, run };
  };

  it("takes the guess out, records it, and leaves one an analyst put back", () => {
    const { drones, run } = setup([drone("HACM", { operators: ["RU", "US", "AU"] })]);
    expect(run(false).removed.operators).toHaveLength(1);
    expect(drones.get("HACM")!.operators).toEqual(["RU", "US", "AU"]);

    const report = run();
    expect(drones.get("HACM")!.operators).toEqual(["US", "AU"]);
    const event = repairLedgerEntry(report)!;
    expect(event.after).toMatchObject({ operatorsDropped: 1, byKind: { operators: 1 } });
    expect(event.reason).toContain("1 operator(s) dropped");
    expect(repairRemovals(event.before)).toEqual([
      { kind: "operator", key: "o|HACM|RU", droneId: "HACM", name: "HACM", code: "RU" },
    ]);
    expect(run().removed.operators).toEqual([]);

    expect(restoreOperator("HACM", "RU", { drones }, AT)?.operators).toEqual(["US", "AU", "RU"]);
    expect(restoreOperator("HACM", "RU", { drones }, AT)).toBeUndefined();
    expect(restoreOperator("gone", "RU", { drones }, AT)).toBeUndefined();
    expect(run().removed.operators).toEqual([]);
    const restored = drones.get("HACM")!;
    expect(restored.operators).toContain("RU");

    // Undoing the merge that once added it leaves what a person put back.
    const undone = withoutFacts(restored, factKeys(restored));
    expect(undone.operators).toEqual(["RU"]);
    // Kept but gone from the list all the same: it can be put back once more.
    drones.upsert({ ...restored, operators: ["US"] });
    const again = restoreOperator("HACM", "RU", { drones }, AT)!;
    expect(again.operators).toEqual(["US", "RU"]);
    expect(again.operatorsKept).toHaveLength(1);
  });

  it("takes out the opposing side the reports outvote, and an analyst can put it back", () => {
    const report = (i: number, code: string) =>
      ({
        id: `g${i}`,
        status: "merged",
        resolvedInto: "Gerbera",
        source: "s",
        createdAt: AT,
        raw: code === "UA" ? "The Gerbera was intercepted using STING." : `report ${i}`,
        extraction: reading({ name: "Gerbera", operators: [code] }),
      }) as Candidate;
    const { drones, run } = setup(
      [drone("Gerbera", { origin: "RU", operators: ["RU", "UA"] })],
      [report(1, "RU"), report(2, "RU"), report(3, "RU"), report(4, "UA")],
    );
    const repaired = run();
    expect(drones.get("Gerbera")!.operators).toEqual(["RU"]);
    expect(repaired.removed.operators).toEqual([
      { droneId: "Gerbera", name: "Gerbera", codes: ["UA"] },
    ]);
    expect(repaired.entries[0]!.detail).toContain("the side the system is used against");
    expect(run().removed.operators).toEqual([]);
    expect(restoreOperator("Gerbera", "UA", { drones }, AT)?.operators).toEqual(["RU", "UA"]);
    expect(run().removed.operators).toEqual([]);
  });

  it("leaves the operators of an entry another writer stored during the run", () => {
    // That writer may have merged a report the run has not read, and which gives the operator.
    const stored = drone("HACM", { operators: ["RU", "US", "AU"] });
    let replayed: Drone | undefined;
    const drones = {
      list: () => [stored],
      get: () => stored,
      upsert: (_: Drone, replay: (fresh: Drone) => Drone) => {
        replayed = replay({ ...stored, summary: "newer" });
      },
    } as unknown as DroneRepository;
    const report = repairCatalog(drones, { list: () => [] } as unknown as ProcurementRepository, {
      now: Date.parse(AT),
      candidates: {
        list: () => [
          {
            id: "c1",
            status: "merged",
            resolvedInto: "HACM",
            source: "s",
            createdAt: AT,
            raw: HACM,
            extraction: storedHacm,
          } as Candidate,
        ],
      },
    });
    expect(report.removed.operators).toHaveLength(1);
    expect(replayed).toMatchObject({ summary: "newer", operators: ["RU", "US", "AU"] });
  });

  it("judges entries merged into one by the reports of them all", () => {
    const twin = drone("Hypersonic Attack Cruise Missile", {
      operators: ["RU", "US"],
      mergedInto: "HACM",
    });
    const { drones, run } = setup([drone("HACM", { operators: ["US"] }), twin]);
    run();
    expect(drones.get(twin.id)!.operators).toEqual(["US"]);
  });
});
