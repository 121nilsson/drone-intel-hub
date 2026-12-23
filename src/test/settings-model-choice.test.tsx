// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ModelRoutePanel } from "@/features/autonomy/performance/model-route-panel";
import { costText, rateAxisMax, whyText } from "@/features/autonomy/performance/model-choice";
import { modelOn } from "@/entities/ops/model-name";
import { chainFor, singleProviderModels, withChosenFirst } from "@/features/settings/settings-view";
import type { ProviderEnvConfig, ProviderStatus } from "@/shared/contracts/ai";
import type { ModelRouteReport, RouteCandidateRow } from "@/shared/contracts/model-route-report";

const provider = (name: string, hasKey = true): ProviderStatus => ({
  name,
  baseUrl: `https://${name}.test/v1`,
  defaultModel: `${name}/default`,
  tier1Model: `${name}/t1`,
  tier2Model: `${name}/t2`,
  priority: 10,
  hasKey,
  keyEnv: `${name.toUpperCase()}_API_KEY`,
});

const env = (over: Partial<ProviderEnvConfig> = {}): ProviderEnvConfig => ({
  hasKey: true,
  tier1Model: "relay/fast-1214",
  tier2Model: "relay/deep",
  routing: {
    providers: [provider("relay"), provider("free", false), provider("groq")],
    available: ["relay", "groq"],
    multiProvider: true,
    strategy: "priority",
    routes: [],
  },
  ...over,
});

describe("the model chain", () => {
  it("hands the first provider the configured model and each fallback its own", () => {
    expect(chainFor(env(), "tier1")).toEqual([
      { provider: "relay", model: "relay/fast-1214" },
      { provider: "groq", model: "groq/t1" },
    ]);
  });

  it("names the tier models only their first provider can serve", () => {
    expect(singleProviderModels(env())).toEqual(["relay/fast-1214", "relay/deep"]);
    expect(singleProviderModels(env({ tier1Model: "gpt-4o", tier2Model: "gpt-4o" }))).toEqual([]);
    const alone = env();
    alone.routing!.available = ["relay"];
    expect(singleProviderModels(alone)).toEqual([]);
  });

  it("puts the system's chosen pair first and keeps the rest in their order", () => {
    const chain = chainFor(env(), "tier1");
    expect(withChosenFirst(chain, { provider: "groq", model: "groq/t1" })).toEqual([
      { provider: "groq", model: "groq/t1" },
      { provider: "relay", model: "relay/fast-1214" },
    ]);
    expect(withChosenFirst(chain)).toEqual(chain);
  });

  it("names no model when the server has no key, since the built-in engine reads every post", () => {
    expect(chainFor({ hasKey: false, tier1Model: "relay/fast-1214" }, "tier1")).toEqual([]);
  });

  it("drops a model's own provider prefix beside the provider's name", () => {
    expect(modelOn("relay", "relay/deep")).toBe("deep");
    expect(modelOn("groq", "openai/gpt-oss-120b")).toBe("openai/gpt-oss-120b");
  });
});

describe("model choice figures", () => {
  it("reads cost per verified claim in its own unit", () => {
    expect(costText({ value: 0.0007584, unit: "quota" })).toEqual({
      value: "0.0758%",
      unit: "of a week",
    });
    expect(costText({ value: 1234.4, unit: "tokens" })).toEqual({ value: "1,234", unit: "tokens" });
    expect(costText(null)).toBeNull();
    expect(whyText("configured")).toBe("First choice as configured");
    expect(whyText("chosen 1 Dec: 44% verified")).toBe("First choice, chosen 1 Dec: 44% verified");
  });
});

const candidate = (over: Partial<RouteCandidateRow>): RouteCandidateRow => ({
  provider: "relay",
  model: "relay/fast",
  n: 498,
  rate: 0.301,
  lower: 0.263,
  upper: 0.343,
  cost: { value: 0.0007584, unit: "quota" },
  first: true,
  configured: true,
  verified: 150,
  timing: {
    p50: 3100,
    p95: 41600,
    timeoutRate: 0.013,
    successes: 1758,
  } as RouteCandidateRow["timing"],
  firstSamples: 1758,
  reason: "Current first",
  ...over,
});

const report = (candidates: RouteCandidateRow[]): ModelRouteReport => ({
  generatedAt: "2026-12-19T00:00:00Z",
  enabled: true,
  explorationShare: 0.05,
  windowDays: 30,
  tiers: [
    {
      tier: "tier1",
      candidates,
      why: "configured",
      attribution: { attributed: 588, inferred: 32, unknown: 1184, unmatched: 2065, otherTier: 74 },
    },
  ],
});

describe("the model choice panel", () => {
  it("draws each model's verified rate with its range, and calls a small sample too few", () => {
    render(
      <ModelRoutePanel
        report={report([
          candidate({}),
          candidate({
            provider: "nvidia",
            model: "nvidia/big",
            n: 3,
            verified: 0,
            rate: 0,
            lower: 0,
            upper: 0.562,
            first: false,
            configured: false,
            cost: null,
            timing: null,
            firstSamples: 4,
          }),
        ])}
        error={null}
      />,
    );
    expect(
      screen.getByRole("img", {
        name: "Verified 30.1%, 95% range 26.3% to 34.3%, from 498 verdicts",
      }),
    ).toBeTruthy();
    expect(screen.getByText(/0 of 3 verified, too few to tell/)).toBeTruthy();
    expect(screen.getByText("Cost unknown")).toBeTruthy();
    expect(screen.getByText("4 first calls, too few to compare")).toBeTruthy();
    // The rate and its range are text too, not only in the drawing.
    expect(screen.getByText("95% 26.3% to 34.3%")).toBeTruthy();
    expect(screen.getByText(/588 claims credited to a tier 1 model \(32 inferred/)).toBeTruthy();
  });

  it("keeps what the cost rests on one click away", () => {
    render(
      <ModelRoutePanel
        report={report([
          candidate({
            totals: {
              sent: 2147,
              measured: 1794,
              coverage: 0.836,
              estimated: 353,
              unknown: 0,
              mismatches: 0,
              input: 50537 * 150,
              output: 37922 * 150,
              weightedInput: 50537 * 150,
              weightedOutput: 37922 * 150,
            } as NonNullable<RouteCandidateRow["totals"]>,
          }),
        ])}
        error={null}
      />,
    );
    expect(screen.queryByText("Measured calls")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Measurement for relay fast" }));
    expect(screen.getByText("Measured calls").nextElementSibling?.textContent).toContain(
      "1,794 of 2,147",
    );
    expect(screen.getByText("Measured calls").nextElementSibling?.textContent).toContain(
      "a switch needs 95",
    );
  });

  it("shows a failed read as an alert", () => {
    render(<ModelRoutePanel report={null} error="database is down" />);
    expect(screen.getByRole("alert").textContent).toContain("database is down");
  });

  it("scales the axis to the widest range", () => {
    expect(rateAxisMax(report([candidate({ upper: 0.624 })]).tiers)).toBe(0.7);
    expect(rateAxisMax(report([candidate({ upper: 0.2 })]).tiers)).toBe(0.5);
    expect(rateAxisMax(report([candidate({ upper: 0.7 })]).tiers)).toBe(0.7);
  });

  it("says when there is nothing to choose from, or the choice is off", () => {
    const { unmount } = render(<ModelRoutePanel report={null} error={null} />);
    expect(screen.getByText("Loading…")).toBeTruthy();
    unmount();
    render(<ModelRoutePanel report={{ ...report([]), tiers: [] }} error={null} />);
    expect(screen.getByText(/No database is configured/)).toBeTruthy();
  });

  it("shows a candidate with no verdicts and nothing measured", () => {
    render(
      <ModelRoutePanel
        report={{
          ...report([candidate({ rate: null, n: 0, verified: 0, timing: null, firstSamples: 0 })]),
          enabled: false,
        }}
        error={null}
      />,
    );
    expect(screen.getByText("No verdicts")).toBeTruthy();
    expect(screen.getByText(/Switched off/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Measurement for/ }));
    expect(screen.getByText("Successful first calls").nextElementSibling?.textContent).toBe("0");
  });
});
