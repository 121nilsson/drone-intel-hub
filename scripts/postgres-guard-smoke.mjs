// Run from the repository with: node scripts/postgres-guard-smoke.mjs
// Requires Docker Desktop's local postgres:18.6 image.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { createServer } from "vite";

const token = randomBytes(12).toString("hex");
const database = "fixture_" + token;
const name = "dih-postgres-guard-" + token;
const user = "fixture_owner";
const password = randomBytes(24).toString("hex");
const dockerEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !/^DOCKER_/i.test(key)),
);
const docker = (...args) =>
  execFileSync("docker", ["--context", "desktop-linux", ...args], {
    encoding: "utf8",
    env: { ...dockerEnv, POSTGRES_PASSWORD: password },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 15_000,
    windowsHide: true,
  }).trim();

assert.equal(
  docker("context", "inspect", "desktop-linux", "--format", "{{.Endpoints.docker.Host}}"),
  "npipe:////./pipe/dockerDesktopLinuxEngine",
);
const network = docker("network", "create", name);
let container;
let sql;
let vite;
try {
  container = docker(
    "run",
    "--detach",
    "--name",
    name,
    "--pull=never",
    "--network",
    network,
    "--mount",
    "type=tmpfs,destination=/var/lib/postgresql,tmpfs-size=201326592",
    "--publish",
    "127.0.0.1::5432",
    "--memory",
    "384m",
    "--cpus",
    "1",
    "--env",
    "POSTGRES_USER=" + user,
    "--env",
    "POSTGRES_DB=" + database,
    "--env",
    "POSTGRES_PASSWORD",
    "postgres:18.6",
  );
  const port = /^127\.0\.0\.1:(\d+)$/.exec(docker("port", container, "5432/tcp"))?.[1];
  assert.ok(port, "expected a random loopback port");
  const deadline = Date.now() + 30_000;
  let cluster;
  while (Date.now() < deadline) {
    try {
      docker("exec", container, "pg_isready", "-h", "127.0.0.1", "-U", user, "-d", database);
      cluster = docker(
        "exec",
        container,
        "psql",
        "-XAt",
        "-U",
        user,
        "-d",
        database,
        "-c",
        "select system_identifier::text from pg_control_system()",
      );
      if (cluster) break;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
    }
    await sleep(250);
  }
  assert.match(cluster ?? "", /^\d+$/, "expected the disposable PostgreSQL cluster ID");

  sql = postgres({
    host: "127.0.0.1",
    port: Number(port),
    database,
    user,
    password,
    ssl: false,
    prepare: false,
    max: 1,
    connect_timeout: 5,
    connection: { statement_timeout: 5_000 },
  });
  const [scope] = await sql`select current_database() as db, current_user::text as role,
    current_setting('server_version_num') as version, system_identifier::text as cluster
    from pg_control_system()`;
  assert.deepEqual(scope, { db: database, role: user, version: "180006", cluster });

  await sql`create table collection_meta (name text primary key)`;
  await sql`create table drones (
    id text primary key, name text not null, domain text not null, origin text not null,
    data jsonb not null, updated_at timestamptz not null, rev bigint not null default 0
  )`;
  vite = await createServer({
    configFile: false,
    envDir: false,
    mode: "test",
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    server: { middlewareMode: true, ws: false, watch: null },
  });
  const { PostgresStore } = await vite.ssrLoadModule(
    "/src/shared/infra/postgres/postgres-store.server.ts",
  );
  const store = new PostgresStore(() => sql);
  const documents = ["donor", "recipient", "unrelated"].map((id) => ({
    id,
    name: "Synthetic " + id,
    domain: "Air",
    origin: "ZZ",
    specs: [
      {
        key: "range",
        claims: [
          {
            id: id + "-claim",
            value: 17,
            evidence: "Synthetic evidence",
            review: { by: "analyst", verdict: "confirmed" },
          },
        ],
      },
    ],
  }));
  const [donor, recipient, unrelated] = documents;
  await store.seed("drones", documents);
  const load = (id) => store.loadByIds("drones", [id]);
  const [current] = await load(recipient.id);
  const [prerequisite] = await load(donor.id);
  const replacement = { ...current.doc, name: "Updated recipient" };

  assert.equal(await store.guardedDroneChange({ current, prerequisite, replacement }), 1);
  const [updated] = await load(recipient.id);
  assert.deepEqual(updated, { doc: replacement, rev: 1 });
  assert.equal(
    await store.guardedDroneChange({
      current: prerequisite,
      prerequisite: updated,
      replacement: null,
    }),
    null,
  );
  assert.deepEqual(await load(donor.id), []);
  await store.remove("drones", recipient.id, updated);
  assert.deepEqual(await store.load("drones"), [{ doc: unrelated, rev: 0 }]);
  console.log("PostgreSQL 18.6 passed guarded update, guarded deletion and conditional removal.");
} finally {
  try {
    await Promise.all([sql?.end({ timeout: 2 }), vite?.close()]);
  } finally {
    try {
      if (container) docker("container", "rm", "--force", container);
    } finally {
      docker("network", "rm", network);
    }
  }
}
