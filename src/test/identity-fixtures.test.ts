import { describe, expect, it } from "vitest";
import { designationRelation, type DesignationRelation } from "@/entities/drone/designation";
import { mergeGate, type MergeSupport } from "@/entities/drone/merge-gate";
import type { Drone } from "@/entities/drone/types";

/**
 * The tricky identity pairs every gate change must still get right (docs/self-healing-identity-
 * plan.md, section 10). Plain data and pure code: CI runs it with every other test, needing no
 * database, secret or model. A pair added here after a live mistake keeps that mistake from
 * coming back; the LOCUST pair is the first merge the loop got wrong.
 *
 * `merge` is the gate's answer on the catalogue alone and with two independent sources stating
 * the names equivalent: a pair that must never merge stays blocked under both.
 */

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "RU",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

const stated: MergeSupport = { reports: 4, equivalenceSources: 2, rivalSources: 0, quotes: [] };

interface Fixture {
  a: string;
  b: string;
  designation: DesignationRelation;
  /** never: blocked even when two sources equate the names; onStatement: merges only then. */
  merge: "never" | "onStatement";
}

const FIXTURES: Fixture[] = [
  // Numbered siblings: blocked on the names, lifted only by two sources equating them (step 4).
  { a: "Shahed-136", b: "Shahed-238", designation: "different_model", merge: "onStatement" },
  { a: "Geran-2", b: "Geran-3", designation: "different_model", merge: "onStatement" },
  { a: "Orlan-10", b: "Orlan-30", designation: "different_model", merge: "onStatement" },
  { a: "Lancet-3", b: "Lancet-3M", designation: "different_modification", merge: "onStatement" },
  { a: "X-3", b: "X-3M", designation: "different_modification", merge: "onStatement" },
  // A bare base and a numbered model of it: never one system, whatever the reports say.
  { a: "Lancet", b: "Lancet-3", designation: "base_and_model", merge: "never" },
  {
    a: "LOCUST X3",
    b: "LOCUST® Laser Weapon System",
    designation: "base_and_model",
    merge: "never",
  },
  { a: "Geran-2", b: "Герань-2", designation: "same", merge: "onStatement" },
  { a: "Lancet", b: "Ланцет", designation: "same", merge: "onStatement" },
  { a: "Shahed-136", b: "Шахед-136", designation: "same", merge: "onStatement" },
  { a: "Geran-2", b: "Shahed-136", designation: "unrelated", merge: "onStatement" },
];

describe("identity fixtures", () => {
  for (const f of FIXTURES)
    it(`${f.a} / ${f.b}: ${f.designation}, merge ${f.merge}`, () => {
      expect(designationRelation(f.a, f.b)).toBe(f.designation);
      const [a, b] = [drone("a", f.a), drone("b", f.b)];
      const alone = mergeGate(a, b, { stored: [a, b] });
      const withStatement = mergeGate(a, b, { stored: [a, b], support: stated });
      // The same name in another spelling (same origin) is the one thing the catalogue settles
      // alone; a pair of different names, numbered siblings or a base and its model never merges
      // on the names alone.
      expect(alone.pass).toBe(f.designation === "same");
      expect(withStatement.pass).toBe(f.merge === "onStatement");
    });
});
