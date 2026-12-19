import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** Migration 047: the rule that decided a claim's verdict, frozen with the draw. */
const sql = readFileSync(
  resolve(__dirname, "../../migrations/047_audit_verifier_rule.sql"),
  "utf8",
);
const code = sql
  .split(/\r?\n/)
  .filter((l) => !l.trim().startsWith("--"))
  .join("\n")
  .toLowerCase();

describe("migration 047", () => {
  it("adds one nullable text column, so rows drawn before it keep a null", () => {
    expect(code.trim()).toBe(
      "alter table verification_audit add column if not exists verifier_rule text;",
    );
  });
});
