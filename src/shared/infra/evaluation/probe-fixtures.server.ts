import fs from "node:fs";
import path from "node:path";
import type { EvalFixture } from "./evaluation-types";
import { DISTRACTOR_NAMES, mutateFixtures, type ProbeVariant } from "./probe-mutations";

/** The posts of the git corpus the known-answer probes read (probes.server.ts), and their variants. */

export interface ProbeFixture extends ProbeVariant {
  kind: "positive" | "negative" | "mutation" | "seed" | "external";
}

const CORPUS_FILES = [
  { file: "src/test/fixtures/eval-corpus.json", kind: "positive" as const },
  // Real posts that name several systems, each figure answered with its own system: written by
  // two agents apart and kept where both agreed (scripts/probe-answers-merge.ts).
  { file: "src/test/fixtures/eval-multi.json", kind: "positive" as const },
  { file: "src/test/fixtures/eval-mismatches.json", kind: "negative" as const },
];

/**
 * The git corpus and the deterministic variants of its positive posts (probe-mutations.ts). A
 * missing or unreadable file contributes nothing.
 */
export function loadProbeFixtures(root = process.cwd()): ProbeFixture[] {
  const read: ProbeFixture[] = CORPUS_FILES.flatMap(({ file, kind }) => {
    const full = path.resolve(root, file);
    if (!fs.existsSync(full)) return [];
    try {
      const arr = JSON.parse(fs.readFileSync(full, "utf8")) as EvalFixture[];
      return arr.filter((fx) => fx.text?.trim()).map((fx) => ({ ...fx, kind }));
    } catch (e) {
      console.error(`[evaluation:probes] could not read ${file}`, e);
      return [];
    }
  });
  const variants = mutateFixtures(
    read.filter((f) => f.kind === "positive"),
    DISTRACTOR_NAMES,
  ).map((v) => ({
    ...v,
    kind: "mutation" as const,
  }));
  return [...read, ...variants].filter(
    (fx) =>
      fx.expect.length || fx.forbid?.length || fx.expectNames?.length || fx.forbidOnTarget?.length,
  );
}
