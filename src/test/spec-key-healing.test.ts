// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyKeyMapping,
  failingKeyMappings,
  keyMappingCandidates,
  keyMayReturn,
  keySignature,
  keyWithdrawals,
  modelMappingFit,
  keyWords,
  preferredKeys,
  recentKeyVetoes,
  revokeKeyMapping,
  semanticGroups,
  specKeyCap,
  vetoKeyMapping,
  vetoedKeys,
} from "@/entities/drone/spec-key-healing";
import { withdrawSpecKey } from "@/shared/infra/catalog/spec-keys";
import { canonicalUnitForSemantic } from "@/entities/normalization/semantic";
import { repairDrone } from "@/entities/drone/repair";
import { attributeSemantic, regroup, sameAttribute } from "@/entities/drone/spec-engine";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import { runSpecKeyHealing } from "@/shared/infra/identity/spec-key-healing.server";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { setServerServices } from "@/shared/infra/server-services.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";

const claim = (unit?: string): SpecClaim =>
  ({
    id: Math.random().toString(36),
    value: "60",
    source: "x",
    ...(unit ? { normalized: { raw: "60", confidence: 1, canonicalUnit: unit } } : {}),
  }) as unknown as SpecClaim;
const spec = (
  key: string,
  claims: SpecClaim[],
  over: Partial<SpecAttribute> = {},
): SpecAttribute => ({
  key,
  label: key,
  claims,
  discoveredBy: "ai",
  ...over,
});
const drone = (id: string, specs: SpecAttribute[]): Drone =>
  ({ id, name: id, aliases: [], specs, counterpartIds: [] }) as unknown as Drone;

// "weight_gross" is a key the rules know (weight.total); "gross_weight" is the same words reordered.
const known = drone("a", [spec("weight_gross", [claim("kg")])]);
const variant = drone("b", [spec("gross_weight", [claim("kg"), claim("kg")])]);

describe("keys as words", () => {
  it("reads camelCase, snake_case, synonyms and plurals as one signature", () => {
    expect(keyWords("maxSpeed")).toEqual(["max", "speed"]);
    expect(keySignature("maximum_speed")).toBe(keySignature("speed_max"));
    expect(keySignature("engine_powers")).toBe(keySignature("power_engine"));
    expect(keyWords("range_km")).toEqual(["range"]);
  });
});

describe("key mapping gate", () => {
  it("maps a reordered key onto the measurement the rules know", () => {
    const [c] = keyMappingCandidates([known, variant]);
    expect(c).toMatchObject({ key: "gross_weight", semantic: "weight.total", pass: true });
    expect(c!.support).toMatchObject({ claims: 2, variantOf: "weight_gross", unitMisfits: 0 });
  });

  it("does not map one claim, a wrong unit or a count noun", () => {
    const one = drone("b", [spec("gross_weight", [claim("kg")])]);
    expect(keyMappingCandidates([known, one])[0]!.reasons[0]).toContain("1/2 claims");
    const wrong = drone("b", [spec("gross_weight", [claim("km"), claim("km")])]);
    expect(keyMappingCandidates([known, wrong])[0]).toMatchObject({ pass: false });
    const countNoun = drone("c", [spec("engine", [claim(), claim()])]);
    expect(keyMappingCandidates([drone("d", [spec("engines", [claim()])]), countNoun])).toEqual([]);
  });

  it("applies on the key's rows only, and restores them exactly", () => {
    const both = drone("b", [
      spec("weight_gross", [claim("kg")]),
      spec("gross_weight", [claim("kg"), claim("kg")]),
    ]);
    const auto = { at: "t", variantOf: "weight_gross", claims: 2, entries: 1 };
    const next = applyKeyMapping(both, "gross_weight", "weight.total", auto)!;
    expect(next.specs).toHaveLength(2);
    expect(next.specs[0]!.semanticAuto).toBeUndefined();
    expect(attributeSemantic(next.specs[1]!)).toBe("weight.total");
    const lone = applyKeyMapping(variant, "gross_weight", "weight.total", auto)!;
    expect(lone.specs[0]).toMatchObject({
      key: "gross_weight",
      semantic: "weight.total",
      semanticAuto: auto,
    });
    expect(attributeSemantic(lone.specs[0]!)).toBe("weight.total");
    const back = revokeKeyMapping(lone, "gross_weight")!;
    expect(back.specs[0]).toEqual(variant.specs[0]);
  });

  it("withdraws a mapping whose claims stop fitting the unit, and groups keys by measurement", () => {
    const auto = { at: "t", variantOf: "weight_gross", claims: 2, entries: 1 };
    const mapped = applyKeyMapping(variant, "gross_weight", "weight.total", auto)!;
    expect(failingKeyMappings([mapped])).toEqual([]);
    const drifted = drone("b", [{ ...mapped.specs[0]!, claims: [claim("km")] }]);
    expect(failingKeyMappings([drifted])[0]).toMatchObject({ key: "gross_weight", unitMisfits: 1 });
    expect(semanticGroups([known, mapped])[0]).toMatchObject({
      semantic: "weight.total",
      keys: [expect.objectContaining({ key: "gross_weight", auto: true }), expect.anything()],
    });
  });
});

describe("mistakes found on the real catalogue", () => {
  const withEvidence = (unit: string | undefined, evidence: string): SpecClaim =>
    ({
      ...claim(unit),
      evidence,
    }) as SpecClaim;

  it("reads a trailing min as minimum, except after a time word", () => {
    expect(keyWords("target_altitude_min")).toEqual(["target", "altitude", "min"]);
    expect(keyWords("endurance_min")).toEqual(["endurance"]);
    expect(keyWords("flight_time_min")).toEqual(["flight", "time"]);
  });

  it("reads maximum takeoff as the measurement the rules call mtow", () => {
    const mtow = drone("a", [spec("weight_mtow", [claim("kg")])]);
    const key = drone("b", [spec("maximum_takeoff_weight", [claim("kg"), claim("kg")])]);
    const [c] = keyMappingCandidates([mtow, key]);
    expect(c).toMatchObject({ semantic: "weight.mtow", pass: true });
    expect(c!.scope).toBeUndefined();
  });

  it("does not scope a key from a one-word base: a charge is not the system's weight", () => {
    const base = drone("a", [spec("weight", [claim("kg")])]);
    const part = drone("b", [spec("charge_weight", [claim("kg"), claim("kg")])]);
    expect(keyMappingCandidates([base, part])).toEqual([]);
  });

  it("will not read a min key as the maximum of a measurement", () => {
    const unit = canonicalUnitForSemantic("speed.max");
    const vocab = new Map([["speed.max", new Set(["speed", "max"])]]);
    const claims = [withEvidence(unit, "top speed"), withEvidence(unit, "speed of")];
    expect(modelMappingFit("min_speed", "speed.max", claims, vocab).reasons.join()).toContain(
      "opposite direction",
    );
  });

  it("needs a word that tells siblings apart, not the word they all share", () => {
    const unit = canonicalUnitForSemantic("range.max");
    const vocab = new Map([
      ["range.max", new Set(["range", "max"])],
      ["range.detection", new Set(["range", "detection"])],
    ]);
    const claims = [withEvidence(unit, "a range of 50"), withEvidence(unit, "range 60")];
    expect(modelMappingFit("mission_range", "range.max", claims, vocab).fits).toBe(false);
    const said = [withEvidence(unit, "maximum range 50"), withEvidence(unit, "max range 60")];
    expect(modelMappingFit("mission_range", "range.max", said, vocab).fits).toBe(true);
  });
});

describe("scoped keys", () => {
  const scoped = (claims: SpecClaim[], key = "gross_weight_loaded") =>
    drone("b", [spec(key, claims)]);
  const auto = { at: "t", variantOf: "weight_gross", claims: 2, entries: 1, scope: "loaded" };

  it("maps a key that adds words to a known one, with the added words as scope", () => {
    const [c] = keyMappingCandidates([known, scoped([claim("kg"), claim("kg")])]);
    expect(c).toMatchObject({
      key: "gross_weight_loaded",
      semantic: "weight.total",
      scope: "loaded",
      pass: true,
    });
  });

  it("needs claims whose parsed unit agrees, not just the words", () => {
    const [c] = keyMappingCandidates([known, scoped([claim(), claim()])]);
    expect(c).toMatchObject({ pass: false });
    expect(c!.reasons.join()).toContain("parsed unit");
    const [wrong] = keyMappingCandidates([known, scoped([claim("km"), claim("km")])]);
    expect(wrong).toMatchObject({ pass: false });
  });

  it("takes no match when two measurements fit equally close", () => {
    const other = drone("c", [spec("weight_empty", [claim("kg")])]);
    const both = drone("d", [spec("gross_weight_empty", [claim("kg"), claim("kg")])]);
    expect(keyMappingCandidates([known, other, both])).toEqual([]);
  });

  it("keeps scoped and plain rows of one measurement apart, and restores exactly", () => {
    const original = scoped([claim("kg"), claim("kg")]);
    const mapped = applyKeyMapping(original, "gross_weight_loaded", "weight.total", auto)!;
    expect(mapped.specs[0]).toMatchObject({ semantic: "weight.total", scope: "loaded" });
    const plain = spec("weight_gross", [claim("kg")]);
    expect(sameAttribute(plain, mapped.specs[0]!)).toBe(false);
    expect(regroup([plain, mapped.specs[0]!])).toHaveLength(2);
    const back = revokeKeyMapping(mapped, "gross_weight_loaded")!;
    expect(back.specs[0]).toEqual(original.specs[0]);
    expect(back.specs[0]!.scope).toBeUndefined();
    expect(back.specs[0]!.semanticAuto).toBeUndefined();
  });

  it("withdraws a mapping once what its words stand for has changed", () => {
    const mapped = applyKeyMapping(
      scoped([claim("kg"), claim("kg")]),
      "gross_weight_loaded",
      "weight.total",
      auto,
    )!;
    expect(failingKeyMappings([known, mapped])).toEqual([]);
    // Rows that held the base may be gone; the rules still say what it stands for.
    expect(failingKeyMappings([mapped])).toEqual([]);
    // A mapping that rested on a key its words do not contain no longer stands.
    const stale = applyKeyMapping(
      scoped([claim("kg"), claim("kg")]),
      "gross_weight_loaded",
      "weight.total",
      {
        ...auto,
        variantOf: "weight_mtow",
      },
    )!;
    const reason = failingKeyMappings([stale]);
    expect(reason[0]).toMatchObject({ key: "gross_weight_loaded" });
    expect(reason[0]!.reason).toContain("no known key");
  });

  it("survives the catalogue repair and a regroup, so the recheck does not withdraw it", () => {
    // Found on the real catalogue: the repair re-read the semantic with rules that do not know
    // the key, regroup then stored the key as its own semantic, and the recheck took the mapping
    // back for claims "in another unit" that agreed when it was made.
    const ranges = drone("r", [spec("range", [claim("km")])]);
    const byModel = applyKeyMapping(
      drone("m", [spec("range_land", [claim("km"), claim("km")], { label: "Range (land)" })]),
      "range_land",
      "range.max",
      { at: "t", variantOf: "range.max", claims: 2, entries: 1, scope: "land", by: "reader" },
    )!;
    const bySpelling = applyKeyMapping(
      scoped([claim("kg"), claim("kg")]),
      "gross_weight_loaded",
      "weight.total",
      auto,
    )!;
    for (const mapped of [byModel, bySpelling]) {
      const repaired = repairDrone(mapped).drone;
      const after = { ...repaired, specs: regroup(repaired.specs) };
      expect(after.specs[0]).toMatchObject({ semantic: mapped.specs[0]!.semantic });
      expect(failingKeyMappings([known, ranges, after])).toEqual([]);
    }
  });
});

describe("an analyst's undo", () => {
  const auto = { at: "t", variantOf: "weight_gross", claims: 2, entries: 1 };
  const mapped = () => applyKeyMapping(variant, "gross_weight", "weight.total", auto)!;

  it("restores the key, marks the veto, and no loop maps the key again", () => {
    const back = vetoKeyMapping(mapped(), "gross_weight", "now")!;
    expect(back.specs[0]).toMatchObject({
      key: "gross_weight",
      keyVeto: { at: "now", semantic: "weight.total" },
    });
    expect(back.specs[0]!.semantic).toBeUndefined();
    expect(back.specs[0]!.semanticAuto).toBeUndefined();
    expect([...vetoedKeys([back])]).toEqual(["gross_weight"]);
    expect(keyMappingCandidates([known, back])).toEqual([]);
    expect(applyKeyMapping(back, "gross_weight", "weight.total", auto)).toBeUndefined();
    expect(vetoKeyMapping(variant, "gross_weight", "now")).toBeUndefined();
  });

  it("brakes the loops while recent, and stops braking once it is a month old", () => {
    const now = new Date("2026-12-17T00:00:00Z");
    const undo = (key: string, at: string) =>
      vetoKeyMapping(
        applyKeyMapping(drone(key, [spec(key, [claim("kg")])]), key, "weight.total", auto)!,
        key,
        at,
      )!;
    const recent = ["a", "b", "c"].map((k) => undo(k, "2026-12-10T00:00:00Z"));
    expect(recentKeyVetoes(recent, now)).toBe(3);
    expect(recentKeyVetoes([...recent, undo("d", "2026-11-01T00:00:00Z")], now)).toBe(3);
    // A time that cannot be read is not counted: it would hold the loops back for ever.
    expect(recentKeyVetoes([undo("e", "now")], now)).toBe(0);

    const grown = { cap: 4, reason: "40 survived" };
    expect(specKeyCap(grown, 3)).toMatchObject({ cap: 1 });
    expect(specKeyCap(grown, 2)).toEqual(grown);
    // The brake holds the loops at one; only their own ledger pauses them.
    expect(specKeyCap({ cap: 0, reason: "paused" }, 5)).toEqual({ cap: 0, reason: "paused" });
  });

  it("is a catalog operation over every entry holding the key", () => {
    const store = [
      mapped(),
      applyKeyMapping(
        drone("c", [spec("gross_weight", [claim("kg")])]),
        "gross_weight",
        "weight.total",
        auto,
      )!,
    ];
    const upserts: Drone[] = [];
    const repo = {
      list: () => store,
      upsert: (d: Drone) => void upserts.push(d),
    };
    expect(withdrawSpecKey("gross_weight", { drones: repo as never }, "now")).toEqual({
      restored: 2,
    });
    expect(upserts.every((d) => d.specs[0]!.keyVeto)).toBe(true);
    expect(withdrawSpecKey("other", { drones: repo as never })).toEqual({ restored: 0 });
  });
});

describe("a mapping taken back", () => {
  const mapped = (at: string, claims: number) => ({
    action: "spec_key_mapped",
    targetId: "combat_weight",
    at,
    after: { semantic: "weight.total", support: { claims } },
  });
  const unmapped = (at: string, over: Record<string, unknown> = {}) => ({
    action: "spec_key_unmapped",
    targetId: "combat_weight",
    at,
    actor: "identity:aliases",
    before: { semantic: "weight.total" },
    ...over,
  });
  const later = new Date("2027-01-20T00:00:00Z");

  it("needs more claims than it ever rested on, and its cool-down", () => {
    const w = keyWithdrawals([unmapped("2026-12-22T00:20:00Z"), mapped("2026-12-21T23:12:00Z", 2)]);
    expect(w.get("combat_weight")).toMatchObject({ flaps: 1, peakEvidence: 2 });
    expect(keyMayReturn(w, "combat_weight", 2, later)).toBe(false);
    expect(keyMayReturn(w, "combat_weight", 3, later)).toBe(true);
    expect(keyMayReturn(w, "combat_weight", 3, new Date("2026-12-22T12:00:00Z"))).toBe(false);
    expect(keyMayReturn(w, "another_key", 2, later)).toBe(true);
  });

  it("is not held for the breaker's sweep or the repair's old mistake", () => {
    const w = keyWithdrawals([
      unmapped("2026-12-13T02:30:00Z", { actor: "identity:invariants" }),
      unmapped("2026-12-12T01:20:00Z", { before: { semantic: "combat_weight" } }),
      mapped("2026-12-11T01:20:00Z", 7),
    ]);
    expect(w.size).toBe(0);
  });
});

describe("key hints", () => {
  it("offers one key per measurement, for measurements on at least three entries", () => {
    const mk = (id: string, key: string) => drone(id, [spec(key, [claim("kg")])]);
    const many = [mk("1", "weight_gross"), mk("2", "weight_gross"), mk("3", "weight")];
    expect(preferredKeys([...many, mk("4", "odd_key")])).toEqual(["weight_gross"]);
    expect(preferredKeys(many.slice(0, 2))).toEqual([]);
  });
});

async function setup(drones: Drone[], recent: LedgerRecord[] = []) {
  const store = new LocalStorageStore();
  await store.seed("drones", drones);
  await store.seed("candidates", []);
  await store.seed("dispatches", []);
  const events: LedgerRecord[] = [];
  const backend = {
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () => store as unknown as ServerDocumentStore,
    archiveCounts: async () => null,
  } satisfies StorageBackend;
  setServerServices({
    backend,
    ledger: {
      ...nullLedgerRepo,
      append: async (e) => (events.push(e), null),
      recent: async () => recent as never,
      byActions: async (actions: readonly string[]) =>
        (recent as { action: string }[]).filter((e) => actions.includes(e.action)) as never,
    },
  });
  return {
    events,
    stored: async (id: string) =>
      ((await store.load("drones")) ?? []).find((d) => d.doc.id === id)!.doc,
  };
}

describe("runSpecKeyHealing", () => {
  beforeEach(() => vi.unstubAllEnvs());
  afterEach(() => {
    vi.unstubAllEnvs();
    setServerServices(null);
  });

  it("maps the key, writes a ledger event, and a second run changes nothing", async () => {
    const env = await setup([known, variant]);
    const r = await runSpecKeyHealing({ now: new Date("2026-12-06T12:00:00Z") });
    expect(r.mapped).toEqual(["gross_weight"]);
    expect((await env.stored("b")).specs[0]).toMatchObject({ semantic: "weight.total" });
    expect(env.events.map((e) => [e.action, e.reversible])).toEqual([["spec_key_mapped", true]]);
    expect((await runSpecKeyHealing()).mapped).toEqual([]);
    expect(env.events).toHaveLength(1);
  });

  /** Ten mappings, each withdrawn `ago` before `now`: the ledger the loop cap reads. */
  const withdrawnHistory = (now: Date, ago: number) =>
    Array.from({ length: 10 }, (_, i) => [
      {
        id: `m${i}`,
        action: "spec_key_mapped",
        targetId: `k${i}`,
        at: new Date(now.getTime() - ago - 86_400_000).toISOString(),
        reversedBy: `w${i}`,
      },
      {
        id: `w${i}`,
        action: "spec_key_unmapped",
        targetId: `k${i}`,
        at: new Date(now.getTime() - ago).toISOString(),
      },
    ]).flat() as unknown as LedgerRecord[];

  it("pauses mapping when its own mappings keep being withdrawn, and says so", async () => {
    const now = new Date("2026-12-17T00:00:00Z");
    const env = await setup([known, variant], withdrawnHistory(now, 86_400_000));
    const r = await runSpecKeyHealing({ now });
    expect(r.mapped).toEqual([]);
    expect(r.reason).toContain("paused");
    expect(env.events).toEqual([]);
  });

  it("maps again, one a run, a week after the last withdrawal", async () => {
    // The lifetime tally this replaced kept the loop paused for good after such a week.
    const now = new Date("2026-12-17T00:00:00Z");
    const env = await setup([known, variant], withdrawnHistory(now, 8 * 86_400_000));
    expect((await runSpecKeyHealing({ now })).mapped).toEqual(["gross_weight"]);
    expect(env.events.map((e) => e.action)).toEqual(["spec_key_mapped"]);
  });

  it("does not map a key again on the claims its mapping was taken back on", async () => {
    const taken = [
      {
        id: "w",
        action: "spec_key_unmapped",
        targetId: "gross_weight",
        actor: "identity:aliases",
        before: { semantic: "weight.total" },
        at: "2026-12-07T00:00:00Z",
      },
      {
        id: "m",
        action: "spec_key_mapped",
        targetId: "gross_weight",
        after: { semantic: "weight.total", support: { claims: 2 } },
        at: "2026-12-06T00:00:00Z",
      },
    ] as unknown as LedgerRecord[];
    const now = new Date("2026-12-20T00:00:00Z");
    await setup([known, variant], taken);
    expect((await runSpecKeyHealing({ now })).mapped).toEqual([]);
    await setup([known, variant, drone("c", [spec("gross_weight", [claim("kg")])])], taken);
    expect((await runSpecKeyHealing({ now })).mapped).toEqual(["gross_weight"]);
  });

  it("does not map a key an analyst took back", async () => {
    const vetoed = vetoKeyMapping(
      applyKeyMapping(variant, "gross_weight", "weight.total", {
        at: "t",
        variantOf: "weight_gross",
        claims: 2,
        entries: 1,
      })!,
      "gross_weight",
      "t",
    )!;
    const env = await setup([known, vetoed]);
    expect((await runSpecKeyHealing()).mapped).toEqual([]);
    expect(env.events).toEqual([]);
  });

  it("does nothing when the switch is off", async () => {
    vi.stubEnv("SPEC_KEY_HEALING", "off");
    const env = await setup([known, variant]);
    expect(await runSpecKeyHealing()).toMatchObject({ ran: false, mapped: [] });
    expect((await env.stored("b")).specs[0]!.semantic).toBeUndefined();
    expect(env.events).toEqual([]);
  });
});
