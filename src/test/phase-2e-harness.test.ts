import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

it("runs the disposable integration guard regressions without an engine or database", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--test",
      "--test-reporter=tap",
      "scripts/phase-2e/guards.test.mjs",
      "scripts/phase-2e/local-smoke.test.mjs",
    ],
    {
      env: { SystemRoot: process.env["SystemRoot"] },
      encoding: "utf8",
      timeout: 15_000,
      maxBuffer: 128 * 1024,
    },
  );
  expect(result.error).toBeUndefined();
  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(result.stdout).toMatch(/# pass [1-9]\d*/);
}, 20_000);
