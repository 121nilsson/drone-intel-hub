import { describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone } from "@/entities/drone/types";
import { dealtIn, entryRef, namedIn } from "@/entities/procurement/linking";
import { contractsForDrone } from "@/entities/procurement/match";
import { procurementSystemRefs } from "@/entities/procurement/presentation";
import { procurementsFrom } from "@/entities/procurement/routing";
import type { Procurement } from "@/entities/procurement/types";
import { repairRemovals } from "@/features/autonomy/repair-removals";
import type { DroneRepository, ProcurementRepository } from "@/shared/contracts/repository";
import { restoreDealLinks } from "@/shared/infra/catalog/repair-restore";
import { postsOfDeals } from "@/shared/infra/ingest/deal-posts.server";
import { repairCatalog, repairLedgerEntry } from "@/shared/infra/ingest/repair-catalog";

/** Which system a deal is filed under. The sentences are from the live database, 2026-12-28. */

const entry = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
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

const catalog = [
  entry("ahead", "AHEAD"),
  entry("power", "POWER"),
  entry("gambit", "Gambit"),
  entry("ultra", "ULTRA autonomous ground system", { aliases: ["ULTRA"] }),
  entry("grant", "GrANT"),
  entry("viper", "VIPER"),
  entry("hydef", "HYDEF"),
  entry("nyx", "Nyx"),
  entry("f35a", "F-35A"),
  entry("f35", "F-35"),
  entry("spectre", "Spectre"),
  entry("giraffe", "Giraffe 1X"),
  entry("patriot", "Patriot"),
  entry("pac3", "PAC-3"),
  entry("iris", "IRIS"),
  entry("irist", "IRIS-T SLM", { aliases: ["IRIS-T"] }),
  entry("smet", "SMET", { aliases: ["SMETs"] }),
  entry("s400", "С-400", { aliases: ["Triumf"] }),
  entry("tor", "Тор-М2ДТ"),
  entry("hx2", "HX-2"),
  entry("su27", "Su-27"),
  entry("aim9x", "AIM‑9X"),
  entry("lmm", "LMM Martlet"),
  entry("morok", "Морок", { aliases: ["Morok"] }),
  entry("apkws", "Advanced Precision Kill Weapon System", { aliases: ["APKWS"] }),
  entry("geran5", "Geran-5", { cyrillic: "Герань-5" }),
  entry("nsm", "Naval Strike Missile"),
  entry("droni", "Droni"),
  entry("leopard", "Leopard 2A8"),
];
const names = (text: string) =>
  namedIn(
    text,
    catalog.map((d) => entryRef(d)),
  ).map((s) => s.id);

describe("a sentence names a system", () => {
  it("not by a common word that spells its name", () => {
    for (const text of [
      "emergency funding for air defenses ahead of winter",
      "Ahead of the announcement, a company spokesperson told Breaking Defense that JVIS had received its first contract — worth $13.2 million",
      "the backbone for all the software that will power the virtual training environment",
      "what went wrong with the administration’s budget gambit",
      "Operating an ultra-STOL platform from short or improvised runways",
      "$250 million in counter-drone grants under its Aircraft Systems (C-UAS) Grant Program",
      "L3Harris has put more than $1.5 billion into developing Viper Shield",
      "accessible to start-ups and SMEs",
      "Safran has agreed to buy Triumph Geared Solutions",
      "увеличения федеральных выплат контрактникам с 400 до 600 тысяч рублей",
      "UK SENDS $50M IN AID AHEAD OF THE NATO SUMMIT",
      "droni per 40 milioni di euro",
      "HX 2 million each",
      "Герань 5 листопада знищили",
    ])
      expect(names(text), text).toEqual([]);
  });

  it("by its name, however the report writes it", () => {
    for (const [text, id] of [
      ["35 mm AHEAD ammunition worth €10 million", "ahead"],
      ["competing with the Hydef program to secure €100 million", "hydef"],
      ["committed £220m to the programme, known as Project NYX", "nyx"],
      ["produced 115 HX-2s in a single week", "hx2"],
      ["up to 400 AIM-9X Sidewinder missiles", "aim9x"],
      ["a contract for US APKWS II kits", "apkws"],
      ["57 Leopard-2A8 for €2 billion", "leopard"],
      ["Rheinmetall sells Leopard\u00a02A8 tanks", "leopard"],
      ["A$175 million contract for Naval Strike Missiles (NSM)", "nsm"],
      ["Destroy russian Rare Arctic Tor-M2DT Air Defense System Worth $25 Million", "tor"],
    ] as const)
      expect(names(text), text).toEqual([id]);
  });

  it("not by a longer designation that starts with its name", () => {
    expect(names("five more IRIS-T SLM air defence systems")).toEqual(["irist"]);
    expect(names("a contract for 12 Su-27S")).toEqual([]);
  });
});

const post = (systems: [string, string][]) => ({
  name: systems[0]![0],
  matchId: systems[0]![1],
  aliases: [],
  operators: [],
  rfBands: [],
  confidence: 0.8,
  rationale: "",
  specs: [],
  systems: systems.map(([name, matchId]) => ({ name, matchId })),
});
const filed = (evidence: string, value: string, headline: string, systems: [string, string][]) =>
  procurementsFrom(
    [{ key: "contract_value", label: "Contract value", value, evidence }],
    post(systems),
    "src",
    undefined,
    { post: `${headline}\n\nThe body of the report.`, catalog },
  )[0]!;

describe("a sentence that names a system in passing", () => {
  const about = (notes: string, amount = "$10 million") =>
    dealtIn(
      { amount, notes: `Contract value: ${notes}` },
      catalog.map((d) => entryRef(d)),
    ).map((s) => s.name);

  it.each([
    ["Seven companies won $10 million to design a Patriot replacement"],
    ["A contract of $10 million to replace the Army's ageing Patriot"],
    ["$10 million for an interceptor that fills the gap between PAC-3 and Patriot"],
    ["Aircraft which will accompany the Air Force's F-35 receive $10 million"],
    ["The project won $10 million, beating the HYDEF proposal"],
    ["Контракт на $10 million на заміну Patriot"],
    ["Контракт на $10 million замість застарілих комплексів Patriot"],
    ["PATRIOT REPLACEMENT WINS $10 MILLION"],
    ["$10 million to replace the MIM-104 Patriot"],
  ])("does not make the deal that system's: %s", (notes) => {
    expect(about(notes)).toEqual([]);
  });

  it.each([
    ["$10 million for two Patriot batteries to replace those donated", ["Patriot"]],
    ["The old launchers are replaced by Patriot for $10 million", ["Patriot"]],
    ["$10 million for multi-year contracts like PAC-3", ["PAC-3"]],
    ["A joint venture between RTX and MBDA won $10 million for Patriot", ["Patriot"]],
    ["A $10 million Patriot deal, a Patriot replacement comes later", ["Patriot"]],
    ["A $10 million contract to replace Soviet launchers with Patriot", ["Patriot"]],
    ["A $10 million contract based on earlier orders for Patriot", ["Patriot"]],
    ["The $10 million award went to a team led by Raytheon for Patriot", ["Patriot"]],
    ["Raytheon teams with Rheinmetall on Patriot in a $10 million contract", ["Patriot"]],
    ["Контракт на $10 million: замінить С-300 на Patriot", ["Patriot"]],
    ["Польша вместо С-300 купит Patriot за $10 million", ["Patriot"]],
    ["Польша за $10 million заменит комплексы С-300 новыми Patriot", ["Patriot"]],
    ["A $10 million contract for the Nyx Patriot replacement", ["Nyx"]],
    ["Угода на $10 million, аналогічна контракту на Patriot", ["Patriot"]],
    ["$10 million to replace Patriot missiles sent to Ukraine", ["Patriot"]],
    ["$10 million to replace donated Patriot missiles", ["Patriot"]],
    ["The Army will spend $10 million to $60 million for Patriot", ["Patriot"]],
    ["The contract grew from $10 million to $2 billion for Patriot", ["Patriot"]],
  ])("keeps what is bought: %s", (notes, names) => {
    expect(about(notes)).toEqual(names);
  });

  it("reads a name in two parts as one", () => {
    const reaper = entry("reaper", "MQ-9 Reaper", { aliases: ["MQ-9"] });
    const seahawk = entry("seahawk", "MH-60R", { aliases: ["Seahawk"] });
    const linked = (notes: string) =>
      dealtIn({ amount: "$10 million", notes: `Contract value: ${notes}` }, [
        entryRef(reaper),
        entryRef(seahawk),
      ]).map((s) => s.name);
    expect(linked("$10 million to design an MQ-9 Reaper replacement")).toEqual([]);
    expect(linked("$10 million for an MH-60R Seahawk successor")).toEqual([]);
    expect(linked("$10 million to replace the MH-60R Seahawk")).toEqual([]);
    expect(linked("$10 million for MQ-9 Reaper parts")).toEqual(["MQ-9 Reaper"]);
  });

  it("gives each sum in a list its own system", () => {
    const list =
      "It has $1.1 billion for Patriot, $967 million for Nyx and $568 million for HYDEF.";
    expect(about(list, "$1.1 billion")).toEqual(["Patriot"]);
    expect(about(list, "$967 million")).toEqual(["Nyx"]);
    expect(about(list, "$568 million")).toEqual(["HYDEF"]);
  });

  it("stays quick on a text made to be slow", () => {
    const t = performance.now();
    about(`$10 million ${"replacing the ".repeat(4000)}Patriot`);
    about(`$10 million ${"$1 for ".repeat(4000)}Patriot`);
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe("a deal the pipeline files", () => {
  it("goes under no system when its sentence is about another", () => {
    const p = filed(
      "Department of War awarded Raytheon a $708.9 million contract for StormBreaker production, and the weapon has a growing list of customers",
      "$708.9 million",
      "U.S. Air Force expands StormBreaker deal to $950 million",
      [["F-35A", "f35a"]],
    );
    expect(p.systemIds).toBeUndefined();
    expect(p.systemNames).toBeUndefined();
    expect(p.product).toBeUndefined();
  });

  it("goes under the headline's system, marked, when the sentence names none", () => {
    const p = filed(
      "The order value amounts to EUR 450 million",
      "EUR 450 million",
      "Saab receives order from Ukraine for Giraffe 1X",
      [["Giraffe 1X", "giraffe"]],
    );
    expect(p).toMatchObject({ systemIds: ["giraffe"], linkedBy: "headline" });
    const named = filed("a Giraffe 1X order worth EUR 450 million", "EUR 450 million", "Saab", [
      ["Giraffe 1X", "giraffe"],
    ]);
    expect(named.systemIds).toEqual(["giraffe"]);
    expect(named.linkedBy).toBeUndefined();
  });

  it("goes under no system when the headline does not settle it", () => {
    for (const [why, evidence, value, headline, systems] of [
      [
        "it names two",
        "у цей центр інвестували 250 мільйонів доларів",
        "250 мільйонів доларів",
        "Перехоплювачі до Patriot: США виділили $660 млн на PAC-3",
        [["PAC-3", "pac3"]],
      ],
      [
        "it only names a longer one",
        "worth €925.9 million",
        "€925.9 million",
        "Bulgaria buys five more IRIS-T SLM systems",
        [["IRIS", "iris"]],
      ],
      [
        "the sum is an aid package",
        "Britain will provide military aid package worth £240 million",
        "£240 million",
        "Britain Sends 1,000+ LMM Martlet Missiles to Ukraine",
        [["LMM Martlet", "lmm"]],
      ],
      [
        "the sentence names another system",
        "a $1.3 billion contract for the F-35",
        "$1.3 billion",
        "Giraffe 1X radars arrive",
        [["Giraffe 1X", "giraffe"]],
      ],
      [
        "it only sounds like the name",
        "Four cargoes of fuel worth €94 million",
        "€94 million",
        "Turkey and Morocco Lead Fuel Supplies to Russia",
        [["Морок", "morok"]],
      ],
    ] as [string, string, string, string, [string, string][]][])
      expect(filed(evidence, value, headline, systems).systemIds, why).toBeUndefined();
  });
});

describe("a system the post calls by another name", () => {
  const cases: [string, string, string, string, string][] = [
    [
      "APKWS",
      "apkws",
      "Precision at scale: APKWS counters the threat",
      "The contract is worth $1.7 billion",
      "$1.7 billion",
    ],
    [
      "Герань-5",
      "geran5",
      "Росія нарощує випуск «Герань-5»",
      "Контракт на суму 2 млрд рублів",
      "2 млрд рублів",
    ],
  ];

  it("is linked by the headline, and the repair leaves that", () => {
    for (const [name, id, headline, evidence, value] of cases) {
      const p = { ...filed(evidence, value, headline, [[name, id]]), sourceId: "a" };
      expect(p).toMatchObject({ systemIds: [id], linkedBy: "headline" });
      expect(p.systemNames).toEqual([catalog.find((d) => d.id === id)!.name]);
      expect(store([p], { a: headline }).repair().entries, name).toEqual([]);
    }
  });

  it("keeps the name the quote uses for a system the catalogue lacks", () => {
    const evidence = "a contract for Raybird drones worth $5 million";
    const raybird = { ...post([["ACS-3 Raybird", ""]]), aliases: ["Raybird"], systems: [] };
    const [p] = procurementsFrom(
      [{ key: "contract_value", label: "Contract value", value: "$5 million", evidence }],
      raybird,
      "src",
      undefined,
      { catalog, sourceId: "a", post: "Ukraine" },
    );
    expect(p?.systemNames).toEqual(["Raybird"]);
    expect(store([p!], { a: "Ukraine" }).repair().entries).toEqual([]);
  });

  it("is one system when it is read once with its id and once without", () => {
    const { matchId: _, ...withoutId } = post([["Giraffe 1X", "giraffe"]]);
    const [p] = procurementsFrom(
      [
        {
          key: "contract_value",
          label: "Contract value",
          value: "EUR 450 million",
          evidence: "The order value amounts to EUR 450 million",
        },
      ],
      withoutId,
      "src",
      undefined,
      { post: "Saab receives order for Giraffe 1X", catalog },
    );
    expect(p).toMatchObject({ systemIds: ["giraffe"], linkedBy: "headline" });
  });
});

const deal = (id: string, notes: string, over: Partial<Procurement> = {}): Procurement => ({
  id,
  company: "Unknown",
  country: "",
  amount: "$3.5 billion",
  source: "src",
  sourceId: id,
  notes: `Contract value: ${notes}`,
  createdAt: "",
  ...over,
});
const spectre = { systemIds: ["spectre"], systemNames: ["Spectre"], product: "Spectre" };
const store = (initial: Procurement[], posts: Record<string, string>) => {
  let deals = initial;
  const procurements = {
    list: () => deals,
    add: (p: Procurement) => void (deals = [p, ...deals]),
    update: (p: Procurement) => void (deals = deals.map((x) => (x.id === p.id ? p : x))),
  } as ProcurementRepository;
  const drones = {
    list: () => catalog,
    get: (id: string) => catalog.find((d) => d.id === id),
    upsert: () => {},
  } as unknown as DroneRepository;
  const dispatches = {
    list: () => Object.entries(posts).map(([id, text]) => ({ id, text }) as RawDispatch),
  };
  const repair = (
    over: { apply?: boolean; maxEntries?: number; dealPosts?: readonly RawDispatch[] } = {},
  ) => repairCatalog(drones, procurements, { dispatches, ...over });
  const repos = { drones, procurements, dispatches };
  return { procurements, repos, repair, get: (id: string) => deals.find((p) => p.id === id)! };
};
const JAPAN = "Japan to Provide Ukraine With $3.5B in Additional Budget Support";

describe("the repair of stored deals", () => {
  it("takes a deal off a system neither its quote nor its headline names", () => {
    const s = store([deal("a", JAPAN, spectre)], { a: JAPAN });
    const rep = s.repair();
    expect(rep.linksNarrowed).toBe(1);
    const after = s.get("a");
    for (const key of ["systemIds", "systemNames", "product", "linkedBy"])
      expect(after).not.toHaveProperty(key);
    expect(
      contractsForDrone(
        s.procurements.list(),
        catalog.find((d) => d.id === "spectre")!,
      ),
    ).toEqual([]);
    // Healed: the next run finds nothing.
    expect(s.repair().entries).toEqual([]);
  });

  it("writes nothing in a preview", () => {
    const s = store([deal("a", JAPAN, spectre)], { a: JAPAN });
    expect(s.repair({ apply: false }).linksNarrowed).toBe(1);
    expect(s.get("a").systemIds).toEqual(["spectre"]);
  });

  it("marks a deal the headline settles, and takes the mark back when it no longer does", () => {
    const giraffe = { systemIds: ["giraffe"], systemNames: ["Giraffe 1X"], product: "Giraffe 1X" };
    const order = deal("a", "The order value amounts to EUR 450 million", giraffe);
    const s = store([order], { a: "Saab receives order from Ukraine for Giraffe 1X\n\nBody" });
    const rep = s.repair();
    expect([rep.linksNarrowed, rep.linksMarked]).toEqual([0, 1]);
    expect(rep.removed.dealLinks).toEqual([]);
    expect(s.get("a")).toMatchObject({ ...giraffe, linkedBy: "headline" });
    const later = store([s.get("a")], { a: "Saab reports its orders" });
    expect(later.repair().linksNarrowed).toBe(1);
    expect(later.get("a").linkedBy).toBeUndefined();
    expect(later.get("a").systemIds).toBeUndefined();
  });

  it("leaves a deal whose post is no longer kept", () => {
    const s = store([deal("a", JAPAN, spectre)], { a: "" });
    expect(s.repair().entries).toEqual([]);
  });

  it("reads the headline of a post the sync's own window has not got", async () => {
    const s = store(
      [
        deal("old", JAPAN, spectre),
        deal("recent", JAPAN, spectre),
        deal("named", "$3.5 billion for Spectre", spectre),
        deal("unlinked", JAPAN),
      ],
      { recent: JAPAN },
    );
    const loadByIds = vi.fn(async (_c: string, ids: string[]) =>
      ids.map((id) => ({ doc: { id, text: JAPAN }, rev: 1 })),
    );
    const dealPosts = await postsOfDeals(s.repos, { loadByIds } as never);
    // Only where the headline decides.
    expect(loadByIds.mock.calls).toEqual([["dispatches", ["old"]]]);
    expect(s.repair({ dealPosts }).linksNarrowed).toBe(2);
    expect(s.get("old").systemIds).toBeUndefined();
    expect(await postsOfDeals(s.repos, { loadByIds } as never)).toEqual([]);
  });

  it("takes at most the run's cap and leaves the rest for the next", () => {
    const s = store([deal("a", JAPAN, spectre), deal("b", JAPAN, spectre)], { a: JAPAN, b: JAPAN });
    const rep = s.repair({ maxEntries: 1 });
    expect([rep.linksNarrowed, rep.linksDeferred]).toEqual([1, 1]);
    expect(repairLedgerEntry(rep)?.after.linksDeferred).toBe(1);
    expect(s.repair({ maxEntries: 1 }).linksNarrowed).toBe(1);
    expect(s.repair().entries).toEqual([]);
  });

  it("is undone from its ledger event, and then leaves the deal alone", () => {
    const s = store([deal("a", JAPAN, spectre)], { a: JAPAN });
    const event = JSON.parse(JSON.stringify(repairLedgerEntry(s.repair())));
    const [row, ...rest] = repairRemovals(event.before);
    expect(rest).toEqual([]);
    if (row?.kind !== "deal_links") throw new Error("no deal in the event");
    expect(row).toMatchObject({ dealId: "a", links: spectre });
    expect(restoreDealLinks(row.dealId, row.links, s)).toMatchObject(spectre);
    expect(s.get("a")).toMatchObject({ ...spectre, linksKept: { by: "analyst" } });
    expect(s.repair().entries).toEqual([]);
    expect(restoreDealLinks(row.dealId, row.links, s)).toBeUndefined();
  });

  it("puts back what each of two runs took, in any order", () => {
    const s = store([deal("a", JAPAN)], { a: JAPAN });
    const newer = { systemIds: ["spectre"], systemNames: ["Spectre"] };
    const older = { systemIds: ["spectre", "patriot"], systemNames: ["Spectre", "Patriot"] };
    expect(restoreDealLinks("a", newer, s)).toMatchObject(newer);
    expect(restoreDealLinks("a", older, s)).toMatchObject(older);
    expect(restoreDealLinks("a", newer, s)).toBeUndefined();
    expect(s.get("a")).toMatchObject(older);
  });
});

describe("a product a model read from the post", () => {
  it("files a deal under that system only when the deal's own text has it", () => {
    const patriot = catalog.find((d) => d.id === "patriot")!;
    const quiet = deal("a", "worth $3.5 billion", { product: "Patriot" });
    const said = deal("b", "a Patriot order worth $3.5 billion", { product: "Patriot" });
    expect(contractsForDrone([quiet, said], patriot).map((p) => p.id)).toEqual(["b"]);
    expect(procurementSystemRefs(quiet, catalog)).toEqual([]);
    expect(procurementSystemRefs(said, catalog)).toEqual([{ name: "Patriot" }]);
    const aside = deal("c", "$3.5 billion for a Patriot replacement", { product: "Patriot" });
    expect(contractsForDrone([aside], patriot)).toEqual([]);
    expect(procurementSystemRefs(aside, catalog)).toEqual([]);
    const plain = { ...quiet, product: "155 mm shells" };
    expect(procurementSystemRefs(plain, catalog)).toEqual([{ name: "155 mm shells" }]);
  });
});
