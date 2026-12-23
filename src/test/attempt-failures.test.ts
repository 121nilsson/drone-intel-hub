import { expect, it } from "vitest";
import { failureCounts } from "@/features/autonomy/performance/failures";
import type { TrafficRow } from "@/shared/contracts/ai-performance";

const model = (name: string, over: Partial<TrafficRow>): TrafficRow => ({
  provider: "p",
  model: name,
  day: null,
  purpose: null,
  sent: 100,
  successes: 0,
  timeouts: 0,
  transport: 0,
  http: 0,
  unusable: 0,
  incomplete: 0,
  input: 0,
  output: 0,
  weightedInput: 0,
  weightedOutput: 0,
  p50: null,
  p95: null,
  ...over,
});

it("counts why attempts failed, most common first, and names the model with most of them", () => {
  const counts = failureCounts([
    model("a", { timeouts: 5, http: 1 }),
    model("b", { timeouts: 2, http: 20 }),
  ]);
  expect(counts).toEqual([
    { failure: "http", n: 21, most: { name: "p / b", n: 20 } },
    { failure: "timeouts", n: 7, most: { name: "p / a", n: 5 } },
  ]);
});
