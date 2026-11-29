/**
 * Read-only migration preflight. Never creates tables or runs migration SQL.
 *
 * With DATABASE_URL unset it reports the pending file list without contacting any database. With a
 * URL it reads only pg_catalog/to_regclass and schema_migrations. Exit 1 means pending migrations
 * exist and a deployment must stop for a separate decision.
 */
import { readdirSync } from "node:fs";
import postgres from "postgres";

// Same rule as migrate.server.ts listMigrations(): *.sql, localeCompare, name order.
const files = readdirSync("migrations")
  .filter((f) => f.endsWith(".sql"))
  .sort((a, b) => a.localeCompare(b));

const url = process.env["DATABASE_URL"];
if (!url) {
  console.log(
    JSON.stringify(
      {
        configured: false,
        schemaMigrationsTable: false,
        applied: [],
        pending: files,
        note: "No DATABASE_URL: no database was contacted; pending list is file-based only.",
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

const sql = postgres(url, { max: 1, prepare: false });
try {
  const [registered] = await sql`select to_regclass('schema_migrations') as name`;
  const tableExists = registered?.name !== null && registered?.name !== undefined;
  const applied = tableExists
    ? (await sql`select name from schema_migrations order by name`).map((r) => r["name"])
    : [];
  const appliedSet = new Set(applied);
  const pending = files.filter((f) => !appliedSet.has(f));
  console.log(
    JSON.stringify(
      { configured: true, schemaMigrationsTable: tableExists, applied, pending },
      null,
      2,
    ),
  );
  if (pending.length > 0) process.exitCode = 1;
} finally {
  await sql.end();
}
