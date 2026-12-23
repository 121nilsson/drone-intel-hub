// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AutonomyPage } from "@/features/autonomy/autonomy-page";

vi.mock("@/shared/infra/use-services", () => ({
  useAttached: () => false,
  useDrones: () => [],
  useServices: () => ({ verificationOnServer: false }),
}));
vi.mock("@/features/autonomy/use-autonomy-status", () => ({
  useProbeReport: () => ({ data: undefined }),
  useAuditStatus: () => ({ data: undefined }),
}));

afterEach(cleanup);

it("says it is loading, not that nothing is decided, until the store attaches", () => {
  render(<AutonomyPage />);
  expect(screen.getByRole("status").textContent).toContain("Loading autonomy");
  expect(document.body.textContent).not.toMatch(/of 0|no server database/);
});
