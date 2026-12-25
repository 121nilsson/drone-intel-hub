import { describe, expect, it } from "vitest";
import { claimGrade } from "@/entities/drone/claim-review";
import { detectCorrection } from "@/entities/drone/auto-correction";
import { searchWitnesses, stampSearchWitnesses } from "@/entities/drone/search-only";
import { groundAgainst } from "@/entities/drone/contradiction-grounds";
import { outletAccuracy } from "@/entities/source/outlet-accuracy";
import type { ClaimVerification, Drone, SpecClaim } from "@/entities/drone/types";
import { claimReason } from "@/entities/drone/unconfirmed-reason";
import { outletKey } from "@/entities/source/outlet-record";
import { claim, drone, spec } from "./verifier-rule-cases";

/** A figure from a page our own search found is unconfirmed until an outlet we follow states it. */

const verdict = (state: string, rule = "identity.direct") =>
  ({
    state,
    checks: [{ kind: "identity", rule, verdict: "pass", applicable: true }],
  }) as unknown as ClaimVerification;

let n = 0;
const said = (outlet: string, km: number, over: Partial<SpecClaim> = {}): SpecClaim => ({
  ...claim({
    ...{ raw: `${km} km`, value: km, evidence: `a range of ${km} km`, sourceId: `own|${++n}` },
  }),
  id: `c${n}`,
  source: outlet,
  verification: verdict("verified"),
  ...over,
});
const searched = (outlet: string, km: number, over: Partial<SpecClaim> = {}) =>
  said(outlet, km, { sourceId: `gap-${outlet}|web:https://${outlet}/${n}`, ...over });

const holding = (...claims: SpecClaim[]): Drone => ({
  ...drone("k7", "Kestrel K7"),
  specs: [spec("range.max", "km", claims)],
});
const AT = "2026-12-25T00:00:00.000Z";
const gapOnly = new Set(["shop.example", "blog.example"].map(outletKey));
const followed = (url: string) => new URL(url).hostname === "news.example";
const witnesses = (d: Drone) => searchWitnesses([d], { gapOnly }, followed);
const stamped = (...claims: SpecClaim[]) =>
  stampSearchWitnesses(holding(...claims), witnesses(holding(...claims)), AT).specs[0]!.claims;

describe("a figure from a page only our own search knows", () => {
  it("is unconfirmed, whatever the checks and the second reader say, and says why", () => {
    const own = searched("shop.example", 80);
    const read = {
      ...own,
      verification: verdict("uncertain"),
      entailment: { verdict: "supported", independence: "checked", votes: true } as never,
    };
    expect(claimGrade(said("Alpha Wire", 80))).toBe("confirmed");
    expect(claimGrade(own)).toBe("unconfirmed");
    expect(claimGrade(read)).toBe("unconfirmed");
    expect(claimReason(own)).toMatchObject({ waitsFor: "known_outlet" });
    expect(claimReason(own)!.why).toContain("our own search");
    expect(claimGrade({ ...own, review: { verdict: "confirmed" } as never })).toBe("confirmed");
  });

  it("is confirmed by an outlet we follow that states the same figure", () => {
    const [own] = stamped(searched("shop.example", 80), said("Alpha Wire", 81));
    expect(own!.searchWitness).toEqual({ by: "known_outlet", at: AT });
    expect(claimGrade(own!)).toBe("confirmed");
  });

  it.each([
    ["another page of a search", searched("blog.example", 80)],
    ["another figure", said("Alpha Wire", 300)],
    [
      "a figure that is itself unconfirmed",
      said("Alpha Wire", 80, { verification: verdict("uncertain") }),
    ],
  ])("is not confirmed by %s", (_, other) => {
    const claims = stamped(searched("shop.example", 80), other);
    expect(claims[0]!.searchWitness).toBeUndefined();
    expect(claimGrade(claims[0]!)).toBe("unconfirmed");
  });

  it("is not confirmed when only the post's subject ties it to the system", () => {
    const loose = searched("shop.example", 80, {
      verification: verdict("verified", "identity.post"),
    });
    expect(stamped(loose, said("Alpha Wire", 80))[0]!.searchWitness).toBeUndefined();
  });

  it("is an ordinary report once the site is one we follow, and loses a mark that stops holding", () => {
    const [own] = stamped(searched("news.example", 80));
    expect(own!.searchWitness?.by).toBe("outlet_followed");
    const marked = searched("shop.example", 80, { searchWitness: { by: "known_outlet", at: AT } });
    expect(stamped(marked)[0]!.searchWitness).toBeUndefined();
    // Nothing to change is nothing to write.
    const d = holding(searched("shop.example", 80));
    expect(stampSearchWitnesses(d, witnesses(d), AT)).toBe(d);
  });

  it("is not on a followed site because its domain spells a followed outlet's name", () => {
    // outletKey("naval.news") is outletKey("Naval News"), and no page of that name is gap-only.
    const [own, other] = stamped(searched("naval.news", 80), searched("alpha.wire", 80));
    expect(own!.searchWitness).toBeUndefined();
    expect(other!.searchWitness).toBeUndefined();
  });

  it("neither sets a followed outlet's figure aside nor counts against its accuracy", () => {
    const own = said("Naval News", 80);
    const pages = (of: typeof said) => [of("shop.example", 300), of("blog.example", 301)];
    const range = (others: SpecClaim[]) => spec("range.max", "km", [own, ...others]);
    const accuracy = (others: SpecClaim[]) =>
      outletAccuracy([{ ...drone("k7", "Kestrel K7"), specs: [range(others)] }]).get(
        outletKey("Naval News"),
      );
    expect(accuracy(pages(said))).toMatchObject({ outlier: 1 });
    expect(accuracy(pages(searched))).toBeUndefined();
    const open = { ...own, verification: verdict("uncertain") };
    const ground = (others: SpecClaim[]) =>
      groundAgainst(range(others), others[0]!, open, [open, ...others]);
    const held = (of: typeof said) =>
      pages(of).map((c) => ({ ...c, verification: verdict("uncertain") }));
    expect(ground(held(said))).toBe("sources");
    expect(ground(held(searched))).toBeUndefined();
    // Nor does one keep a dispute the followed outlets settle open.
    const page = searched("shop.example", 900, { verification: verdict("uncertain") });
    const agreed = held(said);
    expect(groundAgainst(range([]), agreed[0]!, page, [...agreed, page])).toBe("sources");
  });

  it("does not wait for a second reader whose vote cannot confirm it", () => {
    const open = searched("shop.example", 80, { verification: verdict("uncertain") });
    expect(claimReason(open)!.waitsFor).toBe("new_report");
    const own = said("Alpha Wire", 80, { verification: verdict("uncertain") });
    expect(claimReason(own)!.waitsFor).toBe("reader");
  });

  it("does not count against another report's unit", () => {
    const slip = said("Alpha Wire", 50, { raw: "50 miles" });
    const agreeing = (of: typeof said) => [of("shop.example", 80.5), of("blog.example", 80.4)];
    const fix = (others: SpecClaim[]) =>
      detectCorrection(spec("range.max", "km", [slip, ...others]), 0, AT);
    expect(fix(agreeing(said))).toBeDefined();
    expect(fix(agreeing(searched))).toBeUndefined();
  });
});
