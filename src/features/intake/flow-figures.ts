import type { QueueFlowDay } from "@/shared/contracts/store";

export const OUTCOMES = ["merged", "promoted", "setAside"] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** How much the queue took in and settled by itself, from its days. */
export interface FlowFigures {
  /** Whole days the averages rest on; today is still running and is left out. */
  days: number;
  inPerDay: number;
  /** Of those, the ones from a post that was read once more. */
  againPerDay: number;
  outPerDay: number;
  /** What became of the settled ones over every day given, today included. */
  settled: number;
  outcomes: { outcome: Outcome; count: number; percent: number }[];
}

const mean = (total: number, days: number) => (days ? Math.round(total / days) : 0);

/** Pure. `flow` is oldest first and ends with today. */
export function flowFigures(flow: readonly QueueFlowDay[], perDayOver = 7): FlowFigures {
  const whole = flow.slice(0, -1).slice(-perDayOver);
  const sum = (rows: readonly QueueFlowDay[], of: (d: QueueFlowDay) => number) =>
    rows.reduce((n, d) => n + of(d), 0);
  const out = (d: QueueFlowDay) => d.merged + d.promoted + d.setAside;
  const settled = sum(flow, out);
  return {
    days: whole.length,
    inPerDay: mean(
      sum(whole, (d) => d.entered),
      whole.length,
    ),
    againPerDay: mean(
      sum(whole, (d) => d.readAgain),
      whole.length,
    ),
    outPerDay: mean(sum(whole, out), whole.length),
    settled,
    outcomes: OUTCOMES.map((outcome) => {
      const count = sum(flow, (d) => d[outcome]);
      return { outcome, count, percent: settled ? Math.round((100 * count) / settled) : 0 };
    }),
  };
}
