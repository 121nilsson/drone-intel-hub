/** One request to one provider, with its retries. */

import {
  getProvider,
  getProviderApiKey,
  getProviderBaseUrl,
  getAvailableProviders,
  type AIProvider,
} from "./ai-providers";
import { parseModelJson } from "./model-json";
import { startAttempt } from "./ai-usage.server";
import {
  outputOptions,
  reasoningOptions,
  resendsUncut,
  retryReasoning,
  rejectsOutputLimit,
  rejectsReasoning,
  rejectsTemperature,
  samplingOptions,
} from "./ai-output.server";
import type { ChatInput, ChatResult } from "./ai-chat-types";
import {
  consecutiveTimeouts,
  coolDown,
  cooldownFor,
  cooling,
  env,
  limitRejected,
  modelKey,
  pace,
  reasoningRejected,
  stateFor,
  temperatureRejected,
  TIMEOUT_COOLDOWN_MS,
  TIMEOUTS_BEFORE_COOLDOWN,
} from "./ai-provider-state.server";
import {
  ATTEMPTS,
  attemptLabel,
  backoffMs,
  detailFrom,
  failureHint,
  OUTAGE_STATUS,
  providerKindLabel,
  RETRYABLE,
  retryAfterMs,
  statusError,
  transportError,
} from "./ai-provider-errors.server";

/**
 * Per-request ceiling. Without it a stalled provider connection holds its pacing slot for as
 * long as the socket lives, and the whole sequential ingest pass stalls behind it. Generous
 * because a slow reasoning model is legitimate - this exists to bound a hang, not to police
 * latency. Override with PROVIDER_TIMEOUT_MS for a self-hosted endpoint.
 */
const timeoutMs = Number(env("PROVIDER_TIMEOUT_MS") ?? 90_000);

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Call a single provider with the given input.
 *
 * With no provider named, this resolves to the FIRST AVAILABLE one rather than to a hardcoded
 * NVIDIA entry. The hardcoded version only ever consulted NVIDIA_API_KEY, so a deployment
 * configured with, say, just GROQ_API_KEY passed the multi-provider check (one provider, so not
 * multi-provider) and then failed with "No API key" - the fallback work being pointless in
 * exactly the configuration that needs it most. Order still comes from priority.
 *
 * `fallThrough` is set when another provider can take the call: a 429, a timeout or any transport
 * failure then gives up after one attempt, because the next provider is a better use of the wait
 * than this one's retries. A first reading that timed out is the exception (`retryReasoning`).
 */
export async function callSingleProvider(
  d: ChatInput,
  provider?: AIProvider,
  opts: {
    fallThrough?: boolean;
    fallback?: boolean;
    serverKey?: boolean;
    trace?: { key: string; ordinal: number };
  } = {},
): Promise<ChatResult> {
  const trace = opts.trace ?? { key: crypto.randomUUID(), ordinal: 0 };
  const actualProvider =
    provider ??
    getAvailableProviders()[0] ??
    // Nothing is configured. Fall back to the NVIDIA entry so the error below names the variable
    // an operator needs to set, rather than failing on an undefined lookup.
    getProvider("nvidia")!;
  const name = actualProvider.name;

  const callerKey = d.apiKey?.trim();
  const apiKey = callerKey || getProviderApiKey(actualProvider);
  // The caller's base URL is honoured only together with the caller's own key. Otherwise any
  // client of the chatCompletion server function could name a host and receive the server's key
  // in the Authorization header.
  const configuredUrl = getProviderBaseUrl(actualProvider).replace(/\/$/, "");
  const baseUrl = ((callerKey && d.baseUrl?.trim()) || configuredUrl).replace(/\/$/, "");

  // A custom endpoint supplied with a caller key has no verified provider identity.
  const source = baseUrl === configuredUrl ? { provider: name } : {};
  if (!apiKey)
    throw new Error(
      `No API key: set ${actualProvider.apiKeyEnv} in .env.local or save one in Settings`,
    );
  if (!baseUrl.startsWith("https://")) throw new Error("Base URL must be https");

  const label = attemptLabel(name, baseUrl, d.model, d.tier);
  const parked = cooling(name, d.model);
  if (parked) {
    return {
      ok: false,
      error: `Provider ${parked.reason} — cooling down ${Math.ceil(parked.ms / 1000)}s`,
      provider: name,
      outage: true,
    };
  }
  const mk = modelKey(name, d.model);

  // Caller-supplied endpoints may implement a different completion protocol.
  let limit =
    baseUrl === configuredUrl && !limitRejected.has(mk)
      ? outputOptions(name, d.purpose, d.prompt.length)
      : {};
  // Like the limit, only for the configured endpoint: a caller's own endpoint may not take it.
  let sampling =
    baseUrl === configuredUrl && !temperatureRejected.has(mk) ? samplingOptions(name, d.json) : {};
  // By the purpose the call stands in for, so a probe thinks as long as the extraction it measures.
  let reasoning =
    baseUrl === configuredUrl && !reasoningRejected.has(mk)
      ? reasoningOptions(name, d.routeAs ?? d.purpose)
      : {};
  const bodyWith = (cap: object) =>
    JSON.stringify({
      model: d.model,
      ...cap,
      ...sampling,
      ...reasoning,
      messages: [
        { role: "system", content: d.system },
        {
          role: "user",
          // The OpenAI-compatible form for a picture: content parts, the image as a data URL.
          content: d.images?.length
            ? [
                { type: "text", text: d.prompt },
                ...d.images.map((i) => ({
                  type: "image_url",
                  image_url: { url: `data:${i.mime};base64,${i.base64}` },
                })),
              ]
            : d.prompt,
        },
      ],
      ...(d.json ? { response_format: { type: "json_object" } } : {}),
    });
  let body = bodyWith(limit);
  const limited = () => Object.keys(limit).length > 0;
  /**
   * The limit is ours, not the model's: a reply cut at it (`resendsUncut`), or a request refused
   * because of it, is sent once more without it rather than failing a document that fit before
   * limits existed.
   */
  const dropLimit = (why: string) => {
    console.warn(`[ai-proxy] ${why}; sending once more without an output limit — ${label}`);
    limit = {};
    body = bodyWith(limit);
  };

  /** The effort for one more try after the model thought until the ceiling or the timeout. */
  const calmer = baseUrl === configuredUrl ? retryReasoning(name, d.routeAs ?? d.purpose) : {};
  // Remembered apart from `mk`: a model that refuses this level may take the one tier 2 asks with.
  const calmerKey = `${mk} ${calmer.reasoning_effort}`;
  let triesLeft =
    calmer.reasoning_effort && !reasoningRejected.has(mk) && !reasoningRejected.has(calmerKey);
  /** Whether that try is due; it can be had once, also when another provider could take the call. */
  const thinksLess = (why: string, attempt: number) => {
    if (!triesLeft || attempt >= ATTEMPTS - 1) return false;
    console.warn(
      `[ai-proxy] ${why}; sending once more at reasoning effort "${calmer.reasoning_effort}" — ${label}`,
    );
    reasoning = calmer;
    triesLeft = false;
    body = bodyWith(limit);
    return true;
  };

  /** A reply that arrived but cannot be used. Not retried here: the next provider may do better. */
  const unusable = (error: string): ChatResult => {
    console.warn(`[ai-proxy] unusable reply — ${label} — ${error}`);
    return { ok: false, error, provider: name, outage: false, unanswered: true };
  };
  /** Some attempt timed out, whatever became of the ones after it. */
  let timedOut = false;
  const unanswered = () => (timedOut ? { unanswered: true } : {});

  let error = "Provider request failed";
  /** What actually happened on the last attempt, for the log line. See attemptLabel. */
  let lastFailure = "no attempt made";
  /**
   * The last attempt never reached the provider (DNS, TLS, socket reset): an outage, like a 503.
   * A timeout is not one: an oversized post times out on every provider, and calling that an
   * outage would stall the queue behind it.
   */
  let unreachable = false;
  // Wait owed by the *previous* attempt, so the pacing and backoff costs are paid once.
  let owed = 0;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (owed) await sleep(owed);
    await pace(name);

    const meter = await startAttempt(
      d,
      name,
      attempt ? "retry" : opts.fallback ? "fallback" : "first",
      !!callerKey && !opts.serverKey,
      trace,
    );
    if (meter.blocked)
      return {
        ok: false,
        provider: name,
        outage: true,
        ...(meter.oversized ? { oversized: true } : {}),
        ...(meter.loopSpent ? { loopSpent: true } : {}),
        ...unanswered(),
        ...(meter.retryAt ? { budgetRetryAt: meter.retryAt } : {}),
        error: meter.reason,
      };
    let res: Response;
    try {
      res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body,
        ...(Number.isFinite(timeoutMs) && timeoutMs > 0
          ? { signal: AbortSignal.timeout(timeoutMs) }
          : {}),
      });
    } catch (e) {
      // Transport-level failure (DNS, TLS, socket reset, timeout): the document is not at fault,
      // and the error message can echo the URL, so it is not surfaced verbatim.
      error = transportError(e);
      await meter.finish(error === "Provider timeout" ? "timeout" : "transport");
      lastFailure = `transport: ${error}`;
      unreachable = error !== "Provider timeout";
      if (error === "Provider timeout") {
        timedOut = true;
        const streak = (consecutiveTimeouts.get(mk) ?? 0) + 1;
        consecutiveTimeouts.set(mk, streak);
        // Before the cooldown: the timeout ahead of this one may have been another post's.
        if (thinksLess("no answer in time", attempt)) {
          owed = 0;
          continue;
        }
        if (streak >= TIMEOUTS_BEFORE_COOLDOWN) {
          // An overloaded model times out on every post; without this each one waits the full
          // timeout before the chain moves on.
          consecutiveTimeouts.delete(mk);
          coolDown(mk, TIMEOUT_COOLDOWN_MS, "timeout");
          lastFailure += ` — ${streak} in a row, cooling down ${TIMEOUT_COOLDOWN_MS / 1000}s`;
          break;
        }
      }
      // A refuted socket earns nothing by being retried while the next provider waits: the
      // failure says nothing about the document or about the next host, so the chain moves at
      // once instead of stalling on a dead endpoint. Without a successor the retry stands - a
      // blip on the only configured provider is worth riding out.
      if (opts.fallThrough) break;
      owed = backoffMs(attempt);
      continue;
    }
    // Any answer, even an error status, means the model is responding.
    consecutiveTimeouts.delete(mk);

    // Read once: the body is needed for the success path, and the error path deliberately
    // ignores it (see below).
    const text = await res.text().catch(async (e: unknown) => {
      const late = transportError(e) === "Provider timeout";
      await meter.finish(late ? "timeout" : "transport");
      if (late && thinksLess("the reply did not end in time", attempt)) return undefined;
      throw e;
    });
    if (text === undefined) {
      timedOut = true;
      owed = 0;
      continue;
    }
    meter.stop();
    if (res.ok) {
      type Message = { content?: string | null; reasoning_content?: string | null };
      let msg: Message | undefined;
      let reported: unknown, rawInput: unknown, rawOutput: unknown;
      const finish = (ok: boolean) =>
        meter.finish(ok ? "success" : "unusable", reported, rawInput, rawOutput);
      let usage: { input: number; output: number } | undefined;
      try {
        const reply = JSON.parse(text) as {
          model?: unknown;
          choices?: { message?: Message; finish_reason?: unknown }[];
          usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
        };
        reported = reply.model;
        rawInput = reply.usage?.prompt_tokens;
        rawOutput = reply.usage?.completion_tokens;
        // A truncated answer can still contain a syntactically valid nested JSON object.
        // Settle its actual usage before letting the normal provider chain continue.
        if (reply.choices?.[0]?.finish_reason === "length") {
          await finish(false);
          if (thinksLess("reply hit the output limit", attempt)) {
            lastFailure = "truncated at the output limit";
            owed = 0;
            continue;
          }
          if (
            limited() &&
            reasoning !== calmer &&
            resendsUncut(d.purpose) &&
            attempt < ATTEMPTS - 1
          ) {
            lastFailure = "truncated at the output limit";
            dropLimit("reply hit the output limit");
            owed = 0;
            continue;
          }
          return unusable("Provider response truncated (length)");
        }
        msg = reply.choices?.[0]?.message;
        if (
          (msg?.content != null && typeof msg.content !== "string") ||
          (msg?.reasoning_content != null && typeof msg.reasoning_content !== "string")
        ) {
          await finish(false);
          return unusable("Invalid provider response");
        }
        const input = Number(reply.usage?.prompt_tokens);
        const output = Number(reply.usage?.completion_tokens);
        if (Number.isFinite(input) && Number.isFinite(output)) usage = { input, output };
      } catch {
        await finish(false);
        return unusable("Invalid provider response");
      }
      const content = msg?.content ?? "";
      if (d.json) {
        // A 200 with no recoverable JSON object is a failure, so the chain moves on rather than
        // handing the extractor something it can only throw on. Reasoning models sometimes leave
        // `content` empty and put the answer at the end of `reasoning_content`.
        const parsed =
          parseModelJson(content) ??
          (content.trim() ? undefined : parseModelJson(msg?.reasoning_content ?? ""));
        await finish(!!parsed);
        if (!parsed) return unusable("Invalid provider response (no JSON object)");
        return {
          ok: true,
          ...source,
          content: JSON.stringify(parsed),
          model: d.model,
          ...(usage ? { usage } : {}),
        };
      }
      const out = content.trim() ? content : (msg?.reasoning_content ?? "");
      await finish(!!out.trim());
      if (!out.trim()) return unusable("Invalid provider response (empty)");
      return {
        ok: true,
        ...source,
        content: out,
        model: d.model,
        ...(usage ? { usage } : {}),
      };
    }

    // The provider's own explanation is the part that says WHY, so it is kept - but only
    // `error.message`, only scrubbed, and only length-capped (see scrubDetail). Without it a
    // chain failure reads as "bad request (400)" and tells the operator nothing.
    // Some upstreams attach usage even to an HTTP error. The legacy reply counter
    // excludes these attempts, but measured tokens still belong to this model.
    let failure:
      | { model?: unknown; usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } }
      | undefined;
    try {
      failure = JSON.parse(text);
    } catch {
      // Plain text errors have no usage envelope.
    }
    await meter.finish(
      "http",
      failure?.model,
      failure?.usage?.prompt_tokens,
      failure?.usage?.completion_tokens,
    );
    const said = detailFrom(text);
    error = statusError(res.status, res.statusText);
    const hint = failureHint(res.status);
    lastFailure = `HTTP ${res.status}${said ? `: ${said}` : ""}${hint ? ` (${hint})` : ""}`;
    if (
      "temperature" in sampling &&
      rejectsTemperature(res.status, said) &&
      attempt < ATTEMPTS - 1
    ) {
      temperatureRejected.add(mk);
      console.warn(
        `[ai-proxy] provider refused temperature 0 (${lastFailure}); sending once more without it — ${label}`,
      );
      sampling = {};
      body = bodyWith(limit);
      owed = 0;
      continue;
    }
    if (
      "reasoning_effort" in reasoning &&
      rejectsReasoning(res.status, said) &&
      attempt < ATTEMPTS - 1
    ) {
      reasoningRejected.add(reasoning === calmer ? calmerKey : mk);
      console.warn(
        `[ai-proxy] provider refused the reasoning effort (${lastFailure}); sending once more without it — ${label}`,
      );
      reasoning = {};
      body = bodyWith(limit);
      owed = 0;
      continue;
    }
    if (limited() && rejectsOutputLimit(res.status, said) && attempt < ATTEMPTS - 1) {
      limitRejected.add(mk);
      dropLimit(`provider refused the output limit (${lastFailure})`);
      owed = 0;
      continue;
    }
    const retryAfter = retryAfterMs(res);
    const giveUp =
      !RETRYABLE.has(res.status) ||
      attempt === ATTEMPTS - 1 ||
      (opts.fallThrough === true && res.status === 429);
    // One line per provider, when it finally gives up - not per attempt, which would bury the
    // signal under retry noise.
    if (giveUp) {
      const cool = cooldownFor(res.status, retryAfter, said);
      if (cool)
        coolDown(cool.scope === "model" ? mk : name, cool.ms, providerKindLabel(res.status));
      console.warn(
        `[ai-proxy] gave up after ${attempt + 1}/${ATTEMPTS} attempt(s) — ${label} — ${lastFailure}${
          cool
            ? ` — cooling down ${cool.scope === "model" ? "this model" : "this provider"} ${Math.ceil(cool.ms / 1000)}s`
            : ""
        }`,
      );
      const outage = OUTAGE_STATUS.has(res.status);
      return { ok: false as const, error, provider: name, outage, ...unanswered() };
    }
    const wait = backoffMs(attempt, retryAfter);
    if (res.status === 429) {
      // Paid through the provider's shared pause, which this caller's own pace() also honours.
      const s = stateFor(name);
      s.pausedUntil = Math.max(s.pausedUntil, Date.now() + wait);
      owed = 0;
    } else {
      owed = wait;
    }
  }
  console.warn(`[ai-proxy] gave up — ${label} — ${lastFailure}`);
  // Without this a network outage on this host reads as a failure of each post: the queue then
  // files the heuristic result as final instead of keeping the post pending (deferOnOutage).
  return { ok: false as const, error, provider: name, outage: unreachable, ...unanswered() };
}
