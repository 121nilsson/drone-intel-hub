// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import type {
  ClaimVerification,
  Drone,
  SpecClaim,
  VerificationCheck,
} from "@/entities/drone/types";
import { VERIFIER_VERSION, verifyNewClaims } from "@/entities/drone/verification";
import { conclude } from "@/entities/drone/verification-claim";
import { applyHeldSet, stateWithoutHolds } from "@/entities/drone/verification-held";
import { claimGrade } from "@/entities/drone/claim-review";
import {
  countVerdicts,
  routeWithdrawal,
  type ModelPair,
  type YieldClaim,
} from "@/entities/drone/model-yield";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import { readPosts } from "@/shared/infra/autonomy/extraction-hint-loop.server";
import { setServerServices } from "@/shared/infra/server-services.server";
import { mergeInto, promote } from "@/shared/infra/ingest/pipeline-actions";
import type { Candidate } from "@/entities/drone/types";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";

/**
 * A held pass path moves the state of the claims on it to uncertain. The readers that grade a
 * producer (a model route, an extraction hint) must see what the code said, not the hold; the
 * readers that say what an analyst may trust must see the hold.
 */
const AT = "2026-12-01T00:00:00.000Z";
const HELD = new Set(["identity.post"]);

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
const verdict = (checks: VerificationCheck[]): ClaimVerification => ({
  ...conclude(checks),
  checks,
  independentSources: 2,
  verifierVersion: VERIFIER_VERSION,
  at: AT,
});
const onPost = verdict([
  check({ kind: "identity", rule: "identity.post" }),
  check({ kind: "unit_dimension", rule: "unit_dimension.match" }),
]);
const held = applyHeldSet(onPost, HELD);

afterEach(() => setServerServices(null));

describe("the state without holds", () => {
  it("is what the code said: a held claim stays verified, one the code held uncertain stays uncertain", () => {
    expect(held.state).toBe("uncertain");
    expect(stateWithoutHolds(held)).toBe("verified");
    expect(stateWithoutHolds(onPost)).toBe("verified");
    const other = verdict([
      check({ kind: "identity", rule: "identity.post" }),
      check({ kind: "bounds", rule: "bounds.no_bounds", verdict: "uncertain", confidence: 0.4 }),
    ]);
    expect(stateWithoutHolds(applyHeldSet(other, HELD))).toBe("uncertain");
    // A narrow view of a verdict, without its checks, is taken as it is.
    expect(stateWithoutHolds({ state: "rejected" })).toBe("rejected");
  });

  it("is not what an analyst is shown: the grade of a held claim is unconfirmed", () => {
    const claim = { id: "c", value: 1, source: "x", date: "d", verification: held } as SpecClaim;
    expect(claimGrade(claim)).toBe("unconfirmed");
    expect(claimGrade({ ...claim, verification: onPost })).toBe("confirmed");
  });
});

describe("a model route is judged on what the model did", () => {
  const MODEL: ModelPair = { provider: "nvidia", model: "nvidia/big" };
  const claimsOf = (v: ClaimVerification, n: number): YieldClaim[] =>
    Array.from({ length: n }, () => ({ model: MODEL.model, verification: v }));

  it("counts a held claim as verified", () => {
    const r = countVerdicts("tier1", claimsOf(held, 5), [MODEL], 0);
    expect(r.counts.get("nvidia\nnvidia/big")).toEqual({ verified: 5, uncertain: 0, rejected: 0 });
  });

  it("does not withdraw a route because a path was held", () => {
    const before = countVerdicts("tier1", claimsOf(onPost, 300), [MODEL], 0).counts.get(
      "nvidia\nnvidia/big",
    )!;
    const after = countVerdicts("tier1", claimsOf(held, 300), [MODEL], 0).counts.get(
      "nvidia\nnvidia/big",
    )!;
    expect(after).toEqual(before);
    const rate = (k: typeof before) => k.verified / (k.verified + k.uncertain + k.rejected);
    expect(
      routeWithdrawal({
        inChain: true,
        recordedRate: rate(before),
        sinceStart: { n: 300, rate: rate(after) },
      }),
    ).toBeNull();
    // Counting the hold as the model's doing would have: the same claims, read as uncertain.
    const naive = { verified: 0, uncertain: 300, rejected: 0 };
    expect(
      routeWithdrawal({
        inChain: true,
        recordedRate: rate(before),
        sinceStart: { n: 300, rate: rate(naive) },
      }),
    ).not.toBeNull();
  });
});

describe("an extraction hint is judged on what the code verified", () => {
  it("counts a held claim's figure as verified for the post it came from", async () => {
    const store = new LocalStorageStore();
    const stamp = { hint: "h1", arm: "hint" } as never;
    await store.seed("dispatches", [
      {
        id: "p1",
        status: "processed",
        analysis: { schemaVersion: 1, engine: "ai", analyzedAt: AT, hints: stamp },
      } as never,
    ]);
    const claim = (id: string, v: ClaimVerification) => ({
      id,
      value: 1,
      source: "x",
      sourceId: "p1",
      date: "d",
      verification: v,
    });
    await store.seed("drones", [
      {
        id: "d1",
        name: "D1",
        specs: [
          {
            key: "range",
            label: "Range",
            semantic: "range.max",
            claims: [claim("a", held), claim("b", onPost)],
          },
        ],
      } as never,
    ]);
    setServerServices({
      backend: {
        kind: "postgres",
        capabilities: { revisions: true, sql: true },
        serverStorage: true,
        documents: async () => store as unknown as ServerDocumentStore,
        archiveCounts: async () => null,
      } satisfies StorageBackend,
    });
    const [post] = await readPosts();
    expect(post?.verified).toBe(2);
  });
});

describe("ingest on a held path", () => {
  const drone = (): Drone =>
    ({
      id: "lancet-3",
      name: "Lancet-3",
      aliases: [],
      specs: [
        {
          key: "range",
          label: "Range",
          unit: "km",
          semantic: "range.max",
          canonicalUnit: "km",
          discoveredBy: "ai",
          claims: [
            {
              id: "new1",
              value: 40,
              raw: "40 km",
              source: "Outlet",
              sourceId: "p1",
              date: "2026-11-01",
              evidence: "range of 40 km",
            },
          ],
        },
      ],
    }) as unknown as Drone;
  const text = "The Lancet-3 has a range of 40 km according to the maker.";
  const stateOf = (d: Drone) => d.specs[0]!.claims[0]!.verification;

  it("writes a new claim held when its path is held, and verified when no set is given", () => {
    const plain = verifyNewClaims(drone(), new Set(), text, [drone()]);
    const v = stateOf(plain)!;
    expect(v.state).toBe("verified");
    const rule = v.checks.find((c) => c.kind === "identity")!.rule!;
    const marked = stateOf(
      verifyNewClaims(drone(), new Set(), text, [drone()], AT, undefined, new Set([rule])),
    )!;
    expect(marked.state).toBe("uncertain");
    expect(marked.checks.find((c) => c.kind === "identity")?.held).toBe(true);
    // The empty set (switch off) is "nothing held", not "not given".
    expect(
      stateOf(verifyNewClaims(drone(), new Set(), text, [drone()], AT, undefined, new Set()))!
        .state,
    ).toBe("verified");
    // A claim that was already there is not re-verified against this post.
    expect(stateOf(verifyNewClaims(drone(), new Set(["new1"]), text, [drone()]))).toBeUndefined();
  });

  it("reaches the pipeline's own writes through its deps: promote and mergeInto of a queued item", () => {
    const queued = {
      id: "cand-1",
      raw: "Lancet-3 has a range of 2,000 km.",
      source: "Outlet · https://a/1",
      dispatchId: "p1",
      createdAt: AT,
      tier: 1,
      status: "pending",
      extraction: {
        name: "Lancet-3",
        aliases: [],
        operators: [],
        specs: [{ key: "range", label: "Range", value: 2_000, raw: "2,000 km", unit: "km" }],
        rfBands: [],
        confidence: 0.9,
        rationale: "test",
      },
    } as unknown as Candidate;
    const repos = (entries: Drone[]): Record<string, unknown> & { written: Drone[] } => {
      const written: Drone[] = [];
      return {
        written,
        drones: {
          list: () => entries,
          get: (id: string) => entries.find((e) => e.id === id),
          upsert: (d: Drone) => {
            written.push(d);
          },
          remove: () => {},
          search: () => entries,
        },
        candidates: { list: () => [], add: () => {}, update: () => {}, remove: () => {} },
      };
    };
    const states = (d: Drone) => d.specs.flatMap((sp) => sp.claims.map((c) => c.verification));
    const identityOf = (v?: ClaimVerification) => v?.checks.find((c) => c.kind === "identity");
    const plain = states(promote(queued, repos([]) as never));
    expect(plain.length).toBeGreaterThan(0);
    expect(identityOf(plain[0])).toMatchObject({ verdict: "pass" });
    expect(plain.some((v) => identityOf(v)?.held)).toBe(false);
    const rule = identityOf(plain[0])!.rule!;
    const heldNow = states(promote(queued, { ...repos([]), held: new Set([rule]) } as never));
    expect(heldNow.every((v) => identityOf(v)?.held === true && v?.state === "uncertain")).toBe(
      true,
    );
    // The empty set (switch off) marks nothing.
    const empty = states(promote(queued, { ...repos([]), held: new Set() } as never));
    expect(empty.map((v) => v?.state)).toEqual(plain.map((v) => v?.state));
    expect(empty.some((v) => identityOf(v)?.held)).toBe(false);

    const target = {
      id: "x",
      name: "Lancet-3",
      aliases: [],
      domain: "Air",
      origin: "RU",
      operators: [],
      propulsion: "Unknown",
      summary: "",
      specs: [],
      rf: [],
      components: [],
      evolution: [],
      counterpartIds: [],
      createdAt: AT,
      updatedAt: AT,
    } as unknown as Drone;
    const r = repos([target]);
    mergeInto(queued, "x", { ...r, held: new Set([rule]) } as never);
    expect(r.written.flatMap(states).every((v) => identityOf(v)?.held === true)).toBe(true);
    expect(r.written.flatMap(states).length).toBeGreaterThan(0);
  });
});
