// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { DataTable } from "@/shared/ui/data-table";
import { MobileDrawer } from "@/shared/ui/mobile-drawer";
import { ScrollFrame } from "@/shared/ui/scroll-frame";
import { fixedMinWidth, hiddenSides } from "@/shared/ui/table-widths";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Gives every element a width, as a frame of that size would, and lets a test change it. */
function frameWidth(px: number) {
  let width = px;
  const observers = new Set<() => void>();
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private notify: () => void) {}
      observe() {
        observers.add(this.notify);
      }
      unobserve() {}
      disconnect() {
        observers.delete(this.notify);
      }
    },
  );
  return {
    observers,
    resize(next: number) {
      act(() => {
        width = next;
        observers.forEach((fn) => fn());
      });
    },
  };
}
const NARROW = 340;
const WIDE = 900;

describe("DataTable without a card of its own", () => {
  const columns = [
    { id: "name", header: "Provider", cell: (r: { name: string; model: string }) => r.name },
    { id: "model", header: "Model", cell: (r: { name: string; model: string }) => r.model },
  ];
  const rows = [{ name: "groq", model: "gpt-oss-120b" }];

  it("can stack each label above its value without changing the wide table", () => {
    const { resize } = frameWidth(NARROW);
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
    resize(WIDE);
    expect(screen.getByRole("table", { name: "Providers" })).toHaveTextContent("gpt-oss-120b");
  });

  it("turns each row into a card: the first column as title, the rest as label and value", () => {
    frameWidth(NARROW);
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
    frameWidth(NARROW);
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
    expect(screen.getByRole("table", { name: "Providers" })).toBeInTheDocument();
  });

  it("runs each cell once per layout and stops watching its width", () => {
    const { resize, observers } = frameWidth(WIDE);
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
    resize(NARROW);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("list")).toHaveTextContent("groq");
    expect(cell).toHaveBeenCalledTimes(2);
    resize(WIDE);
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.getByRole("table")).toHaveTextContent("groq");
    expect(cell).toHaveBeenCalledTimes(3);
    unmount();
    expect(observers.size).toBe(0);
  });

  it.each([
    [true, "Phone groq"],
    [false, "groq"],
  ])(
    "serves cards a phone can paint before scripts run, then keeps one layout (phone=%s)",
    (phone, text) => {
      frameWidth(phone ? NARROW : WIDE);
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
      // The server cannot measure: a container query picks the cards or the table.
      container.innerHTML = renderToString(view);
      expect(container.querySelector("ul")?.parentElement).toHaveClass("@2xl/table:hidden");
      expect(container.querySelector("table")?.closest(".hidden")).toHaveClass("@2xl/table:block");
      const onRecoverableError = vi.fn();
      render(view, { container, hydrate: true, onRecoverableError });
      expect(onRecoverableError).not.toHaveBeenCalled();
      if (phone) {
        expect(within(container).queryByRole("table")).toBeNull();
        expect(within(container).getByRole("list")).toHaveTextContent(text);
        expect(container.querySelector("ul")?.parentElement).not.toHaveClass("@2xl/table:hidden");
      } else {
        expect(within(container).queryByRole("list")).toBeNull();
        expect(within(container).getByRole("table")).toHaveTextContent(text);
        expect(container.querySelector("table")?.closest(".hidden")).toBeNull();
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
    expect(html).not.toContain("/table:block");
  });

  it("goes by its own frame, not by the window", () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1440);
    frameWidth(500);
    render(<DataTable label="Providers" columns={columns} rows={rows} rowKey={(r) => r.name} />);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("list", { name: "Providers" })).toHaveTextContent("groq");
  });

  it("draws the table later when the columns need more room", () => {
    const { resize } = frameWidth(WIDE);
    render(
      <DataTable
        label="Providers"
        tableFrom="5xl"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.name}
      />,
    );
    expect(screen.queryByRole("table")).toBeNull();
    resize(1024);
    expect(screen.getByRole("table", { name: "Providers" })).toBeInTheDocument();
  });

  it("puts each column where its role says, and leaves out what the row has not got", () => {
    frameWidth(NARROW);
    type R = { name: string; state: string; note: string; wrong: number };
    render(
      <DataTable<R>
        label="Runs"
        rowKey={(r) => r.name}
        rows={[{ name: "nightly", state: "Failed", note: "Disk full", wrong: 0 }]}
        columns={[
          { id: "id", header: "Id", inCard: "none", cell: () => "0c38" },
          { id: "state", header: "State", inCard: "aside", cell: (r) => r.state },
          { id: "name", header: "Name", inCard: "title", cell: (r) => r.name },
          { id: "note", header: "Note", inCard: "line", cell: (r) => r.note },
          { id: "wrong", header: "Wrong", cell: (r) => r.wrong, cardCell: (r) => r.wrong || null },
          { id: "made", header: "Made", cell: () => "12" },
        ]}
      />,
    );
    const row = screen.getByRole("listitem");
    expect(row).toHaveTextContent(/^nightlyFailedDisk fullWrong0Made12$/);
    // Left out where the card is narrow; back where the cards line up as columns.
    expect(within(row).getByText("Wrong").parentElement).toHaveClass("hidden", "@lg/table:block");
    expect(within(row).getByText("Made").parentElement).not.toHaveClass("hidden");
  });

  it("keeps the sort buttons when the rows are cards", () => {
    frameWidth(NARROW);
    const onSort = vi.fn();
    render(
      <DataTable
        label="Providers"
        columns={[{ ...columns[0]!, sort: { direction: "asc", onSort } }, columns[1]!]}
        rows={rows}
        rowKey={(r) => r.name}
      />,
    );
    const sort = within(screen.getByRole("group", { name: "Sort Providers" }));
    fireEvent.click(sort.getByRole("button", { name: /Provider/ }));
    expect(onSort).toHaveBeenCalledOnce();
  });

  it("says which way the cards are sorted, since no header does", () => {
    frameWidth(NARROW);
    const sorted = [
      { ...columns[0]!, sort: { direction: "desc" as const, onSort: () => {} } },
      { ...columns[1]!, sort: { direction: null, onSort: () => {} } },
    ];
    render(<DataTable label="Providers" columns={sorted} rows={rows} rowKey={(r) => r.name} />);
    const group = within(screen.getByRole("group", { name: "Sort Providers" }));
    expect(group.getByRole("button", { name: /Provider.*descending/ })).toBeInTheDocument();
    expect(group.getByRole("button", { name: "Model" })).toBeInTheDocument();
  });

  it("keeps the group headings over the cards", () => {
    frameWidth(NARROW);
    render(
      <DataTable
        label="Providers"
        columns={columns}
        rows={[]}
        sections={[
          { id: "a", label: "Hosted", rows },
          { id: "b", label: "Local", rows: [{ name: "home", model: "small" }] },
        ]}
        rowKey={(r) => r.name}
      />,
    );
    const items = within(screen.getByRole("list", { name: "Providers" })).getAllByRole("listitem");
    expect(items.map((i) => i.textContent?.slice(0, 6))).toEqual([
      "Hosted",
      "groqMo",
      "Local",
      "homeMo",
    ]);
  });

  it("keeps the first column in place in a pinned grid", () => {
    frameWidth(NARROW);
    render(
      <DataTable
        label="Providers"
        cards={false}
        pinned
        columns={columns}
        rows={rows}
        rowKey={(r) => r.name}
      />,
    );
    const table = screen.getByRole("table", { name: "Providers" });
    const pinned = [...table.querySelectorAll("tr")].map((tr) =>
      [...tr.children].map((c) => /sticky/.test(`${c.className} ${tr.className}`)),
    );
    expect(pinned.every((row) => row[0])).toBe(true);
  });

  it("draws what belongs under a row across the whole width, in both layouts", () => {
    const { resize } = frameWidth(WIDE);
    render(
      <DataTable
        label="Providers"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.name}
        below={(r) => <p>Under {r.name}</p>}
      />,
    );
    expect(screen.getByText("Under groq").closest("td")).toHaveAttribute("colspan", "2");
    resize(NARROW);
    expect(screen.getByRole("listitem")).toHaveTextContent("Under groq");
  });

  it("shows one row at a time instead of cards where a page asks for it", () => {
    frameWidth(NARROW);
    render(
      <DataTable
        label="Matrix"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.name}
        cards={false}
        narrow={() => <p>Pick a series</p>}
      />,
    );
    expect(screen.getByText("Pick a series")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("the least width of a fixed table", () => {
  it("keeps room for the column that has no width of its own", () => {
    expect(fixedMinWidth([{}, { width: "6rem" }, { width: "36%" }])).toBe(
      "calc((12rem + 6rem) / 0.6400)",
    );
  });
  it("asks for nothing when no column is fixed, or shares fill the table", () => {
    expect(fixedMinWidth([{}, {}])).toBeUndefined();
    expect(fixedMinWidth([{ width: "85%" }, { width: "15%" }])).toBeUndefined();
  });
});

describe("a frame that scrolls sideways", () => {
  const scroller = (scrollLeft: number) => ({ scrollLeft, scrollWidth: 900, clientWidth: 400 });
  it("knows which sides hide something", () => {
    expect(hiddenSides(scroller(0))).toEqual({ start: false, end: true });
    expect(hiddenSides(scroller(200))).toEqual({ start: true, end: true });
    expect(hiddenSides(scroller(500))).toEqual({ start: true, end: false });
    expect(hiddenSides({ scrollLeft: 0, scrollWidth: 400, clientWidth: 400 })).toEqual({
      start: false,
      end: false,
    });
  });

  it("can be focused only while it scrolls", () => {
    frameWidth(400);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(900);
    const { unmount } = render(<ScrollFrame label="Correlation">x</ScrollFrame>);
    expect(screen.getByRole("region", { name: "Correlation, scrolls sideways" })).toHaveAttribute(
      "tabindex",
      "0",
    );
    unmount();
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(400);
    render(<ScrollFrame label="Correlation">x</ScrollFrame>);
    expect(screen.queryByRole("region")).toBeNull();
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
