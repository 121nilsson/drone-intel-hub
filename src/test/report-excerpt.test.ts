import { describe, expect, it } from "vitest";
import { reportExcerpt } from "@/shared/infra/report-excerpt";
import { openAIProcurementExtractor } from "@/shared/infra/procurement-extractor";
import { OpenAICompatibleExtractor } from "@/shared/infra/openai-compatible-ai";
import type { ChatTransport } from "@/shared/infra/ai-proxy.server";
import { DEFAULT_SETTINGS } from "@/shared/infra/settings-defaults";
import { untrustedBlockCount, UNTRUSTED_RULE } from "@/shared/infra/untrusted-text";

describe("secondary prompt limits", () => {
  const raw = "Opening " + "x".repeat(14_000) + " 42 kg " + "y".repeat(14_000) + " Closing";
  it("does not leave unmatched surrogates at excerpt boundaries", () => {
    const value = reportExcerpt("😀".repeat(10_000));
    expect(() => encodeURIComponent(value)).not.toThrow();
  });
  it("keeps short reports intact and separates distant excerpts in source order", () => {
    expect(reportExcerpt("  a short report  ")).toBe("  a short report  ");
    const excerpt = reportExcerpt(raw, ["Closing", "Opening", "Closing"]);
    expect(excerpt.length).toBeLessThanOrEqual(12_000);
    expect(excerpt).toMatch(/^Opening.*omitted.*Closing$/s);
    expect(reportExcerpt(raw, ["absent"])).toBe(excerpt);
    const overlap = reportExcerpt(raw, ["42 kg", "kg"]);
    expect(overlap).toContain("42 kg");
    expect(overlap).not.toContain("omitted");
  });

  it("bounds and fences both secondary calls, including a literal near the middle", async () => {
    const prompts: string[] = [];
    const chat: ChatTransport = async (input) => {
      expect(input.system).toContain(UNTRUSTED_RULE);
      prompts.push(input.prompt);
      return { ok: true, content: '{"quotes":[]}' };
    };
    const cfg = { baseUrl: "https://example.invalid", apiKey: "", model: "test" };
    await openAIProcurementExtractor(cfg, chat)(raw, "sample");
    await new OpenAICompatibleExtractor(
      1,
      { ...DEFAULT_SETTINGS, ...cfg, tier1Model: "test", tier2Model: "test" },
      chat,
    ).requote(raw, [{ ref: "1", label: "Weight", value: "42 kg", quote: "missing" }]);
    expect(prompts.map(untrustedBlockCount)).toEqual([1, 2]);
    expect(prompts.every((p) => p.length < 12_500)).toBe(true);
    expect(prompts[0]).toMatch(/Opening.*Closing/s);
    expect(prompts[1]?.split("ITEMS:")[0]).toContain("42 kg");
  });
});
