import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { catalogueView } from "@/entities/drone/identity-group";
import { systemLabels, systemNames } from "@/entities/drone/system-label";
import type { Drone } from "@/entities/drone/types";
import catalog from "./fixtures/eval-catalog.json";

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "??",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "2026-12-30T00:00:00.000Z",
  updatedAt: "2026-12-30T00:00:00.000Z",
  ...over,
});

const shown = (name: string, origin = "??", others: Drone[] = []) =>
  systemLabels([drone("x", name, { origin }), ...others]).get("x")!.shown;

const SNAPSHOT = (catalog as unknown as Drone[]).map((d) => ({ ...drone(d.id, d.name), ...d }));
const CYRILLIC = /\p{Script=Cyrillic}/u;

describe("the name an entry is shown by", () => {
  it.each([
    ["Orlan-10", "RU", "Orlan-10"],
    ["Герань-6", "RU", "Geran-6"],
    ["Молния-ДВС", "RU", "Molniya-DVS"],
    ["Р-60", "RU", "R-60"],
    ["Х-59МК2", "RU", "Kh-59MK2"],
    ["С-300ПМУ-2 «Фаворит»", "RU", "S-300PMU-2 «Favorit»"],
    ["Герань-5К Seeker", "RU", "Geran-5K Seeker"],
    ["Герань-5К Сикер", "??", "Geran-5K Seeker"],
    ['БпЛА "ГОР"', "UA", 'UAV "GOR"'],
    ["Грім-2", "UA", "Hrim-2"],
    ["Тризуб", "UA", "Tryzub"],
    ["Циркон", "RU", "Zircon"],
    ["Юньин-200", "CN", "Yunying-200"],
    ["Бабы-Яги", "UA", "Baba-Yaga"],
    ["Віщий", "RU", "Vishchyi"],
    ["Грозный", "RU", "Grozny"],
    ["Вампир", "UA", "Vampir"],
    ["Курьер", "RU", "Kuryer"],
  ])("%s (%s) is %s", (name, origin, expected) => {
    expect(shown(name, origin)).toBe(expected);
  });

  it("leaves out a closing bracket that only says what kind of thing it is", () => {
    expect(shown("Типчак (комплекс)", "RU")).toBe("Tipchak");
    expect(shown("Маркер (робототехнічна платформа)", "RU")).toBe("Marker");
    // "Росія" tells this one from the Ukrainian missile.
    expect(shown("Грім (БПЛА, Росія)", "RU")).toBe("Hrim (UAV, Rosiya)");
    expect(shown("(комплекс)", "RU")).toBe("(kompleks)");
  });

  it.each([
    ["Skydio Х10", "US", "Skydio X10"],
    ["Bayraktar ТВ2", "TR", "Bayraktar TB2"],
    ["RQ-4В", "US", "RQ-4B"],
    ["Skydio Х10", "??", "Skydio X10"],
    ["Bayraktar ТВ2", "??", "Bayraktar TB2"],
    ["RQ-4В", "??", "RQ-4B"],
    ["Bandеrol", "RU", "Banderol"],
    ["Supercam С350", "RU", "Supercam S350"],
    ["С-300", "??", "S-300"],
    ["С-300", "BG", "S-300"],
    ["С-300 PMU", "??", "S-300 PMU"],
    ["АН-2 Antonov", "??", "AN-2 Antonov"],
    ["Су-57 Felon", "??", "Su-57 Felon"],
    ["Су-57", "DZ", "Su-57"],
    ["Оса", "GR", "Osa"],
    // The Soviet gun: "Жало" shows that the С in both places is an S.
    ["2С14 «Жало-С»", "SU", "2S14 «Zhalo-S»"],
    ["2С14 «Жало-С»", "PL", "2S14 «Zhalo-S»"],
  ])("reads letters drawn as Latin ones by whose designation it is: %s (%s) is %s", (n, o, e) => {
    expect(shown(n, o)).toBe(e);
  });

  it("takes the spelling an entry holds beside the Cyrillic word, for every entry", () => {
    const shahed = drone("s", "Shahed 238", { cyrillic: "Шахед 238" });
    expect(shown("Шахед-129", "IR")).toBe("Shakhed-129");
    expect(shown("Шахед-129", "IR", [shahed])).toBe("Shahed-129");
    expect(shown("ШАХЕД-129", "IR", [shahed])).toBe("SHAHED-129");
  });

  it("never takes another name, a word that only ends alike, or an alias nobody verified", () => {
    const own = drone("x", "Р-60", { origin: "RU", aliases: ["AA-8", "Aphid"] });
    expect(systemLabels([own]).get("x")!.shown).toBe("R-60");
    for (const [cyrillic, latin, expected] of [
      ["Мангуст", "Mangusta", "Mangust"],
      ["Кит", "Kite", "Kit"],
      ["Куб", "Cube", "Kub"],
    ] as const)
      expect(shown(cyrillic, "RU", [drone("o", latin, { cyrillic })])).toBe(expected);
    const waiting = drone("o", "Шахед", {
      aliasClaims: [
        { id: "a", alias: "Shahed", status: "candidate", date: "2026-12-30" },
      ] as unknown as NonNullable<Drone["aliasClaims"]>,
    });
    expect(shown("Шахед-129", "IR", [waiting])).toBe("Shakhed-129");
  });

  it("gives the original beside it, unless both are drawn the same", () => {
    const labels = systemLabels([
      drone("a", "Герань-6"),
      drone("b", "Lancet-3", { cyrillic: "Ланцет-3" }),
      drone("c", "Orlan-10"),
      drone("d", "Matrice 4Т", { origin: "CN" }),
      drone("e", "А-03 Nart", { cyrillic: "А-03 «Нарт»", origin: "RU" }),
    ]);
    expect(labels.get("a")!.original).toBe("Герань-6");
    expect(labels.get("b")).toMatchObject({ shown: "Lancet-3", original: "Ланцет-3" });
    expect(labels.get("c")!.original).toBeUndefined();
    expect(labels.get("e")).toMatchObject({ shown: "A-03 Nart", original: "А-03 «Нарт»" });
    expect(labels.get("d")).toEqual({ shown: "Matrice 4T", text: "Matrice 4T" });
  });

  it("tells two entries that are shown alike apart where only text fits", () => {
    const labels = systemLabels([
      drone("a", "Герань-5К Seeker"),
      drone("b", "Герань-5К Сикер"),
      drone("c", "Geran-6"),
      drone("d", "Герань-6"),
    ]);
    const text = ["a", "b", "c", "d"].map((id) => labels.get(id)!.text);
    expect(text).toEqual([
      "Geran-5K Seeker (Герань-5К Seeker)",
      "Geran-5K Seeker (Герань-5К Сикер)",
      "Geran-6",
      "Geran-6 (Герань-6)",
    ]);
  });

  it("answers for an entry merged into another with the one it became, and for an unknown one", () => {
    const stored = [
      drone("keep", "Geran-6"),
      drone("gone", "Герань-6", { mergedInto: "keep", mergedAt: "2026-12-30T00:00:00.000Z" }),
    ];
    expect(systemLabels(stored).get("gone")).toBe(systemLabels(stored).get("keep"));
    const names = systemNames(stored);
    expect(names.of({ id: "gone", name: "Герань-6" })).toBe("Geran-6");
    expect(names.of({ id: "none", name: "Герань-9" })).toBe("Герань-9");
  });
});

describe("the shown names of the catalogue snapshot", () => {
  const cyrillic = SNAPSHOT.filter((d) => CYRILLIC.test(d.name));

  it("are all Latin, and no two entries are shown alike because of it", () => {
    const labels = systemLabels(SNAPSHOT);
    expect(cyrillic.length).toBeGreaterThan(40);
    expect(cyrillic.map((d) => labels.get(d.id)!.shown).filter((n) => CYRILLIC.test(n))).toEqual(
      [],
    );
    expect(cyrillic.filter((d) => labels.get(d.id)!.text !== labels.get(d.id)!.shown)).toEqual([]);
  });

  it("do not depend on the order of the entries", () => {
    const [a, b] = [systemLabels(SNAPSHOT), systemLabels([...SNAPSHOT].reverse())];
    for (const d of SNAPSHOT) expect(b.get(d.id)).toEqual(a.get(d.id));
  });
});

describe("the shown name stays out of what is matched, checked and stored", () => {
  it("changes nothing it reads", () => {
    const freeze = (v: unknown): unknown => {
      if (v && typeof v === "object" && !Object.isFrozen(v)) {
        Object.freeze(v);
        Object.values(v).forEach(freeze);
      }
      return v;
    };
    const stored = freeze(structuredClone(SNAPSHOT)) as Drone[];
    const before = structuredClone(catalogueView(stored));
    systemLabels(stored);
    expect(catalogueView(stored)).toEqual(before);
  });

  it("is imported by no gate, loop, extractor or adapter", () => {
    // The pages' hook, and the search of the Catalogue page.
    const allowed = new Set([
      "src/shared/infra/use-services.ts",
      "src/shared/infra/storage/local/drone-repository.ts",
    ]);
    const files = ["src/entities", "src/shared/infra"].flatMap((dir) =>
      readdirSync(join(process.cwd(), dir), { recursive: true, encoding: "utf8" })
        .filter((f) => /\.tsx?$/.test(f))
        .map((f) => `${dir}/${f.replaceAll("\\", "/")}`),
    );
    for (const must of [
      "src/entities/drone/verification-identity.ts",
      "src/entities/drone/merge-gate.ts",
      "src/entities/drone/identity-group.ts",
      "src/entities/drone/catalog-names.ts",
      "src/shared/infra/heuristics/names.ts",
      "src/shared/infra/postgres/postgres-store.server.ts",
    ])
      expect(files, must).toContain(must);
    const importing = files.filter(
      (f) =>
        !allowed.has(f) &&
        /["'][^"']*\/system-label["']/.test(readFileSync(join(process.cwd(), f), "utf8")),
    );
    expect(importing).toEqual([]);
  });
});
