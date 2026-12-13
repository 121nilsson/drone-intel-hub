import type { HealthReport } from "@/shared/contracts/ops-report";
import { serverServices } from "@/shared/infra/server-services.server";

/** A database that takes longer than this to answer `select 1` is reported down. */
export const DB_PING_TIMEOUT_MS = 3_000;

async function pingWithin(ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      serverServices().ops.ping(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Whether the server can do its work: it answers, and its database answers in time. */
export async function health(): Promise<HealthReport> {
  const uptimeS = Math.round(process.uptime());
  if (!serverServices().backend.capabilities.sql) return { ok: true, db: "none", uptimeS };
  try {
    await pingWithin(DB_PING_TIMEOUT_MS);
    return { ok: true, db: "ok", uptimeS };
  } catch (e) {
    return { ok: false, db: "down", uptimeS, error: (e as Error)?.message ?? String(e) };
  }
}

/**
 * GET /health, for Docker's healthcheck (scripts/healthcheck.mjs) and anyone watching: 200 when
 * healthy, 503 when the database does not answer. Any answer at all tells the healthcheck the
 * process is alive.
 */
export async function serveHealth(): Promise<Response> {
  const report = await health();
  return new Response(JSON.stringify(report), {
    status: report.ok ? 200 : 503,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
