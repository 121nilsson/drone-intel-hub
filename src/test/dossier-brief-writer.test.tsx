// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drone } from "@/entities/drone/types";
import { DossierSummary } from "@/features/dossier/dossier-summary";
import { briefFields, briefStatus, briefWriter } from "@/shared/infra/dossier-brief";
import { SEED_DRONES } from "@/entities/drone/seed";
import type { useServices } from "@/shared/infra/use-services";

const { generate, translate } = vi.hoisted(() => ({ generate: vi.fn(), translate: vi.fn() }));
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<object>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@/shared/infra/ai-proxy.functions", () => ({
  generateSystemSummary: generate,
  translateText: translate,
}));
vi.mock("@/shared/infra/use-services", () => ({ useAttached: () => true, useServices: vi.fn() }));

const brief = {
  overview: "A loitering munition.",
  verified: [],
  caveats: [],
  provenance: [],
  nextChecks: [],
};
const { llmBrief: _b, llmSummary: _s, llmSummaryFingerprint: _f, ...bare } = SEED_DRONES[0]!;
const missing: Drone = { ...bare, summary: "A long range attack drone used by the army." };
/** A brief whose facts have changed since: the state that was rewritten at nearly every visit. */
const outdated: Drone = {
  ...missing,
  ...briefFields(brief, "facts of another day", "2026-12-01T00:00:00.000Z"),
};

const open = (drone: Drone, writer: "job" | "page" | "button") => {
  const upsert = vi.fn();
  const svc = { aiConfigured: true, briefWriter: writer, drones: { get: () => drone, upsert } };
  render(<DossierSummary drone={drone} svc={svc as unknown as ReturnType<typeof useServices>} />);
  return upsert;
};

beforeEach(() => {
  generate.mockReset().mockResolvedValue({ ok: true, brief });
  translate.mockReset().mockResolvedValue({ ok: true, translated: "An attack drone." });
});
afterEach(cleanup);

describe("who writes a dossier brief", () => {
  it("is nobody but the button when the switch is off, with or without a job", () => {
    expect(briefWriter(false, true)).toBe("button");
    expect(briefWriter(false, false)).toBe("button");
    expect(briefWriter(true, true)).toBe("job");
    expect(briefWriter(true, false)).toBe("page");
  });

  it("starts from entries that do need a brief", () => {
    expect(briefStatus(missing).state).toBe("missing");
    expect(briefStatus(outdated).state).toBe("changed");
  });

  it.each([
    ["missing", missing, "Generate AI brief"],
    ["outdated", outdated, "Regenerate AI brief"],
  ])("opening a page with a %s brief calls no model until the button", async (_, drone, label) => {
    const upsert = open(drone, "button");
    const button = await screen.findByRole("button", { name: label });
    expect(generate).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(upsert).toHaveBeenCalledTimes(1));
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("says that the facts have changed and that a new brief is asked for", async () => {
    open(outdated, "button");
    expect(await screen.findByText(/written only when you ask for one/)).toBeTruthy();
  });

  it("offers the button beside a translated summary too, where it was missing", async () => {
    open({ ...missing, summary: "Ударный беспилотник.", summaryEnglish: "A drone." }, "button");
    fireEvent.click(await screen.findByRole("button", { name: "Generate AI brief" }));
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
  });

  it("waits with the button until a translation has landed, which changes the facts", async () => {
    let land = (_: unknown) => {};
    translate.mockReturnValue(new Promise((resolve) => (land = resolve)));
    open({ ...missing, summary: "Ударный беспилотник большой дальности." }, "button");
    expect(await screen.findByText(/Translating summary/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Generate AI brief" })).toBeNull();
    land({ ok: true, translated: "A long range attack drone." });
    expect(await screen.findByRole("button", { name: "Generate AI brief" })).toBeTruthy();
    expect(generate).not.toHaveBeenCalled();
  });

  it("leaves the brief to the job when the job writes them", async () => {
    open(outdated, "job");
    expect(await screen.findByText(/A new brief waits its turn/)).toBeTruthy();
    expect(generate).not.toHaveBeenCalled();
  });

  it("still writes one on opening where the switch is on and no job can run", async () => {
    open(missing, "page");
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
  });
});
