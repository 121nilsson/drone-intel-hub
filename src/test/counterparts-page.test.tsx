// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Drone } from "@/entities/drone/types";
import { CounterpartsPage } from "@/features/counterparts/counterparts-page";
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
const catalog = [drone("Alpha"), drone("Bravo", { counterpartIds: ["Delta"] }), drone("Delta")];
const nav = vi.fn();
vi.mock("@/shared/infra/use-services", () => ({
  useSystemNames: () => STORED_NAMES,
  useDrones: () => catalog,
  useDispatches: () => [],
  useAttached: () => true,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useNavigate: () => nav,
}));
vi.mock("@/shared/ui/media", () => ({
  useSystemPicture: () => ({ picture: undefined, ready: true }),
  useImageBlur: () => [false, () => undefined],
  useLinkedPictures: () => [],
}));
afterEach(() => {
  cleanup();
  nav.mockClear();
});

const systems = () =>
  screen
    .getAllByRole("heading", { level: 2 })
    .map((h) => h.textContent)
    .slice(0, 2);

describe("the comparison page", () => {
  it("keeps the two systems of a link", () => {
    render(<CounterpartsPage a="Alpha" b="Delta" />);
    expect(systems()).toEqual(["Alpha", "Delta"]);
  });

  it("suggests the second system when only the first is given", () => {
    render(<CounterpartsPage a="Bravo" />);
    expect(systems()).toEqual(["Bravo", "Delta"]);
  });

  it("changes a system by searching for it", () => {
    render(<CounterpartsPage a="Bravo" b="Delta" />);
    fireEvent.change(screen.getByLabelText("Change the first system"), {
      target: { value: "alp" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Alpha/ }));
    expect(nav).toHaveBeenCalledWith({ to: "/counterparts", search: { a: "Alpha", b: "Delta" } });
  });

  it("says in one line what cannot be told", () => {
    render(<CounterpartsPage a="Alpha" b="Delta" />);
    expect(screen.getByText(/No frequency recorded for Alpha or Delta/)).toBeTruthy();
    expect(screen.getByText(/nothing to check/)).toBeTruthy();
  });
});
