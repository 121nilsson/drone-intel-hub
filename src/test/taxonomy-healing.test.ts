// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearedPropulsion,
  filledPropulsion,
  isGenericTerm,
  lexiconCovers,
  setAsideReason,
  taxonomyGate,
  termsWithout,
  termUse,
  withAutoAlias,
  withdrawnMapping,
  withoutAutoAlias,
} from "@/entities/drone/taxonomy-healing";
import { normalizeExtraction } from "@/entities/normalization/apply";
import {
  SEEDED_TERMS,
  storedTerm,
  termId,
  type StoredTaxonomyTerm,
  type TaxonomyCandidate,
} from "@/entities/normalization/taxonomy";
import type { Drone, Extraction } from "@/entities/drone/types";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import { setServerServices } from "@/shared/infra/server-services.server";
import {
  runTaxonomyHealing,
  withdrawTaxonomyMapping,
} from "@/shared/infra/taxonomy/taxonomy-healing.server";
import { LocalTaxonomyCandidateRepository } from "@/shared/infra/storage/local-repository";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { identityLoopSetup } from "./fixtures/identity-loop";

const NOW = new Date("2026-12-13T12:00:00Z");
const DAY = 24 * 3_600_000;
const AT = NOW.toISOString();
const RAW = "Hirth 3503";

const stored = (): StoredTaxonomyTerm[] => SEEDED_TERMS.map((t) => storedTerm(t));

const candidate = (over: Partial<TaxonomyCandidate> = {}): TaxonomyCandidate => ({
  id: "propulsion/hirth-3503",
  taxonomy: "propulsion",
  rawTerm: RAW,
  status: "candidate",
  occurrences: 2,
  firstSeen: "2026-12-01T00:00:00.000Z",
  lastSeen: "2026-12-10T00:00:00.000Z",
  sources: [
    { source: "Militarnyi", seenAt: "2026-12-01T00:00:00.000Z" },
    { source: "Defense Express", seenAt: "2026-12-10T00:00:00.000Z" },
  ],
  ...over,
});

const post = (id: string, outlet: string, text: string): VerificationPostRow => ({
  id,
  sourceName: outlet,
  url: `https://example.test/${id}`,
  text,
  contentHash: null,
});

const asSupport = (rows: VerificationPostRow[]) =>
  rows.map((r) => ({ id: r.id, outlet: r.sourceName ?? "", text: r.text }));

const settling = [
  post("p1", "Militarnyi", "The drone flies on a Hirth 3503 two-stroke engine."),
  post("p2", "Defense Express", "Оснащений двотактним двигуном Hirth 3503 і камерою."),
];

const drone = (id: string, propulsion: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "UA",
  operators: [],
  propulsion,
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  ...over,
});

describe("what the reports write next to a string", () => {
  it("maps it when two independent sources name one term right next to it", () => {
    const use = termUse(RAW, "propulsion", asSupport(settling), stored());
    expect(use.sources).toEqual({ piston: 2 });
    expect(taxonomyGate(candidate(), use)).toMatchObject({ pass: true, target: "piston" });
  });

  it("does not map it on one source", () => {
    const use = termUse(RAW, "propulsion", asSupport(settling.slice(0, 1)), stored());
    expect(taxonomyGate(candidate(), use).pass).toBe(false);
  });

  it("does not map it when any source names another term next to it", () => {
    const rows = [...settling, post("p3", "Kyiv Post", "A Hirth 3503 electric conversion kit.")];
    const gate = taxonomyGate(candidate(), termUse(RAW, "propulsion", asSupport(rows), stored()));
    expect(gate.pass).toBe(false);
    expect(gate.blocks.join(" ")).toContain("electric");
  });

  it("does not read a term from the next clause, which is about another system", () => {
    const far = [
      post(
        "p1",
        "Militarnyi",
        "Hirth 3503 units were found in the wreck of the strike drone, unlike the Geran-3, which is jet powered.",
      ),
      post(
        "p2",
        "Defense Express",
        "Hirth 3503 units were found in the wreck of the strike drone, unlike the Geran-3, which is jet powered.",
      ),
    ];
    expect(termUse(RAW, "propulsion", asSupport(far), stored()).sources).toEqual({});
  });

  it("counts one outlet once however many posts it has", () => {
    const same = [settling[0]!, { ...settling[0]!, id: "p9" }];
    expect(termUse(RAW, "propulsion", asSupport(same), stored()).sources).toEqual({ piston: 1 });
  });

  it("never maps a string an analyst took away from that term", () => {
    const use = termUse(RAW, "propulsion", asSupport(settling), stored());
    const gate = taxonomyGate(candidate({ vetoed: ["piston"] }), use);
    expect(gate.pass).toBe(false);
    expect(gate.blocks[0]).toContain("analyst");
  });

  it("never maps a string that names no power plant of its own", () => {
    expect(isGenericTerm("engine")).toBe(true);
    expect(isGenericTerm("двигатель 2")).toBe(true);
    expect(isGenericTerm(RAW)).toBe(false);
    const use = termUse("engine", "propulsion", asSupport(settling), stored());
    expect(taxonomyGate(candidate({ rawTerm: "engine" }), use).pass).toBe(false);
  });
});

describe("setting candidates aside", () => {
  const now = NOW.getTime();
  it("sets aside a string that states no power plant, or only a generic word, at once", () => {
    expect(setAsideReason(candidate({ rawTerm: "not specified" }), now)).toBe("not_stated");
    expect(setAsideReason(candidate({ rawTerm: "Невідомо" }), now)).toBe("not_stated");
    expect(setAsideReason(candidate({ rawTerm: "engine" }), now)).toBe("generic");
  });

  it("sets aside a string one outlet used, after 30 days and not before", () => {
    const one = candidate({ occurrences: 1, firstSeen: new Date(now - 31 * DAY).toISOString() });
    expect(setAsideReason(one, now)).toBe("single_source");
    expect(setAsideReason({ ...one, firstSeen: new Date(now - 10 * DAY).toISOString() }, now)).toBe(
      undefined,
    );
    expect(setAsideReason(candidate(), now)).toBeUndefined();
  });

  it("brings a single-source candidate back when a second outlet uses the string", async () => {
    const repo = new LocalTaxonomyCandidateRepository();
    await repo.attach(new LocalStorageStore());
    const first = repo.record("pulse jet engine", "propulsion", { source: "Militarnyi" });
    repo.change(first.id, (c) => ({ ...c, setAside: { at: AT, reason: "single_source" } }));
    const again = repo.record("pulse jet engine", "propulsion", { source: "Defense Express" });
    expect(again.setAside).toBeUndefined();
    expect(again.occurrences).toBe(2);
  });

  it("does not make a candidate of a string that states no power plant", () => {
    const e = (propulsion: string) =>
      normalizeExtraction({
        name: "X",
        aliases: [],
        operators: [],
        specs: [],
        rfBands: [],
        systems: [],
        confidence: 0.5,
        rationale: "",
        propulsion,
      } as unknown as Extraction);
    expect(e("not specified").unknowns).toEqual([]);
    expect(e("Unknown (likely electric)").extraction.propulsionId).toBe("electric");
  });
});

describe("the mapping's way back", () => {
  const piston = () => stored().find((t) => t.id === termId("propulsion", "piston"))!;

  it("takes out only the alias the loop added", () => {
    const withAnalyst = { ...piston(), aliases: [...piston().aliases, "Rotax 912"] };
    const auto = withAutoAlias(withAnalyst, RAW);
    expect(auto.autoAliases).toEqual([RAW]);
    expect(withoutAutoAlias(auto, RAW).aliases).toEqual(withAnalyst.aliases);
    expect(withoutAutoAlias(auto, "Rotax 912").aliases).toContain("Rotax 912");
    // An alias an analyst already gave is never claimed by the loop.
    expect(withAutoAlias(withAnalyst, "rotax 912")).toBe(withAnalyst);
  });

  it("fills a missing family and clears exactly what it filled", () => {
    const terms = stored().map((t) => (t.canonicalId === "piston" ? withAutoAlias(t, RAW) : t));
    const without = termsWithout(terms, RAW, "piston");
    const filled = filledPropulsion(drone("a", "Hirth 3503 engine"), RAW, "piston", terms);
    expect(filled?.propulsionId).toBe("piston");
    expect(clearedPropulsion(filled!, RAW, "piston", without)?.propulsionId).toBeUndefined();
    // An entry whose string names the term on its own keeps it.
    const own = drone("b", "Hirth 3503 two-stroke", { propulsionId: "piston" });
    expect(clearedPropulsion(own, RAW, "piston", without)).toBeNull();
    expect(
      filledPropulsion(
        drone("c", "Hirth 3503", { propulsionId: "electric" }),
        RAW,
        "piston",
        terms,
      ),
    ).toBeNull();
  });

  it("turns an analyst's undo into a veto", () => {
    const mapped = {
      ...candidate(),
      status: "mapped" as const,
      auto: { at: AT, target: "piston", sources: 2, quotes: [] },
    };
    const undone = withdrawnMapping(mapped, AT, "an analyst undid it", "analyst");
    expect(undone.status).toBe("candidate");
    expect(undone.vetoed).toEqual(["piston"]);
    expect(undone.auto).toMatchObject({ revokedBy: "analyst", revokedAt: AT });
  });
});

describe("a mapping the lexicon covers", () => {
  it("is not one that only another of the loop's aliases covers", () => {
    const mapped = candidate({
      status: "mapped",
      auto: { at: AT, target: "piston", sources: 2, quotes: [] },
    });
    const terms = stored().map((t) =>
      t.canonicalId === "piston" ? withAutoAlias(withAutoAlias(t, "Hirth"), RAW) : t,
    );
    expect(lexiconCovers(mapped, terms)).toBe(false);
    const filed = terms.map((t) => (t.canonicalId === "piston" ? { ...t, autoAliases: [RAW] } : t));
    expect(lexiconCovers(mapped, filed)).toBe(true);
  });
});

describe("runTaxonomyHealing", () => {
  beforeEach(() => vi.unstubAllEnvs());
  afterEach(() => {
    vi.unstubAllEnvs();
    setServerServices(null);
  });

  const setup = async (cands: TaxonomyCandidate[], drones: Drone[] = []) => {
    const env = await identityLoopSetup(drones, { reports: { [RAW]: settling }, at: AT });
    await env.store.seed("taxonomy_candidates", cands);
    await env.store.seed("taxonomies", stored());
    const read = async <T>(c: "taxonomy_candidates" | "taxonomies") =>
      ((await env.store.load(c)) ?? []).map((r) => r.doc as T);
    return { ...env, read };
  };

  it("maps, fills, records, and withdraws when the reports stop saying so", async () => {
    const env = await setup([candidate()], [drone("bird", "Hirth 3503 engine")]);
    const r = await runTaxonomyHealing({ now: NOW, maxApply: 5 });
    expect(r.mapped).toEqual(["propulsion/hirth-3503"]);
    expect((await env.stored("bird"))?.propulsionId).toBe("piston");
    const piston = (await env.read<StoredTaxonomyTerm>("taxonomies")).find(
      (t) => t.id === "propulsion/piston",
    )!;
    expect(piston.aliases).toContain(RAW);
    expect(piston.autoAliases).toEqual([RAW]);
    expect(env.events.map((e) => e.action)).toEqual(["taxonomy_alias_applied"]);

    env.setReports({ [RAW]: [] });
    expect(
      (await runTaxonomyHealing({ now: new Date(NOW.getTime() + 6 * DAY) })).withdrawn,
    ).toEqual([]);
    const later = await runTaxonomyHealing({ now: new Date(NOW.getTime() + 8 * DAY) });
    expect(later.withdrawn).toEqual(["propulsion/hirth-3503"]);
    expect((await env.stored("bird"))?.propulsionId).toBeUndefined();
    const back = (await env.read<StoredTaxonomyTerm>("taxonomies")).find(
      (t) => t.id === "propulsion/piston",
    )!;
    expect(back.aliases).not.toContain(RAW);
    const c = (await env.read<TaxonomyCandidate>("taxonomy_candidates"))[0]!;
    expect(c.status).toBe("candidate");
    expect(c.auto?.revokedBy).toBe("loop");
    expect(env.events.map((e) => e.action)).toContain("taxonomy_alias_withdrawn");
  });

  it("writes an analyst's undo to the ledger and clears what the mapping filled", async () => {
    const undone = withdrawnMapping(
      {
        ...candidate(),
        status: "mapped",
        auto: { at: AT, target: "piston", sources: 2, quotes: [] },
      },
      AT,
      "an analyst undid it",
      "analyst",
    );
    const env = await setup(
      [undone],
      [drone("bird", "Hirth 3503 engine", { propulsionId: "piston" })],
    );
    const r = await runTaxonomyHealing({ now: NOW, maxApply: 5 });
    expect(r.withdrawn).toEqual(["propulsion/hirth-3503"]);
    expect(r.mapped).toEqual([]);
    expect((await env.stored("bird"))?.propulsionId).toBeUndefined();
    expect(env.events[0]).toMatchObject({
      action: "taxonomy_alias_withdrawn",
      actorKind: "analyst",
    });
    // Recorded once.
    await runTaxonomyHealing({ now: NOW, maxApply: 5 });
    expect(env.events.filter((e) => e.action === "taxonomy_alias_withdrawn")).toHaveLength(1);
  });

  it("sets aside and settles under the drain switch, and maps nothing with healing off", async () => {
    vi.stubEnv("TAXONOMY_HEALING", "off");
    const env = await setup([
      candidate(),
      candidate({ id: "propulsion/not-specified", rawTerm: "not specified" }),
      candidate({ id: "propulsion/twin-two-stroke", rawTerm: "twin two-stroke" }),
    ]);
    const r = await runTaxonomyHealing({ now: NOW, maxApply: 5 });
    expect(r.mapped).toEqual([]);
    expect(r.setAside).toEqual(["propulsion/not-specified"]);
    expect(r.settled).toEqual(["propulsion/twin-two-stroke"]);
    expect(env.events.map((e) => e.action)).toEqual(["taxonomy_candidates_settled"]);
  });

  it("settles what the built-in lexicon covers, and leaves what an analyst decided", async () => {
    const of = (rawTerm: string, over: Partial<TaxonomyCandidate> = {}) =>
      candidate({ id: `propulsion/${rawTerm}`, rawTerm, ...over });
    const env = await setup([
      of("jet"),
      of("jet-powered", { status: "rejected" }),
      of("jet engines", { vetoed: ["turbojet"] }),
    ]);
    await env.store.seed(
      "taxonomies",
      stored().map((t) => (t.canonicalId === "turbojet" ? { ...t, aliases: ["turbo jet"] } : t)),
    );
    const r = await runTaxonomyHealing({ now: NOW, maxApply: 5 });
    expect(r.settled).toEqual(["propulsion/jet"]);
    expect(r.mapped).toEqual([]);
    const status = Object.fromEntries(
      (await env.read<TaxonomyCandidate>("taxonomy_candidates")).map((c) => [c.rawTerm, c.status]),
    );
    expect(status).toEqual({
      jet: "mapped",
      "jet-powered": "rejected",
      "jet engines": "candidate",
    });
    expect(env.events.map((e) => e.action)).toEqual(["taxonomy_candidates_settled"]);
  });

  it.each(["jet", "jet drive"])(
    "hands a mapping of %s to the lexicon that covers it, with no withdrawal",
    async (raw) => {
      const auto = { at: "2026-12-01T00:00:00.000Z", target: "turbojet", sources: 2, quotes: [] };
      const mapped = candidate({
        id: "propulsion/x",
        rawTerm: raw,
        status: "mapped",
        resolvedCanonicalId: "turbojet",
        auto,
      });
      const env = await setup([mapped], [drone("bird", raw, { propulsionId: "turbojet" })]);
      await env.store.seed(
        "taxonomies",
        stored().map((t) =>
          t.canonicalId === "turbojet"
            ? { ...t, aliases: ["turbo jet", raw], autoAliases: [raw] }
            : t,
        ),
      );
      const save = async () => true;
      const documents = env.store as unknown as ServerDocumentStore;
      expect(
        await withdrawTaxonomyMapping(documents, [], save, "propulsion/x", "paused", AT, "breaker"),
      ).toBe(false);

      const r = await runTaxonomyHealing({ now: NOW, maxApply: 5 });
      expect(r.settled).toEqual(["propulsion/x"]);
      expect(r.withdrawn).toEqual([]);
      const [c] = await env.read<TaxonomyCandidate>("taxonomy_candidates");
      expect(c).toMatchObject({ status: "mapped", resolvedCanonicalId: "turbojet" });
      expect(c!.auto).toBeUndefined();
      expect((await env.stored("bird"))?.propulsionId).toBe("turbojet");
      expect(env.events).toMatchObject([
        {
          action: "taxonomy_candidates_settled",
          before: { mappedByLoop: [{ id: "propulsion/x", auto }] },
        },
      ]);
    },
  );

  it("changes nothing when switched off", async () => {
    vi.stubEnv("TAXONOMY_HEALING", "off");
    vi.stubEnv("TAXONOMY_DRAIN", "off");
    const env = await setup([candidate()]);
    expect(await runTaxonomyHealing({ now: NOW })).toMatchObject({
      ran: false,
      reason: "switched off",
    });
    expect(env.events).toEqual([]);
  });
});
