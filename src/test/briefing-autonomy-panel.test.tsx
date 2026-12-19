// @vitest-environment jsdom
import type { ReactNode } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AutonomyPanel } from "@/features/briefing/autonomy-panel";
import { KnownAnswersLine } from "@/features/briefing/known-answers-line";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    search,
  }: {
    children: ReactNode;
    to: string;
    search?: { kind: string };
  }) => <a href={search ? to + "?kind=" + search.kind : to}>{children}</a>,
}));
vi.mock("@/shared/infra/autonomy/ledger-window.functions", () => ({
  fetchLedgerWindowCounts: async () => ({
    status: "ok",
    counts: { alias_auto_applied: 5, alias_auto_unapplied: 2 },
  }),
}));
const probe = vi.hoisted(() => vi.fn());
vi.mock("@/shared/infra/evaluation/probes.functions", () => ({ fetchProbeReport: probe }));

afterEach(cleanup);

it("keeps the two ledger filters distinct when the compact counts use icons", async () => {
  render(<AutonomyPanel since={0} />);
  const applied = await screen.findByRole("link", { name: "5 applied" });
  const withdrawn = screen.getByRole("link", { name: "2 taken back" });
  expect(applied.getAttribute("href")).toBe("/ledger?kind=alias_auto_applied");
  expect(withdrawn.getAttribute("href")).toBe("/ledger?kind=alias_auto_unapplied");
  expect(screen.queryByRole("link", { name: "0 applied" })).toBeNull();
});
it.each([true, false])(
  "distinguishes insufficient evidence from excess errors (short=%s)",
  async (short) => {
    probe.mockResolvedValue({
      summary: {
        windowDays: 30,
        posts: 27,
        total: {
          checks: 27,
          wrong: short ? 0 : 6,
          units: 27,
          short,
          stillNeeded: 30,
          status: "over",
          bound: short ? 0.1 : 0.4,
        },
        strata: [],
      },
    });
    render(<KnownAnswersLine />);
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain(
      short ? "within budget so far" : "Known answers above budget",
    );
    if (short) expect(status.textContent).not.toContain("above budget");
  },
);
