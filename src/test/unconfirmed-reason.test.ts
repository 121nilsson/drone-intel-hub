import { describe, expect, it } from "vitest";
import type { ClaimEntailment, SpecClaim, VerificationCheck } from "@/entities/drone/types";
import {
  claimReason,
  reasonSentences,
  reasonText,
  unconfirmedReason,
} from "@/entities/drone/unconfirmed-reason";

const check = (kind: string, rule: string, verdict = "uncertain") =>
  ({ kind, rule, verdict, applicable: true }) as unknown as VerificationCheck;
const reading = (verdict: string, over: Partial<ClaimEntailment> = {}) =>
  ({ verdict, independence: "checked", ...over }) as ClaimEntailment;
const claim = (
  over: Partial<SpecClaim> & { checks?: VerificationCheck[]; state?: string } = {},
) => {
  const {
    checks = [check("identity", "identity.both_named")],
    state = "uncertain",
    ...rest
  } = over;
  return {
    value: 100,
    source: "Outlet · https://o.example/1",
    sourceId: "o|1",
    verification: { state, checks },
    ...rest,
  } as unknown as SpecClaim;
};

describe("why a claim is unconfirmed and what it waits for", () => {
  it("names the undecided check and waits for the second reader that has not read it", () => {
    expect(claimReason(claim())).toEqual({
      why: "the sentence may be about another system",
      waitsFor: "reader",
    });
  });

  it("tells an unnamed system from a table with several columns", () => {
    const why = (rule: string) => claimReason(claim({ checks: [check("identity", rule)] }))!.why;
    expect(why("identity.no_name")).toBe("the quoted sentence does not name this system");
    expect(why("identity.table_columns")).toMatch(/several columns/);
  });

  it("waits for the reader's vote once the reader backs it", () => {
    const r = claimReason(claim({ entailment: reading("supported") }))!;
    expect(r.waitsFor).toBe("reader_vote");
    expect(reasonText(r)).toMatch(/earned a vote/);
  });

  it("waits for another report when the reader does not back it, and says what it answered", () => {
    for (const [verdict, said] of [
      ["not_found", /did not find it/],
      ["uncertain", /could not tell/],
    ] as const) {
      const r = claimReason(claim({ entailment: reading(verdict) }))!;
      expect(r.waitsFor).toBe("new_report");
      expect(r.reader).toMatch(said);
    }
  });

  it("does not promise a vote the reader's answer cannot carry", () => {
    const own = reading("supported", { independence: "unknown" } as Partial<ClaimEntailment>);
    expect(claimReason(claim({ entailment: own }))!.waitsFor).toBe("new_report");
  });

  it("waits for a report where no post can be read", () => {
    const { sourceId: _none, ...reference } = claim({
      checks: [check("evidence_span", "evidence_span.reference_import")],
    });
    expect(claimReason(reference)).toEqual({
      why: "read from a reference page, not a report",
      waitsFor: "new_report",
    });
    const gone = claim({ checks: [check("evidence_span", "evidence_span.post_gone")] });
    expect(claimReason(gone)!.waitsFor).toBe("new_report");
  });

  it("has nothing to say about a confirmed or a rejected claim", () => {
    expect(claimReason(claim({ state: "verified", checks: [] }))).toBeUndefined();
    expect(claimReason(claim({ state: "rejected", checks: [] }))).toBeUndefined();
  });
});

describe("why a figure is unconfirmed", () => {
  it("gives the reason of the claim nearest to being confirmed", () => {
    const claims = [
      claim({ entailment: reading("not_found") }),
      claim({ entailment: reading("supported") }),
      claim(),
    ];
    expect(unconfirmedReason({ claims })!.waitsFor).toBe("reader_vote");
    expect(
      unconfirmedReason({ claims: [...claims, claim({ state: "verified", checks: [] })] }),
    ).toBeUndefined();
  });

  it("never says that more outlets would confirm it", () => {
    const all = (["supported", "not_found", "uncertain", "contradicted"] as const).map((v) =>
      reasonText(claimReason(claim({ entailment: reading(v) })) ?? never()),
    );
    expect([...all, reasonText(claimReason(claim())!)].join(" ")).not.toMatch(
      /second outlet|another outlet|more sources|independent/i,
    );
  });

  it("says figures with the same reason together, the most common reason first", () => {
    const wait = { why: "the report describes a plan", waitsFor: "reader" as const };
    const none = { why: "no report on record gives it", waitsFor: "new_report" as const };
    expect(
      reasonSentences([
        { label: "Range", reason: none },
        { label: "Speed", reason: wait },
        { label: "Endurance", reason: wait },
        { label: "Warhead", reason: wait },
      ]),
    ).toEqual([
      "Speed, Endurance and Warhead: the report describes a plan. Waits for the second reader.",
      "Range: no report on record gives it. Waits for a report that passes the checks.",
    ]);
  });
});

function never(): never {
  throw new Error("an unconfirmed claim has a reason");
}
