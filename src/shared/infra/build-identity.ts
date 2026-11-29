/**
 * Registered build identity for forward provenance capture.
 *
 * This module is pure and safe to import from client code: it NEVER reads a Node global. The caller
 * must pass the environment it is authorised to read. A value read from the environment is
 * REGISTERED, not verified: independent verification of the build/deployment record is out of
 * scope in this phase. No secret is read here.
 */
import type { BuildIdentityProvenance } from "@/entities/dispatch/types";

const SHA = /^[0-9a-f]{7,40}$/;
const BUILD_ID = /^[A-Za-z0-9._:-]{1,128}$/;

function clean(value: string | undefined, pattern: RegExp): string | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim();
  // The Dockerfile default is the literal "unknown": it means no identity was supplied.
  if (v.toLowerCase() === "unknown") return undefined;
  return pattern.test(v) ? v : undefined;
}

/** Pure: pass `process.env` only from a server module, or `{}` from a client/browser path. */
export function registeredBuildIdentity(
  env: Record<string, string | undefined>,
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

export const UNAVAILABLE_BUILD_IDENTITY: BuildIdentityProvenance = {
  source: "unavailable",
  evidence: "unverified",
};
