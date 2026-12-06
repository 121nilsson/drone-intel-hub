import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyKeyMapping,
  failingKeyMappings,
  keyMappingCandidates,
  keySignature,
  keyWords,
  revokeKeyMapping,
  semanticGroups,
} from "@/entities/drone/spec-key-healing";
import { attributeSemantic } from "@/entities/drone/spec-engine";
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

  it("does not map one claim, a wrong unit, a one-word key or a key with a qualifier", () => {
    const one = drone("b", [spec("gross_weight", [claim("kg")])]);
    expect(keyMappingCandidates([known, one])[0]!.reasons[0]).toContain("1/2 claims");
    const wrong = drone("b", [spec("gross_weight", [claim("km"), claim("km")])]);
    expect(keyMappingCandidates([known, wrong])[0]).toMatchObject({ pass: false });
    const qualified = drone("b", [spec("gross_weight_empty", [claim("kg"), claim("kg")])]);
    expect(keyMappingCandidates([known, qualified])).toEqual([]);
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

async function setup(drones: Drone[]) {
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
    ledger: { ...nullLedgerRepo, append: async (e) => void events.push(e) },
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

  it("does nothing when the switch is off", async () => {
    vi.stubEnv("SPEC_KEY_HEALING", "off");
    const env = await setup([known, variant]);
    expect(await runSpecKeyHealing()).toMatchObject({ ran: false, mapped: [] });
    expect((await env.stored("b")).specs[0]!.semantic).toBeUndefined();
    expect(env.events).toEqual([]);
  });
});
