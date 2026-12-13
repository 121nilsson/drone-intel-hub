import { describe, expect, it } from "vitest";
import {
  groundAgainst,
  groundAudit,
  pickStands,
  sameFigure,
} from "@/entities/drone/contradiction-grounds";
import { adjudicateContradictions, needsCheck } from "@/shared/infra/ingest/contradictions";
import type {
  ClaimEntailment,
  ClaimVerification,
  Drone,
  SpecAttribute,
  SpecClaim,
  VerificationKind,
} from "@/entities/drone/types";
import type { DroneRepository } from "@/shared/contracts/repository";

const AT = "2026-10-20T12:00:00.000Z";

const km = (value: number, source: string, over: Partial<SpecClaim> = {}): SpecClaim => ({
  value,
  source,
  evidence: `${value} km`,
  date: AT,
  normalized: { raw: `${value} km`, canonicalValue: value, canonicalUnit: "km", confidence: 1 },
  ...over,
});

const spec = (claims: SpecClaim[]): SpecAttribute => ({
  key: "range",
  label: "Range",
  unit: "km",
  semantic: "range.max",
  discoveredBy: "ai",
  claims,
});

const verification = (
  state: ClaimVerification["state"],
  failing?: VerificationKind,
): ClaimVerification => ({
  state,
  checks: failing
    ? [
        {
          id: failing,
          kind: failing,
          verdict: "fail",
          applicable: true,
          verifierVersion: "t",
          at: AT,
        },
      ]
    : [],
  confidence: state === "rejected" ? 0 : 0.8,
  coverage: 1,
  independentSources: 1,
  verifierVersion: "t",
  at: AT,
});

const reading = (verdict: ClaimEntailment["verdict"], over: Partial<ClaimEntailment> = {}) =>
  ({
    verdict,
    provider: "p",
    model: "m",
    independence: "checked",
    textHash: "h",
    version: "v",
    at: AT,
    ...over,
  }) as ClaimEntailment;

const drone = (id: string, specs: SpecAttribute[]): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "RU",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs,
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: AT,
  updatedAt: AT,
});

describe("contradiction grounds", () => {
  const picked = km(40, "Militarnyi");

  it("finds no ground between two faithful reports from one outlet each", () => {
    const other = km(90, "Rybar");
    expect(groundAgainst(spec([picked, other]), picked, other, [picked, other])).toBeUndefined();
  });

  it("sets a report aside that fails a deterministic check", () => {
    const other = km(90, "Rybar", { verification: verification("uncertain", "value_in_quote") });
    expect(groundAgainst(spec([picked, other]), picked, other, [picked, other])).toBe("checks");
    const gone = km(90, "Rybar", { verification: verification("rejected") });
    expect(groundAgainst(spec([picked, gone]), picked, gone, [picked, gone])).toBe("checks");
  });

  it("sets a report aside the second reader holds an earned objection on", () => {
    const other = km(90, "Rybar", {
      verification: verification("uncertain"),
      entailment: reading("contradicted", { objection: true, span: "range of 40 km" }),
    });
    expect(groundAgainst(spec([picked, other]), picked, other, [picked, other])).toBe("reader");
  });

  it("prefers a confirmed pick over an unconfirmed report", () => {
    const sure = km(40, "Militarnyi", { verification: verification("verified") });
    const other = km(90, "Rybar", { verification: verification("uncertain") });
    expect(groundAgainst(spec([sure, other]), sure, other, [sure, other])).toBe("confirmed");
  });

  it("does not take the second reader's bare verdicts as a ground", () => {
    const read = km(40, "Militarnyi", {
      verification: verification("uncertain"),
      entailment: reading("supported", { span: "40 km" }),
    });
    const denied = km(90, "Rybar", {
      verification: verification("uncertain"),
      entailment: reading("contradicted", { span: "up to 40 km" }),
    });
    // Neither reading holds an earned vote or objection, so neither counts.
    expect(groundAgainst(spec([read, denied]), read, denied, [read, denied])).toBeUndefined();
  });

  it("counts outlets, not reports, for the source ground", () => {
    const twz = km(40, "TWZ");
    const other = km(90, "Rybar");
    const among = [picked, twz, other];
    expect(groundAgainst(spec(among), picked, other, among)).toBe("sources");
    // The same outlet twice is one source.
    const again = km(40, "Militarnyi · Telegram");
    expect(groundAgainst(spec([picked, again, other]), picked, other, [picked, again, other])).toBe(
      undefined,
    );
    // A repost of the same post under another outlet is one source too.
    const hashed = (c: SpecClaim): SpecClaim => ({
      ...c,
      lineage: { contentHash: "a1b2c3d4e5f60718" },
    });
    const repost = [hashed(picked), hashed(km(40, "Repost channel")), other];
    expect(groundAgainst(spec(repost), repost[0]!, other, repost)).toBeUndefined();
  });

  it("never sets aside a report an analyst confirmed", () => {
    const other = km(90, "Rybar", {
      verification: verification("rejected"),
      review: { verdict: "confirmed", at: AT, by: "analyst" },
    });
    expect(groundAgainst(spec([picked, other]), picked, other, [picked, other])).toBeUndefined();
  });

  it("does not let a rejected or objected pick stand", () => {
    expect(pickStands(km(40, "a", { verification: verification("rejected") }))).toBe(false);
    expect(pickStands(picked)).toBe(true);
  });

  it("reads figures within the attribute's tolerance as the same", () => {
    const s = spec([]);
    expect(sameFigure(s, km(40, "a"), km(40, "b"))).toBe(true);
    expect(sameFigure(s, km(40, "a"), km(90, "b"))).toBe(false);
  });
});

describe("adjudicateContradictions without analyst decisions", () => {
  const run = async (claims: SpecClaim[], supported = 0, confidence = 0.9) => {
    const ds = [drone("lancet-3", [spec(claims)])];
    const repo = {
      list: () => ds,
      get: (id: string) => ds.find((d) => d.id === id),
      upsert: (d: Drone) => {
        ds[ds.findIndex((x) => x.id === d.id)] = d;
      },
      remove: () => {},
      search: () => ds,
    } as DroneRepository;
    const rep = await adjudicateContradictions(repo, {
      adjudicate: async () => ({ supported, confidence }),
      now: Date.parse(AT) + 1000,
    });
    return {
      rep,
      claims: ds[0]!.specs[0]!.claims,
      checkedAt: ds[0]!.specs[0]!.contradictionCheckedAt,
    };
  };

  it("leaves a dispute between two faithful reports open, however sure the model is", async () => {
    const { rep, claims, checkedAt } = await run(
      [km(40, "Militarnyi"), km(90, "Rybar"), km(140, "Defense Express")],
      0,
      0.99,
    );
    expect(rep).toMatchObject({ checked: 1, outliers: 0, unresolved: 1 });
    expect(claims.every((c) => !c.adjudication)).toBe(true);
    // Asked once: the dispute is not asked again until a new report joins it.
    expect(checkedAt).toBeDefined();
  });

  it("records the pick when every other report has a ground of its own", async () => {
    const { rep, claims } = await run([
      km(40, "Militarnyi"),
      km(40, "TWZ"),
      km(90, "Rybar"),
      km(200, "Defense Express"),
    ]);
    expect(rep).toMatchObject({ outliers: 2, unresolved: 0 });
    expect(claims.map((c) => c.adjudication?.verdict)).toEqual([
      "supported",
      "supported",
      "outlier",
      "outlier",
    ]);
    expect(claims[2]!.adjudication).toMatchObject({ ground: "sources" });
    expect(claims[2]!.adjudication?.reason).toContain("independent sources");
  });

  it("records nothing when one report among several has no ground", async () => {
    // Two outlets stand behind each figure: nothing machine-checkable tells them apart.
    const { rep, claims } = await run([
      km(40, "Militarnyi"),
      km(40, "TWZ"),
      km(200, "Rybar"),
      km(200, "Defense Express"),
    ]);
    expect(rep).toMatchObject({ outliers: 0, unresolved: 1 });
    expect(claims.every((c) => !c.adjudication)).toBe(true);
  });

  it("does not record a pick the checks rejected", async () => {
    const { rep } = await run([
      km(40, "Militarnyi", { verification: verification("rejected") }),
      km(40, "TWZ"),
      km(140, "Defense Express"),
      km(140, "Kyiv Post"),
    ]);
    expect(rep).toMatchObject({ checked: 1, outliers: 0, unresolved: 1 });
  });
});

describe("a dispute left open for want of a ground", () => {
  it("is asked again when the evidence moves, and not before", async () => {
    const ds = [
      drone("lancet-3", [
        spec([
          km(40, "Militarnyi"),
          km(40, "TWZ"),
          km(200, "Rybar"),
          km(200, "Defense Express", { verification: verification("uncertain") }),
        ]),
      ]),
    ];
    const repo = {
      list: () => ds,
      get: (id: string) => ds.find((d) => d.id === id),
      upsert: (d: Drone) => {
        ds[ds.findIndex((x) => x.id === d.id)] = d;
      },
      remove: () => {},
      search: () => ds,
    } as DroneRepository;
    let asked = 0;
    const run = (at: number) =>
      adjudicateContradictions(repo, {
        adjudicate: async () => {
          asked++;
          return { supported: 0, confidence: 0.9 };
        },
        now: Date.parse(AT) + at,
      });
    expect(await run(1000)).toMatchObject({ checked: 1, unresolved: 1 });
    const open = ds[0]!.specs[0]!;
    expect(open.contradictionGroundsKey).toBeDefined();
    expect(needsCheck(open)).toBe(false);
    expect((await run(2000)).checked).toBe(0);

    // The checks now reject one of the two figures it lacked a ground against.
    const claims = open.claims.map((c, i) =>
      i >= 2 ? { ...c, verification: verification("rejected") } : c,
    );
    ds[0] = { ...ds[0]!, specs: [{ ...open, claims }] };
    // Consensus no longer counts the rejected reports, so it is not even disputed.
    expect(needsCheck(ds[0]!.specs[0]!)).toBe(false);
    // One rejected, one still standing: disputed, and the evidence moved.
    const partly = open.claims.map((c, i) =>
      i === 2 ? { ...c, verification: verification("uncertain", "value_in_quote") } : c,
    );
    ds[0] = { ...ds[0]!, specs: [{ ...open, claims: partly }] };
    expect(needsCheck(ds[0]!.specs[0]!)).toBe(true);
    expect(asked).toBe(1);
  });
});

describe("groundAudit", () => {
  it("tallies each ground against analysts' later verdicts, for display only", () => {
    const out = (ground: "sources" | undefined, verdict?: "rejected" | "confirmed"): SpecClaim =>
      km(90, "x", {
        adjudication: {
          verdict: "outlier",
          confidence: 0.9,
          at: AT,
          ...(ground ? { ground } : {}),
        },
        ...(verdict
          ? {
              review:
                verdict === "confirmed"
                  ? { verdict, at: AT, by: "analyst" }
                  : { verdict, at: AT, by: "analyst", issue: "value" },
            }
          : {}),
      });
    const audit = groundAudit([
      drone("a", [spec([out("sources", "rejected"), out("sources", "confirmed"), out(undefined)])]),
    ]);
    expect(audit.get("sources")).toEqual({ outliers: 2, agreed: 1, disagreed: 1 });
    expect(audit.get("none")).toEqual({ outliers: 1, agreed: 0, disagreed: 0 });
  });
});
