/**
 * Registered build identity for forward provenance capture.
 *
 * A value read from the environment is REGISTERED, not verified: verification requires an
 * independent check of the build/deployment record, which is deliberately out of scope in Phase 1.
 * No secret is read here, and the module is server-only by convention (it is imported only by the
 * ingest path, never by a client component).
 */
import type { BuildIdentityProvenance } from "@/entities/dispatch/types";

const SHA = /^[0-9a-f]{7,40}$/;
const BUILD_ID = /^[A-Za-z0-9._:-]{1,128}$/;

function clean(value: string | undefined, pattern: RegExp): string | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim();
  return pattern.test(v) ? v : undefined;
}

/** Pure so tests can pass a controlled environment; defaults to the server process environment. */
export function registeredBuildIdentity(
  env: Record<string, string | undefined> = process.env,
): BuildIdentityProvenance {
  const buildSha = clean(env["D5_BUILD_GIT_SHA"], SHA);
  const buildLabel = clean(env["D5_BUILD_ID"], BUILD_ID);
  if (buildSha !== undefined || buildLabel !== undefined) {
    return {
      ...(buildSha !== undefined ? { gitSha: buildSha } : {}),
      ...(buildLabel !== undefined ? { buildId: buildLabel } : {}),
      source: "build_env",
      evidence: "unverified",
    };
  }
  const runtimeSha = clean(env["BUILD_GIT_SHA"], SHA);
  const runtimeLabel = clean(env["BUILD_ID"], BUILD_ID);
  if (runtimeSha !== undefined || runtimeLabel !== undefined) {
    return {
      ...(runtimeSha !== undefined ? { gitSha: runtimeSha } : {}),
      ...(runtimeLabel !== undefined ? { buildId: runtimeLabel } : {}),
      source: "runtime_env",
      evidence: "unverified",
    };
  }
  return { source: "unavailable", evidence: "unverified" };
}
