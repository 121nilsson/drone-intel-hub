// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { VerifierControlsStatus } from "@/shared/contracts/verification";
import type { ChallengerStatus } from "@/shared/contracts/challenger-report";
import type { VerifierPathsStatus } from "@/shared/contracts/verifier-paths";
import type { ProbeReport, ProbeTally } from "@/shared/infra/evaluation/probe-strata";
import type { ProbeRow } from "@/shared/contracts/probe-repo";
import type { FinderReport, FinderRow } from "@/shared/infra/autonomy/finders";
import { ChainOverview } from "@/features/autonomy/autonomy-overview";
import { ErrorBudgets } from "@/features/autonomy/error-budgets";
import { ProbePanel } from "@/features/autonomy/probe-panel";
import { FinderPanel } from "@/features/autonomy/finder-panel";

/**
 * The top of the Autonomy page and the panels that fold their long tables: the chain's steps, the
 * error budgets against the budget line, known answers grouped by post, and who found the errors.
 */

let controls: VerifierControlsStatus;
let challenger: ChallengerStatus;
let paths: VerifierPathsStatus;
let probes: ProbeReport;
let finders: FinderReport;

vi.mock("@/shared/infra/use-services", () => ({
  useServices: () => ({ autonomyInsights: { controls: async () => controls } }),
  useDrones: () => [],
  useAttached: () => true,
}));
vi.mock("@/shared/infra/verification/challenger.functions", () => ({
  fetchChallengerStatus: async () => challenger,
}));
vi.mock("@/shared/infra/verification/verification.functions", () => ({
  fetchAuditStatus: async () => ({ available: false }),
}));
vi.mock("@/shared/infra/verification/verifier-paths.functions", () => ({
  fetchVerifierPaths: async () => paths,
}));
vi.mock("@/shared/infra/evaluation/probes.functions", () => ({
  fetchProbeReport: async () => probes,
}));
vi.mock("@/shared/infra/autonomy/finders.functions", () => ({
  fetchFinderReport: async () => finders,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a href="#x">{children}</a>,
}));

afterEach(cleanup);

const summary = (supported: number, unsupported: number, bound: number) => ({
  asked: supported + unsupported,
  supported,
  unsupported,
  uncertain: 0,
  falseSupportBound: bound,
});

const tally = (over: Partial<ProbeTally> = {}): ProbeTally => ({
  checks: 81,
  units: 43,
  wrongUnits: 5,
  ok: 50,
  missed: 20,
  wrong: 11,
  figures: 35,
  figuresFound: 17,
  bound: 0.171,
  status: "over",
  short: false,
  stillNeeded: 0,
  ...over,
});

const probeRow = (fixtureId: string, result: ProbeRow["result"], expected: string): ProbeRow =>
  ({
    fixtureId,
    result,
    expected,
    kind: "figure",
    detail: result === "wrong" ? "produced, but on Shadowfin" : "another value under the same key",
    route: "deepseek + glm",
    probedAt: "2026-12-13T22:39:00.000Z",
    runId: "r",
    fixtureKind: "mutation",
    language: "en",
    outcome: "queued",
  }) as ProbeRow;

function seed() {
  controls = {
    summary: summary(9, 577, 0.027),
    wrongSystem: summary(0, 351, 0.008),
    trueControls: {
      asked: 350,
      supported: 312,
      falseObjections: 5,
      missed: 33,
      falseObjectionBound: 0.033,
    },
    realErrors: [],
    strata: [],
  };
  challenger = {
    options: [],
    families: [],
    challenged: 55,
    contradicted: 47,
    backed: 0,
    waiting: 1,
  };
  paths = {
    available: true,
    version: "deterministic-28",
    switchOn: true,
    budget: 0.05,
    confidence: 0.95,
    minPosts: 60,
    maxPosts: 100,
    measuredAgainst: "",
    steers: "",
    paths: [],
    claimsWithoutRule: 0,
    claimsWithVerdict: 0,
    auditAvailable: true,
    lastRunAt: null,
  };
  probes = {
    summary: { windowDays: 30, posts: 26, total: tally(), strata: [] },
    outdated: 3,
    problems: [
      probeRow("0066f426-aa9", "wrong", "length = 7 m"),
      probeRow("0066f426-aa9~unit", "wrong", "length = 7 m"),
      probeRow("0066f426-aa9~unit", "wrong", "payload = 300 kg"),
      probeRow("148a384a-199~unit", "missed", "payload = 2 kg"),
    ],
  };
}

describe("The chain a claim passes", () => {
  it("splits the checked claims and says what each step does now", async () => {
    seed();
    render(
      <ChainOverview
        coverage={{
          unverified: 0,
          analyst: 0,
          checked: 3905,
          verified: 1041,
          rejected: 303,
          uncertain: 2561,
        }}
        decided={0.34}
        medianSources={1}
        ranAt={null}
      />,
    );
    expect(
      screen.getByRole("img", { name: /1041 verified, 303 rejected, 2561 uncertain/ }),
    ).toBeInTheDocument();
    expect(await screen.findByText("No controls decided yet, so no vote")).toBeInTheDocument();
    expect(await screen.findByText("Takes nothing out yet")).toBeInTheDocument();
    expect(await screen.findByText("0 held")).toBeInTheDocument();
    expect(screen.getByText("Too few posts to measure")).toBeInTheDocument();
  });

  it("says the brake measures nothing while its switch is off", async () => {
    seed();
    paths = { ...paths, switchOn: false };
    render(
      <ChainOverview
        coverage={{ unverified: 0, analyst: 0, checked: 0, verified: 0, rejected: 0, uncertain: 0 }}
        decided={0}
        medianSources={0}
        ranAt={null}
      />,
    );
    expect(await screen.findByText("Switch off: measures nothing")).toBeInTheDocument();
  });
});

describe("Error budgets", () => {
  const opened = vi.fn();
  const rowOf = async (what: string) =>
    (await screen.findByRole("button", { name: new RegExp(what) })).closest("tr")!;

  it("draws each rate against the budget, with cases, errors, bound and what it steers", async () => {
    seed();
    render(<ErrorBudgets onOpen={opened} />);
    expect(
      await screen.findByRole("img", {
        name: /files a false figure or the wrong system: 5 of 43 posts, at most 17\.1%, budget 5%/,
      }),
    ).toBeInTheDocument();
    const chain = within(await rowOf("The chain files a false figure"));
    expect(chain.getByText("43")).toBeInTheDocument();
    expect(chain.getByText("over budget")).toBeInTheDocument();
    expect(chain.getByText(/Withdraws a model route/)).toBeInTheDocument();
    expect(
      within(await rowOf("supports an altered figure")).getByText("within budget"),
    ).toBeInTheDocument();
  });

  it("does not call a clean record over budget when it only lacks cases", async () => {
    seed();
    controls = { ...controls, wrongSystem: summary(0, 22, 0.127) };
    render(<ErrorBudgets onOpen={opened} />);
    expect(
      within(await rowOf("supports a wrong system")).getByText("too few to show it"),
    ).toBeInTheDocument();
  });

  it("explains a rate and leads to its section when its row is opened", async () => {
    seed();
    render(<ErrorBudgets onOpen={opened} />);
    const button = await screen.findByRole("button", { name: /supports a wrong system/ });
    expect(screen.queryByText(/can only take a vote away/)).toBeNull();
    fireEvent.click(button);
    expect(screen.getByText(/can only take a vote away/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: /The controls, per family/ }));
    expect(opened).toHaveBeenCalledWith("controls");
  });
});

describe("Known answers through the chain", () => {
  it("says how many checks are left out, and nothing when none is", async () => {
    seed();
    const { unmount } = render(<ProbePanel />);
    expect(await screen.findByText(/Left out: 3 checks of the git corpus/)).toBeInTheDocument();
    unmount();
    probes = { ...probes, outdated: 0 };
    render(<ProbePanel />);
    await screen.findByText(/posts, last 30 days/);
    expect(screen.queryByText(/Left out/)).toBeNull();
  });

  it("groups the failed checks by post, wrong first, with the post's versions", async () => {
    seed();
    render(<ProbePanel />);
    const table = within(
      await screen.findByRole("table", { name: "Known-answer checks that failed, by post" }),
    );
    const rows = table.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText("Wrong")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("2 versions of it")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("3")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Missed")).toBeInTheDocument();
    // Each check is still there, one fold away.
    expect(screen.queryByRole("table", { name: "Known-answer checks that failed" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Each check that did not come out right/ }));
    expect(
      screen.getByRole("table", { name: "Known-answer checks that failed" }),
    ).toBeInTheDocument();
  });
});

describe("Who found the errors", () => {
  const row = (applied: string, made: number, self: number): FinderRow =>
    ({
      applied,
      made,
      takenBack: {
        analyst: 0,
        probe: 0,
        external: 0,
        ai_brake: 0,
        self_recheck: self,
        invariant: 0,
        breaker: 0,
        other: 0,
      },
      independent: 0,
      bound: 0.01,
      truncated: false,
    }) as FinderRow;

  it("says how many an independent finder found, hides zero columns and folds untouched kinds", async () => {
    seed();
    finders = {
      windowDays: 30,
      budget: 0.05,
      rows: [row("reader_supported", 519, 204), row("entry_scoped", 292, 0)],
    };
    render(<FinderPanel />);
    expect(await screen.findByText(/of 811 decisions/)).toBeInTheDocument();
    expect(screen.getByText(/204 by the loop's own recheck/)).toBeInTheDocument();
    const table = within(
      screen.getByRole("table", { name: "Decisions taken back, by who found the error" }),
    );
    expect(table.getByText("Taken back by the loop")).toBeInTheDocument();
    expect(table.queryByText("Breaker")).toBeNull();
    expect(table.getAllByRole("row")).toHaveLength(2);
    expect(
      screen.getByRole("button", { name: /1 kind of decision nobody took back/ }),
    ).toBeInTheDocument();
  });
});
