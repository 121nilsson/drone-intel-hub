import { afterEach, describe, expect, it } from "vitest";
import type { AiUsageRow } from "@/shared/contracts/ai-usage-repo";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import type { Drone } from "@/entities/drone/types";
import { aiPrices } from "@/shared/infra/config.server";
import { buildCostReport } from "@/shared/infra/autonomy/cost-report.server";

const NOW = new Date("2026-12-11T12:00:00Z");

const row = (o: Partial<AiUsageRow>): AiUsageRow => ({
  day: "2026-12-11",
  purpose: "entailment",
  provider: "groq",
  model: "m-a",
  calls: 10,
  unmetered: 0,
  input: 60_000,
  output: 40_000,
  ...o,
});

const event = (o: Partial<AutonomyEvent>): AutonomyEvent => ({
  id: "e",
  at: "2026-12-11T08:00:00Z",
  action: "entailment_vote_applied",
  actor: "x",
  actorKind: "ai",
  targetCollection: "drones",
  targetId: "d/1",
  reversible: true,
  ...o,
});

const build = (
  usage: AiUsageRow[],
  events: AutonomyEvent[] = [],
  prices = {},
  drones: Drone[] = [],
) => buildCostReport({ now: NOW, usage, prices, inputs: { events, drones }, today: null });

afterEach(() => {
  delete process.env["AI_PRICES"];
});

describe("cost report", () => {
  it("computes cost only for models that have a price", () => {
    const rep = build(
      [row({ purpose: "briefing", model: "priced" }), row({ purpose: "translate", model: "bare" })],
      [],
      { priced: { input: 1, output: 2 } },
    );
    const rows = rep.windows[1];
    const briefing = rows.find((r) => r.purpose === "briefing")!;
    const translate = rows.find((r) => r.purpose === "translate")!;
    expect(briefing.costUsd).toBeCloseTo((60_000 * 1 + 40_000 * 2) / 1e6);
    expect(translate.costUsd).toBeNull();
    expect(translate.unpriced).toEqual(["bare"]);
    expect(rep.pricesSet).toBe(1);
  });

  it("reads the price table from AI_PRICES and drops malformed entries", () => {
    process.env["AI_PRICES"] = JSON.stringify({
      ok: { input: 0.5, output: 1.5 },
      bad: { input: "x", output: 1 },
      neg: { input: -1, output: 1 },
    });
    expect(aiPrices()).toEqual({ ok: { input: 0.5, output: 1.5 } });
    process.env["AI_PRICES"] = "not json";
    expect(aiPrices()).toEqual({});
  });

  it("gives a purpose with no countable product no outcome and no yield", () => {
    const rep = build([row({ purpose: "translate" }), row({ purpose: "briefing" })]);
    for (const r of rep.windows[1]) {
      expect(r.outcome).toBeNull();
      expect(r.per1kTokens).toBeNull();
    }
  });

  it("divides a purpose's own outcome by its tokens and sorts by that yield", () => {
    const rep = build(
      [row({ purpose: "entailment" }), row({ purpose: "spec_key", input: 1000, output: 1000 })],
      [
        event({ action: "entailment_vote_applied" }),
        event({ action: "entailment_vote_applied", reversedBy: "w" }),
        event({ action: "spec_key_mapped" }),
        event({ action: "spec_key_mapped" }),
      ],
    );
    const [first, second] = rep.windows[1];
    // spec_key: 2 per 2k tokens = 1.0; entailment: 1 kept vote per 100k tokens = 0.01.
    expect(first!.purpose).toBe("spec_key");
    expect(first!.per1kTokens).toBeCloseTo(1);
    expect(second!.outcome).toEqual({ label: "votes applied, not reversed", count: 1 });
    expect(second!.per1kTokens).toBeCloseTo(0.01);
  });

  it("keeps tokens of unmetered calls out of the totals and says how many there were", () => {
    const rep = build([row({ calls: 5, unmetered: 2, input: 300, output: 100 })]);
    const r = rep.windows[1][0]!;
    expect(r.calls).toBe(5);
    expect(r.unmetered).toBe(2);
    expect(r.input + r.output).toBe(400);
  });

  it("counts only the days inside each window and events inside it", () => {
    const rep = build(
      [
        row({ day: "2026-12-11", calls: 1 }),
        row({ day: "2026-12-06", calls: 4 }),
        row({ day: "2026-11-01", calls: 9 }),
      ],
      [event({ at: "2026-12-11T01:00:00Z" }), event({ at: "2026-12-07T01:00:00Z" })],
    );
    expect(rep.windows[1][0]!.calls).toBe(1);
    expect(rep.windows[1][0]!.outcome!.count).toBe(1);
    expect(rep.windows[7][0]!.calls).toBe(5);
    expect(rep.windows[7][0]!.outcome!.count).toBe(2);
    expect(rep.windows[30][0]!.calls).toBe(5);
  });

  it("credits a verified AI claim to the tier that read it and ignores heuristic claims", () => {
    const claim = (o: object) => ({
      value: 1,
      source: "s",
      date: "2026-12-01",
      verification: { state: "verified", at: "2026-12-11T05:00:00Z" },
      ...o,
    });
    const drone = {
      id: "d",
      specs: [
        {
          claims: [
            claim({ extractionEngine: "ai", model: "a" }),
            claim({ extractionEngine: "ai", model: "b", models: ["a", "b"] }),
            claim({ extractionEngine: "heuristic" }),
          ],
        },
      ],
    } as unknown as Drone;
    const rep = build(
      [row({ purpose: "extraction_tier1" }), row({ purpose: "extraction_tier2" })],
      [],
      {},
      [drone],
    );
    const by = Object.fromEntries(rep.windows[1].map((r) => [r.purpose, r.outcome?.count]));
    expect(by).toEqual({ extraction_tier1: 1, extraction_tier2: 1 });
  });
});
