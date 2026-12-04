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
import type { AutoCorrection, Drone, SpecClaim } from "@/entities/drone/types";
import { CatalogPage } from "@/features/catalog/catalog-page";
import { CounterpartsPage } from "@/features/counterparts/counterparts-page";
import { Ctx, type Services } from "@/shared/infra/services-context";

// Keep the separate, viewport-triggered related-intelligence surface out of this test.
vi.mock("@/shared/ui/use-seen", () => ({ useSeen: () => [null, false] }));

const date = "2024-01-01T00:00:00.000Z";
const unavailable = "Current result unavailable";
const withheld = /\b\d+(?:[.,]\d+)?\s*kg\b|\bDisputed\b/i;
const application: AutoCorrection = {
  kind: "unit",
  basis: "consensus",
  applied: true,
  value: 12,
  unit: "kg",
  at: date,
};

function counter(id: string, name: string, claim: Partial<SpecClaim>): Drone {
  return {
    id,
    name,
    aliases: [],
    domain: "Land",
    origin: "US",
    operators: [],
    propulsion: "Unknown",
    summary: "",
    specs: [
      {
        key: "bench_weight",
        label: "Bench weight",
        semantic: "weight.launch",
        unit: "kg",
        canonicalUnit: "kg",
        discoveredBy: "seed",
        claims: [
          { source: "Workshop log A", date, value: "12 kg", ...claim },
          { source: "Workshop log B", date, value: "90 kg" },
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
}

function repository<T>(items: T[]) {
  return { list: () => items, subscribe: () => () => {} };
}

function makeRouter(initial: string) {
  const root = createRootRoute({ component: Outlet });
  const catalog = createRoute({
    getParentRoute: () => root,
    path: "/catalog",
    component: () => <CatalogPage url={{}} setUrl={() => {}} />,
  });
  const comparison = createRoute({
    getParentRoute: () => root,
    path: "/counterparts",
    validateSearch: (search) => ({
      a: typeof search["a"] === "string" ? search["a"] : undefined,
      b: typeof search["b"] === "string" ? search["b"] : undefined,
    }),
    component: function Comparison() {
      return <CounterpartsPage {...comparison.useSearch()} />;
    },
  });
  const dossier = createRoute({ getParentRoute: () => root, path: "/systems/$id" });
  return createRouter({
    routeTree: root.addChildren([catalog, comparison, dossier]),
    history: createMemoryHistory({ initialEntries: [initial] }),
  });
}

it.each(["/catalog", "/counterparts"])(
  "withholds derived figures in initial HTML, hydration, and navigation from %s",
  async (initial) => {
    window.localStorage.removeItem("drone-intel:view:catalog-view");
    const records = [
      counter("alpha", "Workshop Counter Alpha", {
        autoCorrection: application,
        evidence: "Original workshop note",
      }),
      counter("beta", "Workshop Counter Beta", {}),
      counter("gamma", "Workshop Counter Gamma", {
        autoCorrection: application,
        review: { by: "analyst", at: date, verdict: "confirmed" },
      }),
      counter("delta", "Workshop Counter Delta", {
        autoCorrection: { ...application, applied: false },
      }),
    ];
    const original = structuredClone(records);
    const seed = records.map((record) => ({ ...record, name: `Cached ${record.name}` }));
    const dispatches: [] = [];
    const services = {
      drones: { ...repository(records), search: () => records },
      dispatches: repository(dispatches),
      seed: { drones: seed, dispatches },
      attached: true,
    } as unknown as Services;
    const router = makeRouter(initial);
    await router.load();
    const page = (value: Services) => (
      <Ctx.Provider value={value}>
        <RouterProvider router={router} />
      </Ctx.Provider>
    );
    const html = renderToString(page({ ...services, attached: false }));
    expect(html).toContain(initial === "/catalog" ? "Loading catalog" : "Loading comparison");
    expect(html).not.toMatch(withheld);

    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);
    const addedText: string[] = [];
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.oldValue) addedText.push(mutation.oldValue);
        for (const node of mutation.addedNodes) addedText.push(node.textContent ?? "");
      }
    });
    observer.observe(container, {
      subtree: true,
      childList: true,
      characterData: true,
      characterDataOldValue: true,
    });
    const onRecoverableError = vi.fn();
    const view = within(container);
    let root: Root | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(container, page(services), { onRecoverableError });
      });
      expect(view.getAllByText(unavailable).length).toBeGreaterThan(0);
      expect(container).not.toHaveTextContent(withheld);
      expect(onRecoverableError).not.toHaveBeenCalled();

      await act(async () => {
        root?.render(page({ ...services, storageError: "Synthetic refresh unavailable" }));
        await router.navigate({ to: "/catalog" });
      });
      const compact = view.getByRole("table", { name: "Systems" });
      const compactMobile = view.getByRole("list", { name: "Systems" });
      expect(within(compact).getAllByText(unavailable)).toHaveLength(records.length);
      expect(within(compactMobile).getAllByText(unavailable)).toHaveLength(records.length);
      await act(async () => {
        fireEvent.click(view.getByRole("button", { name: "Cards" }));
      });
      expect(view.getAllByText(unavailable)).toHaveLength(records.length);
      expect(view.getByRole("link", { name: /\bWorkshop Counter Alpha\b/ })).toHaveAttribute(
        "href",
        "/systems/alpha",
      );
      await act(async () => {
        await router.navigate({ to: "/counterparts", search: { a: "alpha", b: "beta" } });
      });
      expect(view.getByRole("combobox", { name: "First system to compare" })).toHaveValue("alpha");
      expect(view.getByRole("combobox", { name: "Second system to compare" })).toHaveValue("beta");
      expect(view.getByText(unavailable)).toBeInTheDocument();
      await act(async () => {
        fireEvent.change(view.getByRole("combobox", { name: "Second system to compare" }), {
          target: { value: "gamma" },
        });
      });
      expect(view.getByRole("combobox", { name: "Second system to compare" })).toHaveValue("gamma");
      expect(view.getByText("Workshop Counter Gamma", { selector: "h2" })).toBeInTheDocument();
      expect(view.getByText(unavailable)).toBeInTheDocument();
      expect(container).not.toHaveTextContent(withheld);
      expect(addedText.join(" ")).not.toMatch(withheld);
      expect(records).toEqual(original);
    } finally {
      observer.disconnect();
      await act(async () => root?.unmount());
      container.remove();
      window.localStorage.removeItem("drone-intel:view:catalog-view");
    }
  },
);
