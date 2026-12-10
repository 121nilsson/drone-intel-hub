import { describe, expect, it } from "vitest";
import { combineExtractions } from "@/entities/drone/extraction-gates";
import { extractorModels, independentReader } from "@/entities/drone/entailment";
import type { Extraction } from "@/entities/drone/types";
import { readBy } from "@/shared/infra/ingest/pipeline-internal";

const ai = (model: string, over: Partial<Extraction> = {}): Extraction => ({
  name: "Geran-2",
  aliases: [],
  operators: [],
  specs: [{ key: "range", label: "Range", value: 1000, unit: "km" }],
  rfBands: [],
  systems: [{ name: "Geran-2", matchId: "geran-2" }],
  matchId: "geran-2",
  confidence: 0.9,
  rationale: "test",
  metadata: { schemaVersion: 2, engine: "ai", model, models: [model], analyzedAt: "t" },
  ...over,
});

const heuristic = (): Extraction => {
  const e = ai("unused");
  e.metadata = { schemaVersion: 2, engine: "heuristic", analyzedAt: "t" };
  return e;
};

const DEEPSEEK = "deeprelay/deepseek-v4.1-flash";
const GLM = "deeprelay/glm-5.3-flash";

describe("which models read a post", () => {
  it("keeps the tier 1 model when tier 2 on another model refines the result", () => {
    const tier1 = combineExtractions(heuristic(), ai(DEEPSEEK));
    const escalated = combineExtractions(tier1, ai(GLM, { specs: [] }));
    // The range figure came from tier 1 and survived; both models read the post.
    expect(escalated.specs.map((s) => s.key)).toEqual(["range"]);
    expect(escalated.metadata?.model).toBe(GLM);
    expect(escalated.metadata?.models).toEqual([DEEPSEEK, GLM]);
  });

  it("stamps every model on the claims only when there was more than one", () => {
    const escalated = combineExtractions(combineExtractions(heuristic(), ai(DEEPSEEK)), ai(GLM));
    expect(readBy(escalated)).toMatchObject({ model: GLM, models: [DEEPSEEK, GLM] });
    const single = combineExtractions(heuristic(), ai(DEEPSEEK));
    expect(readBy(single)).toEqual({ extractionEngine: "combined", model: DEEPSEEK });
    // One model on both tiers is one model.
    const same = combineExtractions(single, ai(DEEPSEEK));
    expect(readBy(same)).toEqual({ extractionEngine: "combined", model: DEEPSEEK });
  });

  it("never lets a model that read the post be its second reader", () => {
    const claim = { model: GLM, models: [DEEPSEEK, GLM] };
    const options = [
      { provider: "deeprelay", model: DEEPSEEK },
      { provider: "deeprelay", model: GLM },
      { provider: "groq", model: "openai/gpt-oss-120b" },
    ];
    expect(independentReader(options, new Set(extractorModels(claim)))).toEqual(options[2]);
  });

  it("falls back to the one model an older claim names", () => {
    expect(extractorModels({ model: DEEPSEEK })).toEqual([DEEPSEEK]);
    expect(extractorModels({})).toEqual([]);
  });
});
