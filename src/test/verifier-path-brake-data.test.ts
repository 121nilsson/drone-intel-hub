import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AUTONOMY_EVENT_KINDS,
  HEARTBEAT_EVENT_KINDS,
  WITHDRAWAL_OF,
} from "@/shared/contracts/verification";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import { AUTONOMY_SWITCHES } from "@/shared/infra/autonomy/switches.server";
import { EVENT_CATEGORY, EVENT_LABELS } from "@/features/autonomy/event-labels";
import { recordKinds, recordTitle } from "@/entities/ops/notable";
import { knownLeakKinds, type BaselineEntry } from "@/shared/infra/evaluation/verifier-baseline";
import { KNOWN_LEAK_KINDS } from "@/shared/infra/evaluation/verifier-known-leaks";
import { aimedKinds } from "@/shared/infra/evaluation/verifier-path-measure";
import { PASS_PATH_RULES } from "@/entities/drone/verifier-paths";
import baseline from "./fixtures/verifier-known-answers.baseline.json";

const SRC = path.resolve(import.meta.dirname, "..");
function* files(dir: string): Generator<string> {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* files(p);
    else if (/\.tsx?$/.test(e.name)) yield p;
  }
}
const rel = (p: string) => path.relative(SRC, p).split(path.sep).join("/");
const sources = [...files(SRC)]
  .filter((p) => !rel(p).startsWith("test/"))
  .map((p) => ({ file: rel(p), text: fs.readFileSync(p, "utf8") }));

const NEW_KINDS = [
  "verifier_path_measured",
  "verifier_path_held",
  "verifier_path_released",
  "verifier_paths_run",
] as const;

describe("the known-leak file the path brake reads", () => {
  it("agrees with the known-answer baseline, so a kind cannot count or stop counting unnoticed", () => {
    expect(KNOWN_LEAK_KINDS).toEqual(knownLeakKinds(baseline.cases as BaselineEntry[]));
  });

  it("names only kinds the mutations have, for every pass path", () => {
    for (const rule of PASS_PATH_RULES)
      for (const kind of KNOWN_LEAK_KINDS[rule]) expect(aimedKinds(rule)).toContain(kind);
  });
});

describe("the ledger kinds of the loop", () => {
  it("are in the contract, with the release withdrawing the hold, and only the run being a heartbeat", () => {
    for (const k of NEW_KINDS) expect(AUTONOMY_EVENT_KINDS).toContain(k);
    expect(WITHDRAWAL_OF["verifier_path_released"]).toBe("verifier_path_held");
    expect(HEARTBEAT_EVENT_KINDS).toContain("verifier_paths_run");
    // The one look per version, the hold and the release are the record: never pruned.
    for (const k of ["verifier_path_measured", "verifier_path_held", "verifier_path_released"])
      expect(HEARTBEAT_EVENT_KINDS).not.toContain(k);
  });

  it("are written by code in this change and labelled for the Ledger page", () => {
    const writer = sources.find(
      (s) => s.file === "shared/infra/evaluation/verifier-path-brake.server.ts",
    )!;
    for (const k of NEW_KINDS) {
      expect(writer.text, k).toContain(`action: "${k}"`);
      expect(EVENT_LABELS[k], k).toBeTruthy();
      expect(EVENT_CATEGORY[k], k).toBeTruthy();
    }
  });

  it("tells the hold and its release in the notification feed, with the hold first in its words", () => {
    const kinds = recordKinds(WITHDRAWAL_OF);
    expect(kinds).toContain("verifier_path_held");
    expect(kinds).toContain("verifier_path_released");
    expect(kinds).not.toContain("verifier_path_measured");
    expect(recordTitle("verifier_path_held")).toBe("Verifier pass path held");
    expect(recordTitle("verifier_path_released")).toBe("Verifier pass path released");
  });
});

describe("the scheduled loop", () => {
  const task = SCHEDULED_TASKS.find((t) => t.name === "verification:paths");

  it("names a defined switch, runs nightly at a minute no other job uses, and spends no tokens", () => {
    expect(task).toBeDefined();
    expect(task!.switch).toBe("verifier_path_brake");
    expect(AUTONOMY_SWITCHES.verifier_path_brake.env).toBe("VERIFIER_PATH_BRAKE");
    expect(task!.cron).toMatch(/^\d+ \d+ \* \* \*$/);
    const taken = SCHEDULED_TASKS.filter((t) => t !== task).map((t) => t.cron);
    expect(taken).not.toContain(task!.cron);
    const minute = task!.cron.split(" ")[0];
    expect(SCHEDULED_TASKS.filter((t) => t !== task && t.cron.split(" ")[0] === minute)).toEqual(
      [],
    );
    expect(task!.does).toMatch(/No AI call\./);
  });

  it("has a nitro task file, and the switch text says exactly what off does", () => {
    expect(fs.existsSync(path.resolve(SRC, "../tasks/verification/paths.ts"))).toBe(true);
    const d = AUTONOMY_SWITCHES.verifier_path_brake.description;
    expect(d).toMatch(/nothing is measured, held or released/i);
    expect(d).toMatch(/every marker comes off/i);
  });
});

describe("the loop stays out of the audit", () => {
  const LOOP = sources.filter((s) =>
    /^shared\/infra\/evaluation\/verifier-path-(brake|cost|measure)|^shared\/infra\/evaluation\/verifier-known-leaks/.test(
      s.file,
    ),
  );

  it("finds the loop's modules, so the checks below are not vacuous", () => {
    expect(LOOP.map((s) => s.file).sort()).toEqual([
      "shared/infra/evaluation/verifier-known-leaks.ts",
      "shared/infra/evaluation/verifier-path-brake.server.ts",
      "shared/infra/evaluation/verifier-path-brake.ts",
      "shared/infra/evaluation/verifier-path-cost.ts",
      "shared/infra/evaluation/verifier-path-measure.ts",
    ]);
  });

  it("imports neither the audit repo, the seed set, the holdout nor the report that reads the audit", () => {
    // Comments say what the loop does not read; what is checked is the code.
    const code = (text: string) =>
      text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const s of LOOP) {
      expect(code(s.text), s.file).not.toMatch(
        /serverServices\(\)\.(audit|seedAudit)\b|\.seedAudit\b|AuditRepo\b|audit-repo|verification_audit|verifier-paths-status|audit-report|audit-analysis|audit\.server|audit-freeze|seed-agreement/,
      );
    }
  });

  it("is imported by nothing that reads the audit, except the display-only report", () => {
    const importers = sources
      .filter((s) => /verifier-paths-status/.test(s.text))
      .map((s) => s.file)
      .sort();
    expect(importers).toEqual(["shared/infra/verification/verifier-paths.functions.ts"]);
    const report = sources.find(
      (s) => s.file === "shared/infra/verification/verifier-paths-status.server.ts",
    )!;
    expect(report.text).toMatch(/\.audit\.statusRows\(/);
  });
});
