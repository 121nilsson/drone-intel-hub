// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { HeldVerifierPaths } from "@/shared/contracts/verifier-paths";
import { fetchHeldVerifierPaths } from "@/shared/infra/verification/verifier-paths.functions";
import { VerifierPathsLine } from "@/features/briefing/verifier-paths-line";

/** The Briefing's line about held verifier paths: said when a path is held, silent otherwise. */

vi.mock("@/shared/infra/verification/verifier-paths.functions", () => ({
  fetchHeldVerifierPaths: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

const fetchHeld = vi.mocked(fetchHeldVerifierPaths);

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

/** The read has been answered and its result drawn, so an empty page is not an unfinished one. */
const settled = async () => {
  await act(async () => {
    await fetchHeld.mock.results[0]!.value.catch(() => {});
  });
};

const held = (
  rule: "identity.post" | "identity.direct",
  claims: number,
): Extract<HeldVerifierPaths, { available: true }>["held"][number] => ({
  rule,
  since: "2026-12-19T03:00:00.000Z",
  version: "deterministic-28",
  claims,
});

const ok = (paths: ReturnType<typeof held>[], switchOn = true): HeldVerifierPaths => ({
  available: true,
  switchOn,
  held: paths,
});

describe("the Briefing's line about held verifier paths", () => {
  it("says which path is held, since when and how many claims it left unconfirmed", async () => {
    fetchHeld.mockResolvedValue(ok([held("identity.post", 120)]));
    render(<VerifierPathsLine />);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Verifier path held: \u201cThe system the post was last naming\u201d since 2026-12-19, 120 claims unconfirmed.",
    );
  });

  it("names every held path, with the singular for one claim", async () => {
    fetchHeld.mockResolvedValue(ok([held("identity.post", 120), held("identity.direct", 1)]));
    render(<VerifierPathsLine />);
    const line = await screen.findByRole("status");
    expect(line).toHaveTextContent(
      "\u201cThe system the post was last naming\u201d since 2026-12-19, 120 claims unconfirmed",
    );
    expect(line).toHaveTextContent(
      "\u201cNamed in the quote\u201d since 2026-12-19, 1 claim unconfirmed.",
    );
  });

  it("is silent when nothing is held", async () => {
    fetchHeld.mockResolvedValue(ok([]));
    const { container } = render(<VerifierPathsLine />);
    await settled();
    expect(container).toBeEmptyDOMElement();
  });

  it("is silent while the switch is off, because no marker stands then", async () => {
    fetchHeld.mockResolvedValue(ok([held("identity.post", 120)], false));
    const { container } = render(<VerifierPathsLine />);
    await settled();
    expect(container).toBeEmptyDOMElement();
  });

  it("is silent without a database", async () => {
    fetchHeld.mockResolvedValue({
      available: false,
      cause: "no_database",
      reason: "no database configured",
    });
    const { container } = render(<VerifierPathsLine />);
    await settled();
    expect(container).toBeEmptyDOMElement();
  });

  it("says a failed read, whether the server reports it or the call throws", async () => {
    fetchHeld.mockResolvedValue({
      available: false,
      cause: "failed",
      reason: "connection refused",
    });
    render(<VerifierPathsLine />);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "The verifier's held paths could not be read: connection refused",
    );
    cleanup();
    fetchHeld.mockReset();
    fetchHeld.mockRejectedValue(new Error("boom"));
    render(<VerifierPathsLine />);
    expect(await screen.findByRole("status")).toHaveTextContent("could not be read: boom");
  });
});
