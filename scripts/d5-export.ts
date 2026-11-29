/**
 * D5 step A: export the immutable raw snapshot from the historical store.
 *
 *   npx tsx --env-file=.env.local scripts/d5-export.ts --out <A dir> --e2-root <allowed root>
 *
 * This is the only D5 command that reads the database. It opens one repeatable-read READ ONLY
 * transaction, queries the full dispatch population without the application's 3000-row cap, and
 * records a same-transaction verification count in the A manifest. It never writes to the store.
 */
// A frozen historical export needs its own transaction and direct SQL; there is no application port
// for a read-only repeatable-read snapshot with an independent dispatch count.
// eslint-disable-next-line @repo/no-raw-db-import
import postgres from "postgres";
import { readFlags } from "../src/entities/normalization/semantic-eval/cli-args";
import { buildAFiles, checkTableIdentity, refuseIfNotEmpty, writeAFiles } from "./lib/d5-shared";
import { checkE2OutputPath } from "./lib/e2-output-guard";

function refuse(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

const flags = readFlags(process.argv.slice(2), { "--out": "", "--e2-root": "" });
if (!flags.ok) refuse(flags.reason);
const outDir = flags.values["--out"];
const root = flags.values["--e2-root"];
if (outDir.length === 0) refuse("--out is required");
if (root.length === 0) refuse("--e2-root is required");
const guardError = checkE2OutputPath(root, outDir, "dir");
if (guardError !== undefined) refuse(guardError);
const notEmpty = refuseIfNotEmpty(outDir);
if (notEmpty !== undefined) refuse(notEmpty);
const url = process.env["DATABASE_URL"];
if (!url) refuse("DATABASE_URL is required for a read-only D5 export");

async function main(): Promise<void> {
  const sql = postgres(url!, { max: 1, prepare: false });
  try {
    const files = await sql.begin(async (conn) => {
      await conn.unsafe(`set transaction isolation level repeatable read read only`);
      const droneRows = await conn.unsafe<{ id: string; data: unknown }[]>(
        `select id, data from drones order by id`,
      );
      const dispatchRows = await conn.unsafe<{ id: string; data: unknown }[]>(
        `select id, data from dispatches order by id`,
      );
      const counted = await conn.unsafe<{ count: string }[]>(
        `select count(*)::text as count from dispatches`,
      );
      const verificationCount = Number(counted[0]?.count);
      if (!Number.isSafeInteger(verificationCount) || verificationCount < 0) {
        throw new Error("the same-transaction dispatch count is unavailable");
      }
      return buildAFiles({
        drones: checkTableIdentity(droneRows, "drones"),
        dispatches: checkTableIdentity(dispatchRows, "dispatches"),
        dispatchVerificationCount: verificationCount,
      });
    });
    writeAFiles(outDir, files);
    process.stdout.write(
      `A exported: ${files.manifest.claimOccurrenceCount} claim occurrences, ` +
        `${files.manifest.dispatchRowCount} dispatches, ` +
        `${files.manifest.specAttributeRowCount} spec attributes, written to ${outDir}\n`,
    );
  } finally {
    await sql.end();
  }
}

main().catch((e: unknown) => refuse(`refused: ${(e as Error).message}`));
