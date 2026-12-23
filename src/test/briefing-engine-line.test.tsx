// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EngineLine } from "@/features/briefing/engine-line";

/** The Briefing's one line about the system's own work. */

const { ledger, probe, held } = vi.hoisted(() => ({
  ledger: vi.fn(),
  probe: vi.fn(),
  held: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock("@/shared/infra/autonomy/ledger-window.functions", () => ({
  fetchLedgerWindowCounts: ledger,
}));
vi.mock("@/shared/infra/evaluation/probes.functions", () => ({ fetchProbeReport: probe }));
vi.mock("@/shared/infra/verification/verifier-paths.functions", () => ({
  fetchHeldVerifierPaths: held,
}));

const stratum = (over: object) => ({
  summary: { total: { status: "within", ...over }, strata: [] },
});
const paths = (rules: string[], switchOn = true) => ({
  available: true,
  switchOn,
  held: rules.map((rule) => ({ rule, since: "2026-12-19T03:00:00Z", version: "v", claims: 1 })),
});

beforeEach(() => {
  ledger.mockResolvedValue({
    status: "ok",
    counts: { alias_auto_applied: 290, scope_auto_applied: 1, alias_auto_unapplied: 17 },
  });
  probe.mockResolvedValue(stratum({}));
  held.mockResolvedValue(paths([]));
});
afterEach(cleanup);

const line = async () => (await screen.findByRole("status")).textContent;

describe("the briefing's engine line", () => {
  it("says how much was changed and taken back, and links to Autonomy", async () => {
    render(<EngineLine since={0} />);
    expect(await line()).toBe(
      "Engine, last 7 days: 291 changes, 17 taken back, nothing to look at",
    );
    expect(screen.getByRole("link").getAttribute("href")).toBe("/autonomy");
  });

  it("names what to look at: known answers above budget and each held path", async () => {
    probe.mockResolvedValue(stratum({ status: "over", short: false }));
    held.mockResolvedValue(paths(["identity.post"]));
    render(<EngineLine since={0} />);
    expect(await line()).toContain(
      "2 things to look at (known answers above budget; verifier path held: The only system the post names)",
    );
  });

  it("does not raise a thin sample or a hold while its switch is off", async () => {
    probe.mockResolvedValue(stratum({ status: "over", short: true }));
    held.mockResolvedValue(paths(["identity.post"], false));
    render(<EngineLine since={0} />);
    expect(await line()).toContain("nothing to look at");
  });

  it("does not say there is nothing to look at when a check could not be read", async () => {
    held.mockRejectedValue(new Error("boom"));
    render(<EngineLine since={0} />);
    const text = await line();
    expect(text).not.toContain("nothing to look at");
    expect(text).toContain("Not all of its checks could be read");
  });

  it("says a ledger that cannot be read, and is not drawn without a database", async () => {
    ledger.mockRejectedValue(new Error("connection refused"));
    render(<EngineLine since={0} />);
    expect(await line()).toContain("the ledger could not be read: connection refused");
    cleanup();
    ledger.mockResolvedValue({ status: "no_db" });
    const { container } = render(<EngineLine since={1} />);
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });
});
