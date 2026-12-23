import { describe, expect, it } from "vitest";
import type { Candidate } from "@/entities/drone/types";
import type { QueueFlowDay } from "@/shared/contracts/store";
import {
  ageInDays,
  ageText,
  likelySystem,
  namingQuote,
  outletsReporting,
} from "@/features/intake/candidate-facts";
import { flowFigures } from "@/features/intake/flow-figures";

const NOW = Date.parse("2026-12-22T12:00:00Z");

const candidate = (
  id: string,
  extraction: Partial<Candidate["extraction"]>,
  over: Partial<Candidate> = {},
): Candidate => ({
  id,
  raw: "",
  source: "Outlet A · https://example.com/" + id,
  createdAt: "2026-12-10T00:00:00.000Z",
  tier: 1,
  extraction: {
    aliases: [],
    operators: [],
    specs: [],
    rfBands: [],
    confidence: 0.6,
    rationale: "",
    ...extraction,
  },
  status: "pending",
  ...over,
});

describe("the system a candidate likely is", () => {
  const byId = new Map([["f-16", { id: "f-16", name: "F-16" }]]);

  it("is the matched entry, with the name the post used", () => {
    expect(likelySystem(candidate("1", { name: "F16", matchId: "f-16" }), byId)).toEqual({
      name: "F16",
      entry: { id: "f-16", name: "F-16" },
    });
  });

  it("is the only system the post names when the reading gave no name of its own", () => {
    const one = candidate("1", { systems: [{ name: "F-16", matchId: "f-16" }] });
    expect(likelySystem(one, byId).entry?.id).toBe("f-16");
    const two = candidate("1", { systems: [{ name: "F-16", matchId: "f-16" }, { name: "Bars" }] });
    expect(likelySystem(two, byId)).toMatchObject({ unnamed: true });
  });

  it("claims no entry for a new name, or for a match the catalogue no longer holds", () => {
    expect(likelySystem(candidate("1", { name: "Kisan" }), byId)).toEqual({ name: "Kisan" });
    expect(likelySystem(candidate("1", { name: "Old", matchId: "gone" }), byId)).toEqual({
      name: "Old",
    });
  });
});

describe("the passage that names it", () => {
  it("is the first sentence with the name, else with an alias", () => {
    const raw = "News of the day.\nThe Kisan drone sprays fields. Kisan is Indian.";
    expect(namingQuote({ ...candidate("1", { name: "Kisan" }), raw })).toBe(
      "The Kisan drone sprays fields.",
    );
    expect(
      namingQuote({ ...candidate("1", { name: "Farmer", aliases: ["kisan drone"] }), raw }),
    ).toBe("The Kisan drone sprays fields.");
  });

  it("is empty when the text does not have the name", () => {
    expect(namingQuote({ ...candidate("1", { name: "Zala" }), raw: "A photo." })).toBe("");
  });
});

describe("the outlets that report it", () => {
  const from = (id: string, outlet: string, over: Partial<Candidate> = {}) =>
    candidate(id, { name: "Kisan" }, { source: `${outlet} · https://example.com/${id}`, ...over });

  it("counts an outlet once, and those set aside for want of a second one", () => {
    const aside: Partial<Candidate> = {
      status: "discarded",
      resolvedBy: "auto",
      agedOut: { at: "2026-12-01T00:00:00Z", reason: "uncorroborated" },
    };
    const all = [
      from("1", "Rybar"),
      from("2", "Rybar"),
      from("3", "Militarnyi", aside),
      from("4", "Janes", { status: "merged" }),
      candidate("5", { name: "Other" }, { source: "Naval News" }),
    ];
    expect(outletsReporting(all)(all[0]!)).toBe(2);
  });

  it("does not join unnamed candidates", () => {
    const all = [candidate("1", {}, { source: "A" }), candidate("2", {}, { source: "B" })];
    expect(outletsReporting(all)(all[0]!)).toBe(1);
  });
});

it("says how long a candidate has waited in whole days", () => {
  expect(ageInDays({ createdAt: "2026-12-10T00:00:00Z" }, NOW)).toBe(12);
  expect([0, 1, 12].map(ageText)).toEqual(["today", "1 day", "12 days"]);
});

describe("what the queue took in and settled", () => {
  const day = (n: number, over: Partial<QueueFlowDay> = {}): QueueFlowDay => ({
    day: `2026-12-${String(n).padStart(2, "0")}`,
    entered: 0,
    readAgain: 0,
    merged: 0,
    promoted: 0,
    setAside: 0,
    ...over,
  });

  it("averages whole days only, and shares out everything that was settled", () => {
    const flow = [
      day(19, { entered: 100, readAgain: 60, merged: 30, promoted: 10 }),
      day(20, { entered: 200, readAgain: 100, merged: 30, setAside: 30 }),
      // Today, still running.
      day(21, { entered: 9000, merged: 0, promoted: 0, setAside: 0 }),
    ];
    expect(flowFigures(flow)).toMatchObject({
      days: 2,
      inPerDay: 150,
      againPerDay: 80,
      outPerDay: 50,
      settled: 100,
      outcomes: [
        { outcome: "merged", count: 60, percent: 60 },
        { outcome: "promoted", count: 10, percent: 10 },
        { outcome: "setAside", count: 30, percent: 30 },
      ],
    });
  });

  it("averages over the last days asked for", () => {
    const flow = [day(18, { entered: 700 }), day(19, { entered: 10 }), day(20)];
    expect(flowFigures(flow, 1).inPerDay).toBe(10);
  });

  it("gives no share when nothing was settled", () => {
    expect(flowFigures([day(20), day(21)]).outcomes.every((o) => o.percent === 0)).toBe(true);
  });
});
