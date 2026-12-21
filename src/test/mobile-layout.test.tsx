// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { DataTable } from "@/shared/ui/data-table";
import { MobileDrawer } from "@/shared/ui/mobile-drawer";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function viewport(phone: boolean) {
  const listeners = new Set<() => void>();
  const media = {
    matches: phone,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  };
  vi.spyOn(window, "matchMedia").mockReturnValue(media as unknown as MediaQueryList);
  return {
    listeners,
    resize(matches: boolean) {
      act(() => {
        media.matches = matches;
        listeners.forEach((fn) => fn());
      });
    },
  };
}

describe("DataTable without a card of its own", () => {
  const columns = [
    { id: "name", header: "Provider", cell: (r: { name: string; model: string }) => r.name },
    { id: "model", header: "Model", cell: (r: { name: string; model: string }) => r.model },
  ];
  const rows = [{ name: "groq", model: "gpt-oss-120b" }];

  it("can stack each label above its value without changing the wide table", () => {
    const { resize } = viewport(true);
    render(
      <DataTable
        label="Providers"
        cardLayout="stacked"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.name}
      />,
    );
    const label = screen.getByText("Model");
    expect(label.parentElement).not.toHaveClass("flex");
    expect(label.nextElementSibling).toHaveTextContent("gpt-oss-120b");
    expect(label.nextElementSibling).not.toHaveClass("text-right");
    resize(false);
    expect(screen.getByRole("table", { name: "Providers" })).toHaveTextContent("gpt-oss-120b");
  });

  it("turns each row into a card: the first column as title, the rest as label and value", () => {
    viewport(true);
    render(
      <DataTable
        label="Providers"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.name}
        cardTestId="cards"
      />,
    );
    const cards = within(screen.getByTestId("cards"));
    expect(screen.queryByRole("table")).toBeNull();
    expect(cards.getByText("groq")).toBeInTheDocument();
    expect(cards.getByText("Model")).toBeInTheDocument();
    expect(cards.getByText("gpt-oss-120b")).toBeInTheDocument();
  });

  it("keeps only the table when cards are switched off", () => {
    const { listeners } = viewport(true);
    render(
      <DataTable
        label="Providers"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.name}
        cards={false}
        cardTestId="cards"
      />,
    );
    expect(screen.queryByTestId("cards")).toBeNull();
    expect(listeners.size).toBe(0);
    expect(screen.getByRole("table", { name: "Providers" })).toBeInTheDocument();
  });

  it("runs each cell once per layout and releases the breakpoint listener", () => {
    const { resize, listeners } = viewport(false);
    const cell = vi.fn((row: (typeof rows)[number]) => row.name);
    const { unmount } = render(
      <DataTable
        label="Providers"
        columns={[{ id: "n", header: "Name", cell }]}
        rows={rows}
        rowKey={(row) => row.name}
      />,
    );
    expect(cell).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(1);
    resize(true);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("list")).toHaveTextContent("groq");
    expect(cell).toHaveBeenCalledTimes(2);
    resize(false);
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.getByRole("table")).toHaveTextContent("groq");
    expect(cell).toHaveBeenCalledTimes(3);
    unmount();
    expect(listeners.size).toBe(0);
  });

  it.each([
    [true, "Phone groq"],
    [false, "groq"],
  ])(
    "serves cards a phone can paint before scripts run, then keeps one layout (phone=%s)",
    (phone, text) => {
      viewport(phone);
      const view = (
        <DataTable
          label="Providers"
          columns={columns}
          rows={rows}
          rowKey={(row) => row.name}
          card={(row) => <span>Phone {row.name}</span>}
        />
      );
      const container = document.createElement("div");
      document.body.appendChild(container);
      // The server cannot see the viewport: CSS picks the cards below md and the table above.
      container.innerHTML = renderToString(view);
      expect(container.querySelector("ul")).toHaveClass("md:hidden");
      expect(container.querySelector("table")?.parentElement).toHaveClass("hidden", "md:block");
      const onRecoverableError = vi.fn();
      render(view, { container, hydrate: true, onRecoverableError });
      expect(onRecoverableError).not.toHaveBeenCalled();
      if (phone) {
        expect(within(container).queryByRole("table")).toBeNull();
        expect(within(container).getByRole("list")).toHaveTextContent(text);
        expect(container.querySelector("ul")).not.toHaveClass("md:hidden");
      } else {
        expect(within(container).queryByRole("list")).toBeNull();
        expect(within(container).getByRole("table")).toHaveTextContent(text);
        expect(container.querySelector("table")?.parentElement).not.toHaveClass("hidden");
      }
    },
  );

  it("serves only the table when cards are switched off", () => {
    const html = renderToString(
      <DataTable
        label="Providers"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.name}
        cards={false}
      />,
    );
    expect(html).not.toContain("<ul");
    expect(html).not.toContain("md:block");
  });
});

describe("MobileDrawer", () => {
  it("is a dialog with the given title, and closes on Escape", () => {
    const onOpenChange = vi.fn();
    render(
      <MobileDrawer open onOpenChange={onOpenChange} title="Menu">
        <a href="/x">A page</a>
      </MobileDrawer>,
    );
    const dialog = screen.getByRole("dialog", { name: "Menu" });
    expect(within(dialog).getByText("A page")).toBeInTheDocument();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("renders nothing while closed", () => {
    render(
      <MobileDrawer open={false} onOpenChange={() => {}} title="Menu">
        <a href="/x">A page</a>
      </MobileDrawer>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes itself when the screen grows to a desktop width", () => {
    const listeners = new Set<() => void>();
    const media = { matches: false } as MediaQueryList;
    window.matchMedia = vi.fn(
      () =>
        Object.assign(media, {
          addEventListener: (_: string, l: () => void) => listeners.add(l),
          removeEventListener: (_: string, l: () => void) => listeners.delete(l),
        }) as unknown as MediaQueryList,
    );
    const onOpenChange = vi.fn();
    render(
      <MobileDrawer open onOpenChange={onOpenChange} title="Menu">
        x
      </MobileDrawer>,
    );
    expect(onOpenChange).not.toHaveBeenCalled();
    (media as { matches: boolean }).matches = true;
    for (const l of listeners) l();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
