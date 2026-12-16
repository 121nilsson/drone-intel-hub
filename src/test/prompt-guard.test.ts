import { describe, expect, it } from "vitest";
import prompt from "@/shared/contracts/extraction-prompt.json";
import {
  EXTRACTION_PROMPT_HASH,
  EXTRACTION_PROMPT_VERSION,
} from "@/shared/contracts/extraction.schema";
import { fnv1a } from "@/shared/contracts/proposals";

describe("extraction prompt identity", () => {
  it("the stored hash is the fnv1a of the system prompt", () => {
    expect(fnv1a(prompt.system)).toBe(prompt.hash);
  });

  // A prompt edit must bump both the version and the hash below. The pair is pinned here so an
  // edit that forgets either one fails this test, rather than silently mislabelling claims.
  it("pins the prompt version and hash", () => {
    expect({ version: EXTRACTION_PROMPT_VERSION, hash: EXTRACTION_PROMPT_HASH }).toEqual({
      version: "drone-osint-v10",
      hash: "s4s2s1",
    });
  });

  // The verifier's identity check resolves a figure whose sentence names no system through the
  // claim's contextAnchor; the extractor never filled one before v10 (0 of 3,933 stored claims).
  it("asks for a context anchor and for figures kept on the system they describe", () => {
    expect(prompt.system).toContain("contextAnchor");
    expect(prompt.system).toMatch(/never to the platform carrying it/);
    expect(prompt.system).toMatch(/not a particular variant's/);
  });
});
