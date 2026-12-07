/**
 * Dry run: what the nightly invariant check and the breaker would do, without writing.
 *
 * Reads the drones from PostgreSQL (DATABASE_URL) or from a JSON file, prints each violation with
 * its owner (the autonomous decision that would be withdrawn) or "report only", and, with a
 * database, each category's cap from the ledger and the decisions of the last day the breaker
 * would take back if the cap is 0. From a file there is no ledger, so the caps are not read.
 *
 *   npx tsx --env-file=.env.local scripts/report-invariants.ts
 *   npx tsx scripts/report-invariants.ts --file dump.json
 *
 * The file is a JSON array of drones, or of rows with the drone under `doc` or `data`.
 */
import { readFileSync } from "node:fs";
import { catalogInvariants, INVARIANT_NAMES } from "@/entities/drone/catalog-invariants";
import { catalogueView } from "@/entities/drone/identity-group";
import type { Drone } from "@/entities/drone/types";

async function main() {
  const at = process.argv.indexOf("--file");
  const fromFile = at >= 0;
  let drones: Drone[];
  if (fromFile) {
    const rows = JSON.parse(readFileSync(process.argv[at + 1]!, "utf8")) as Record<
      string,
      unknown
    >[];
    drones = rows.map((r) => (r["doc"] ?? r["data"] ?? r) as Drone);
  } else {
    // Imported here, not at the top: a *.server.ts module may only be loaded by a server entry.
    const { serverServices } = await import("@/shared/infra/server-services.server");
    const services = serverServices();
    if (!services.backend.capabilities.sql)
      throw new Error("DATABASE_URL not set (or pass --file dump.json)");
    const store = await services.backend.documents();
    drones = ((await store.load("drones")) ?? []).map((d) => d.doc as Drone);
  }

  const violations = catalogInvariants(drones, catalogueView(drones));
  const counts = Object.fromEntries(INVARIANT_NAMES.map((n) => [n, 0]));
  for (const v of violations) counts[v.invariant]!++;
  const owned = violations.filter((v) => v.owner);
  console.log(`entries: ${drones.length} stored`);
  console.log(
    `violations: ${violations.length} (${INVARIANT_NAMES.map((n) => `${n} ${counts[n]}`).join(", ")})`,
  );
  console.log(
    `would withdraw: ${new Set(owned.map((v) => JSON.stringify(v.owner))).size} decision(s); report only: ${violations.length - owned.length}\n`,
  );
  for (const v of violations) {
    const o = v.owner;
    console.log(
      `${v.invariant}: ${v.detail}\n    entries: ${v.targets.join(", ")}\n    ${
        o
          ? `WITHDRAW ${o.kind} on ${o.droneId}${o.claimId ? ` (${o.claimId})` : ""}`
          : "report only (no autonomous decision to blame)"
      }`,
    );
  }

  if (fromFile) {
    console.log("\ncategory caps: not read (a file has no ledger)");
    return;
  }
  const { readLoopCap } = await import("@/shared/infra/autonomy/loop-cap.server");
  const { BREAKER_CATEGORIES, BREAKER_WINDOW_MS } =
    await import("@/shared/infra/identity/invariants.server");
  const { serverServices } = await import("@/shared/infra/server-services.server");
  const now = new Date();
  console.log("\ncategory caps:");
  for (const c of BREAKER_CATEGORIES) {
    const cap = await readLoopCap(c.loop, [c.applied], c.max, now);
    const recent =
      cap.cap > 0
        ? []
        : (await serverServices().ledger.byActions([c.applied], 2000)).filter(
            (e) => !e.reversedBy && now.getTime() - Date.parse(e.at) <= BREAKER_WINDOW_MS,
          );
    console.log(
      `  ${c.name}: cap ${cap.cap} of ${c.max} (${cap.reason})${
        cap.cap === 0
          ? `; the breaker would withdraw up to ${recent.length} applied in the last day`
          : ""
      }`,
    );
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
