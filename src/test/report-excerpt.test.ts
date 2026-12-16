import { describe, expect, it } from "vitest";
import { anchoredExcerpt } from "@/shared/infra/report-excerpt";
import { openAIProcurementExtractor } from "@/shared/infra/procurement-extractor";
import { OpenAICompatibleExtractor } from "@/shared/infra/openai-compatible-ai";
import type { ChatTransport } from "@/shared/infra/ai-proxy.server";
import { DEFAULT_SETTINGS } from "@/shared/infra/settings-defaults";
import { untrustedBlockCount, UNTRUSTED_RULE } from "@/shared/infra/untrusted-text";

describe("secondary prompt limits", () => {
  const raw = "Opening " + "x ".repeat(7_000) + " 42 kg " + "y ".repeat(7_000) + " Closing";
  it("does not leave unmatched surrogates at excerpt boundaries", () => {
    const text = "😀".repeat(5_000) + " 42 kg " + "😀".repeat(5_000);
    const value = anchoredExcerpt(text, ["42 kg"]);
    expect(value).toContain("42 kg");
    expect(() => encodeURIComponent(value!)).not.toThrow();
  });

  it("keeps short reports intact and separates distant excerpts in source order", () => {
    expect(anchoredExcerpt("  a short report  ", [])).toBe("  a short report  ");
    const excerpt = anchoredExcerpt(raw, ["Closing", "Opening", "Closing"])!;
    expect(excerpt.length).toBeLessThanOrEqual(12_000);
    expect(excerpt).toMatch(/^Opening.*omitted.*Closing$/s);
    const overlap = anchoredExcerpt(raw, ["42 kg", "kg"])!;
    expect(overlap).toContain("42 kg");
    expect(overlap).not.toContain("omitted");
  });

  it("gives up on an anchor it cannot place for certain, so the caller sends the whole span", () => {
    // Written differently in the post, as in a Cyrillic report giving "120 км" for "120 km".
    expect(anchoredExcerpt(raw, ["42 kg", "120 km"])).toBeUndefined();
    expect(anchoredExcerpt(raw, [])).toBeUndefined();
    expect(anchoredExcerpt(raw, ["42 kg", " "])).toBeUndefined();
    // A short value that appears twice could anchor on the wrong one.
    expect(anchoredExcerpt(raw + " 42 kg", ["42 kg"])).toBeUndefined();
    // Inside a longer number it is not the figure: "5" in "2025" is no anchor for "5".
    const year = "In 2025 " + "z ".repeat(7_000) + " it carries 5 tonnes";
    expect(anchoredExcerpt(year, ["5"])).toContain("carries 5 tonnes");
    expect(anchoredExcerpt(year, ["5"])).not.toContain("2025");
  });

  it("anchors both secondary calls when it can and sends the reading span when it cannot", async () => {
    const prompts: string[] = [];
    const chat: ChatTransport = async (input) => {
      expect(input.system).toContain(UNTRUSTED_RULE);
      prompts.push(input.prompt);
      return { ok: true, content: '{"quotes":[]}' };
    };
    const cfg = { baseUrl: "https://example.invalid", apiKey: "", model: "test" };
    const procurement = openAIProcurementExtractor(cfg, chat);
    const extractor = new OpenAICompatibleExtractor(
      1,
      { ...DEFAULT_SETTINGS, ...cfg, tier1Model: "test", tier2Model: "test" },
      chat,
    );
    await procurement(raw, "sample", ["42 kg"]);
    await extractor.requote(raw, [{ ref: "1", label: "Weight", value: "42 kg", quote: "missing" }]);
    expect(prompts.map(untrustedBlockCount)).toEqual([1, 2]);
    expect(prompts.every((p) => p.length < 12_500)).toBe(true);
    expect(prompts[0]).toContain("42 kg");
    expect(prompts[1]?.split("ITEMS:")[0]).toContain("42 kg");

    prompts.length = 0;
    await procurement(raw, "sample");
    await extractor.requote(raw, [
      { ref: "1", label: "Weight", value: "42 kg", quote: "missing" },
      { ref: "2", label: "Range", value: "120 km", quote: "missing" },
    ]);
    for (const prompt of prompts) {
      expect(prompt).toMatch(/Opening.*42 kg.*Closing/s);
      expect(prompt).not.toContain("omitted");
    }
    // Both calls read what the first reading read, and no further.
    await procurement("a".repeat(31_000) + " Contractor Z", "sample");
    expect(prompts.at(-1)).not.toContain("Contractor Z");
  });
});
