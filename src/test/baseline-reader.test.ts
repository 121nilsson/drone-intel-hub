import { describe, expect, it, vi } from "vitest";
import { BaselineReader } from "@/shared/infra/evaluation/baseline-reader";
import { newShadowMetrics, shadowStep } from "@/shared/infra/evaluation/autonomy";
import { compileRuleSnapshot, type DynamicRuleRow } from "@/shared/contracts/rules";
import { HeuristicExtractor } from "@/shared/infra/heuristic-ai";
import type { Candidate, Drone, Extraction } from "@/entities/drone/types";

const drone = (id: string, name: string) =>
  ({ id, name, aliases: [], specs: [], components: [] }) as unknown as Drone;
const catalog = [drone("lancet", "Lancet-3"), drone("geran", "Geran-2")];
const stop = (word: string): DynamicRuleRow => ({
  id: `stop-${word}`,
  kind: "add_stopword",
  payload: { word },
});
const active = [stop("sparta")];

const texts = [
  "The early warning came late, the crew said, and ZALA flew on with a range of 40 km.",
  "Near the front, SPARTA and OSINT groups reported that Lancet-3 struck the depot.",
  "Two words on two lines, seen by Baba\nYaga crews, and the Pentagon said nothing at all.",
  "In «Alpha Group» hands the Geran-5 flew 900 km, while Ministry staff watched the War Room.",
];
const words = ["war", "osint", "sparta", "baba yaga", "baba", "pentagon", "ministry", "war room"];

const reading = (x: Extraction) => ({ ...x, metadata: undefined });

describe("the reading shadow rules are compared with", () => {
  it("is the active rules' own", async () => {
    const plain = new HeuristicExtractor(1, compileRuleSnapshot(active));
    const baseline = new BaselineReader(active, catalog);
    for (const t of texts)
      expect(reading(await baseline.extract(t))).toEqual(reading(await plain.extract(t, catalog)));
  });

  it("rules a stopword out only where it changes nothing, and lets every change through", async () => {
    const baseline = new BaselineReader(active, catalog);
    let ruledOut = 0;
    let changed = 0;
    for (const t of texts) {
      const a = reading(await baseline.extract(t));
      for (const w of words) {
        const both = new HeuristicExtractor(1, compileRuleSnapshot([...active, stop(w)]));
        const same = JSON.stringify(reading(await both.extract(t, catalog))) === JSON.stringify(a);
        const may = baseline.mayDiffer(t, compileRuleSnapshot([stop(w)]));
        if (!may) ruledOut++;
        if (!same) changed++;
        if (!same) expect([t, w, may]).toEqual([t, w, true]);
      }
    }
    // Both happen, or the test says nothing. A name over a line break is among the changes.
    expect(ruledOut).toBeGreaterThan(10);
    expect(changed).toBeGreaterThan(3);
    // The text holds "war" in "warning", and no name was ever weighed for it.
    expect(baseline.mayDiffer(texts[0]!, compileRuleSnapshot([stop("war")]))).toBe(false);
    expect(baseline.mayDiffer(texts[2]!, compileRuleSnapshot([stop("baba yaga")]))).toBe(true);
  });

  it("rules nothing out for another kind of rule, or for a text it has not read", async () => {
    const baseline = new BaselineReader(active, catalog);
    const word = compileRuleSnapshot([stop("nowhere")]);
    expect(baseline.mayDiffer(texts[0]!, word)).toBe(true);
    await baseline.extract(texts[0]!);
    expect(baseline.mayDiffer(texts[0]!, word)).toBe(false);
    for (const rule of [
      { id: "a", kind: "add_alias", payload: { droneId: "lancet", alias: "Nowhere" } },
      { id: "u", kind: "add_unit_scale", payload: { unit: "crore", multiplier: 1e6 } },
      { id: "c", kind: "add_cue", payload: { target: "range", terms: ["nowhere"] } },
    ]) {
      const own = compileRuleSnapshot([rule]);
      expect(own.invalid).toEqual([]);
      expect(baseline.mayDiffer(texts[0]!, own)).toBe(true);
    }
  });

  it("scores a rule as before with one reading a report, and a second only where it can matter", async () => {
    const reports = texts.map(
      (raw, i) =>
        ({
          id: `c${i}`,
          source: `tg:test/${i}`,
          raw,
          createdAt: `2027-01-02T0${i}:00:00Z`,
          status: "queued",
          extraction: { name: "ZALA", aliases: [], specs: [], rfBands: [], operators: [] },
        }) as unknown as Candidate,
    );
    const start = newShadowMetrics("2027-01-01T00:00:00Z");
    const spy = vi.spyOn(HeuristicExtractor.prototype, "extract");
    const baseline = new BaselineReader(active, catalog);
    const shadowOf = (w: string) =>
      new HeuristicExtractor(1, compileRuleSnapshot([...active, stop(w)]));
    const quick = [];
    for (const w of words) {
      const own = compileRuleSnapshot([stop(w)]);
      quick.push(
        await shadowStep(start, reports, catalog, baseline, shadowOf(w), (raw) =>
          baseline.mayDiffer(raw, own),
        ),
      );
    }
    const readings = spy.mock.calls.length;
    spy.mockRestore();
    const plain = new HeuristicExtractor(1, compileRuleSnapshot(active));
    const full = [];
    for (const w of words) full.push(await shadowStep(start, reports, catalog, plain, shadowOf(w)));
    expect(quick).toEqual(full);
    expect(full.some((m) => m.hits > 0)).toBe(true);
    expect(full.every((m) => m.evaluated === reports.length)).toBe(true);
    // 64 the old way: two for each of 8 rules and 4 reports.
    expect(readings).toBeLessThan(20);
  });
});
