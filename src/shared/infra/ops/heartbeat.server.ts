import { heartbeatUrl } from "./env.server";
import { health } from "./health.server";

export const HEARTBEAT_TIMEOUT_MS = 10_000;

export interface HeartbeatResult {
  /** A ping was sent and answered with 2xx. */
  pinged: boolean;
  /** Why no ping was sent, when none was. */
  reason: string;
}

/**
 * Pings the operator's outside watcher (HEARTBEAT_URL) when the server and its database are
 * healthy. The watcher alerts when pings stop, which is the one alarm that still arrives when the
 * whole machine, Docker or the app is down: everything inside the app (ops:notify, the feed) goes
 * quiet with it. An unhealthy server sends nothing, so the watcher alerts on that too.
 *
 * The address is operator-configured, not third-party input; no redirect is followed and the
 * address is never logged.
 */
export async function runHeartbeat(
  fetchImpl: typeof fetch = fetch,
  url: string | undefined = heartbeatUrl(),
): Promise<HeartbeatResult> {
  if (!url) return { pinged: false, reason: "HEARTBEAT_URL is not set" };
  const h = await health();
  if (!h.ok) return { pinged: false, reason: `not pinged: the database is ${h.db} (${h.error})` };
  const res = await fetchImpl(url, {
    method: "GET",
    redirect: "error",
    signal: AbortSignal.timeout(HEARTBEAT_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`the heartbeat service answered ${res.status}`);
  return { pinged: true, reason: "pinged" };
}
