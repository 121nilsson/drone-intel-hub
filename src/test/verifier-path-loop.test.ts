// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ClaimVerification,
  Drone,
  SpecAttribute,
  SpecClaim,
  VerificationCheck,
} from "@/entities/drone/types";
import { VERIFIER_VERSION } from "@/entities/drone/verification";
import { conclude } from "@/entities/drone/verification-claim";
import type { PassPathRule } from "@/entities/drone/verifier-paths";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { LedgerRecord, LedgerRepo } from "@/shared/contracts/ledger-repo";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { PostTextRow, VerificationRepo } from "@/shared/contracts/verification-repo";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import type { PathHoldRecord, PathMeasurement } from "@/shared/contracts/verifier-paths";
import {
  readHeldSet,
  runVerifierPathBrake,
  undoPathHold,
} from "@/shared/infra/evaluation/verifier-path-brake.server";
import { KNOWN_LEAK_KINDS } from "@/shared/infra/evaluation/verifier-known-leaks";
import { aimedKinds } from "@/shared/infra/evaluation/verifier-path-measure";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullVerificationRepo } from "@/shared/infra/null-repos/verification";
import { setServerServices } from "@/shared/infra/server-services.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { rejudgeCatalogue, runServerVerification } from "@/shared/infra/verification/verify.server";
import {
  auditByRule,
  buildStatus,
  heldVerifierPaths,
} from "@/shared/infra/verification/verifier-paths-status.server";
import type { AuditRow } from "@/shared/contracts/audit-repo";

const POST_RULE: PassPathRule = "identity.post";
const AT = "2026-12-01T00:00:00.000Z";
const TEXT = (i: number) =>
  `Lancet-3 overview, report ${i}. The range is 40 km according to the maker.`;

const check = (
  over: Partial<VerificationCheck> & Pick<VerificationCheck, "kind">,
): VerificationCheck => ({
  id: `chk-${over.kind}`,
  verdict: "pass",
  applicable: true,
  confidence: 0.9,
  verifierVersion: VERIFIER_VERSION,
  at: AT,
  ...over,
});
const verification = (rule: PassPathRule | "identity.direct" = POST_RULE): ClaimVerification => {
  const checks = [
    check({ kind: "identity", rule }),
    check({ kind: "unit_dimension", rule: "unit_dimension.match" }),
  ];
  return {
    ...conclude(checks),
    checks,
    independentSources: 2,
    verifierVersion: VERIFIER_VERSION,
    at: AT,
  };
};

const claim = (i: number, over: Partial<SpecClaim> = {}): SpecClaim => ({
  id: `c${i}`,
  value: 40,
  raw: "40 km",
  source: "Outlet",
  sourceId: `p${i}`,
  date: "2026-11-01",
  evidence: "The range is 40 km",
  verification: verification(),
  ...over,
});

const spec = (claims: SpecClaim[]): SpecAttribute =>
  ({
    key: "range",
    label: "Range",
    unit: "km",
    semantic: "range.max",
    canonicalUnit: "km",
    discoveredBy: "ai",
    claims,
  }) as SpecAttribute;

const drone = (id: string, name: string, claims: SpecClaim[], over: Partial<Drone> = {}): Drone =>
  ({
    id,
    name,
    aliases: [],
    domain: "Air",
    origin: "RU",
    operators: [],
    propulsion: "Unknown",
    summary: "",
    specs: claims.length ? [spec(claims)] : [],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: AT,
    updatedAt: AT,
    ...over,
  }) as Drone;

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

/** A ledger that keeps what it is given, with a clock that moves, and the real withdrawal link. */
function memoryLedger(seed: AutonomyEvent[] = []) {
  const events: AutonomyEvent[] = [...seed];
  let n = 0;
  let t = Date.parse("2026-12-10T00:00:00Z");
  const repo: LedgerRepo = {
    ...nullLedgerRepo,
    async append(r: LedgerRecord) {
      const id = `ev-${String(++n).padStart(4, "0")}`;
      t += 1000;
      events.push({
        id,
        at: new Date(t).toISOString(),
        action: r.action as AutonomyEvent["action"],
        actor: r.actor,
        actorKind: r.actorKind as AutonomyEvent["actorKind"],
        targetCollection: r.targetCollection,
        targetId: r.targetId,
        ...(r.category ? { category: r.category } : {}),
        ...(r.reason ? { reason: r.reason } : {}),
        ...(r.verdict ? { verdict: r.verdict } : {}),
        ...(r.after ? { after: r.after as NonNullable<AutonomyEvent["after"]> } : {}),
        reversible: r.reversible,
      });
      return id;
    },
    async markReversed(withdrawal, applied, collection, id) {
      const w = [...events].reverse().find((e) => e.action === withdrawal && e.targetId === id);
      const a = [...events]
        .reverse()
        .find(
          (e) =>
            e.action === applied &&
            e.targetCollection === collection &&
            e.targetId === id &&
            !e.reversedBy,
        );
      if (a && w) a.reversedBy = w.id;
    },
    async byActions(actions, limit) {
      return events
        .filter((e) => actions.includes(e.action))
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
        .slice(0, limit);
    },
  };
  return { events, repo, kinds: (k: string) => events.filter((e) => e.action === k) };
}

interface Env {
  store: LocalStorageStore;
  ledger: ReturnType<typeof memoryLedger>;
  puts: string[];
  posts: Map<string, string>;
  verification: VerificationRepo;
  postsRead: string[][];
  stored: (id: string) => Promise<Drone>;
}

async function setup(
  drones: Drone[],
  opts: { posts?: Map<string, string>; ledger?: AutonomyEvent[]; sql?: boolean } = {},
): Promise<Env> {
  const store = new LocalStorageStore();
  await store.seed("drones", drones);
  await store.seed("candidates", []);
  await store.seed("dispatches", []);
  Object.assign(store, {
    loadByIds: async (c: "drones" | "dispatches", ids: string[]) =>
      ((await store.load(c)) ?? []).filter((v) => ids.includes((v.doc as { id: string }).id)),
  });
  const puts: string[] = [];
  const put = store.put.bind(store);
  Object.assign(store, {
    put: async (c: string, doc: { id: string }, rev: number | null) => {
      if (c === "drones") puts.push(doc.id);
      return (put as (...a: unknown[]) => Promise<number>)(c, doc, rev);
    },
  });
  const posts =
    opts.posts ??
    new Map(
      drones
        .flatMap((d) => d.specs.flatMap((s) => s.claims))
        .map((c) => [c.sourceId!, TEXT(Number(c.id!.slice(1)))]),
    );
  const postsRead: string[][] = [];
  const verificationRepo: VerificationRepo = {
    ...nullVerificationRepo,
    postTexts: async (ids): Promise<PostTextRow[]> =>
      ids.flatMap((id) =>
        posts.has(id) ? [{ id, text: posts.get(id)!, created_at: new Date(AT) }] : [],
      ),
    postsForVerification: async (ids) => {
      postsRead.push([...ids]);
      return ids.flatMap((id) =>
        posts.has(id)
          ? [{ id, text: posts.get(id)!, sourceName: "Outlet", url: `https://x/${id}` }]
          : [],
      ) as never;
    },
    usedToday: async () => ({ input: 0, output: 0 }),
  };
  const ledger = memoryLedger(opts.ledger);
  setServerServices({
    backend: {
      kind: opts.sql === false ? "none" : "postgres",
      capabilities: { revisions: true, sql: opts.sql !== false },
      serverStorage: true,
      documents: async () => store as unknown as ServerDocumentStore,
      archiveCounts: async () => null,
    } satisfies StorageBackend,
    ledger: ledger.repo,
    verification: verificationRepo,
  });
  return {
    store,
    ledger,
    puts,
    posts,
    verification: verificationRepo,
    postsRead,
    stored: async (id) => ((await store.load("drones")) ?? []).find((d) => d.doc.id === id)!.doc,
  };
}

/** The catalogue of the tests: the system the claims are about and a second one for the mutations. */
const catalogue = (
  n: number,
  over: (c: SpecClaim, i: number) => Partial<SpecClaim> = () => ({}),
) => [
  drone(
    "lancet-3",
    "Lancet-3",
    range(0, n).map((i) => claim(i, over(claim(i), i))),
  ),
  drone("orlan-10", "Orlan-10", []),
  // A name under four letters is what the short-name mutations are built from.
  drone("tyr", "Tyr", []),
];

const everyConstructedClaimPasses = (() => ({ state: "verified" })) as never;
const nothingPasses = (() => ({ state: "uncertain" })) as never;

beforeEach(() => vi.unstubAllEnvs());
afterEach(() => {
  vi.unstubAllEnvs();
  setServerServices(null);
});

describe("the nightly loop", () => {
  it("writes nothing and reads nothing with the switch off", async () => {
    vi.stubEnv("VERIFIER_PATH_BRAKE", "off");
    const env = await setup(catalogue(70));
    const append = vi.spyOn(env.ledger.repo, "append");
    const byActions = vi.spyOn(env.ledger.repo, "byActions");
    const r = await runVerifierPathBrake({ verify: everyConstructedClaimPasses });
    expect(r).toMatchObject({ ran: false, reason: "VERIFIER_PATH_BRAKE=off" });
    expect(append).not.toHaveBeenCalled();
    expect(byActions).not.toHaveBeenCalled();
    expect(env.ledger.events).toEqual([]);
  });

  it("does nothing without a database", async () => {
    const env = await setup(catalogue(70), { sql: false });
    expect(await runVerifierPathBrake()).toMatchObject({ ran: false });
    expect(env.ledger.events).toEqual([]);
  });

  it("says too few to tell under 60 usable posts and records no measurement, only that it looked", async () => {
    const env = await setup(catalogue(30));
    const r = await runVerifierPathBrake({ verify: everyConstructedClaimPasses });
    expect(r.ran).toBe(true);
    expect(r.measured).toEqual([]);
    expect(r.held).toBeNull();
    expect(r.tooFew[POST_RULE]).toBe(30);
    expect(env.ledger.kinds("verifier_path_measured")).toEqual([]);
    expect(env.ledger.kinds("verifier_path_held")).toEqual([]);
    const [run] = env.ledger.kinds("verifier_paths_run");
    expect(run?.after).toMatchObject({ version: VERIFIER_VERSION, tooFew: { [POST_RULE]: 30 } });
    // It looks again the next night: nothing was spent.
    expect(
      (await runVerifierPathBrake({ verify: everyConstructedClaimPasses })).tooFew[POST_RULE],
    ).toBe(30);
  });

  it("proves a path over on constructed errors that pass, holds it, and says what that does", async () => {
    const env = await setup(catalogue(70));
    const r = await runVerifierPathBrake({ verify: everyConstructedClaimPasses });
    expect(r.measured).toEqual([POST_RULE]);
    expect(r.held).toBe(POST_RULE);

    const [m] = env.ledger.kinds("verifier_path_measured");
    expect(m).toMatchObject({ targetId: POST_RULE, verdict: "over", reversible: false });
    const measurement = m!.after as unknown as PathMeasurement;
    expect(measurement).toMatchObject({
      rule: POST_RULE,
      version: VERIFIER_VERSION,
      posts: 70,
      leaks: 70,
    });
    // What counts is what the committed known-leak data does not list for the path; what it lists
    // is shown, and does not count. Closing a leak changes the data, not this test.
    const known = KNOWN_LEAK_KINDS[POST_RULE];
    const aimed = aimedKinds(POST_RULE);
    expect(known.length, "the test needs a kind that counts, or nothing can be held").toBeLessThan(
      aimed.length,
    );
    expect(measurement.counted.sort()).toEqual(aimed.filter((k) => !known.includes(k)).sort());
    for (const k of known)
      expect(measurement.kinds[k], k).toMatchObject({ counts: false, knownLeak: true, leaked: 70 });

    const [h] = env.ledger.kinds("verifier_path_held");
    expect(h).toMatchObject({
      targetId: POST_RULE,
      actor: "verification:paths",
      actorKind: "system",
      reversible: true,
    });
    const hold = h!.after as unknown as PathHoldRecord;
    expect(hold).toMatchObject({
      rule: POST_RULE,
      version: VERIFIER_VERSION,
      measurementId: m!.id,
      posts: 70,
      leaks: 70,
      claims: 70,
    });
    expect(hold.cost).toMatchObject({ claims: 70, posts: 70 });
    expect(hold.cost!.inputTokens).toBeGreaterThan(0);
    expect(hold.cost!.budget.ceiling).toBeGreaterThan(0);
    // The claim count leads the text, because the notification clips the rest.
    expect(h!.reason).toMatch(/held: 70 claim\(s\) turn uncertain/);
    expect(await readHeldSet()).toEqual(new Set([POST_RULE]));
    // The other three paths have no claims in this catalogue: too few, no measurement.
    expect(Object.keys(r.tooFew).sort()).toEqual([
      "identity.anchor",
      "identity.antecedent",
      "identity.direct",
    ]);
  });

  it("measures a path once per verifier version, and holds it once", async () => {
    const env = await setup(catalogue(70));
    await runVerifierPathBrake({ verify: everyConstructedClaimPasses });
    const before = env.ledger.events.length;
    const verify = vi.fn(nothingPasses);
    const again = await runVerifierPathBrake({ verify });
    expect(verify).not.toHaveBeenCalled();
    expect(again).toMatchObject({ measured: [], held: null });
    expect(env.ledger.kinds("verifier_path_measured")).toHaveLength(1);
    expect(env.ledger.kinds("verifier_path_held")).toHaveLength(1);
    // Only the heartbeat of the second night is new.
    expect(env.ledger.events.length).toBe(before + 1);
  });

  it("holds nothing when the constructed errors are caught", async () => {
    const env = await setup(catalogue(70));
    const r = await runVerifierPathBrake({ verify: nothingPasses });
    expect(r.measured).toEqual([POST_RULE]);
    expect(r.held).toBeNull();
    const [m] = env.ledger.kinds("verifier_path_measured");
    expect(m).toMatchObject({ verdict: "within" });
    expect(env.ledger.kinds("verifier_path_held")).toEqual([]);
    expect(await readHeldSet()).toEqual(new Set());
  });

  it("does not count a claim whose post cannot be read, or one the image reader supplied", async () => {
    const posts = new Map(range(0, 70).map((i) => [`p${i}`, TEXT(i)] as const));
    for (const i of range(0, 15)) posts.delete(`p${i}`);
    const env = await setup(catalogue(70), { posts });
    const r = await runVerifierPathBrake({ verify: everyConstructedClaimPasses });
    expect(r.tooFew[POST_RULE]).toBe(55);
    expect(env.ledger.kinds("verifier_path_measured")).toEqual([]);

    const withImage = await setup(
      catalogue(70, (_c, i) =>
        i < 15
          ? {
              verification: {
                ...verification(),
                checks: [
                  ...verification().checks,
                  check({ kind: "image_text", rule: "image_text.model_read" }),
                ],
              },
            }
          : {},
      ),
    );
    expect(
      (await runVerifierPathBrake({ verify: everyConstructedClaimPasses })).tooFew[POST_RULE],
    ).toBe(55);
    expect(withImage.ledger.kinds("verifier_path_measured")).toEqual([]);
  });

  it("measures claims of the current verifier version only, and no analyst's", async () => {
    const env = await setup(
      catalogue(70, (_c, i) =>
        i < 8
          ? { verification: { ...verification(), verifierVersion: "deterministic-1" } }
          : i < 16
            ? { source: "Analyst" }
            : {},
      ),
    );
    const r = await runVerifierPathBrake({ verify: nothingPasses });
    expect(r.tooFew[POST_RULE]).toBe(54);
    expect(env.ledger.kinds("verifier_path_measured")).toEqual([]);
  });

  it("holds one path a night from the looks it already has, and the next night the next", async () => {
    const seed = (rule: string, rate: number, id: string): AutonomyEvent => ({
      id,
      at: "2026-12-09T00:00:00.000Z",
      action: "verifier_path_measured",
      actor: "verification:paths",
      actorKind: "system",
      targetCollection: "verifier_paths",
      targetId: rule,
      reversible: false,
      after: {
        version: VERIFIER_VERSION,
        rule,
        verdict: "over",
        posts: 100,
        leaks: rate * 100,
        rate,
        bound: rate + 0.05,
        counted: ["post_invented_opener"],
      },
    });
    const env = await setup(catalogue(0), {
      ledger: [seed(POST_RULE, 0.12, "s1"), seed("identity.direct", 0.3, "s2")],
    });
    const verify = vi.fn(nothingPasses);
    const first = await runVerifierPathBrake({ verify });
    expect(first.held).toBe("identity.direct");
    expect(first.waiting).toEqual([POST_RULE]);
    const second = await runVerifierPathBrake({ verify });
    expect(second.held).toBe(POST_RULE);
    expect(second.waiting).toEqual([]);
    expect(verify).not.toHaveBeenCalled();
    expect(env.ledger.kinds("verifier_path_held").map((e) => e.targetId)).toEqual([
      "identity.direct",
      POST_RULE,
    ]);
    const third = await runVerifierPathBrake({ verify });
    expect(third).toMatchObject({ held: null, waiting: [] });
    expect(env.ledger.kinds("verifier_path_held")).toHaveLength(2);
  });

  it("lets the owner undo a hold, and holds it again only under a later verifier version", async () => {
    const env = await setup(catalogue(70));
    await runVerifierPathBrake({ verify: everyConstructedClaimPasses });
    expect(await undoPathHold("identity.direct")).toMatchObject({ released: false });
    const undone = await undoPathHold(POST_RULE);
    expect(undone.released).toBe(true);

    const [rel] = env.ledger.kinds("verifier_path_released");
    expect(rel).toMatchObject({
      actor: "analyst",
      actorKind: "analyst",
      targetId: POST_RULE,
      reversible: false,
    });
    expect(rel!.after).toMatchObject({
      basis: "owner",
      version: VERIFIER_VERSION,
      rule: POST_RULE,
    });
    // The ledger links the release to the hold it ended.
    expect(env.ledger.kinds("verifier_path_held")[0]!.reversedBy).toBe(rel!.id);
    expect(await readHeldSet()).toEqual(new Set());
    // Undoing what is not held writes nothing.
    expect(await undoPathHold(POST_RULE)).toMatchObject({ released: false });
    expect(env.ledger.kinds("verifier_path_released")).toHaveLength(1);

    // The look under this version stands and says over, and the owner's word holds for the version.
    const next = await runVerifierPathBrake({ verify: everyConstructedClaimPasses });
    expect(next).toMatchObject({ held: null, measured: [], waiting: [] });
    expect(env.ledger.kinds("verifier_path_held")).toHaveLength(1);
  });

  it("releases a path a later version's look finds within budget, and only that", async () => {
    const earlier = `deterministic-${Number(/\d+$/.exec(VERIFIER_VERSION)![0]) - 1}`;
    const seeded: AutonomyEvent[] = [
      {
        id: "h1",
        at: "2026-12-01T00:00:00.000Z",
        action: "verifier_path_held",
        actor: "verification:paths",
        actorKind: "system",
        targetCollection: "verifier_paths",
        targetId: POST_RULE,
        reversible: true,
        after: {
          version: earlier,
          rule: POST_RULE,
          measurementId: null,
          measurementVersion: earlier,
          counted: ["post_invented_opener"],
          posts: 100,
          leaks: 20,
          bound: 0.29,
          claims: 4,
        },
      },
      {
        id: "h2",
        at: "2026-12-01T00:00:01.000Z",
        action: "verifier_path_held",
        actor: "verification:paths",
        actorKind: "system",
        targetCollection: "verifier_paths",
        targetId: "identity.direct",
        reversible: true,
        after: {
          version: earlier,
          rule: "identity.direct",
          measurementId: null,
          measurementVersion: earlier,
          counted: ["direct_x"],
          posts: 100,
          leaks: 20,
          bound: 0.29,
          claims: 4,
        },
      },
    ];
    const env = await setup(catalogue(70), { ledger: seeded });
    // The held kinds keep counting for the release look: with none of them aimed, the current ones do.
    const r = await runVerifierPathBrake({ verify: nothingPasses });
    expect(r.measured).toEqual([POST_RULE]);
    // The look made tonight is the one that releases it, tonight.
    expect(r.released).toEqual([POST_RULE]);
    expect((await runVerifierPathBrake({ verify: nothingPasses })).released).toEqual([]);
    const [rel] = env.ledger.kinds("verifier_path_released");
    expect(rel).toMatchObject({
      actor: "verification:paths",
      actorKind: "system",
      targetId: POST_RULE,
    });
    expect(rel!.after).toMatchObject({ basis: "within", heldVersion: earlier });
    expect(env.ledger.kinds("verifier_path_measured")[0]!.id).toBe(
      (rel!.after as { measurementId: string }).measurementId,
    );
    // The other held path has no look under this version, so it stays held.
    expect(await readHeldSet()).toEqual(new Set(["identity.direct"]));
  });

  it("releases a held rule the verifier no longer has", async () => {
    const env = await setup(catalogue(0), {
      ledger: [
        {
          id: "h1",
          at: "2026-12-01T00:00:00.000Z",
          action: "verifier_path_held",
          actor: "verification:paths",
          actorKind: "system",
          targetCollection: "verifier_paths",
          targetId: "identity.gone",
          reversible: true,
          after: { version: VERIFIER_VERSION, rule: "identity.gone", counted: [], claims: 0 },
        },
      ],
    });
    const r = await runVerifierPathBrake({ verify: nothingPasses });
    expect(r.released).toEqual(["identity.gone"]);
    expect(env.ledger.kinds("verifier_path_released")[0]!.after).toMatchObject({
      basis: "rule_gone",
    });
  });
});

describe("the held set the hourly run reads", () => {
  const heldEvent = (rule: string): AutonomyEvent => ({
    id: `h-${rule}`,
    at: "2026-12-01T00:00:00.000Z",
    action: "verifier_path_held",
    actor: "verification:paths",
    actorKind: "system",
    targetCollection: "verifier_paths",
    targetId: rule,
    reversible: true,
    after: { version: VERIFIER_VERSION, rule, counted: [], claims: 1 },
  });

  it("is the held pass rules, empty with the switch off, undefined when the ledger cannot be read", async () => {
    const env = await setup(catalogue(0), {
      ledger: [heldEvent(POST_RULE), heldEvent("identity.gone")],
    });
    expect(await readHeldSet()).toEqual(new Set([POST_RULE]));
    vi.stubEnv("VERIFIER_PATH_BRAKE", "off");
    expect(await readHeldSet()).toEqual(new Set());
    vi.unstubAllEnvs();
    vi.spyOn(env.ledger.repo, "byActions").mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await readHeldSet()).toBeUndefined();
    spy.mockRestore();
  });
});

describe("the held paths the Briefing's line reads", () => {
  const held = (rule: string, id = `h-${rule}`): AutonomyEvent => ({
    id,
    at: "2026-12-01T00:00:00.000Z",
    action: "verifier_path_held",
    actor: "verification:paths",
    actorKind: "system",
    targetCollection: "verifier_paths",
    targetId: rule,
    reversible: true,
    after: {
      version: VERIFIER_VERSION,
      rule,
      counted: [],
      claims: 120,
      posts: 60,
      leaks: 8,
      bound: 0.2,
    },
  });
  const released = (rule: string): AutonomyEvent => ({
    ...held(rule, `r-${rule}`),
    at: "2026-12-02T00:00:00.000Z",
    action: "verifier_path_released",
    reversible: false,
    after: { version: VERIFIER_VERSION, rule, basis: "owner", heldSince: null, heldVersion: null },
  });

  it("is the held pass rules with since, version and the claim count of the hold, from the ledger alone", async () => {
    const env = await setup(catalogue(0), {
      ledger: [
        held(POST_RULE),
        held("identity.direct"),
        released("identity.direct"),
        held("identity.gone"),
      ],
    });
    const read = vi.spyOn(env.store, "load");
    expect(await heldVerifierPaths()).toEqual({
      available: true,
      switchOn: true,
      held: [
        {
          rule: POST_RULE,
          since: "2026-12-01T00:00:00.000Z",
          version: VERIFIER_VERSION,
          claims: 120,
        },
      ],
    });
    // No catalogue is read.
    expect(read).not.toHaveBeenCalled();
  });

  it("says the switch is off while keeping what the ledger holds", async () => {
    await setup(catalogue(0), { ledger: [held(POST_RULE)] });
    vi.stubEnv("VERIFIER_PATH_BRAKE", "off");
    expect(await heldVerifierPaths()).toMatchObject({ available: true, switchOn: false });
  });

  it("tells no database from a failed read by a field, not by its text", async () => {
    await setup(catalogue(0), { sql: false });
    expect(await heldVerifierPaths()).toMatchObject({ available: false, cause: "no_database" });
    setServerServices(null);
    const env = await setup(catalogue(0));
    vi.spyOn(env.ledger.repo, "byActions").mockRejectedValue(new Error("db down"));
    expect(await heldVerifierPaths()).toEqual({
      available: false,
      cause: "failed",
      reason: "db down",
    });
  });
});

describe("the hourly run applies the held set", () => {
  const held = (rule: string): AutonomyEvent => ({
    id: `h-${rule}`,
    at: "2026-12-01T00:00:00.000Z",
    action: "verifier_path_held",
    actor: "verification:paths",
    actorKind: "system",
    targetCollection: "verifier_paths",
    targetId: rule,
    reversible: true,
    after: { version: VERIFIER_VERSION, rule, counted: [], claims: 1 },
  });
  const release = (rule: string): AutonomyEvent => ({
    ...held(rule),
    id: `r-${rule}`,
    at: "2026-12-02T00:00:00.000Z",
    action: "verifier_path_released",
    actor: "analyst",
    actorKind: "analyst",
    reversible: false,
    after: { version: VERIFIER_VERSION, rule, basis: "owner" },
  });
  const states = async (env: Env) =>
    (await env.stored("lancet-3")).specs[0]!.claims.map((c) => c.verification!.state);

  it("marks the claims on a held path and writes each entry once", async () => {
    const env = await setup(catalogue(3), { ledger: [held(POST_RULE)] });
    const original = (await env.stored("lancet-3")).specs[0]!.claims.map((c) => c.verification);
    const report = await runServerVerification();
    expect(report.changed).toBe(1);
    expect(env.puts).toEqual(["lancet-3"]);
    expect(await states(env)).toEqual(["uncertain", "uncertain", "uncertain"]);
    const marked = (await env.stored("lancet-3")).specs[0]!.claims[0]!.verification!;
    expect(marked.checks.find((c) => c.kind === "identity")).toMatchObject({
      held: true,
      verdict: "pass",
    });
    // Nothing needed a post.
    expect(env.postsRead).toEqual([]);

    // The next run has nothing to do: no write, no read.
    const again = await runServerVerification();
    expect(again.changed).toBe(0);
    expect(env.puts).toEqual(["lancet-3"]);
    expect(env.postsRead).toEqual([]);

    // The owner undoes the hold: the markers come off and the stored verdicts are back as they were.
    env.ledger.events.push(release(POST_RULE));
    await runServerVerification();
    expect(env.puts).toEqual(["lancet-3", "lancet-3"]);
    expect((await env.stored("lancet-3")).specs[0]!.claims.map((c) => c.verification)).toEqual(
      original,
    );
  });

  it("keeps the markers when every verdict is made again at night", async () => {
    const env = await setup(catalogue(2), { ledger: [held(POST_RULE)] });
    await runServerVerification();
    expect(await rejudgeCatalogue()).toMatchObject({ checked: 2, lost: 0, gained: 0 });
    expect(await states(env)).toEqual(["uncertain", "uncertain"]);
  });

  it("lifts every marker with the switch off, and puts them back with it on", async () => {
    const env = await setup(catalogue(2), { ledger: [held(POST_RULE)] });
    await runServerVerification();
    expect(await states(env)).toEqual(["uncertain", "uncertain"]);
    vi.stubEnv("VERIFIER_PATH_BRAKE", "off");
    await runServerVerification();
    expect(await states(env)).toEqual(["verified", "verified"]);
    vi.unstubAllEnvs();
    await runServerVerification();
    expect(await states(env)).toEqual(["uncertain", "uncertain"]);
  });

  it("leaves the markers as they are when the ledger cannot be read", async () => {
    const env = await setup(catalogue(2), { ledger: [held(POST_RULE)] });
    await runServerVerification();
    const before = env.puts.length;
    vi.spyOn(env.ledger.repo, "byActions").mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const report = await runServerVerification();
    spy.mockRestore();
    expect(report.changed).toBe(0);
    expect(env.puts.length).toBe(before);
    expect(await states(env)).toEqual(["uncertain", "uncertain"]);
  });

  it("does nothing, reads nothing, when no path is held and every claim is current", async () => {
    const env = await setup(catalogue(3));
    const report = await runServerVerification();
    expect(report.changed).toBe(0);
    expect(env.puts).toEqual([]);
    expect(env.postsRead).toEqual([]);
  });

  it("marks only the path that is held, an analyst's claim never, and a merged-away entry's claims too", async () => {
    const donorClaim = claim(90, { id: "c90", sourceId: "p90" });
    const env = await setup(
      [
        drone("lancet-3", "Lancet-3", [
          claim(0),
          claim(1, { verification: verification("identity.direct") }),
          claim(2, { source: "Analyst" }),
        ]),
        drone("lancet-3-old", "Lancet-3 (old)", [donorClaim], { mergedInto: "lancet-3" }),
      ],
      { ledger: [held(POST_RULE)] },
    );
    await runServerVerification();
    expect(await states(env)).toEqual(["uncertain", "verified", "verified"]);
    expect((await env.stored("lancet-3-old")).specs[0]!.claims[0]!.verification!.state).toBe(
      "uncertain",
    );
    expect(env.puts.sort()).toEqual(["lancet-3", "lancet-3-old"]);
  });

  it("writes an outdated claim once, with its fresh verdict and the marker together", async () => {
    const posts = new Map([["p0", "The Lancet-3 has a range of 40 km according to the maker."]]);
    const env = await setup(
      [
        drone("lancet-3", "Lancet-3", [
          claim(0, {
            evidence: "range of 40 km",
            verification: { ...verification(), verifierVersion: "deterministic-1" },
          }),
        ]),
      ],
      { posts, ledger: [held("identity.direct"), held(POST_RULE)] },
    );
    await runServerVerification();
    expect(env.puts).toEqual(["lancet-3"]);
    const v = (await env.stored("lancet-3")).specs[0]!.claims[0]!.verification!;
    expect(v.verifierVersion).toBe(VERIFIER_VERSION);
    expect(v.checks.find((c) => c.kind === "identity")).toMatchObject({ held: true });
  });
});

describe("what the panel reads", () => {
  it("shows a held path with its numbers, the claims it decides, and no look yet for the others", async () => {
    const env = await setup(catalogue(70));
    await runVerifierPathBrake({ verify: everyConstructedClaimPasses });
    const events = await env.ledger.repo.byActions(
      [
        "verifier_path_measured",
        "verifier_path_held",
        "verifier_path_released",
        "verifier_paths_run",
      ],
      1000,
    );
    const drones = ((await env.store.load("drones")) ?? []).map((r) => r.doc as Drone);
    const status = buildStatus({ events, drones, auditRows: null, switchOn: true });
    expect(status).toMatchObject({
      available: true,
      version: VERIFIER_VERSION,
      switchOn: true,
      budget: 0.05,
      minPosts: 60,
      maxPosts: 100,
    });
    const post = status.paths.find((p) => p.rule === POST_RULE)!;
    expect(post.standing).toMatchObject({ kind: "held", posts: 70, leaks: 70, claimsAtHold: 70 });
    expect(post.look).toMatchObject({ look: "measured", current: true });
    expect(post.look.measurement?.kinds["post_invented_opener"]).toMatchObject({
      built: 70,
      leaked: 70,
    });
    expect(post.claims).toEqual({ onPath: 70, verified: 70, held: 0 });
    expect(post.nothingCounts).toBe(
      aimedKinds(POST_RULE).every((k) => KNOWN_LEAK_KINDS[POST_RULE].includes(k)),
    );
    const direct = status.paths.find((p) => p.rule === "identity.direct")!;
    expect(direct).toMatchObject({ standing: { kind: "passing" } });
    expect(direct.look).toMatchObject({ look: "too_few", usablePosts: 0 });
    // A path is shown as unable to be held exactly when every kind aimed at it is a known leak.
    const directKnown = KNOWN_LEAK_KINDS["identity.direct"];
    expect(direct.nothingCounts).toBe(
      aimedKinds("identity.direct").every((k) => directKnown.includes(k)),
    );
    expect(direct.aimedKinds.map((k) => [k.name, k.knownLeak])).toEqual(
      aimedKinds("identity.direct").map((k) => [k, directKnown.includes(k)]),
    );
    expect(status.claimsWithVerdict).toBe(70);
    expect(status.claimsWithoutRule).toBe(0);
    expect(status.lastRunAt).not.toBeNull();
  });

  it("tells an audit that could not be read from an audit with no answers", async () => {
    const env = await setup(catalogue(0));
    const events = await env.ledger.repo.byActions(["verifier_paths_run"], 10);
    const read = (auditRows: AuditRow[] | null) =>
      buildStatus({ events, drones: [], auditRows, switchOn: true });
    expect(read(null).auditAvailable).toBe(false);
    expect(read([]).auditAvailable).toBe(true);
  });
});

describe("the audit's answers by path (display only)", () => {
  const row = (id: string, over: Record<string, unknown>) =>
    ({
      id,
      batch_id: "b1",
      position: Number(id.slice(1)),
      role: "audit",
      in_seed: false,
      answer: null,
      ...over,
    }) as unknown as AuditRow;

  it("tallies yes, no and cannot tell per deciding rule, leaving out controls and voided answers", () => {
    const rows = [
      row("a1", { verifier_rule: POST_RULE, answer: "yes" }),
      row("a2", { verifier_rule: POST_RULE, answer: "no" }),
      row("a3", { verifier_rule: POST_RULE, answer: "cannot_tell" }),
      row("a4", { verifier_rule: "identity.direct", answer: "yes" }),
      row("a5", { verifier_rule: null, answer: "yes" }),
      // A control answered "yes" is a failed control: it voids the answers beside it.
      row("a6", {
        role: "control",
        control_kind: "altered",
        answer: "yes",
        verifier_rule: POST_RULE,
      }),
      row("a900", { batch_id: "b2", verifier_rule: POST_RULE, answer: "no" }),
    ];
    const tallies = auditByRule(rows);
    // b1's answers are voided by the failed control inside the window; b2's is not.
    expect(tallies.get(POST_RULE)).toMatchObject({ answered: 1, errors: 1, cannotTell: 0 });
    expect(tallies.get("identity.direct")).toMatchObject({ answered: 0 });
    const without = auditByRule(rows.filter((r) => r.role !== "control"));
    expect(without.get(POST_RULE)).toMatchObject({ answered: 3, errors: 2, cannotTell: 1 });
    expect(without.get(POST_RULE)!.upperBound).toBeGreaterThan(0.5);
    expect(without.get("identity.direct")).toMatchObject({
      answered: 1,
      errors: 0,
      drawnWithoutRule: 1,
    });
  });
});

describe("the loop with the real verifier", () => {
  it("judges constructed claims with verifyClaim: counting kinds are caught, the baseline's known leaks pass, per kind", async () => {
    const env = await setup(catalogue(70));
    // No `verify` given: the real verdict on every constructed claim passes through the loop.
    const r = await runVerifierPathBrake();
    expect(r.measured).toEqual([POST_RULE]);
    expect(r.held).toBeNull();
    const [m] = env.ledger.kinds("verifier_path_measured");
    const measurement = m!.after as unknown as PathMeasurement;
    expect(measurement).toMatchObject({
      posts: 70,
      leaks: 0,
      verdict: aimedKinds(POST_RULE).every((k) => KNOWN_LEAK_KINDS[POST_RULE].includes(k))
        ? "nothing_counts"
        : "within",
    });
    const tally = (k: string) => measurement.kinds[k]!;
    // What the committed known-leak data lists for the path leaks here on every built post, on
    // posts of a different wording; what it does not list is caught on every one. A wording that
    // made a counting kind leak would hold the path. Closing a leak edits the data, not this test.
    const known = KNOWN_LEAK_KINDS[POST_RULE];
    const aimed = aimedKinds(POST_RULE);
    expect(aimed.length).toBeGreaterThan(0);
    for (const k of aimed)
      expect(tally(k), k).toMatchObject(
        known.includes(k)
          ? { counts: false, knownLeak: true, built: 70, leaked: 70 }
          : { counts: true, knownLeak: false, built: 70, leaked: 0 },
      );
    expect(env.ledger.kinds("verifier_path_held")).toEqual([]);
  });
});

describe("two runs of the loop at once", () => {
  const ev = (
    id: string,
    at: string,
    action: AutonomyEvent["action"],
    rule: string,
    after: AutonomyEvent["after"],
    actor = "verification:paths",
  ): AutonomyEvent => ({
    id,
    at,
    action,
    actor,
    actorKind: actor === "analyst" ? "analyst" : "system",
    targetCollection: "verifier_paths",
    targetId: rule,
    reversible: action === "verifier_path_held",
    ...(after ? { after } : {}),
  });
  const over = ev("m1", "2026-12-09T00:00:00.000Z", "verifier_path_measured", POST_RULE, {
    version: VERIFIER_VERSION,
    rule: POST_RULE,
    verdict: "over",
    posts: 100,
    leaks: 20,
    rate: 0.2,
    bound: 0.28,
    counted: ["post_invented_opener"],
  });
  const heldBefore = ev("h1", "2026-12-09T00:00:01.000Z", "verifier_path_held", POST_RULE, {
    version: VERIFIER_VERSION,
    rule: POST_RULE,
    measurementId: "m1",
    measurementVersion: VERSION_NOW(),
    counted: ["post_invented_opener"],
    posts: 100,
    leaks: 20,
    bound: 0.28,
    claims: 3,
  });

  function VERSION_NOW() {
    return VERIFIER_VERSION;
  }

  /** The first read of the ledger comes back as it was when this run started, without `hidden`. */
  const staleFirstRead = (env: Env, hidden: string[]) => {
    const real = env.ledger.repo.byActions.bind(env.ledger.repo);
    let first = true;
    vi.spyOn(env.ledger.repo, "byActions").mockImplementation(async (actions, limit) => {
      const all = await real(actions, limit);
      if (!first) return all;
      first = false;
      return all.filter((e) => !hidden.includes(e.id));
    });
  };

  it("does not write a second hold for a path another run held after this one read the ledger", async () => {
    const env = await setup(catalogue(0), { ledger: [over, heldBefore] });
    staleFirstRead(env, ["h1"]);
    const r = await runVerifierPathBrake({ verify: nothingPasses });
    expect(r.held).toBeNull();
    expect(r.waiting).toEqual([]);
    expect(env.ledger.kinds("verifier_path_held")).toHaveLength(1);
  });

  it("does not hold a path the owner undid after this one read the ledger", async () => {
    const undone = ev(
      "r1",
      "2026-12-09T00:00:02.000Z",
      "verifier_path_released",
      POST_RULE,
      { version: VERIFIER_VERSION, rule: POST_RULE, basis: "owner" },
      "analyst",
    );
    const env = await setup(catalogue(0), { ledger: [over, heldBefore, undone] });
    staleFirstRead(env, ["h1", "r1"]);
    const r = await runVerifierPathBrake({ verify: nothingPasses });
    expect(r.held).toBeNull();
    expect(env.ledger.kinds("verifier_path_held")).toHaveLength(1);
  });

  it("does not write a second release for a hold another run already ended", async () => {
    const earlier = `deterministic-${Number(/\d+$/.exec(VERIFIER_VERSION)![0]) - 1}`;
    const oldHold = {
      ...heldBefore,
      after: { ...(heldBefore.after as object), version: earlier, measurementVersion: earlier },
    } as AutonomyEvent;
    const within = ev("m2", "2026-12-09T00:00:00.500Z", "verifier_path_measured", POST_RULE, {
      version: VERIFIER_VERSION,
      rule: POST_RULE,
      verdict: "within",
      posts: 100,
      leaks: 0,
      rate: 0,
      bound: 0.03,
      counted: ["post_invented_opener"],
    });
    const ended = ev("r2", "2026-12-09T00:00:03.000Z", "verifier_path_released", POST_RULE, {
      version: VERIFIER_VERSION,
      rule: POST_RULE,
      basis: "within",
      measurementId: "m2",
    });
    const env = await setup(catalogue(0), { ledger: [oldHold, within, ended] });
    staleFirstRead(env, ["r2"]);
    const r = await runVerifierPathBrake({ verify: nothingPasses });
    expect(r.released).toEqual([]);
    expect(env.ledger.kinds("verifier_path_released")).toHaveLength(1);
  });
});
