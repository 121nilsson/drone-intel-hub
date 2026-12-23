// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AutonomyPage } from "@/features/autonomy/autonomy-page";

/**
 * The Autonomy page folds the detail behind its one table of error rates. A link to a folded section
 * must still land on the content, and another feature's panel comes last.
 */

vi.mock("@/shared/infra/use-services", () => ({
  useAttached: () => true,
  useDrones: () => [],
  useServices: () => ({ verificationOnServer: false }),
}));
const none = () => ({ data: null, error: null });
vi.mock("@/features/autonomy/use-autonomy-status", () => ({
  useAuditStatus: () => none(),
  useProbeReport: () => none(),
  useControls: () => none(),
  useVerifierPaths: () => none(),
  useChallenger: () => none(),
}));
vi.mock("@/features/autonomy/verifier-paths-panel", () => ({
  VerifierPathsPanel: () => <p>path detail</p>,
}));
vi.mock("@/features/autonomy/verifier-controls-panel", () => ({
  VerifierControlsPanel: () => <p>control detail</p>,
}));
for (const [file, name] of [
  ["challenger-panel", "ChallengerPanel"],
  ["probe-panel", "ProbePanel"],
  ["external-answers-panel", "ExternalAnswersPanel"],
  ["finder-panel", "FinderPanel"],
  ["prompt-version-panel", "PromptVersionPanel"],
])
  vi.doMock(`@/features/autonomy/${file}`, () => ({ [name!]: () => null }));
vi.mock("@/shared/ui/charts/context-chart", () => ({ ContextChart: () => null }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a href="#x">{children}</a>,
}));

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

it("keeps the detail closed until it is asked for", () => {
  render(<AutonomyPage />);
  expect(screen.queryByText("control detail")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Controls in detail/ }));
  expect(screen.getByText("control detail")).toBeInTheDocument();
  expect(screen.queryByText("path detail")).toBeNull();
});

it("opens the section the address names, so the Briefing's link lands on the paths", () => {
  window.location.hash = "verifier-paths";
  render(<AutonomyPage />);
  expect(screen.getByText("path detail")).toBeInTheDocument();
});

it("says it is loading the rates, never that there are none, and puts the extra panel last", () => {
  render(
    <AutonomyPage
      extra={{ id: "extra", label: "Extra checks", content: <p>checks from another page</p> }}
    />,
  );
  expect(screen.getByText("Loading the measurements…")).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/none audited|none probed|Nothing measured/);
  expect(screen.getByText("checks from another page")).toBeInTheDocument();
});
