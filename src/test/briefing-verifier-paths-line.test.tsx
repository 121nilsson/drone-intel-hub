// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import {
  PASS_PATH_INFO,
  PASS_PATH_RULES,
  type PassPathRule,
} from "@/entities/drone/verifier-paths";
import type { VerifierPathRow, VerifierPathsStatus } from "@/shared/contracts/verifier-paths";
import { fetchVerifierPaths } from "@/shared/infra/verification/verifier-paths.functions";
import { VerifierPathsLine } from "@/features/briefing/verifier-paths-line";

/** The Briefing's line about held verifier paths: said when a path is held, silent otherwise. */

vi.mock("@/shared/infra/verification/verifier-paths.functions", () => ({
  fetchVerifierPaths: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

const fetchPaths = vi.mocked(fetchVerifierPaths);

/** The read has been answered and its result drawn, so an empty page is not an unfinished one. */
const settled = async () => {
  await act(async () => {
    await fetchPaths.mock.results[0]!.value.catch(() => {});
  });
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const row = (rule: PassPathRule, over: Partial<VerifierPathRow> = {}): VerifierPathRow => ({
  rule,
  label: PASS_PATH_INFO[rule].label,
  meaning: PASS_PATH_INFO[rule].meaning,
  standing: { kind: "passing" },
  ownerReleased: false,
  look: {
    measurement: null,
    current: false,
    measuredAt: null,
    look: "not_measured",
    usablePosts: null,
    lookedAt: null,
  },
  aimedKinds: [],
  nothingCounts: false,
  claims: { onPath: 0, verified: 0, held: 0 },
  audit: { answered: 0, errors: 0, cannotTell: 0, upperBound: 1 },
  ...over,
});

const held = (rule: PassPathRule, claims: number): VerifierPathRow =>
  row(rule, {
    standing: { kind: "held", since: "2026-12-19T03:00:00.000Z", claimsAtHold: claims },
    claims: { onPath: claims + 5, verified: 5, held: claims },
  });

const status = (
  rows: Partial<Record<PassPathRule, VerifierPathRow>>,
  over: Partial<VerifierPathsStatus> = {},
): VerifierPathsStatus => ({
  available: true,
  version: "deterministic-28",
  switchOn: true,
  budget: 0.05,
  confidence: 0.95,
  minPosts: 60,
  maxPosts: 100,
  measuredAgainst: "",
  steers: "",
  paths: PASS_PATH_RULES.map((r) => rows[r] ?? row(r)),
  claimsWithoutRule: 0,
  claimsWithVerdict: 0,
  lastRunAt: null,
  ...over,
});

describe("the Briefing's line about held verifier paths", () => {
  it("says which path is held, since when and how many claims it leaves unconfirmed", async () => {
    fetchPaths.mockResolvedValue(status({ "identity.post": held("identity.post", 120) }));
    render(<VerifierPathsLine />);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Verifier path held: The only system the post names since 2026-12-19, 120 claims unconfirmed.",
    );
  });

  it("names every held path, with the singular for one claim", async () => {
    fetchPaths.mockResolvedValue(
      status({
        "identity.post": held("identity.post", 120),
        "identity.direct": held("identity.direct", 1),
      }),
    );
    render(<VerifierPathsLine />);
    const line = await screen.findByRole("status");
    expect(line).toHaveTextContent(
      "The only system the post names since 2026-12-19, 120 claims unconfirmed",
    );
    expect(line).toHaveTextContent("Named in the quote since 2026-12-19, 1 claim unconfirmed;");
  });

  it("counts the claims the hold turned uncertain before the hourly run has marked them", async () => {
    fetchPaths.mockResolvedValue(
      status({
        "identity.post": row("identity.post", {
          standing: { kind: "held", since: "2026-12-19T03:00:00.000Z", claimsAtHold: 80 },
        }),
      }),
    );
    render(<VerifierPathsLine />);
    expect(await screen.findByRole("status")).toHaveTextContent("80 claims unconfirmed");
  });

  it("is silent when nothing is held", async () => {
    fetchPaths.mockResolvedValue(status({}));
    const { container } = render(<VerifierPathsLine />);
    await settled();
    expect(container).toBeEmptyDOMElement();
  });

  it("is silent while the switch is off, because no marker stands then", async () => {
    fetchPaths.mockResolvedValue(
      status({ "identity.post": held("identity.post", 120) }, { switchOn: false }),
    );
    const { container } = render(<VerifierPathsLine />);
    await settled();
    expect(container).toBeEmptyDOMElement();
  });

  it("is silent without a database, but says a failed read", async () => {
    fetchPaths.mockResolvedValue(
      status({}, { available: false, reason: "no database configured" }),
    );
    const { container, unmount } = render(<VerifierPathsLine />);
    await settled();
    expect(container).toBeEmptyDOMElement();
    unmount();

    fetchPaths.mockResolvedValue(status({}, { available: false, reason: "connection refused" }));
    render(<VerifierPathsLine />);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "The verifier's held paths could not be read: connection refused",
    );
    cleanup();

    fetchPaths.mockRejectedValue(new Error("boom"));
    render(<VerifierPathsLine />);
    expect(await screen.findByRole("status")).toHaveTextContent("could not be read: boom");
  });
});
