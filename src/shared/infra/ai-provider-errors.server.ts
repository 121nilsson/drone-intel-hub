/**
 * Reading a failed attempt: which statuses are retried or count as an outage, how long to wait,
 * and what may be said about it in a log or an error without leaking a credential.
 */

export const ATTEMPTS = 3;
const BACKOFF_MS = 1000;
/** Ceiling for any single wait, including a Retry-After hint, so a run cannot stall for minutes. */
const MAX_BACKOFF_MS = 30_000;
/** 429 is the one that matters here; the rest are the usual transient provider failures. */
export const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

/** Collapse the status text to a short, single-line, length-capped reason. */
function reason(statusText: string) {
  return statusText.replace(/\s+/g, " ").trim().slice(0, 80);
}

/**
 * Pull a short, safe explanation out of a provider error body.
 *
 * Every OpenAI-compatible provider puts the actionable part in `error.message` - "model not
 * found", "messages must contain the word 'json'", "max tokens exceeded" - and that string is
 * the difference between a five-second fix and an afternoon of guessing. Discarding it wholesale
 * is why a failure once read only as "bad request (400)".
 *
 * It is still untrusted input: the body can echo the prompt, and a provider could reflect a
 * header back. So only `error.message` is taken (never the raw body), it is capped, and anything
 * that looks like a credential or a long opaque token is replaced before it can reach a log line
 * or the database.
 */
const MAX_DETAIL = 240;

function scrubDetail(text: string): string {
  const known = Object.values(process.env)
    .filter((v): v is string => typeof v === "string" && v.length >= 20)
    .map((v) => v.trim());
  let out = text;
  for (const secret of known) out = out.split(secret).join("[redacted]");
  return (
    out
      // Authorization headers and the common vendor key shapes. The trailing hyphen is written
      // last in the class so it is a literal rather than a range.
      .replace(/\b(?:Bearer|Basic)\s+[\w.-]+/gi, "[redacted]")
      .replace(/\b(?:sk|gsk|xai|nvapi|api|key)[-_][A-Za-z0-9_-]{12,}/g, "[redacted]")
      // Any other long opaque run, which is what a leaked token looks like.
      .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[redacted]")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_DETAIL)
  );
}

/** The provider's own explanation, or "" when there isn't a usable one. */
export function detailFrom(body: string): string {
  if (!body || body.length > 20_000) return "";
  try {
    const j = JSON.parse(body) as { error?: { message?: unknown }; message?: unknown };
    const msg = j.error?.message ?? j.message;
    return typeof msg === "string" && msg.trim() ? scrubDetail(msg) : "";
  } catch {
    // Not JSON. Providers sometimes return plain text; take it if it is short and printable.
    const t = body.trim();
    if (!t || t.length > 400 || /[<>{}]/.test(t)) return "";
    return scrubDetail(t);
  }
}

/**
 * What an operator should check first for a status.
 *
 * Deliberately phrased as "usually" rather than as a diagnosis - the same status has different
 * causes per provider, and this is a pointer to where to look, not a claim about what happened.
 */
export function failureHint(status: number): string {
  if (status === 400)
    return "usually the model id is not on this provider, or the request shape is unsupported (json mode needs 'json' in the messages)";
  if (status === 404) return "usually the model or the endpoint path is wrong for this provider";
  if (status === 401 || status === 403)
    return "the key was rejected - check it is current and enabled for this provider";
  if (status === 402) return "no credits left on this provider's account";
  if (status === 408) return "the provider took too long to answer";
  if (status === 413) return "the prompt is larger than this provider accepts";
  if (status === 429) return "this provider's rate limit for the key";
  if (status >= 500) return "the provider failed on its side; usually worth retrying";
  return "";
}

/** A one-line description of an attempt, for logs. Contains no credentials. */
export function attemptLabel(
  provider: string,
  baseUrl: string,
  model: string,
  tier?: string,
): string {
  let host = baseUrl;
  try {
    host = new URL(baseUrl).host;
  } catch {
    /* keep the raw string */
  }
  return `${provider} @ ${host} model=${model}${tier ? ` tier=${tier}` : ""}`;
}

/** A short kind the Sources page can show. The URL and body stay out of the string. */
export function transportError(e: unknown): string {
  const name = e instanceof Error ? e.name : "";
  if (name === "TimeoutError" || name === "AbortError") return "Provider timeout";
  if (name === "TypeError") return "Provider network";
  return name ? `Provider network (${name})` : "Provider network";
}

export function statusError(status: number, statusText: string): string {
  const detail = reason(statusText);
  const kind =
    status === 429
      ? "rate limit"
      : status === 408
        ? "timeout"
        : status === 401 || status === 403
          ? "auth"
          : status === 402
            ? "credits"
            : status === 400
              ? "bad request"
              : status === 404
                ? "not found"
                : status === 425 ||
                    status === 500 ||
                    status === 502 ||
                    status === 503 ||
                    status === 504
                  ? "unavailable"
                  : null;
  if (!kind) return detail ? `Provider ${status}: ${detail}` : `Provider ${status}`;
  return detail ? `Provider ${kind} (${status}: ${detail})` : `Provider ${kind} (${status})`;
}

/** Retry-After is either delta-seconds or an HTTP date; either way it beats our own guess. */
export function retryAfterMs(res: Response): number | undefined {
  const h = res.headers.get("retry-after");
  if (!h) return undefined;
  const secs = Number(h);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(h);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
}

/** Exponential backoff with full jitter, so concurrent callers don't resynchronise into a
 *  thundering herd. A Retry-After hint is a floor, never shortened by the jitter. */
export function backoffMs(attempt: number, retryAfter?: number): number {
  const own = Math.min(MAX_BACKOFF_MS, BACKOFF_MS * 2 ** attempt) * (0.5 + Math.random() / 2);
  return Math.min(MAX_BACKOFF_MS, Math.max(own, retryAfter ?? 0));
}

/** Statuses that say "this provider cannot serve anyone right now", not "this request is bad". */
export const OUTAGE_STATUS = new Set([401, 402, 403, 425, 429, 500, 502, 503, 504]);

/** The short kind used in a cooldown message; matches statusError's wording. */
export function providerKindLabel(status: number): string {
  if (status === 429) return "rate limit";
  if (status === 402) return "credits";
  if (status === 401 || status === 403) return "auth";
  // Only reached for a 404, or a 400 whose own message named the missing model (see
  // cooldownFor) - so "model not found" is the provider's own verdict, not our guess.
  if (status === 404 || status === 400) return "model not found";
  return "unavailable";
}
