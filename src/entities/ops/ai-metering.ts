export type FactorSource = "configured" | "default" | "free";
export interface ModelFactors {
  input: number;
  output: number;
  inputSource: FactorSource;
  outputSource: FactorSource;
}

export function modelFactors(entry: unknown, free: boolean): ModelFactors {
  if (free) return { input: 0, output: 0, inputSource: "free", outputSource: "free" };
  const pair =
    typeof entry === "object" && entry !== null
      ? (entry as { input?: unknown; output?: unknown })
      : { input: entry, output: entry };
  const valid = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
  return {
    input: valid(pair.input) ? pair.input : 1,
    output: valid(pair.output) ? pair.output : 1,
    inputSource: valid(pair.input) ? "configured" : "default",
    outputSource: valid(pair.output) ? "configured" : "default",
  };
}

export const ATTEMPT_BANDS = ["≤1k", "1k–5k", "5k–15k", ">15k"] as const;
export type AttemptBand = (typeof ATTEMPT_BANDS)[number];
export function attemptBand(chars: number): AttemptBand {
  return ATTEMPT_BANDS[chars <= 4000 ? 0 : chars <= 20000 ? 1 : chars <= 60000 ? 2 : 3];
}

/** Minutes from Monday 00:00 UTC. An unspecified calendar uses the ISO week. */
export function resetMinute(value: string | undefined): number {
  const match = /^(MON|TUE|WED|THU|FRI|SAT|SUN)@([01]\d|2[0-3]):([0-5]\d)$/.exec(
    value?.trim().toUpperCase() ?? "",
  );
  if (!match) return 0;
  return (
    ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].indexOf(match[1]!) * 1440 +
    Number(match[2]) * 60 +
    Number(match[3])
  );
}

export interface ReaderSpend {
  account: string;
  purpose: string;
  sent: number;
  unknown: number;
  weightedInput: number | null;
  weightedOutput: number | null;
}

/** Reader totals span all model, band and retry rows in the selected window. */
export function readerSpend(
  rows: readonly (ReaderSpend & { callerFunded: boolean })[],
): ReaderSpend[] {
  const sums = new Map<string, ReaderSpend>();
  for (const {
    account,
    purpose,
    callerFunded,
    sent,
    unknown,
    weightedInput,
    weightedOutput,
  } of rows) {
    if (callerFunded || !["entailment", "challenge", "jury"].includes(purpose)) continue;
    const key = account + "|" + purpose;
    const current = sums.get(key) ?? {
      account,
      purpose,
      sent: 0,
      unknown: 0,
      weightedInput: null,
      weightedOutput: null,
    };
    current.sent += sent;
    current.unknown += unknown;
    if (weightedInput !== null)
      current.weightedInput = (current.weightedInput ?? 0) + weightedInput;
    if (weightedOutput !== null)
      current.weightedOutput = (current.weightedOutput ?? 0) + weightedOutput;
    sums.set(key, current);
  }
  return [...sums.values()];
}
