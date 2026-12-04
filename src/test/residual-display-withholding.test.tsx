import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { fireEvent, within } from "@testing-library/react";
import { act } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import { BriefingPage } from "@/features/briefing/briefing-page";
import { CatalogPage } from "@/features/catalog/catalog-page";
import { DossierPage } from "@/features/dossier/dossier-page";
import { Ctx, type Services } from "@/shared/infra/services-context";
import {
  RelatedRail,
  RelatedToast,
  RelatedInlineToast,
  RelatedChips,
} from "@/shared/ui/intel-graph";
import type { GraphEdge } from "@/shared/ui/intel-graph/intel-graph.contracts";

const { fetchSummary, generateSummary } = vi.hoisted(() => ({
  fetchSummary: vi.fn(),
  generateSummary: vi.fn(),
}));
vi.mock("@/shared/infra/briefing.functions", () => ({
  fetchBriefingExecutiveSummary: fetchSummary,
  storeBriefingExecutiveSummary: vi.fn(),
}));
vi.mock("@/shared/infra/ai-proxy.functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/infra/ai-proxy.functions")>()),
  generateSystemSummary: generateSummary,
}));
vi.mock("@/shared/ui/use-seen", () => ({ useSeen: () => [null, true] }));
vi.mock("@/shared/ui/intel-graph/useRelatedIntel", () => ({
  useRelatedIntel: (sourceId: string) => ({ edges: edges.slice(0, 1), sourceId, computedAt: 0 }),
}));

const date = "2024-01-01T00:00:00.000Z";
const cacheKey = "dti.briefing.summary.v1";
const withheld =
  /WITHHELD|spec dispute|check failed|contradiction check|87% decided|28 outlets agree|\+1 more|2 connections/i;
const claim: SpecClaim = {
  source: "Workshop log A",
  date,
  value: "12 kg",
  evidence: "Original workshop note",
  verification: {
    state: "rejected",
    checks: [
      {
        id: "bench",
        kind: "bounds",
        verdict: "fail",
        applicable: true,
        detail: "WITHHELD stored check",
        at: date,
        verifierVersion: "WITHHELD version",
      },
    ],
    confidence: 0,
    coverage: 0.87,
    independentSources: 28,
    verifierVersion: "WITHHELD version",
    at: date,
  },
  adjudication: { verdict: "outlier", confidence: 0.8, at: date, reason: "WITHHELD contradiction" },
};

const counter: Drone = {
  id: "alpha",
  name: "Workshop Counter Alpha",
  aliases: [],
  domain: "Land",
  origin: "US",
  operators: [],
  propulsion: "Unknown",
  summary: "WITHHELD fallback summary",
  summaryEnglish: "WITHHELD cached translation",
  llmSummary: "WITHHELD plain generated summary",
  llmBrief: {
    overview: "WITHHELD structured overview",
    verified: ["WITHHELD verified list"],
    caveats: ["WITHHELD caveat"],
    provenance: ["WITHHELD generated provenance"],
    nextChecks: ["WITHHELD next check"],
  },
  specs: [
    {
      key: "bench_weight",
      label: "Bench weight",
      unit: "kg",
      discoveredBy: "seed",
      claims: [
        claim,
        {
          ...claim,
          source: "Workshop log B",
          review: { at: date, by: "analyst", verdict: "confirmed" },
        },
      ],
    },
  ],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: date,
  updatedAt: date,
};

const edges: GraphEdge[] = [
  {
    type: "spec-dispute",
    targetId: "bench_weight",
    targetLabel: "WITHHELD related target",
    strength: 0.91,
    evidence: ["WITHHELD tooltip and related evidence"],
    deepLink: { route: "/systems/alpha", hash: "WITHHELD" },
  },
  {
    type: "lineage",
    targetId: "beta",
    targetLabel: "Workshop Counter Beta",
    strength: 0.84,
    evidence: ["Workshop register"],
    deepLink: { route: "/systems/beta" },
  },
];

function makeRouter(initial: string) {
  const root = createRootRoute({ component: Outlet });
  const dossier = createRoute({
    getParentRoute: () => root,
    path: "/systems/$id",
    component: function Dossier() {
      return <DossierPage id={dossier.useParams().id} />;
    },
  });
  const catalog = createRoute({
    getParentRoute: () => root,
    path: "/catalog",
    component: () => <CatalogPage url={{}} setUrl={() => {}} />,
  });
  const briefing = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: BriefingPage,
  });
  const dispatches = createRoute({ getParentRoute: () => root, path: "/dispatches" });
  return createRouter({
    routeTree: root.addChildren([dossier, catalog, briefing, dispatches]),
    history: createMemoryHistory({ initialEntries: [initial] }),
  });
}

it("withholds stored and generated results through hydration, provenance, and navigation", async () => {
  const snapshot = structuredClone(counter);
  const localSummary = JSON.stringify({
    summary: "WITHHELD browser summary",
    generatedAt: Date.now(),
  });
  localStorage.setItem(cacheKey, localSummary);
  const viewKey = "drone-intel:view:catalog-view";
  localStorage.removeItem(viewKey);
  fetchSummary.mockRejectedValue(new Error("WITHHELD shared refresh failure"));
  generateSummary.mockResolvedValue({ ok: false, error: "WITHHELD generated refresh failure" });
  const staleRecords = [snapshot];
  const empty: [] = [];
  const repo = (items: unknown[]) => ({ list: () => items, subscribe: () => () => {} });
  const services = {
    drones: { ...repo(staleRecords), search: () => staleRecords, upsert: vi.fn() },
    dispatches: repo(empty),
    sources: repo(empty),
    procurements: repo(empty),
    catalog: {},
    settings: {},
    seed: { drones: staleRecords, dispatches: empty, sources: empty, procurements: empty },
    attached: true,
    aiConfigured: true,
  } as unknown as Services;
  const router = makeRouter("/systems/alpha");
  await router.load();
  const app = (value: Services) => (
    <Ctx.Provider value={value}>
      <RouterProvider router={router} />
    </Ctx.Provider>
  );
  const html = renderToString(app(services));
  expect(html).toContain("Workshop Counter Alpha");
  expect(html).toContain("Summary unavailable");
  expect(html).not.toMatch(withheld);

  const container = document.createElement("div");
  container.innerHTML = html;
  document.body.appendChild(container);
  const rendered: string[] = [];
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      rendered.push(mutation.oldValue ?? "");
      for (const node of mutation.addedNodes) {
        rendered.push(node instanceof Element ? node.outerHTML : (node.textContent ?? ""));
      }
    }
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    characterDataOldValue: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: ["title", "href", "aria-label"],
  });
  const onRecoverableError = vi.fn();
  const page = within(container);
  let root: Root | undefined;
  try {
    await act(async () => {
      root = hydrateRoot(container, app(services), { onRecoverableError });
    });
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(generateSummary).toHaveBeenCalled();
    expect(page.getByText("Summary unavailable")).toBeInTheDocument();
    expect(container.innerHTML).not.toMatch(withheld);

    // Both responsive layouts render a provenance button for this claim.
    const [claimButton] = page.getAllByTitle("Open provenance: Workshop log A");
    if (!claimButton) throw new Error("Missing provenance button");
    await act(async () => fireEvent.click(claimButton));
    const sheet = within(document.body).getByRole("dialog");
    expect(within(sheet).getByText("Automated checks")).toBeInTheDocument();
    expect(within(sheet).getByText("Current result unavailable")).toBeInTheDocument();
    expect(within(sheet).getByText(/Original workshop note/)).toBeInTheDocument();
    expect(sheet.innerHTML).not.toMatch(withheld);
    await act(async () => fireEvent.click(within(sheet).getByRole("button", { name: "Close" })));
    expect(page.getAllByTitle("Confirmed by an analyst").length).toBeGreaterThan(0);

    await act(async () => {
      root?.render(app({ ...services, storageError: "Synthetic refresh unavailable" }));
      await router.navigate({ to: "/" });
    });
    expect(await page.findByText("Executive summary")).toBeInTheDocument();
    expect(page.getByText("Current result unavailable")).toBeInTheDocument();
    expect(page.queryByRole("button", { name: /Copy|Regenerate/ })).toBeNull();
    expect(fetchSummary).toHaveBeenCalled();
    expect(localStorage.getItem(cacheKey)).toEqual(localSummary);
    expect(container.innerHTML).not.toMatch(withheld);

    await act(async () => {
      await router.navigate({ to: "/catalog" });
    });
    await act(async () => fireEvent.click(page.getByRole("button", { name: "Cards" })));
    expect(page.getByRole("link", { name: /Workshop Counter Alpha/ })).toHaveAttribute(
      "href",
      "/systems/alpha",
    );
    expect(container.innerHTML).not.toMatch(withheld);

    const shared = { status: "hit", summary: "WITHHELD shared summary", generatedAt: Date.now() };
    fetchSummary.mockResolvedValueOnce(shared);
    await act(async () => {
      await router.navigate({ to: "/" });
    });
    expect(page.getByText("Current result unavailable")).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(cacheKey) ?? "{}")).toEqual({
      summary: shared.summary,
      generatedAt: shared.generatedAt,
    });
    expect(container.innerHTML).not.toMatch(withheld);
    expect(rendered.join(" ")).not.toMatch(withheld);
    expect(staleRecords).toEqual([counter]);
  } finally {
    observer.disconnect();
    await act(async () => root?.unmount());
    container.remove();
    localStorage.removeItem(cacheKey);
    localStorage.removeItem(viewKey);
  }
});

it("removes dispute-only disclosure and keeps other related links and counts", async () => {
  const root = createRootRoute({
    component: () => (
      <>
        {[edges, edges.slice(0, 1)].map((items) => (
          <section key={items.length}>
            <RelatedRail edges={items} maxItems={1} />
            <RelatedRail edges={items} compact maxItems={1} />
            <RelatedChips edges={items} maxChips={1} />
            <RelatedToast edges={items} sourceLabel="Workshop" maxItems={1} />
            <RelatedInlineToast edges={items} sourceLabel="Workshop" maxVisible={1} />
          </section>
        ))}
      </>
    ),
  });
  const router = createRouter({ routeTree: root, history: createMemoryHistory() });
  const original = structuredClone(edges);
  await router.load();
  const html = renderToString(<RouterProvider router={router} />).replaceAll("<!-- -->", "");
  expect(html).not.toMatch(withheld);
  expect(html).not.toContain("91%");
  expect(html).toContain("Related Intelligence (1)");
  expect(html).toContain("1 connection");
  expect(html).toContain("Current result unavailable");
  expect(html).toContain('href="/systems/beta"');
  expect(edges).toEqual(original);
});
