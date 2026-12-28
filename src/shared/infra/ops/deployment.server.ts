import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Deployment } from "@/shared/contracts/deployment";
import { registeredBuildIdentity } from "../build-identity";

type Env = Record<string, string | undefined>;

/** Set by the Dockerfile only: a folder in the image, on no volume, so each container has its own. */
const folder = (env: Env) => env["DEPLOYMENT_DIR"] || undefined;

function read(dir: string, name: string): string {
  try {
    return readFileSync(join(dir, name), "utf8").trim();
  } catch {
    return "";
  }
}

/**
 * Notes when this container first started. A restart finds the note and leaves it, while a deploy
 * makes a new container without one, so the time is the deploy's and not the last restart's.
 */
export function recordDeployment(env: Env = process.env, now = new Date()): void {
  const dir = folder(env);
  if (!dir) return;
  try {
    writeFileSync(join(dir, "deployed-at"), now.toISOString(), { flag: "wx" });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST")
      console.error("[deployment] the time of this deploy could not be noted", e);
  }
}

export function readDeployment(env: Env = process.env): Deployment {
  const dir = folder(env);
  const named = registeredBuildIdentity(env);
  // What the image was built with outranks BUILD_GIT_SHA, which stays in .env from deploy to deploy.
  const commit =
    (named.source === "build_env" && named.gitSha) ||
    (dir && read(dir, "commit")) ||
    named.gitSha ||
    "";
  const at = dir ? read(dir, "deployed-at") : "";
  return {
    commit: /^[0-9a-f]{7,40}$/.test(commit) ? commit : null,
    deployedAt: Number.isNaN(Date.parse(at)) ? null : at,
  };
}
