// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { capabilityOf } from "@/entities/drone/capabilities";
import { consensus, readFigure, type ConsensusOptions } from "@/entities/drone/consensus";
import type { ClaimVerification, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import type { SourceInterest } from "@/entities/source/source-interest";
import { FigureDetails } from "@/features/dossier/figure-details";
import { howKnown, readCorrectly, whoElse } from "@/features/dossier/figure-questions";
import { AT, claim } from "./verifier-rule-cases";

const NO_SOURCES: never[] = [];
vi.mock("@/shared/infra/use-services", () => ({ useSources: () => NO_SOURCES }));

afterEach(cleanup);

const NAMES: ReadonlyMap<string, string> = new Map([["kyivpost", "Kyiv Post"]]);

let n = 0;
/** One report's claim: its own post unless `over` says otherwise. */
const from = (source: string, km: number, over: Partial<SpecClaim> = {}): SpecClaim => {
  n += 1;
  return claim({
    id: `c${n}`,
    source,
    sourceId: `s|${n}`,
    value: km,
    raw: `${km} km`,
    evidence: `It flies ${km} km`,
    ...over,
  });
};
const range = (...claims: SpecClaim[]): SpecAttribute => ({
  key: "range",
  label: "Range",
  unit: "km",
  canonicalUnit: "km",
  semantic: "range.max",
  discoveredBy: "ai",
  claims,
});
const interest =
  (of: Record<string, SourceInterest>): NonNullable<ConsensusOptions["interestOf"]> =>
  (c) =>
    of[c.source] ?? "unknown";
const verification = (state: ClaimVerification["state"]): ClaimVerification => ({
  state,
  checks: [],
  confidence: 1,
  coverage: 1,
  verifierVersion: "test",
  at: AT,
  independentSources: 1,
});
const verified = verification("verified");
const uncertain = verification("uncertain");
const read = (verdict: "supported" | "not_found" | "contradicted", vote = false) =>
  ({ verdict, vote }) as unknown as NonNullable<SpecClaim["entailment"]>;

const lines = (spec: SpecAttribute, options: ConsensusOptions = {}) =>
  whoElse(capabilityOf(spec, options), NAMES).lists;

describe("the sources a figure counts", () => {
  it("are as many as the number beside it, and leave the figure as it was", () => {
    const wire = { contentHash: "00000000000000ff" };
    const cases = [
      range(from("Alpha", 100), from("Beta", 60), from("Alpha", 100)),
      range(from("Alpha", 100, { lineage: wire }), from("Beta", 100, { lineage: wire })),
      range(
        from("Alpha", 100, { verification: verified }),
        from("Beta", 60, { verification: uncertain }),
      ),
      range(claim({ source: "Starting data", value: 40, sourceId: undefined })),
      { ...range(from("Alpha", 1), from("Beta", 2)), semantic: "role", unit: undefined },
    ] as SpecAttribute[];
    for (const spec of cases) {
      const { figure, sources } = readFigure(spec);
      expect(sources).toHaveLength(figure.sources);
      expect(figure).toEqual(consensus(spec));
    }
  });

  it("are the later ones when the figure has changed", () => {
    const at = (day: string) => ({
      publishedAt: `${day}T00:00:00.000Z`,
      date: `${day}T00:00:00.000Z`,
    });
    const spec = range(
      from("Alpha", 100, at("2025-01-01")),
      from("Beta", 100, at("2025-02-01")),
      from("Gamma", 300, at("2026-06-01")),
      from("Delta", 300, at("2026-07-01")),
    );
    const { figure, sources } = readFigure(spec);
    expect(figure.stepChange).toBeDefined();
    expect(sources.map((s) => s.claims[0]!.source)).toEqual(["Gamma", "Delta"]);
  });
});

describe("who else says so", () => {
  it("lists every source once with what it gives, and calls another value just that", () => {
    const lists = lines(range(from("Alpha", 100), from("Beta", 98), from("Gamma", 60)));
    expect(lists).toEqual([
      { label: "Give this figure", lines: ["Alpha: 100 km", "Beta: 98 km"] },
      { label: "Other values reported", lines: ["Gamma: 60 km"] },
    ]);
  });

  it("says why several reports are one, by a name and never by a key", () => {
    expect(lines(range(from("Alpha", 100), from("Alpha", 90)))[0]!.lines).toEqual([
      expect.stringMatching(
        /^Alpha: \d+ km · 2 reports counted once \(same outlet\), the latest speaks$/,
      ),
    ]);
    const relay = (origin: string) => ({ lineage: { origins: [origin] } });
    const both = (origin: string) =>
      lines(range(from("Alpha", 100, relay(origin)), from("Beta", 100, relay(origin))))[0]!.lines;
    expect(both("kyivpost")).toEqual([
      "Alpha + Beta: 100 km · 2 reports counted once (both relay Kyiv Post)",
    ]);
    expect(both("forloiteringmunitions")).toEqual([
      "Alpha + Beta: 100 km · 2 reports counted once (both relay another outlet)",
    ]);
  });

  it("counts no unconfirmed claim beside a confirmed one, and says it was left out", () => {
    const spec = range(
      from("Alpha", 100, { verification: verified }),
      from("Beta", 60, { verification: uncertain }),
    );
    const who = whoElse(capabilityOf(spec), NAMES);
    expect(who.summary).toBe("Only one source counts.");
    expect(who.lists).toEqual([{ label: "", lines: ["Alpha: 100 km"] }]);
    expect(who.notes).toEqual(["1 unconfirmed claim left out, from Beta."]);
  });

  it("warns that two outlets may be one only where there are two", () => {
    const notes = (spec: SpecAttribute) => whoElse(capabilityOf(spec), NAMES).notes.join(" ");
    expect(notes(range(from("Alpha", 100), from("Beta", 100)))).toMatch(/two of these may be one/);
    expect(notes(range(from("Alpha", 100)))).toBe("");
  });

  it("says that no report gives starting data", () => {
    const spec = range(claim({ source: "Starting data", value: 40, sourceId: undefined }));
    const who = whoElse(capabilityOf(spec), NAMES);
    expect(who).toEqual({ summary: "Nobody: no report on record gives it.", lists: [], notes: [] });
  });
});

describe("read correctly", () => {
  const answer = (...claims: SpecClaim[]) => readCorrectly(capabilityOf(range(...claims)));

  it("says who confirmed it and what the second reader found", () => {
    const by = (over: Partial<SpecClaim>) => answer(from("Alpha", 100, over));
    expect(by({ verification: verified })).toMatch(/^Confirmed by the checks\. Confirmed means/);
    expect(by({ verification: verified, entailment: read("supported") })).toMatch(
      /^Confirmed by the checks, and the second reader agrees\./,
    );
    expect(by({ verification: verified, entailment: read("not_found") })).toMatch(
      /^Confirmed by the checks, but the second reader did not find it in the report\./,
    );
    expect(by({ verification: uncertain, entailment: read("supported", true) })).toMatch(
      /^Confirmed by the second reader; the checks could not settle it\./,
    );
  });

  it("counts sources, not claims", () => {
    const text = answer(
      from("Alpha", 100, { sourceId: "s|one", verification: verified }),
      from("Alpha", 100, { sourceId: "s|one", verification: verified }),
      from("Beta", 100, {}),
    );
    expect(text).toMatch(/^What 1 of 2 sources give is confirmed: 1 by the checks\./);
  });

  it("does not call a figure confirmed that no check has read, or that is not shown", () => {
    expect(answer(from("Alpha", 100, {}))).toMatch(/^Not known/);
    const bare = claim({
      value: 30,
      raw: "30",
      evidence: "calibre 30",
      unit: undefined,
    } as Partial<SpecClaim>);
    const cap = capabilityOf({
      ...range({ ...bare, verification: verified }),
      unit: "mm",
      canonicalUnit: "mm",
      semantic: "dimension.caliber",
    });
    expect(cap.figure.display).toBe("unit unknown");
    expect(readCorrectly(cap)).toMatch(/nothing in the report shows its unit/);
  });
});

describe("read correctly, about the figure that is shown", () => {
  const answer = (...claims: SpecClaim[]) => readCorrectly(capabilityOf(range(...claims)));
  const one = { sourceId: "s|one", verification: verified };

  it("goes by the claims that give it, not by another value of the same report", () => {
    const text = answer(
      from("Alpha", 57, { ...one, entailment: read("contradicted") }),
      from("Alpha", 13, { ...one, entailment: read("supported") }),
    );
    expect(text).toMatch(/^Confirmed by the checks, but the second reader read something else/);
  });

  it("says when only another value than the one shown is confirmed", () => {
    // Three sources at 100, 100 and 60: 100 is shown, and only the 60 has been checked.
    const text = answer(
      from("Alpha", 100),
      from("Beta", 100),
      from("Gamma", 60, { verification: verified }),
    );
    expect(text).toMatch(
      /^What 1 of 3 sources give is confirmed: 1 by the checks\. The figure shown is not among/,
    );
    expect(answer(from("Alpha", 100, { verification: verified }), from("Beta", 100))).not.toMatch(
      /not among/,
    );
  });

  it("tells an analyst's and the image reader's word from the checks'", () => {
    const review = { verdict: "confirmed", at: AT } as unknown as NonNullable<SpecClaim["review"]>;
    expect(answer(from("Alpha", 100, { review }))).toMatch(/^Confirmed by an analyst\./);
    expect(answer(from("Analyst", 100, { review }))).toBe(
      "It was entered by an analyst, not read from a report.",
    );
    const image = {
      ...uncertain,
      checks: [{ kind: "image_text", verdict: "uncertain", applicable: true }],
    } as unknown as ClaimVerification;
    const vote = {} as unknown as NonNullable<SpecClaim["imageVote"]>;
    expect(answer(from("Alpha", 100, { verification: image, imageVote: vote }))).toMatch(
      /^Confirmed by the image reader\./,
    );
  });

  it("sums up several sources and what the second reader found in them", () => {
    const by = (source: string, verdict?: Parameters<typeof read>[0]) =>
      from(source, 100, {
        verification: verified,
        ...(verdict ? { entailment: read(verdict) } : {}),
      });
    expect(answer(by("Alpha"), by("Beta"))).toMatch(
      /^What both sources give is confirmed by the checks\. Conf/,
    );
    expect(
      answer(by("Alpha", "supported"), by("Beta", "not_found"), by("Gamma", "contradicted")),
    ).toMatch(
      /^What all 3 sources give is confirmed by the checks\. Of those the checks passed, the second reader agrees with 1, read something else in 1 and did not find the figure in 1\./,
    );
  });

  it("does not say that nobody gives a figure when what was given was ruled out", () => {
    const cap = capabilityOf(range(from("Alpha", 100, { verification: verification("rejected") })));
    expect(readCorrectly(cap)).toBe("No: every claim a report gave was ruled out.");
    expect(whoElse(cap, NAMES).summary).toBe(
      "Nobody that counts: what the reports gave was ruled out.",
    );
  });

  it("gives the unit as the reason only when no figure is shown", () => {
    const bare = from("Alpha", 105, {
      raw: "105",
      evidence: "a reach of 105",
      verification: verified,
    });
    const cap = capabilityOf(range(bare, from("Beta", 40)));
    expect(cap.figure.display).toBe("40 km");
    expect(readCorrectly(cap)).toMatch(/^What is confirmed is not the value counted here\./);
    const who = whoElse(cap, NAMES);
    expect(who.notes).toContain("1 claim left out: nothing shows the unit.");
    expect(whoElse(capabilityOf(range(bare)), NAMES).summary).toMatch(
      /nothing shows the unit of what/,
    );
  });
});

describe("what each source gives beside the figure", () => {
  const words = (source: string, value: string, over: Partial<SpecClaim> = {}) =>
    from(source, 0, { value, raw: value, evidence: value, ...over });
  const gives = (spec: SpecAttribute) => readFigure(spec).sources.map((s) => [s.value, s.gives]);

  it("is the figure for a lone range and for ranges that agree", () => {
    expect(gives(range(words("Alpha", "20–40 km")))).toEqual([["20–40 km", "figure"]]);
    expect(gives(range(words("Alpha", "20–40 km"), words("Beta", "20–40 km")))).toEqual([
      ["20–40 km", "figure"],
      ["20–40 km", "figure"],
    ]);
  });

  it("is another value for a bound beside a number, and for a bound that is not the one shown", () => {
    expect(gives(range(from("Alpha", 100), words("Beta", "at least 20 km")))).toEqual([
      ["100 km", "figure"],
      ["≥20 km", "other"],
    ]);
    expect(gives(range(words("Alpha", "at least 20 km"), words("Beta", "at least 50 km")))).toEqual(
      [
        ["≥20 km", "figure"],
        ["≥50 km", "other"],
      ],
    );
  });

  it("is words for what no number can be read from, and is not called another value", () => {
    const spec = range(from("Alpha", 100), words("Beta", "long range"));
    expect(gives(spec)).toEqual([
      ["100 km", "figure"],
      ["long range", "wording"],
    ]);
    expect(lines(spec)[1]!.label).toBe("In words that cannot be compared with it");
  });

  it("is another value in another unit, also when the numbers are the same", () => {
    const spec = range(from("Alpha", 100), words("Beta", "100 kg"));
    expect(gives(spec)).toEqual([
      ["100 km", "figure"],
      ["100 kg", "other"],
    ]);
  });

  it("compares two prices in two currencies as values, not as wordings", () => {
    const price = (source: string, value: string) => words(source, value);
    const spec: SpecAttribute = {
      key: "unit_cost",
      label: "Unit cost",
      semantic: "cost.unit",
      discoveredBy: "ai",
      claims: [price("Alpha", "$300,000"), price("Beta", "€900,000")],
    };
    expect(readFigure(spec).sources.map((s) => s.gives)).toEqual(["figure", "other"]);
  });

  it("says when the figure is the middle of a range, and when the sources are far apart", () => {
    const middle = whoElse(
      capabilityOf(range(words("Alpha", "10–20 km"), words("Beta", "60–80 km"))),
      NAMES,
    );
    expect(middle.notes[0]).toMatch(
      /^No source gives exactly this figure: it is the middle of a range/,
    );
    const apart = whoElse(capabilityOf(range(from("Alpha", 100), from("Beta", 20))), NAMES);
    expect(apart.notes[0]).toBe("Its sources give values too far apart to be the same figure.");
    const role: SpecAttribute = {
      key: "role",
      label: "Role",
      discoveredBy: "ai",
      claims: [words("Alpha", "tanker"), words("Beta", "air refueling")],
    };
    expect(whoElse(capabilityOf(role), NAMES).notes[0]).toBe("Its sources do not say the same.");
  });

  it("says how many give the figure, and whose the lone source is", () => {
    const of = (options: ConsensusOptions, ...claims: SpecClaim[]) =>
      whoElse(capabilityOf(range(...claims), options), NAMES).summary;
    const sides = { interestOf: interest({ Alpha: "third_party" }) };
    expect(of(sides, from("Alpha", 100), from("Beta", 100), from("Gamma", 60))).toBe(
      "3 independent sources, 1 third-party, 2 unclassified. 2 of them give this figure.",
    );
    expect(of(sides, from("Alpha", 100))).toBe(
      "Nobody else: it rests on one source, a third party.",
    );
    expect(of(sides, from("Beta", 100))).toBe("Nobody else: it rests on one source, unclassified.");
  });

  it("does not give one report's own claims as the reason two reports are one", () => {
    const wire = { lineage: { contentHash: "00000000000000ff" } };
    const spec = range(
      from("Alpha", 100, { ...wire, sourceId: "s|one" }),
      from("Alpha", 90, { ...wire, sourceId: "s|one" }),
      from("Beta", 100, wire),
    );
    expect(lines(spec)[0]!.lines[0]).toMatch(/2 reports counted once \(same text\)/);
  });
});

describe("how it is known", () => {
  const known = (of: Record<string, SourceInterest>, ...names: string[]) =>
    howKnown(
      capabilityOf(range(...names.map((s) => from(s, 100))), { interestOf: interest(of) }).figure
        .support,
    );

  it("says only whose word it is, and nothing when no source is the own side's", () => {
    expect(known({ Alpha: "third_party" }, "Alpha", "Beta")).toBe("");
    expect(known({ Alpha: "own_side" }, "Alpha")).toBe(
      "Its source speaks for the maker or the system's own side.",
    );
    expect(known({ Alpha: "own_side" }, "Alpha", "Beta", "Gamma")).toBe(
      "1 of 3 sources speaks for the maker or the system's own side; whose side the other 2 are on is not known.",
    );
    expect(known({ Alpha: "own_side", Beta: "own_side" }, "Alpha", "Beta")).toBe(
      "All its sources speak for the maker or the system's own side.",
    );
    expect(known({ Alpha: "own_side", Beta: "third_party" }, "Alpha", "Beta")).toBe(
      "1 of 2 sources speaks for the maker or the system's own side.",
    );
  });
});

describe("the opened figure", () => {
  it("answers under each question, and asks the third only when it has an answer", () => {
    const of = (options: ConsensusOptions) => (
      <FigureDetails
        of={capabilityOf(range(from("Alpha", 100, { verification: verified })), options)}
        chips={null}
      />
    );
    const { rerender } = render(of({}));
    expect(screen.getByText("Read correctly?")).toBeInTheDocument();
    expect(screen.getByText("Alpha: 100 km")).toBeInTheDocument();
    expect(screen.queryByText("How is it known?")).toBeNull();
    rerender(of({ interestOf: interest({ Alpha: "own_side" }) }));
    expect(screen.getByText("How is it known?")).toBeInTheDocument();
    expect(screen.getByText("Alpha: 100 km · the system's own side")).toBeInTheDocument();
  });
});
