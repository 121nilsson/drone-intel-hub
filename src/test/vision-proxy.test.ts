import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The image route of the AI proxy: only providers with their own vision model take part, each is
 * sent that model, and the picture travels as a content part. `fetch` is stubbed, so the real
 * chain runs; the transport is imported after the pacing variables are set (see
 * provider-fallback.test.ts for why).
 */
process.env["PROVIDER_RPM"] = "0";
process.env["PROVIDER_TIMEOUT_MS"] = "0";
const { visionCompletion, visionReaders, resetProviderState } =
  await import("@/shared/infra/ai-proxy.server");

const ENV = [
  "DEEPRELAY_API_KEY",
  "NVIDIA_API_KEY",
  "GROQ_API_KEY",
  "OPENROUTER_API_KEY",
  "MISTRAL_API_KEY",
  "NVIDIA_BASE_URL",
  "AI_SKIP_PROVIDERS",
  "DEEPRELAY_VISION_MODEL",
  "NVIDIA_VISION_MODEL",
  "GROQ_VISION_MODEL",
  "OPENROUTER_VISION_MODEL",
  "MISTRAL_VISION_MODEL",
];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  resetProviderState();
  for (const k of ENV) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env["NVIDIA_BASE_URL"] = "https://integrate.api.nvidia.com/v1";
});

afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

interface Sent {
  host: string;
  model: string;
  content: unknown;
}

function stubFetch(fail: (host: string) => boolean = () => false) {
  const seen: Sent[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL, init?: { body?: string }) => {
      const u = new URL(String(url));
      const body = JSON.parse(init?.body ?? "{}") as {
        model: string;
        messages: { role: string; content: unknown }[];
      };
      seen.push({ host: u.host, model: body.model, content: body.messages[1]?.content });
      if (fail(u.host)) return new Response("no such model", { status: 404 });
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), {
        status: 200,
      });
    }),
  );
  return seen;
}

const image = { mime: "image/jpeg" as const, base64: "AAAA" };
const ask = (only?: string[]) =>
  visionCompletion({
    system: "s",
    prompt: "what is written here",
    images: [image],
    json: true,
    purpose: "image_read",
    ...(only ? { only } : {}),
  });

describe("vision route", () => {
  it("calls nobody and names the variable when no vision model is configured", async () => {
    process.env["NVIDIA_API_KEY"] = "k";
    const seen = stubFetch();
    const r = await ask();
    expect(r).toMatchObject({ ok: false, outage: false });
    expect(r.ok ? "" : r.error).toContain("_VISION_MODEL");
    expect(seen).toEqual([]);
    expect(visionReaders()).toEqual([]);
  });

  it("sends the provider's vision model and the picture as a content part", async () => {
    process.env["NVIDIA_API_KEY"] = "k";
    process.env["NVIDIA_VISION_MODEL"] = "vendor/vision-1";
    const seen = stubFetch();
    const r = await ask();
    expect(r).toMatchObject({ ok: true, provider: "nvidia", model: "vendor/vision-1" });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ host: "integrate.api.nvidia.com", model: "vendor/vision-1" });
    expect(seen[0]!.content).toEqual([
      { type: "text", text: "what is written here" },
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,AAAA" } },
    ]);
  });

  it("never sends a picture to a provider that has a key but no vision model", async () => {
    process.env["NVIDIA_API_KEY"] = "k1";
    process.env["GROQ_API_KEY"] = "k2";
    process.env["GROQ_VISION_MODEL"] = "other/vision-2";
    const seen = stubFetch();
    const r = await ask();
    expect(r).toMatchObject({ ok: true, provider: "groq", model: "other/vision-2" });
    expect(seen.map((s) => s.model)).toEqual(["other/vision-2"]);
  });

  it("falls through to the next provider's own vision model", async () => {
    process.env["NVIDIA_API_KEY"] = "k1";
    process.env["GROQ_API_KEY"] = "k2";
    process.env["NVIDIA_VISION_MODEL"] = "vendor/vision-1";
    process.env["GROQ_VISION_MODEL"] = "other/vision-2";
    const seen = stubFetch((host) => host === "integrate.api.nvidia.com");
    const r = await ask();
    expect(r).toMatchObject({ ok: true, provider: "groq", model: "other/vision-2" });
    expect(seen.map((s) => s.model)).toEqual(["vendor/vision-1", "other/vision-2"]);
    expect(visionReaders()).toEqual([
      { provider: "nvidia", model: "vendor/vision-1" },
      { provider: "groq", model: "other/vision-2" },
    ]);
  });

  it("can be narrowed to one provider, for a second reader", async () => {
    process.env["NVIDIA_API_KEY"] = "k1";
    process.env["GROQ_API_KEY"] = "k2";
    process.env["NVIDIA_VISION_MODEL"] = "vendor/vision-1";
    process.env["GROQ_VISION_MODEL"] = "other/vision-2";
    const seen = stubFetch();
    expect(await ask(["groq"])).toMatchObject({ ok: true, provider: "groq" });
    expect(seen.map((s) => s.model)).toEqual(["other/vision-2"]);
    expect(await ask(["mistral"])).toMatchObject({ ok: false });
  });
});
