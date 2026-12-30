// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { VerifierControlsStatus } from "@/shared/contracts/verification";
import type { SourceFetchHealth } from "@/shared/contracts/autonomy-insights";
import type { Drone } from "@/entities/drone/types";
import { summarizeRealErrors } from "@/entities/drone/real-error-controls";
import { VerifierControlsPanel } from "@/features/autonomy/verifier-controls-panel";
import { PromptVersionPanel } from "@/features/autonomy/prompt-version-panel";
import { SourceHealthPanel } from "@/features/autonomy/source-health-panel";
import { eventLabel } from "@/features/autonomy/event-labels";

/**
 * The three panels on the Autonomy page render from the services and the store they are given.
 * Each is tested with a fake service set, the way settings-providers.test.tsx does it.
 */

let mockServices: { autonomyInsights: unknown };
let mockDrones: Drone[] = [];
let mockSources: { id: string; name: string }[] = [];

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a href="#x">{children}</a>,
}));
vi.mock("@/shared/infra/use-services", () => ({
  useServices: () => mockServices,
  useDrones: () => mockDrones,
  useSources: () => mockSources,
  useAttached: () => true,
}));

afterEach(() => {
  cleanup();
  mockDrones = [];
  mockSources = [];
});

const controlsStatus = (over: Partial<VerifierControlsStatus> = {}): VerifierControlsStatus => ({
  summary: { asked: 0, supported: 0, unsupported: 0, uncertain: 0, falseSupportBound: 0 },
  wrongSystem: { asked: 0, supported: 0, unsupported: 0, uncertain: 0, falseSupportBound: 0 },
  trueControls: { asked: 0, supported: 0, falseObjections: 0, missed: 0, falseObjectionBound: 0 },
  realErrors: [],
  strata: [],
  ...over,
});

describe("Second reader on injected errors", () => {
  it("says no controls were asked when none have run", async () => {
    mockServices = {
      autonomyInsights: { controls: async () => controlsStatus(), sourceHealth: async () => [] },
    };
    render(<VerifierControlsPanel />);
    expect(
      await screen.findByText("No controls asked yet. The job runs hourly."),
    ).toBeInTheDocument();
  });

  it("shows the real-error controls with their rate, their readers and that they move no vote", async () => {
    const answers = (n: number, verdict: "supported" | "not_found") =>
      Array.from({ length: n }, (_, i) => ({
        kind: "one_off" as const,
        claimId: `${verdict}-${i}`,
        sourceId: `${verdict}-${i}`,
        verdict,
        model: "reader-a",
      }));
    mockServices = {
      autonomyInsights: {
        controls: async () =>
          controlsStatus({
            realErrors: summarizeRealErrors([
              ...answers(10, "supported"),
              ...answers(30, "not_found"),
            ]),
          }),
        sourceHealth: async () => [],
      },
    };
    render(<VerifierControlsPanel />);
    const table = await screen.findByRole("table", {
      name: "Second reader on errors real claims have",
    });
    const row = within(table).getByText("One-off event").closest("tr")!;
    expect(row).toHaveTextContent("40");
    expect(row).toHaveTextContent("10 of 40 posts");
    expect(row).toHaveTextContent("25.0%");
    expect(row).toHaveTextContent("reader-a");
    expect(within(table).getAllByText("none decided yet")).toHaveLength(2);
    expect(screen.getByText(/They change no vote/)).toBeInTheDocument();
    // Nothing asked yet about another system: 59 clean posts bring a bound of 5 %.
    expect(screen.getByText(/59 more posts without a mistake/)).toHaveTextContent(
      "It does not open by itself",
    );
  });

  it("marks an over-budget stratum and shows its bound as a percentage", async () => {
    mockServices = {
      autonomyInsights: {
        controls: async () =>
          controlsStatus({
            summary: {
              asked: 40,
              supported: 5,
              unsupported: 30,
              uncertain: 5,
              falseSupportBound: 0.12,
            },
            strata: [
              {
                family: "Radar",
                language: "en",
                asked: 40,
                supported: 5,
                unsupported: 30,
                uncertain: 5,
                falseSupportBound: 0.12,
                status: "over",
                wrongSystem: {
                  asked: 3,
                  supported: 0,
                  unsupported: 3,
                  uncertain: 0,
                  falseSupportBound: 0.63,
                  status: "too_few",
                },
                trueControls: {
                  asked: 30,
                  supported: 29,
                  falseObjections: 1,
                  missed: 0,
                  falseObjectionBound: 0.04,
                  status: "within",
                },
                votes: {
                  support: false,
                  supportWhy: "altered-figure false-support bound 12.0 % is over budget",
                  objection: true,
                  objectionWhy: "false-objection bound within budget",
                },
              },
            ],
          }),
        sourceHealth: async () => [],
      },
    };
    render(<VerifierControlsPanel />);
    const table = within(await screen.findByRole("table", { name: "Second reader strata" }));
    expect(table.getByText(/Over budget/)).toBeInTheDocument();
    expect(table.getByText("Radar")).toBeInTheDocument();
    expect(table.getByText(/5 of 35 \(12\.0%\)/)).toBeInTheDocument();
    expect(table.getByText(/1 of 30 \(4\.0%\)/)).toBeInTheDocument();
    expect(table.getByText("objection")).toBeInTheDocument();
    expect(table.getByText(/Support: altered-figure false-support bound/)).toBeInTheDocument();
    expect(screen.getByText(/Holds a vote in/)).toHaveTextContent(
      "Holds a vote in 1 of 1 families and languages.",
    );
  });
});

describe("Verified share by prompt version", () => {
  it("says so when there are no claims", () => {
    render(<PromptVersionPanel />);
    expect(screen.getByText("No machine-extracted claims yet.")).toBeInTheDocument();
  });

  it("shows each version's share of its claims, and unknown lineage as unknown", () => {
    const claim = (state?: "verified" | "rejected", promptVersion?: string) => ({
      value: "10 kg",
      source: "Feed",
      ...(promptVersion ? { lineage: { promptVersion } } : {}),
      ...(state ? { verification: { state, checks: [] } } : {}),
    });
    mockDrones = [
      {
        id: "d1",
        name: "Alpha",
        specs: [
          {
            key: "mass",
            label: "Mass",
            claims: [claim("verified", "v3"), claim("rejected", "v3")],
          },
          { key: "range", label: "Range", claims: [claim("verified")] },
        ],
      },
    ] as unknown as Drone[];

    render(<PromptVersionPanel />);
    const table = within(screen.getByRole("table", { name: "Verified share by prompt version" }));
    expect(table.getByText("v3")).toBeInTheDocument();
    expect(table.getByText("unknown")).toBeInTheDocument();
    // v3: two claims, one verified and one rejected.
    const v3 = table.getByText("v3").closest("tr") as HTMLElement;
    // Verified and rejected are each one of two claims.
    expect(within(v3).getAllByText("50%")).toHaveLength(2);
  });
});

describe("Source fetch health", () => {
  it("says every source fetched cleanly when none is flagged", async () => {
    mockServices = {
      autonomyInsights: {
        controls: async () => controlsStatus(),
        sourceHealth: async () => [
          { sourceId: "s1", fetches: 100, failures: 0, fetched: 40, relevant: 3 },
        ],
      },
    };
    render(<SourceHealthPanel />);
    expect(
      await screen.findByText("No active source failed often or went quiet in the last 30 days."),
    ).toBeInTheDocument();
  });

  it("lists failing sources first, names them, and falls back to the id", async () => {
    mockSources = [
      { id: "s1", name: "Alpha Feed" },
      { id: "s2", name: "Beta Feed" },
    ];
    const health: SourceFetchHealth[] = [
      { sourceId: "s2", fetches: 50, failures: 1, fetched: 9, relevant: 2, drift: "quiet" },
      {
        sourceId: "s1",
        fetches: 50,
        failures: 12,
        fetched: 0,
        relevant: 0,
        drift: "failing",
        lastError: "HTTP 503",
        lastOkAt: "2026-11-01T08:30:00.000Z",
      },
      { sourceId: "s9", fetches: 4, failures: 2, fetched: 0, relevant: 0 },
      { sourceId: "clean", fetches: 10, failures: 0, fetched: 5, relevant: 1 },
    ];
    mockServices = {
      autonomyInsights: {
        controls: async () => controlsStatus(),
        sourceHealth: async () => health,
      },
    };
    render(<SourceHealthPanel />);
    const table = within(await screen.findByRole("table", { name: "Source fetch health" }));
    const rows = table.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("Alpha Feed");
    expect(rows[0]).toHaveTextContent("Failing");
    expect(rows[0]).toHaveTextContent("HTTP 503");
    expect(rows[0]).toHaveTextContent("2026-11-01 08:30");
    expect(rows[1]).toHaveTextContent("Beta Feed");
    expect(rows[1]).toHaveTextContent("Quiet");
    // No drift flag, but failures: after the flagged ones, under the id it could not resolve.
    expect(rows[2]).toHaveTextContent("s9");
    expect(rows[2]).toHaveTextContent("Unsteady");
    expect(table.queryByText("clean")).toBeNull();
  });

  it("leaves out a source with a stray failure and no drift flag", async () => {
    mockServices = {
      autonomyInsights: {
        controls: async () => controlsStatus(),
        sourceHealth: async () => [
          { sourceId: "s1", fetches: 4000, failures: 3, fetched: 900, relevant: 0 },
        ],
      },
    };
    render(<SourceHealthPanel />);
    expect(
      await screen.findByText("No active source failed often or went quiet in the last 30 days."),
    ).toBeInTheDocument();
  });
});

describe("Decision ledger labels", () => {
  it("shows a known kind as its label", () => {
    expect(eventLabel("verification_run")).toBe("Verification run");
    expect(eventLabel("rule_probation_started")).toBe("Rule back on probation");
  });

  it("labels the assertion frame check kind", () => {
    expect(eventLabel("assertion_frame_check")).toBe("Assertion frame check");
  });

  it("shows an unknown kind as the raw kind", () => {
    expect(eventLabel("some_future_kind")).toBe("some_future_kind");
  });
});
