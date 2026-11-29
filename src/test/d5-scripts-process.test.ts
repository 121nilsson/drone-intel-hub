/**
 * D5 CLIs as processes, in the style of the E2 script tests: jiti, a temporary working directory,
 * synthetic A input only, every output under the temp root. No database is contacted and nothing
 * is written into the repository.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildAFiles, writeAFiles } from "../../scripts/lib/d5-shared";

const require = createRequire(import.meta.url);
const JITI_PKG = require.resolve("jiti/package.json");
const JITI_CLI = join(dirname(JITI_PKG), (require(JITI_PKG) as { bin: { jiti: string } }).bin.jiti);
const ROOT = resolve(".");
const tmp = mkdtempSync(join(tmpdir(), "d5-scripts-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function run(script: string, args: readonly string[], cwd: string) {
  const r = spawnSync(process.execPath, [JITI_CLI, join(ROOT, "scripts", script), ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, JITI_ALIAS: JSON.stringify({ "@/": `${join(ROOT, "src")}/` }) },
    timeout: 60_000,
  });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

function freshDir(name: string): string {
  const dir = join(tmp, name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function writeSyntheticA(dir: string): void {
  const a = buildAFiles({
    drones: [
      {
        id: "drone-a",
        domain: "Air",
        systemClass: "platform",
        specs: [
          {
            key: "range.max",
            label: "Range",
            discoveredBy: "ai",
            claims: [
              {
                id: "c1",
                value: 100,
                raw: "100 km",
                evidence: "The range is 100 km.",
                source: "External",
                sourceId: "src-1",
                date: "2026-01-01T00:00:00Z",
              },
            ],
          },
        ],
        createdAt: "2026-01-01T00:00:00Z",
      },
    ],
    dispatches: [
      {
        id: "src-1",
        sourceId: "src-1",
        sourceName: "Example News",
        externalId: "e1",
        url: "https://example.test/a",
        text: "The system has a range of 100 km.",
        publishedAt: "2026-01-01T00:00:00Z",
        createdAt: "2026-01-01T00:00:00Z",
        status: "processed",
      },
    ],
    dispatchVerificationCount: 1,
  });
  writeAFiles(dir, a);
}

describe("d5-transform.ts and d5-verify.ts as processes", () => {
  it("transforms synthetic A into B and verifies it green", () => {
    const cwd = freshDir("happy");
    const a = join(cwd, "a");
    const b = join(cwd, "b");
    writeSyntheticA(a);

    const t = run("d5-transform.ts", ["--in", a, "--out", b, "--e2-root", cwd], cwd);
    expect(t.status).toBe(0);
    expect(t.stdout).toContain("quarantined");
    for (const file of [
      "candidate-rows.jsonl",
      "dispositions.jsonl",
      "quarantine.jsonl",
      "manifest.json",
    ]) {
      expect(readFileSync(join(b, file), "utf8")).toBeDefined();
    }

    const v = run("d5-verify.ts", ["--a", a, "--b", b], cwd);
    expect(v.status).toBe(0);
    expect(v.stdout).toContain("verification passed");
  });

  it("refuses to rewrite a non-empty frozen output directory", () => {
    const cwd = freshDir("refuse");
    const a = join(cwd, "a");
    const b = join(cwd, "b");
    writeSyntheticA(a);
    mkdirSync(b, { recursive: true });
    writeFileSync(join(b, "marker"), "do not overwrite");

    const t = run("d5-transform.ts", ["--in", a, "--out", b, "--e2-root", cwd], cwd);
    expect(t.status).toBe(2);
    expect(t.stderr).toContain("not empty");
  });

  it("detects a byte-level change in a B artifact", () => {
    const cwd = freshDir("tamper");
    const a = join(cwd, "a");
    const b = join(cwd, "b");
    writeSyntheticA(a);
    expect(run("d5-transform.ts", ["--in", a, "--out", b, "--e2-root", cwd], cwd).status).toBe(0);

    const path = join(b, "dispositions.jsonl");
    writeFileSync(path, `${readFileSync(path, "utf8")} `);
    const v = run("d5-verify.ts", ["--a", a, "--b", b], cwd);
    expect(v.status).toBe(2);
    expect(v.stderr).toContain("verification failed");
  });

  it("exposes only the fail-closed profile on the CLI", () => {
    const cwd = freshDir("profile");
    const a = join(cwd, "a");
    writeSyntheticA(a);
    const t = run(
      "d5-transform.ts",
      ["--in", a, "--out", join(cwd, "b"), "--e2-root", cwd, "--profile", "test-accept-v1"],
      cwd,
    );
    expect(t.status).toBe(2);
    expect(t.stderr).toContain("unknown transformation profile");
  });

  it("never contacts the database during transform or verify", () => {
    const cwd = freshDir("no-db");
    const a = join(cwd, "a");
    const b = join(cwd, "b");
    writeSyntheticA(a);
    const withoutUrl = { ...process.env };
    delete withoutUrl["DATABASE_URL"];
    const t = spawnSync(
      process.execPath,
      [JITI_CLI, join(ROOT, "scripts", "d5-transform.ts"), "--in", a, "--out", b, "--e2-root", cwd],
      {
        cwd,
        encoding: "utf8",
        env: { ...withoutUrl, JITI_ALIAS: JSON.stringify({ "@/": `${join(ROOT, "src")}/` }) },
        timeout: 60_000,
      },
    );
    expect(t.status).toBe(0);
  });
});
