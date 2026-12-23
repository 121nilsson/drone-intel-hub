// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Drone } from "@/entities/drone/types";
import { SupplyChainPage } from "@/features/supply-chain/supply-chain-page";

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
const engine = (model: string) => ({
  part: "Engine / motor",
  model,
  manufacturer: "Unknown",
  origin: "??",
  category: "propulsion",
});
const catalog = [
  drone("Kub", { manufacturer: "Acme", operators: ["RU"], components: [engine("R500")] }),
  drone("Karakurt", { manufacturer: "Acme", operators: ["UA"] }),
  drone("Eurodrone", { manufacturer: "Other", components: [engine("Saab 340-based")] }),
];
vi.mock("@/shared/infra/use-services", () => ({
  useAttached: () => true,
  useDrones: () => catalog,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
afterEach(cleanup);

describe("the supply chain page", () => {
  it("opens on organisations and names the systems behind shared across sides", () => {
    render(<SupplyChainPage url={{}} setUrl={() => {}} />);
    expect(screen.getByRole("button", { name: /Organisations \(2\)/ })).toBeTruthy();
    const flag = screen.getAllByText("shared across sides")[0]!.parentElement!;
    expect(within(flag).getByText("Russia:").parentElement!.textContent).toContain("Kub");
    expect(within(flag).getByText("Ukraine:").parentElement!.textContent).toContain("Karakurt");
  });

  it("lists named components and holds the rest as a number that opens", () => {
    render(<SupplyChainPage url={{ tab: "components" }} setUrl={() => {}} />);
    expect(screen.getAllByText("Engine / motor (R500)").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Saab 340-based/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Parts without a model name/ }));
    expect(screen.getByText("Engine / motor (Saab 340-based)")).toBeTruthy();
  });

  it("keeps the components tab in the URL when a row is closed again", () => {
    const setUrl = vi.fn();
    render(<SupplyChainPage url={{ sel: "engine motor | r500" }} setUrl={setUrl} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Engine / motor (R500)" })[0]!);
    expect(setUrl).toHaveBeenCalledWith({ tab: "components" });
  });
});
