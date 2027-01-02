// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { catalogueView } from "@/entities/drone/identity-group";
import { measures } from "@/entities/drone/measure-summary";
import type { Drone, SpecAttribute } from "@/entities/drone/types";
import { MeasureKeys } from "@/features/dynamic-specs/measure-keys";
import type { CatalogMutations } from "@/shared/contracts/catalog";
import { PermanentStoreError, type DocumentStore } from "@/shared/contracts/store";
import { createCatalogMutations } from "@/shared/infra/catalog-operations";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";

const page = vi.hoisted(() => ({
  catalog: undefined as unknown,
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: page.toast }));
vi.mock("@/shared/infra/use-services", () => ({
  useServices: () => ({ catalog: page.catalog as CatalogMutations }),
}));

const spec = (id: string): SpecAttribute => ({
  key: "crew",
  label: "Crew",
  claims: [{ id, value: 2, source: "Outlet", date: "2026-12-01" }],
  discoveredBy: "ai",
});
const drone = (id: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "RU",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [spec(`claim-${id}`)],
  rf: [],
  components: [],
  payloads: [],
  sensors: [],
  evolution: [],
  counterpartIds: [],
  variantIds: [],
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  ...over,
});

/** A catalogue with one merged pair in the middle, in a store that refuses to save `refused`. */
async function catalogue(refused?: string) {
  const docs = [drone("a"), drone("b"), drone("b-2", { mergedInto: "b" }), drone("c")];
  const stored = new Map(docs.map((doc) => [doc.id, { doc, rev: 1 }]));
  const store = {
    load: async () => [...stored.values()],
    loadByIds: async (_c: string, ids: string[]) => ids.flatMap((id) => stored.get(id) ?? []),
    put: async (_c: string, doc: Drone, rev: number) => {
      if (doc.id === refused) throw new PermanentStoreError("disk full");
      stored.set(doc.id, { doc, rev: rev + 1 });
      return rev + 1;
    },
  } as unknown as DocumentStore;
  const drones = new LocalDroneRepository();
  await drones.attach(store);
  page.catalog = createCatalogMutations({ drones, candidates: {} as never });
  const keys = measures(catalogueView(drones.list())).flatMap((m) => m.keys);
  render(<MeasureKeys keys={keys} />);
  return {
    labels: () => [...stored.values()].map(({ doc }) => doc.specs[0]?.label ?? "dropped"),
  };
}
const rename = (label: string) => {
  fireEvent.click(screen.getByRole("button", { name: "Rename" }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: label } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  page.toast.mockReset();
  page.toast.error.mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("an attribute key changed over the whole catalogue", () => {
  it("is renamed on every stored entry, a merged pair's two included", async () => {
    const { labels } = await catalogue();
    rename("Crew size");
    await waitFor(() => expect(page.toast).toHaveBeenCalled());
    expect(labels()).toEqual(["Crew size", "Crew size", "Crew size", "Crew size"]);
    expect(page.toast.error).not.toHaveBeenCalled();
  });

  it("is dropped everywhere, after saying from how many and that there is no way back", async () => {
    const { labels } = await catalogue();
    fireEvent.click(screen.getByRole("button", { name: "Drop" }));
    // Three systems to a reader: the merged pair is one.
    expect(screen.getByText(/from 3 systems\? This cannot be undone\./)).toBeInTheDocument();
    expect(labels()).toEqual(["Crew", "Crew", "Crew", "Crew"]);
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    await waitFor(() => expect(page.toast).toHaveBeenCalled());
    expect(labels()).toEqual(["dropped", "dropped", "dropped", "dropped"]);
  });

  it("goes on past an entry that cannot be saved, and says how many were", async () => {
    const { labels } = await catalogue("b");
    rename("Crew size");
    await waitFor(() => expect(page.toast.error).toHaveBeenCalled());
    expect(labels()).toEqual(["Crew size", "Crew", "Crew size", "Crew size"]);
    expect(page.toast.error.mock.calls[0]![0]).toBe("Attribute renamed on 3 of 4 entries");
    expect(page.toast).not.toHaveBeenCalled();
  });
});
