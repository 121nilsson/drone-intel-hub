import { describe, expect, it } from "vitest";
import type { Drone } from "@/entities/drone/types";
import type { AIProviderSettings } from "@/shared/contracts/ai";
import { OpenAICompatibleExtractor } from "@/shared/infra/openai-compatible-ai";
import type { ChatInput } from "@/shared/infra/ai-proxy.server";

const cfg: AIProviderSettings = {
  baseUrl: "https://x.test",
  apiKey: "test-key",
  tier1Model: "tier1",
  tier2Model: "tier2",
  translateModel: "tier2",
  escalationThreshold: 0.6,
  autoMergeThreshold: 0.85,
  autoPromoteThreshold: 0.9,
  autoDiscardThreshold: 0.2,
  heuristicFirst: true,
};

describe("the AI extractor's prompt budget", () => {
  /**
   * Storage and prompt window are separate decisions: an article is stored whole so the heuristic
   * and later jobs read it, while the AI call takes a bounded window. Tying the prompt to storage
   * was how raising the collection cap would have quietly multiplied every escalated call's cost.
   */
  it("reads a bounded window and leaves the rest of the stored post untouched", async () => {
    let prompt = "";
    const extractor = new OpenAICompatibleExtractor(1, cfg, async (input: ChatInput) => {
      prompt = input.prompt;
      return { ok: true, content: "{}", model: "test-model" };
    });

    const raw = `${"A".repeat(40_000)}tail-marker`;
    const extraction = await extractor.extract(raw, []);

    // The post sits in one delimited block (untrusted-text.ts); the window is what is inside it.
    const block = prompt.split("Report:\n")[1] ?? "";
    const report = block.slice(block.indexOf("\n") + 1, block.lastIndexOf("\n"));
    expect(report).toHaveLength(30_000);
    expect(report).not.toContain("tail-marker");
    // The post itself keeps the tail; only what is sent to the model is cut.
    expect(raw).toContain("tail-marker");
    expect(extraction.metadata?.promptVersion).toBeDefined();
  });
});

describe("the AI extractor's spec key hint", () => {
  const withSpec = (id: string, key: string) =>
    ({
      id,
      name: id,
      aliases: [],
      counterpartIds: [],
      specs: [{ key, label: key, claims: [], discoveredBy: "ai" }],
    }) as unknown as Drone;

  const promptFor = async (catalog: Drone[]) => {
    let prompt = "";
    const extractor = new OpenAICompatibleExtractor(1, cfg, async (input: ChatInput) => {
      prompt = input.prompt;
      return { ok: true, content: "{}", model: "test-model" };
    });
    await extractor.extract("The Lancet-3 has a range of 40 km.", catalog);
    return prompt;
  };

  // Offered so a figure is filed under a key in use instead of a new spelling of it, which the
  // spec-key loops would otherwise have to map afterwards.
  it("offers the keys the catalogue already uses on three entries or more", async () => {
    const prompt = await promptFor(["a", "b", "c"].map((id) => withSpec(id, "max_range")));
    expect(prompt).toContain("Spec keys already in use");
    expect(prompt).toContain("max_range");
    // In the user part only: the versioned, hashed system prompt is untouched.
    expect(prompt.indexOf("max_range")).toBeLessThan(prompt.indexOf("Catalog candidates:"));
  });

  it("offers nothing when no key is used widely enough", async () => {
    const prompt = await promptFor([withSpec("a", "max_range"), withSpec("b", "max_range")]);
    expect(prompt).not.toContain("Spec keys already in use");
    expect(prompt.startsWith("Catalog candidates:")).toBe(true);
  });
});
