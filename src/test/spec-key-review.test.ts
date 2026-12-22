// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { failingKeyMappings } from "@/entities/drone/spec-key-healing";
import {
  checkKeyProposals,
  keyReviewPrompt,
  nextReviewKeys,
  readKeyReply,
} from "@/entities/drone/spec-key-review";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { setServerServices } from "@/shared/infra/server-services.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";

const model = vi.hoisted(() => ({
  reply: "{}",
  replies: {} as Record<string, string>,
  calls: 0,
  readers: [{ provider: "test", model: "reader-model" }],
}));
vi.mock("@/shared/infra/verification/entailment.server", () => ({
  CEILING: { input: 1_000_000, output: 100_000 },
  CHARS_PER_TOKEN: 3,
  OUTPUT_RESERVE: 2500,
  readerOptions: () => model.readers,
  ask: async (reader: { provider: string }) => {
    model.calls++;
    return {
      ok: true,
      content: model.replies[reader.provider] ?? model.reply,
      usage: { input: 100, output: 20 },
    };
  },
  usedToday: async () => ({ input: 0, output: 0 }),
  recordUsage: async () => {},
}));
const { runSpecKeyReview } = await import("@/shared/infra/identity/spec-key-review.server");

const claim = (unit: string | undefined, evidence: string, canonical?: number): SpecClaim =>
  ({
    id: Math.random().toString(36),
    value: "60",
    source: "x",
    evidence,
    ...(unit
      ? {
          normalized: {
            raw: "60",
            confidence: 1,
            canonicalUnit: unit,
            ...(canonical !== undefined ? { canonicalValue: canonical } : {}),
          },
        }
      : {}),
  }) as unknown as SpecClaim;
const spec = (key: string, claims: SpecClaim[]): SpecAttribute => ({
  key,
  label: key,
  claims,
  discoveredBy: "ai",
});
const drone = (id: string, specs: SpecAttribute[]): Drone =>
  ({ id, name: id, aliases: [], specs, counterpartIds: [] }) as unknown as Drone;

// "weight_gross" is a rule key (weight.total, kg); "service_mass" is a key no rule knows.
const known = drone("a", [spec("weight_gross", [claim("kg", "gross weight 5 kg")])]);
const odd = (unit = "kg", quote = "the gross weight is 60 kg") =>
  drone("b", [spec("service_mass", [claim(unit, quote), claim(unit, quote)])]);

describe("key review: prompt, reply and data gate", () => {
  it("asks about keys with enough claims and parsed units, and not twice at the same count", () => {
    const keys = nextReviewKeys([known, odd()], new Map());
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ key: "service_mass", claims: 2 });
    expect(nextReviewKeys([known, odd()], new Map([["service_mass", 2]]))).toEqual([]);
    expect(
      nextReviewKeys(
        [known, drone("b", [spec("service_mass", [claim(undefined, "q"), claim(undefined, "q")])])],
        new Map(),
      ),
    ).toEqual([]);
    expect(
      keyReviewPrompt(keys, [{ semantic: "weight.total", unit: "kg", words: ["weight"] }]).prompt,
    ).toContain("service_mass");
  });

  it("reads a reply leniently", () => {
    expect(
      readKeyReply({ keys: [{ key: "a", semantic: "x" }, { key: "b", semantic: null }, 3] }),
    ).toEqual([{ key: "a", semantic: "x", narrower: true }]);
    expect(readKeyReply("nonsense")).toEqual([]);
  });

  it("accepts a reading the data bears out and keeps the key's own words as scope", () => {
    const world = [known, odd()];
    const asked = nextReviewKeys(world, new Map());
    const { accepted } = checkKeyProposals(
      [{ key: "service_mass", semantic: "weight.total", narrower: true }],
      asked,
      world,
    );
    expect(accepted).toEqual([
      expect.objectContaining({
        key: "service_mass",
        semantic: "weight.total",
        scope: "service mass",
      }),
    ]);
  });

  it("rejects a wrong unit, a measurement nothing names, an unknown semantic and an unasked key", () => {
    const check = (d: Drone, semantic = "weight.total", key = "service_mass") => {
      const world = [known, d];
      return checkKeyProposals(
        [{ key, semantic, narrower: true }],
        nextReviewKeys(world, new Map()),
        world,
      );
    };
    expect(check(odd("km")).rejected[0]!.reason).toContain("another unit");
    expect(check(odd("kg", "it is heavy")).rejected[0]!.reason).toContain("named in 0/2");
    expect(check(odd(), "nonsense.thing").rejected[0]!.reason).toContain("not a measurement");
    expect(check(odd(), "weight.total", "other_key").rejected[0]!.reason).toContain("not a key");
  });
});

async function setup(drones: Drone[], recent: unknown[] = []) {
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
      recent: async () => [...[...events].reverse(), ...recent] as never,
      byActions: async (actions: readonly string[]) =>
        ([...[...events].reverse(), ...recent] as { action: string }[]).filter((e) =>
          actions.includes(e.action),
        ) as never,
    },
  });
  return {
    events,
    stored: async (id: string) =>
      ((await store.load("drones")) ?? []).find((d) => d.doc.id === id)!.doc,
  };
}

describe("runSpecKeyReview", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    model.calls = 0;
    model.reply = JSON.stringify({ keys: [{ key: "service_mass", semantic: "weight.total" }] });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    setServerServices(null);
  });

  it("maps what the data bears out, ledgers it, and the re-check keeps it while it holds", async () => {
    const env = await setup([known, odd()]);
    const r = await runSpecKeyReview({ now: new Date("2026-12-06T12:00:00Z") });
    expect(r).toMatchObject({ ran: true, asked: 1, mapped: ["service_mass"] });
    const row = (await env.stored("b")).specs[0]!;
    expect(row).toMatchObject({ semantic: "weight.total", scope: "service mass" });
    expect(row.semanticAuto).toMatchObject({ by: "test/reader-model" });
    expect(env.events.map((e) => e.action)).toEqual(["spec_key_mapped", "spec_keys_reviewed"]);
    expect(failingKeyMappings([known, await env.stored("b")])).toEqual([]);
  });

  it("withdraws a model mapping once the claims stop fitting", async () => {
    const env = await setup([known, odd()]);
    await runSpecKeyReview();
    const mapped = await env.stored("b");
    const drifted = {
      ...mapped,
      specs: [{ ...mapped.specs[0]!, claims: [claim("km", "x"), claim("km", "x")] }],
    };
    expect(failingKeyMappings([known, drifted])[0]).toMatchObject({ key: "service_mass" });
  });

  it("does not ask again about a key it already asked at this size", async () => {
    const asked = [
      {
        action: "spec_keys_reviewed",
        targetId: "catalogue",
        after: { asked: { service_mass: 2 } },
      },
    ];
    await setup([known, odd()], asked);
    expect(await runSpecKeyReview()).toMatchObject({ ran: true, reason: "nothing due" });
    expect(model.calls).toBe(0);
  });

  it("asks once more about a key whose mapping was withdrawn for a reason that was not its data", async () => {
    const reviewed = {
      action: "spec_keys_reviewed",
      targetId: "catalogue",
      after: { asked: { service_mass: 2 } },
    };
    // The breaker takes back a whole day's mappings, whatever the key.
    const withdrawn = {
      action: "spec_key_unmapped",
      targetId: "service_mass",
      actor: "identity:invariants",
      before: { semantic: "weight.total" },
      at: "2026-12-13T02:30:00Z",
    };
    // Newest first: the withdrawal came after the review that asked.
    await setup([known, odd()], [withdrawn, reviewed]);
    expect(await runSpecKeyReview()).toMatchObject({ ran: true, mapped: ["service_mass"] });
    expect(model.calls).toBe(1);

    // Asked again since the withdrawal: not again at the same size.
    model.calls = 0;
    await setup([known, odd()], [reviewed, withdrawn, reviewed]);
    expect(await runSpecKeyReview()).toMatchObject({ ran: true, reason: "nothing due" });
    expect(model.calls).toBe(0);
  });

  it("leaves a key its own data took back until it has more claims than it rested on", async () => {
    const history = [
      {
        action: "spec_key_unmapped",
        targetId: "service_mass",
        actor: "identity:aliases",
        before: { semantic: "weight.total" },
        at: "2026-12-12T00:20:00Z",
      },
      {
        action: "spec_keys_reviewed",
        targetId: "catalogue",
        after: { asked: { service_mass: 2 } },
      },
      {
        action: "spec_key_mapped",
        targetId: "service_mass",
        after: { semantic: "weight.total", support: { claims: 2, entries: 1 } },
        at: "2026-12-11T23:12:00Z",
      },
    ];
    const now = new Date("2026-12-20T00:00:00Z");
    await setup([known, odd()], history);
    expect(await runSpecKeyReview({ now })).toMatchObject({ reason: "nothing due" });
    expect(model.calls).toBe(0);

    const more = drone("c", [spec("service_mass", [claim("kg", "the gross weight is 60 kg")])]);
    await setup([known, odd(), more], history);
    // The third claim is there, the cool-down is not over.
    expect(await runSpecKeyReview({ now: new Date("2026-12-12T12:00:00Z") })).toMatchObject({
      reason: "nothing due",
    });
    expect(await runSpecKeyReview({ now })).toMatchObject({ mapped: ["service_mass"] });
  });

  describe("its own record of withdrawals", () => {
    const now = new Date("2026-12-17T00:00:00Z");
    const history = (ago: number) =>
      Array.from({ length: 10 }, (_, i) => [
        {
          id: `w${i}`,
          action: "spec_key_unmapped",
          targetId: `k${i}`,
          at: new Date(now.getTime() - ago).toISOString(),
        },
        {
          id: `m${i}`,
          action: "spec_key_mapped",
          targetId: `k${i}`,
          at: new Date(now.getTime() - ago - 86_400_000).toISOString(),
          reversedBy: `w${i}`,
        },
      ]).flat();

    it("stops asking while its mappings keep being withdrawn", async () => {
      await setup([known, odd()], history(86_400_000));
      expect(await runSpecKeyReview({ now })).toMatchObject({ ran: false });
      expect(model.calls).toBe(0);
    });

    it("asks again a week after the last withdrawal, instead of staying paused for good", async () => {
      await setup([known, odd()], history(8 * 86_400_000));
      expect(await runSpecKeyReview({ now })).toMatchObject({
        ran: true,
        mapped: ["service_mass"],
      });
      expect(model.calls).toBe(1);
    });
  });

  it("changes nothing when the switch is off", async () => {
    vi.stubEnv("SPEC_KEY_REVIEW", "off");
    const env = await setup([known, odd()]);
    expect(await runSpecKeyReview()).toMatchObject({ ran: false });
    expect(model.calls).toBe(0);
    expect(env.events).toEqual([]);
  });

  describe("a key two readers call the measurement itself", () => {
    const readers = [
      { provider: "a", model: "ma" },
      { provider: "b", model: "mb" },
    ];
    const synonym = JSON.stringify({
      keys: [{ key: "service_mass", semantic: "weight.total", narrower: false }],
    });
    const yes = JSON.stringify({ keys: [{ key: "service_mass", same: true }] });
    const no = JSON.stringify({ keys: [{ key: "service_mass", same: false }] });
    beforeEach(() => {
      model.readers = readers;
      model.replies = { a: synonym };
    });
    afterEach(() => {
      model.readers = [{ provider: "test", model: "reader-model" }];
      model.replies = {};
    });

    it("maps scoped first, then folds in when a different reader agrees", async () => {
      const env = await setup([known, odd()]);
      await runSpecKeyReview();
      expect((await env.stored("b")).specs[0]).toMatchObject({ scope: "service mass" });
      model.replies = { b: yes };
      const r = await runSpecKeyReview();
      expect(r.folded).toEqual(["service_mass"]);
      const row = (await env.stored("b")).specs[0]!;
      expect(row.scope).toBeUndefined();
      expect(row.semanticAuto).toMatchObject({ plain: true, by: "a/ma+b/mb" });
      expect(failingKeyMappings([known, await env.stored("b")])).toEqual([]);
      expect(env.events.map((e) => e.action)).toEqual([
        "spec_key_mapped",
        "spec_keys_reviewed",
        "spec_key_mapped",
        "spec_keys_reviewed",
      ]);
    });

    it("keeps the scope when the second reader says it is narrower, and does not ask again", async () => {
      const env = await setup([known, odd()]);
      await runSpecKeyReview();
      model.replies = { b: no };
      expect((await runSpecKeyReview()).folded).toEqual([]);
      expect((await env.stored("b")).specs[0]).toMatchObject({ scope: "service mass" });
      const calls = model.calls;
      await runSpecKeyReview();
      expect(model.calls).toBe(calls);
    });

    it("refuses to fold when an entry holds both with different figures", async () => {
      const both = drone("b", [
        spec("service_mass", [
          claim("kg", "the gross weight is 60 kg", 60),
          claim("kg", "the gross weight is 60 kg", 60),
        ]),
        spec("weight_gross", [claim("kg", "gross weight 5 kg", 5)]),
      ]);
      const env = await setup([known, both]);
      await runSpecKeyReview();
      model.replies = { b: yes };
      expect((await runSpecKeyReview()).folded).toEqual([]);
      expect((await env.stored("b")).specs[0]).toMatchObject({ scope: "service mass" });
    });

    it("refuses to fold when the claims left after the fold would not carry the mapping", async () => {
      // The entry that also holds the plain measurement gives its claim to that row, so the recheck
      // would find one claim under the key and take the mapping back (combat_weight, 22 December).
      const figure = () => claim("kg", "the gross weight is 60 kg", 60);
      const both = drone("b", [
        spec("service_mass", [figure()]),
        spec("weight_gross", [claim("kg", "gross weight 60 kg", 60)]),
      ]);
      const alone = drone("c", [spec("service_mass", [figure()])]);
      const env = await setup([known, both, alone]);
      await runSpecKeyReview();
      model.replies = { b: yes };
      expect((await runSpecKeyReview()).folded).toEqual([]);
      expect((await env.stored("c")).specs[0]).toMatchObject({ scope: "service mass" });
      const reviewed = env.events.at(-1)!.after as { rejected: string[] };
      expect(reviewed.rejected[0]).toMatch(/would keep 1 claim/);
    });

    it("withdraws a folded mapping when the figures turn out to differ", async () => {
      const env = await setup([known, odd()]);
      await runSpecKeyReview();
      model.replies = { b: yes };
      await runSpecKeyReview();
      const folded = await env.stored("b");
      const clash = drone("c", [
        {
          ...folded.specs[0]!,
          claims: [
            claim("kg", "the gross weight is 60 kg", 60),
            claim("kg", "the gross weight is 60 kg", 60),
          ],
        },
        spec("weight_gross", [claim("kg", "gross weight 5 kg", 5)]),
      ]);
      expect(failingKeyMappings([clash])[0]).toMatchObject({ key: "service_mass" });
    });
  });
});
