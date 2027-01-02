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
  toast: Object.assign(vi.fn(), { error: vi.fn(), loading: vi.fn(() => "toast") }),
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
    drones,
    stored,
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
  page.toast.loading.mockClear();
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

  it("is dropped everywhere, after saying what goes and how long it can be undone", async () => {
    const { drones, labels } = await catalogue();
    const [row] = drones.get("a")!.specs;
    const review = { verdict: "confirmed", at: "2026-12-02", by: "analyst" } as const;
    const ruled = { ...row!, claims: row!.claims.map((c) => ({ ...c, review })) };
    drones.upsert({ ...drones.get("a")!, specs: [ruled] });
    fireEvent.click(screen.getByRole("button", { name: "Drop" }));
    // Three systems to a reader: the merged pair is one.
    expect(
      screen.getByText(
        /its 4 claims, 1 of them reviewed by an analyst, from 3 systems\? It can be undone .* until you close it or reload the page/,
      ),
    ).toBeInTheDocument();
    expect(labels()).toEqual(["Crew", "Crew", "Crew", "Crew"]);
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    await waitFor(() => expect(page.toast).toHaveBeenCalled());
    expect(labels()).toEqual(["dropped", "dropped", "dropped", "dropped"]);
  });

  it("comes back when a drop is undone, and never over one that came meanwhile", async () => {
    const { drones, stored } = await catalogue();
    const before = drones.get("a")!.specs;
    fireEvent.click(screen.getByRole("button", { name: "Drop" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    await waitFor(() => expect(page.toast).toHaveBeenCalled());
    const newer = spec("newer");
    drones.upsert({ ...drones.get("c")!, specs: [newer] });
    const { action, duration } = page.toast.mock.calls[0]![1];
    expect([action.label, duration]).toEqual(["Undo", Infinity]);
    action.onClick();
    await waitFor(() => expect(page.toast).toHaveBeenCalledTimes(2));
    const specs = (id: string) => stored.get(id)!.doc.specs;
    expect(specs("a")).toEqual(before);
    expect([specs("b").length, specs("b-2").length]).toEqual([1, 1]);
    expect(specs("c")).toEqual([newer]);
    expect(page.toast.mock.calls[1]![1].description).toMatch(/^crew on 3 entries\. 1 left as now/);
  });

  it("asks to keep the page open, and the browser asks too, only while it is saved", async () => {
    const { drones } = await catalogue();
    const leaves = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(leaves()).toBe(true);
    rename("Crew size");
    expect(page.toast.loading.mock.calls[0]).toEqual([
      "Saving… Keep this page open",
      { description: "crew" },
    ]);
    expect(leaves()).toBe(false);
    // The message is drawn before the work starts.
    expect(drones.get("a")!.specs[0]!.label).toBe("Crew");
    await waitFor(() => expect(page.toast).toHaveBeenCalled());
    expect(leaves()).toBe(true);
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
