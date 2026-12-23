// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ProvidersPanel } from "@/features/autonomy/performance/providers-panel";
import { SettingsPage } from "@/features/settings/settings-page";
import { useServices } from "@/shared/infra/use-services";
import type { ProviderEnvConfig, ProviderStatus } from "@/shared/contracts/ai";

/**
 * The routing panels are diagnostics, so what they must never do is quietly mislead: no provider
 * with a key, or a tier that silently changes model when its provider goes down, both have to be
 * visible rather than inferred. Rendering is the only way to be sure the facts reach the operator.
 */

vi.mock("@/shared/infra/use-services", () => ({ useServices: () => mockServices }));
// The page reads the model choice report; it stays loading here, off the network.
vi.mock("@/shared/infra/autonomy/model-route-report.functions", () => ({
  fetchModelRouteReport: () => new Promise(() => {}),
}));

// The thresholds count the stored readings; without a server there are none to count.
vi.mock("@/shared/infra/storage/store.functions", () => ({ fetchReadingCounts: async () => null }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a href="#x">{children}</a>,
}));

vi.mock("@/shared/infra/services", () => ({
  DEFAULT_SETTINGS: {
    baseUrl: "",
    apiKey: "",
    tier1Model: "",
    tier2Model: "",
    translateModel: "",
    escalationThreshold: 0.6,
    autoMergeThreshold: 0.85,
    autoPromoteThreshold: 0.9,
    autoDiscardThreshold: 0.25,
    heuristicFirst: true,
  },
}));

let mockServices: ReturnType<typeof buildServices>;

function buildServices(providerEnv: ProviderEnvConfig | null) {
  return {
    settings: {
      baseUrl: "",
      apiKey: "",
      tier1Model: providerEnv?.tier1Model ?? "",
      tier2Model: providerEnv?.tier2Model ?? "",
      translateModel: "",
      escalationThreshold: 0.6,
      autoMergeThreshold: 0.85,
      autoPromoteThreshold: 0.9,
      autoDiscardThreshold: 0.25,
      heuristicFirst: true,
    },
    aiKeyFromEnv: false,
    aiFromEnv: true,
    providerEnv,
  } as unknown as ReturnType<typeof useServices>;
}

const provider = (name: string, over: Partial<ProviderStatus> = {}) => ({
  name,
  baseUrl: `https://${name}.test/v1`,
  defaultModel: `${name}/default-model`,
  tier1Model: `${name}/tier1-model`,
  tier2Model: `${name}/tier2-model`,
  priority: 10,
  hasKey: true,
  keyEnv: `${name.toUpperCase()}_API_KEY`,
  ...over,
});

const routing = (over: Partial<NonNullable<ProviderEnvConfig["routing"]>> = {}) => ({
  providers: [provider("nvidia"), provider("groq")],
  available: ["nvidia", "groq"],
  multiProvider: true,
  strategy: "priority" as const,
  routes: [
    { tier: "tier1" as const, primary: "groq", fallbacks: ["nvidia"] },
    { tier: "tier2" as const, primary: "nvidia", fallbacks: ["groq"] },
  ],
  ...over,
});

const renderWith = (providerEnv: ProviderEnvConfig | null) => {
  mockServices = buildServices(providerEnv);
  // The provider table is on the AI performance page; the chain that names them is on Settings.
  return render(
    <>
      <SettingsPage />
      <ProvidersPanel env={providerEnv} />
    </>,
  );
};

// Scope provider assertions to the provider table, apart from the model chain above it.
const providerTable = () => within(screen.getByRole("table", { name: "Providers" }));
/** A role's line in the model chain, as text. */
const chain = (role: string) =>
  screen.getByText(role, { selector: "dt" }).nextElementSibling?.textContent ?? "";
const NAMESPACE_NOTE = /only in .* catalogue/;

describe("Settings: providers and the model chain", () => {
  it("links to the design system from Appearance even without provider data", () => {
    renderWith(null);
    expect(screen.getByRole("link", { name: /Design system/ })).toHaveAttribute(
      "href",
      "/design-system",
    );
  });

  it("lists every provider with its base URL, default model and whether its key is set", () => {
    renderWith({ hasKey: true, routing: routing() });

    const table = providerTable();
    expect(table.getByText("nvidia")).toBeTruthy();
    expect(table.getByText("groq")).toBeTruthy();
    expect(table.getByText("https://nvidia.test/v1")).toBeTruthy();
    // The provider has its own column, so its namespace is not repeated on the model.
    expect(table.getAllByText("default-model")).toHaveLength(2);
    expect(table.getAllByText("Set")).toHaveLength(2);
    expect(table.getByText("NVIDIA_API_KEY")).toBeTruthy();
  });

  it("shows each tier's model first and the fallbacks in the order they are tried", () => {
    renderWith({
      hasKey: true,
      tier1Model: "nvidia/nemotron-3-super-120b-a12b",
      routing: routing(),
    });

    // The first provider is handed the configured model; each fallback its own model.
    expect(chain("Tier 1")).toBe(
      "nvidianemotron-3-super-120b-a12b(tried first)thengroqtier1-model",
    );
    expect(chain("Tier 2")).toBe("nvidiatier2-model(tried first)thengroqtier2-model");
  });

  it("greys out a provider with a key that the server skips, and counts only those in use", () => {
    renderWith({
      hasKey: true,
      routing: routing({ available: ["groq"], multiProvider: false }),
    });

    expect(providerTable().getByText("Set, skipped by AI_SKIP_PROVIDERS")).toBeTruthy();
    expect(screen.getByText("Providers in use").nextElementSibling?.textContent).toBe("1 of 2");
    expect(chain("Tier 1")).toBe("groqtier1-model(tried first)");
  });

  it("keeps the configured order, which routing does not use, behind a disclosure", () => {
    renderWith({ hasKey: true, routing: routing() });

    expect(screen.queryByText("groq → nvidia")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Configured order, not used for routing/ }));
    expect(screen.getByText("groq → nvidia")).toBeTruthy();
  });

  it("warns that a namespaced model quietly changes when its provider goes down", () => {
    renderWith({
      hasKey: true,
      tier1Model: "nvidia/nemotron-3-super-120b-a12b",
      routing: routing(),
    });

    expect(screen.getByText(NAMESPACE_NOTE).textContent).toContain(
      "switches to the fallbacks above without a notice",
    );
  });

  it("does not raise that warning for a bare model id", () => {
    renderWith({ hasKey: true, tier1Model: "gpt-4o-mini", routing: routing() });

    expect(chain("Tier 1")).toContain("gpt-4o-mini");
    expect(screen.queryByText(NAMESPACE_NOTE)).toBeNull();
  });

  it("does not raise it when only one provider is configured", () => {
    renderWith({
      hasKey: true,
      tier1Model: "nvidia/nemotron-3-super-120b-a12b",
      routing: routing({
        providers: [provider("nvidia")],
        available: ["nvidia"],
        multiProvider: false,
      }),
    });

    expect(screen.getByText("Single provider")).toBeTruthy();
    expect(screen.queryByText(NAMESPACE_NOTE)).toBeNull();
  });

  it("says plainly when no provider has a key", () => {
    renderWith({
      hasKey: false,
      routing: routing({
        providers: [provider("nvidia", { hasKey: false, keyEnv: "NVIDIA_API_KEY" })],
        available: [],
        multiProvider: false,
      }),
    });

    expect(screen.getByText(/No provider has a key set/)).toBeTruthy();
    expect(providerTable().getByText("No key")).toBeTruthy();
    expect(chain("Tier 1")).toBe("Built-in local extraction");
  });

  it("explains itself when the server reported no provider table", () => {
    renderWith({ hasKey: false });

    expect(screen.getByText(/did not report a provider table/)).toBeTruthy();
    expect(
      screen.getByText(/has not reported its providers yet, so the fallbacks are unknown/),
    ).toBeTruthy();
  });

  // A provider without a key must still be listed - an operator cannot set a variable for a
  // provider they cannot see.
  it("lists providers that have no key yet", () => {
    renderWith({
      hasKey: false,
      routing: routing({
        providers: [provider("nvidia"), provider("groq", { hasKey: false })],
        available: ["nvidia"],
        multiProvider: false,
      }),
    });

    expect(providerTable().getByText("groq")).toBeTruthy();
    expect(providerTable().getByText("No key")).toBeTruthy();
  });
});
