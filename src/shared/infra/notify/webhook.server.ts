/**
 * Posting to the operator's webhook. `NOTIFY_WEBHOOK_URL` is an operator-configured endpoint, not a
 * URL someone else wrote, so it does not go through the guard for third-party links
 * (sources/safe-fetch.server.ts). It is still held to a narrow rule: https, or http to this machine
 * only; a 10 second limit; a redirect is not followed (a redirect would send the catalogue's facts
 * where the operator did not point).
 */
export const WEBHOOK_TIMEOUT_MS = 10_000;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export type WebhookAddress = { ok: true; url: URL } | { ok: false; error: string };

export function checkWebhookUrl(raw: string): WebhookAddress {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "the webhook address is not a URL" };
  }
  if (url.protocol === "https:") return { ok: true, url };
  if (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname)) return { ok: true, url };
  return { ok: false, error: "the webhook address must be https, or http to localhost" };
}

export interface WebhookPayload {
  /** A plain-text message most chat webhooks accept as it is. */
  text: string;
  title: string;
  kind: "alert" | "digest";
  items: unknown[];
}

export type WebhookResult = { ok: true } | { ok: false; error: string };

/** Never throws and never includes the address in its error text. */
export async function postWebhook(
  address: string,
  payload: WebhookPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<WebhookResult> {
  const checked = checkWebhookUrl(address);
  if (!checked.ok) return checked;
  try {
    const res = await fetchImpl(checked.url.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      redirect: "manual",
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });
    if (res.status >= 300 && res.status < 400) {
      return {
        ok: false,
        error: `the webhook answered with a redirect (${res.status}), not followed`,
      };
    }
    // A manual redirect can also surface as an opaque response with status 0.
    if (res.type === "opaqueredirect") {
      return { ok: false, error: "the webhook answered with a redirect, not followed" };
    }
    if (!res.ok) return { ok: false, error: `the webhook answered ${res.status}` };
    return { ok: true };
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    return {
      ok: false,
      error:
        name === "TimeoutError" || name === "AbortError"
          ? "the webhook timed out"
          : "the webhook could not be reached",
    };
  }
}
