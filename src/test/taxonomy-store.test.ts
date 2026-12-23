// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  lexiconOf,
  resolveTerm,
  SEEDED_TERMS,
  storedTerm,
  termId,
  type StoredTaxonomyTerm,
} from "@/entities/normalization/taxonomy";
import {
  LocalDroneRepository,
  LocalTaxonomyCandidateRepository,
  LocalTaxonomyRepository,
} from "@/shared/infra/storage/local-repository";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import type { Drone } from "@/entities/drone/types";

beforeEach(() => localStorage.clear());

describe("taxonomy store", () => {
  it("seeds terms when the store is empty and lets a stored alias replace the seed", async () => {
    const store = new LocalStorageStore();
    const first = new LocalTaxonomyRepository();
    await first.attach(store);
    expect(first.terms("propulsion").some((t) => t.canonicalId === "piston")).toBe(true);

    const piston = first.terms("propulsion").find((t) => t.canonicalId === "piston")!;
    first.upsertTerm({ ...piston, aliases: [...piston.aliases, "moped motor"], origin: "db" });
    await first.flush();

    const second = new LocalTaxonomyRepository();
    await second.attach(store);
    expect(
      second.terms("propulsion").find((t) => t.id === termId("propulsion", "piston"))?.aliases,
    ).toContain("moped motor");
    expect(second.terms("propulsion").some((t) => t.canonicalId === "electric")).toBe(true);
  });

  it("counts a repeated source once", async () => {
    const repo = new LocalTaxonomyCandidateRepository();
    await repo.attach(new LocalStorageStore());
    repo.record("pulsejet", "propulsion", { source: "Telegram" });
    repo.record("pulsejet", "propulsion", { source: "Telegram" });
    const again = repo.record("pulsejet", "propulsion", { source: "Janes" });
    expect(again.occurrences).toBe(2);
    expect(repo.list()).toHaveLength(1);
  });
});

describe("the stored terms and the built-in lexicon", () => {
  const TURBOJET = termId("propulsion", "turbojet");
  /** The seed as an older build stored it: one term with fewer names, another not there at all. */
  const older = (over: Partial<StoredTaxonomyTerm> = {}): StoredTaxonomyTerm[] =>
    SEEDED_TERMS.filter((t) => t.canonicalId !== "ramjet")
      .map((t) => storedTerm(t))
      .map((t) => (t.id === TURBOJET ? { ...t, aliases: ["turbo jet"], ...over } : t));
  const attached = async (terms: StoredTaxonomyTerm[]) => {
    const store = new LocalStorageStore();
    await store.seed("taxonomies", terms);
    const repo = new LocalTaxonomyRepository();
    await repo.attach(store);
    return { store, repo };
  };
  const reads = (raw: string, terms: readonly StoredTaxonomyTerm[]) =>
    resolveTerm(raw, "propulsion", terms).canonicalId;

  it("reads a name added to the built-in lexicon after the store was seeded", async () => {
    const { repo } = await attached(older({ aliases: ["turbo jet", "trd"] }));
    for (const raw of ["jet", "jet-powered", "реактивний двигун", "trd"])
      expect(reads(raw, repo.terms())).toBe("turbojet");
  });

  it("still reads it, and the terms the store lacks, after a reload", async () => {
    const { repo } = await attached(older());
    await repo.reload();
    expect(reads("jet", repo.terms())).toBe("turbojet");
    expect(reads("scramjet", repo.terms())).toBe("ramjet");
  });

  it("writes a change to a term with built-in names it lacked, and to one the store lacks", async () => {
    const { store, repo } = await attached(older());
    const failures: string[] = [];
    repo.onStorageError((m) => failures.push(m));
    for (const id of [TURBOJET, termId("propulsion", "ramjet")])
      repo.change(id, (t) => ({ ...t, aliases: [...t.aliases, "new name"] }));
    await repo.flush();
    expect(failures).toEqual([]);
    const stored = (await store.load("taxonomies"))!.map((r) => r.doc);
    expect(stored.filter((t) => t.aliases.includes("new name"))).toHaveLength(2);
  });

  it("does not bring back a term that was rejected", async () => {
    const { repo } = await attached(older({ status: "rejected" }));
    expect(reads("jet", repo.terms())).toBeUndefined();
    expect(repo.terms().find((t) => t.id === TURBOJET)?.status).toBe("rejected");
  });

  it("leaves a built-in name where someone filed it, unless that term was rejected", () => {
    const own = (status: "active" | "rejected") =>
      storedTerm({
        taxonomy: "propulsion",
        canonicalId: "own",
        label: "Own",
        aliases: ["Jet"],
        status,
        origin: "db",
      });
    expect(reads("jet", lexiconOf([...older(), own("active")]))).toBe("own");
    expect(reads("jet", lexiconOf([...older(), own("rejected")]))).toBe("turbojet");
  });

  it("keeps a filed string where it was filed when built-in names appear inside it", () => {
    const filedOn = (canonicalId: string, name: string) => [
      ...older().filter((t) => t.canonicalId !== canonicalId),
      storedTerm({
        taxonomy: "propulsion",
        canonicalId,
        label: canonicalId,
        aliases: [name],
        status: "active",
        origin: "db",
      }),
    ];
    for (const [id, name] of [
      ["rocket", "jet-powered"],
      ["rocket", "реактивний двигун"],
      ["pulse-jet", "pulse jet"],
      ["turbojet", "gas turbine"],
      ["turbojet", "scramjet engine"],
    ] as const)
      expect(reads(name, lexiconOf(filedOn(id, name)))).toBe(id);
  });

  it("moves a built-in name to the term it is filed on, also when the store holds both", () => {
    const both = older({ aliases: ["turbo jet", "jet"] }).map((t) =>
      t.canonicalId === "rocket" ? { ...t, aliases: [...t.aliases, "jet"] } : t,
    );
    expect(reads("jet", lexiconOf(both))).toBe("rocket");
  });

  it("replays a change on the merged term when another session wrote first", async () => {
    const { store, repo } = await attached(older());
    const other = new LocalTaxonomyRepository();
    await other.attach(store);
    other.change(TURBOJET, (t) => ({ ...t, aliases: [...t.aliases, "theirs"] }));
    await other.flush();
    repo.change(TURBOJET, (t) => ({ ...t, aliases: [...t.aliases, "ours"] }));
    await repo.flush();
    const row = (await store.load("taxonomies"))!.find((r) => r.doc.id === TURBOJET)!;
    expect(row.doc.aliases).toEqual(expect.arrayContaining(["theirs", "ours", "jet"]));
    expect(new Set(row.doc.aliases).size).toBe(row.doc.aliases.length);
  });

  it("takes a name that became built in out of the loop's own", () => {
    const [turbojet] = lexiconOf(
      older({ aliases: ["turbo jet", "jet", "x9"], autoAliases: ["jet", "x9"] }),
    ).filter((t) => t.id === TURBOJET);
    expect(turbojet!.autoAliases).toEqual(["x9"]);
    expect(turbojet!.aliases.filter((a) => a === "jet")).toHaveLength(1);
  });
});

describe("catalog facets on normalized values", () => {
  it("finds a mislabeled L-band link by the frequency, and splits tracked electric", () => {
    const repo = new LocalDroneRepository();
    const drone: Drone = {
      id: "mislabeled",
      name: "Mislabeled",
      aliases: [],
      domain: "Air",
      origin: "RU",
      operators: ["RU"],
      propulsion: "Electric",
      installation: "Tracked",
      summary: "",
      specs: [],
      rf: [{ role: "video", band: "L", freqMHz: [868, 915] }],
      components: [],
      evolution: [],
      counterpartIds: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    repo.upsert(drone);
    expect(repo.search("", { ieeeBands: ["UHF"] }).some((d) => d.id === "mislabeled")).toBe(true);
    expect(repo.search("", { ieeeBands: ["L"] }).some((d) => d.id === "mislabeled")).toBe(false);
    expect(
      repo
        .search("", { propulsionIds: ["electric"], installationIds: ["tracked"] })
        .some((d) => d.id === "mislabeled"),
    ).toBe(true);
    expect(repo.search("", { bands: ["L"] }).some((d) => d.id === "mislabeled")).toBe(true);
  });
});
