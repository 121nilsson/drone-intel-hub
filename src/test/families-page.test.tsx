// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Drone } from "@/entities/drone/types";
import { FamiliesPage } from "@/features/families/families-page";
import { MisfiledNames } from "@/features/families/misfiled-names";
import { fetchVariantSupport } from "@/shared/infra/identity/variant-support.functions";
import { STORED_NAMES } from "./fixtures/stored-names";

const drone = (id: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "RU",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "",
  updatedAt: "",
  ...over,
});
const catalog = [
  drone("Geran", { systemClass: "family" }),
  drone("Geran-2", { variantOfId: "Geran" }),
  drone("Geran-3"),
  drone("Dan", {
    aliases: ["Geran"],
    aliasClaims: [{ id: "a1", alias: "Geran", status: "verified" }] as never,
  }),
];
const linkSystems = vi.fn(async () => ({}));
vi.mock("@/shared/infra/use-services", () => ({
  useSystemNames: () => STORED_NAMES,
  useServices: () => ({ catalog: { linkSystems } }),
  useDrones: () => catalog,
  useAttached: () => true,
}));
vi.mock("@/shared/infra/identity/variant-support.functions", () => ({
  fetchVariantSupport: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
afterEach(cleanup);
const support = vi.mocked(fetchVariantSupport);

describe("the families page", () => {
  it("shows a suggested variant in its tree, with how far the evidence has come", async () => {
    support.mockResolvedValue([
      { childId: "Geran-3", parentId: "Geran", sources: 1, needed: 2, conflictSources: 0 },
    ]);
    render(<FamiliesPage />);
    expect(await screen.findByText("Suggested variant, 1 of 2 sources")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    await waitFor(() => expect(linkSystems).toHaveBeenCalledWith("Geran-3", "Geran", "variant_of"));
  });

  it("gives no count where the archive could not be asked, and leaves misfiled names out", async () => {
    support.mockResolvedValue(null);
    render(<FamiliesPage />);
    expect(await screen.findByText("Suggested variant, by its name")).toBeTruthy();
    expect(screen.queryByText(/wrong place/)).toBeNull();
  });

  it("keeps the misfiled names as a panel of their own", () => {
    render(<MisfiledNames />);
    expect(screen.getByText("Names filed in the wrong place")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove alias here" })).toBeTruthy();
  });
});
