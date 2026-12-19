import { PASS_PATH_RULES } from "@/entities/drone/verifier-paths";
import type { KnownLeakKinds } from "./verifier-baseline";
import data from "./verifier-known-leaks.json";

/**
 * The mutation kinds with a known leak per pass rule, from the known-answer baseline
 * (`npm run verifier:baseline` writes the file). The path brake reads them at runtime, where
 * `src/test` is out of reach: a kind listed here is measured and shown and does not count towards
 * a hold. Anything the file does not list counts, so a missing or misspelt entry makes the brake
 * stricter, never more lenient.
 */
export const KNOWN_LEAK_KINDS: KnownLeakKinds = Object.fromEntries(
  PASS_PATH_RULES.map((r) => [
    r,
    [...((data.kinds as Partial<Record<string, string[]>>)[r] ?? [])],
  ]),
) as KnownLeakKinds;
