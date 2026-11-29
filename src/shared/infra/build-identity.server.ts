/**
 * Server-only bridge to the pure build-identity parser. Import this ONLY from server modules; the
 * browser must call `registeredBuildIdentity({})` (or omit the build entirely) instead.
 */
import { registeredBuildIdentity } from "./build-identity";
import type { BuildIdentityProvenance } from "@/entities/dispatch/types";

export function serverBuildIdentity(): BuildIdentityProvenance {
  return registeredBuildIdentity(process.env);
}
