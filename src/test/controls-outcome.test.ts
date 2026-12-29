import { expect, it } from "vitest";
import type { VerifierControlRun } from "@/shared/contracts/verification";
import { controlsOutcome } from "@/shared/infra/task-runs.server";

const run: VerifierControlRun = {
  ran: true,
  reason: "asked every control due; asked 20, 0 had no reader answer",
  asked: 20,
  supported: 10,
  unsupported: 10,
  uncertain: 0,
  falseSupports: 0,
  falseObjections: 0,
  byKind: { altered: 0, true: 10, wrong_system: 10 },
  realErrors: { asked: 0, supported: 0 },
  knownAnswers: { asked: 0, contradicted: 0 },
  tokens: { input: 74749, output: 9391 },
};

it("does not call a right answer on a true control a false support", () => {
  // Ten true claims answered "supported" and ten wrong-system ones answered "not found" is a
  // clean run; the line once read "10 supported (false support)".
  const { status, summary } = controlsOutcome(run);
  expect(status).toBe("ok");
  expect(summary).toContain("0 altered, 10 true, 10 wrong system");
  expect(summary).toContain("0 false support(s), 0 false objection(s)");
  expect(summary).not.toContain("supported (false support)");
});

it("counts the wrong answers by kind", () => {
  const { summary } = controlsOutcome({ ...run, falseSupports: 2, falseObjections: 1 });
  expect(summary).toContain("2 false support(s), 1 false objection(s)");
});

it("is a skip when no reader answered, and ok when no control was due", () => {
  const none = { ...run, asked: 0 };
  const reason = "asked every control due; asked 0, 4 had no reader answer";
  expect(controlsOutcome({ ...none, reason })).toEqual({ status: "skipped", summary: reason });
  expect(controlsOutcome({ ...none, nothingDue: true, reason: "no claim to control" })).toEqual({
    status: "ok",
    summary: "no claim to control",
  });
});

it("counts a run that asked only known answers", () => {
  const { status, summary } = controlsOutcome({
    ...run,
    asked: 0,
    knownAnswers: { asked: 10, contradicted: 1 },
  });
  expect(status).toBe("ok");
  expect(summary).toContain("1 of 10 known answer(s) contradicted");
});
