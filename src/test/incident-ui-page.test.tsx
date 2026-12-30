// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Incident } from "@/entities/incident/types";
import { EventsPage } from "@/features/incidents/events-page";
import type { EventsSearch } from "@/features/incidents/search";
import { forgetIncidents } from "@/shared/infra/incidents/use-incidents";
import { incident, overview, place } from "./incident-ui-fixtures";
import { STORED_NAMES } from "./fixtures/stored-names";

const fetchIncidents = vi.hoisted(() => vi.fn());
const posts = vi.hoisted((): { id: string }[] => []);
vi.mock("@/shared/infra/use-services", () => ({
  useSystemNames: () => STORED_NAMES,
  useDispatches: () => posts,
}));
vi.mock("@/shared/infra/incidents/incidents.functions", () => ({ fetchIncidents }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, params, search, children, ...rest }: Record<string, unknown>) => (
    <a
      href={`${String(to).replace("$id", (params as { id?: string })?.id ?? "")}${search ? `?${JSON.stringify(search)}` : ""}`}
      {...rest}
    >
      {children as string}
    </a>
  ),
}));

const kyiv = place({ id: "703448", name: "Kyiv", lat: 50.45, lon: 30.52 });
const list: Incident[] = [
  incident({
    id: "a",
    date: "2026-12-21",
    place: kyiv,
    systems: [{ id: "geran-2", name: "Geran-2" }],
    outlets: 3,
  }),
  incident({ id: "b", kind: "shootdown", place: kyiv, reportedOn: "2026-12-20" }),
  incident({
    id: "c",
    place: place({ id: "r:UA.07", name: "Kharkiv", precision: "region", region: "UA.07" }),
    reports: [
      {
        postId: "p3",
        source: "Someone · javascript:alert(1)",
        quote: "<img src=x onerror=alert(1)> hit",
        reportedOn: "2026-12-19",
        readBy: "incident_reader",
      },
    ],
  }),
  incident({ id: "d", placeText: "Hvardiyske", unplaced: "launch_site" }),
  incident({ id: "e", country: "UA", unplaced: "country_only" }),
];

function Page({ start = {}, seen }: { start?: EventsSearch; seen?: (s: EventsSearch) => void }) {
  const [search, setSearch] = useState(start);
  return (
    <EventsPage
      search={search}
      onSearch={(s) => {
        setSearch(s);
        seen?.(s);
      }}
    />
  );
}

beforeEach(() => {
  posts.splice(0, posts.length, { id: "p3" });
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  fetchIncidents.mockImplementation(async ({ data }: { data: { days: 7 | 30 | 90 } }) =>
    overview({ days: data.days, incidents: list }),
  );
});
afterEach(() => {
  cleanup();
  forgetIncidents();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const toggle = (name: RegExp) => screen.getByRole("button", { name });

describe("the Events page", () => {
  it("says how many are on the map and how many are not", async () => {
    render(<Page />);
    await screen.findByText("5 events: 3 on the map at 2 places, 2 not placed.");
    expect(screen.getByText("3 outlets")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/confirmed|independent|corroborated/i);
  });

  it("opens to the quotes, as text, and links only to web addresses", async () => {
    render(<Page />);
    fireEvent.click(await screen.findByRole("button", { name: /^Strike, Kharkiv region/ }));
    expect(screen.getByText(/<img src=x onerror=alert\(1\)> hit/)).toBeTruthy();
    expect(document.querySelector('a[href^="javascript"]')).toBeNull();
    expect(screen.getByText("found by the event reader")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/read by AI/i);
    expect(screen.getByRole("link", { name: "Open in feed" }).getAttribute("href")).toContain("p3");
  });

  it("does not link to the feed for a post it has not loaded", async () => {
    posts.length = 0;
    render(<Page />);
    fireEvent.click(await screen.findByRole("button", { name: /^Strike, Kharkiv region/ }));
    expect(screen.getByText(/onerror/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open in feed" })).toBeNull();
  });

  it("lists the unplaced by reason and filters them", async () => {
    render(<Page />);
    fireEvent.click(await screen.findByRole("button", { name: "Not placed 2" }));
    expect(toggle(/^Strike, Hvardiyske/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Strike, Kharkiv/ })).toBeNull();
    fireEvent.click(toggle(/^Only a country is stated 1$/));
    expect(screen.queryByRole("button", { name: /^Strike, Hvardiyske/ })).toBeNull();
    expect(toggle(/^Strike, Ukraine/)).toBeTruthy();
  });

  it("chooses a place on the map with the keyboard, and the list follows", async () => {
    const seen = vi.fn();
    render(<Page seen={seen} />);
    const mark = await screen.findByRole("button", {
      name: "Kyiv. 2 events: Strike 1, Shot down 1.",
    });
    const map = screen.getByRole("group", { name: /^Map of the events/ });
    const marks = within(map).getAllByRole("button");
    expect(marks).toHaveLength(2);
    // One stop in the tab order, and the arrows go on from there.
    expect(marks.filter((m) => m.getAttribute("tabindex") === "0")).toHaveLength(1);
    act(() => mark.focus());
    const focus = vi.spyOn(SVGElement.prototype, "focus");
    fireEvent.keyDown(mark, { key: "ArrowRight" });
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Kharkiv region. Strike. Only the area is stated.",
    );
    fireEvent.keyDown(mark, { key: "Enter" });
    expect(seen).toHaveBeenLastCalledWith({ place: "703448" });
    expect(mark.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("2 events here.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Strike, Kharkiv/ })).toBeNull();
    fireEvent.keyDown(mark, { key: "Escape" });
    expect(seen).toHaveBeenLastCalledWith({});
  });

  it("chooses an area by the count on it", async () => {
    const seen = vi.fn();
    render(<Page seen={seen} />);
    await screen.findByRole("button", { name: /^Kharkiv region\. Strike/ });
    fireEvent.click(document.querySelector('[data-tag="r:UA.07"]')!);
    expect(seen).toHaveBeenLastCalledWith({ place: "r:UA.07", incident: "c" });
  });

  it("brings the place of a link into view when the outlines load before the events", async () => {
    let answer = (_: unknown) => {};
    fetchIncidents.mockReturnValueOnce(new Promise((r) => (answer = r)));
    // Ten more in Ukraine keep the opening view there; the place in the link is far away.
    const far = incident({
      id: "far",
      place: place({ id: "9", name: "Zhuhai", lat: 22, lon: 113 }),
    });
    const near = Array.from({ length: 10 }, (_, n) => incident({ id: `n${n}`, place: kyiv }));
    render(<Page start={{ place: "9" }} />);
    await screen.findByRole("button", { name: "Zoom in" });
    await act(async () => answer(overview({ incidents: [...near, far] })));
    // Its callout is drawn only while the mark is on screen.
    const map = screen.getByRole("group", { name: /^Map of the events/ });
    await waitFor(() => expect(within(map).getByText("Zhuhai", { selector: "p" })).toBeTruthy());
  });

  it("marks the place of the row that is opened", async () => {
    render(<Page />);
    fireEvent.click(await screen.findByRole("button", { name: /^Strike, Kharkiv region/ }));
    const mark = await screen.findByRole("button", { name: /^Kharkiv region\. Strike/ });
    expect(mark.getAttribute("aria-pressed")).toBe("true");
    expect(mark.getAttribute("data-form")).toBe("outline");
  });

  it("narrows to some days with the keyboard", async () => {
    const seen = vi.fn();
    render(<Page seen={seen} />);
    const last = await screen.findByRole("slider", { name: "Last day" });
    expect(last.getAttribute("aria-valuetext")).toBe("22 Dec 2026");
    act(() => last.focus());
    fireEvent.keyDown(last, { key: "ArrowLeft" });
    fireEvent.keyDown(last, { key: "ArrowLeft" });
    expect(last.getAttribute("aria-valuetext")).toBe("20 Dec 2026");
    expect(screen.getByText(/^1 event: 1 on the map/)).toBeTruthy();
    expect(seen).toHaveBeenLastCalledWith({ from: "2026-12-15", to: "2026-12-20" });
    // The chips and the choices count the same days as the list.
    expect(toggle(/^Strike 0$/)).toBeTruthy();
    expect(toggle(/^Shot down 1$/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all days" }));
    expect(last.getAttribute("aria-valuetext")).toBe("22 Dec 2026");
    expect(seen).toHaveBeenLastCalledWith({});
    expect(toggle(/^Strike 4$/)).toBeTruthy();
  });

  it("opens on the days of its address, and says when the period has none of them", async () => {
    render(<Page start={{ from: "2026-12-21", to: "2026-12-21" }} />);
    await screen.findByText(/^4 events:/);
    cleanup();
    render(<Page start={{ from: "2026-11-01", to: "2026-11-03" }} />);
    await screen.findByText("The chosen days are not in the last 7 days.");
    expect(screen.getByText(/^5 events:/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Look in 90 days" })).toBeTruthy();
  });

  it.each<[EventsSearch, string, EventsSearch]>([
    [{ incident: "a", kind: "shootdown" }, "The filters hide the chosen event.", { incident: "a" }],
    [
      { place: "r:UA.07", kind: "shootdown", from: "2026-12-20", to: "2026-12-21" },
      "The filters hide the events of the chosen place.",
      { place: "r:UA.07" },
    ],
  ])("says that a filter hides what the link is about: %o", async (start, text, after) => {
    const seen = vi.fn();
    render(<Page start={start} seen={seen} />);
    const notice = (await screen.findByText(text)).closest<HTMLElement>("[role=status]")!;
    fireEvent.click(within(notice).getByRole("button", { name: "Clear filters" }));
    expect(seen).toHaveBeenLastCalledWith(after);
    expect(screen.queryByText(text)).toBeNull();
  });

  it("says so when the linked event is not in the period, and offers the longest", async () => {
    const seen = vi.fn();
    render(<Page start={{ incident: "gone" }} seen={seen} />);
    fireEvent.click(await screen.findByRole("button", { name: "Look in 90 days" }));
    expect(seen).toHaveBeenLastCalledWith({ days: 90, incident: "gone" });
  });

  it("shows a failure and tries again; it never reads as a quiet week", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchIncidents.mockRejectedValueOnce(new Error("database unavailable"));
    render(<Page />);
    expect((await screen.findByRole("alert")).textContent).toContain("database unavailable");
    expect(document.body.textContent).not.toMatch(/No strike/);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText(/^5 events:/);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows what was hit, a line of the source, and its words for a place that is only a region", async () => {
    fetchIncidents.mockResolvedValue(
      overview({
        incidents: [
          incident({
            place: place({ id: "r:UA.11", name: "Crimea", precision: "region" }),
            placeText: "near Mysove in occupied Crimea",
            systems: [
              { id: "fp", name: "FP-1" },
              { id: "p18", name: "P-18", role: "hit" },
            ],
            readerFoundNone: true,
          }),
        ],
      }),
    );
    render(<Page />);
    const row = (await screen.findByText(/A drone hit the depot/)).closest("li")!;
    expect(row.textContent).toContain("(“near Mysove in occupied Crimea”)");
    expect(row.textContent).toMatch(/Hit:P-18.*FP-1/);
    expect(row.textContent).toContain("not found by the event reader");
    expect(row.textContent).not.toContain("no system linked");
    // Opened, the quote stands with its source and not twice.
    fireEvent.click(within(row).getByRole("button", { name: /^Strike, Crimea/ }));
    expect(within(row).getAllByText(/A drone hit the depot/)).toHaveLength(1);
  });

  it("links the quote of a closed row to its post, and says when no system is linked", async () => {
    render(<Page />);
    const row = (await screen.findByRole("button", { name: /^Strike, Hvardiyske/ })).closest("li")!;
    const link = within(row).getByRole("link", { name: /^Rybar/ });
    expect(link).toHaveAttribute("href", "https://t.me/rybar/1");
    expect(row.textContent).toContain("no system linked");
    // An address that is not a web address is a name, not a link.
    const other = screen.getByRole("button", { name: /^Strike, Kharkiv region/ }).closest("li")!;
    expect(within(other).getByText("Someone")).toBeTruthy();
    expect(within(other).queryByRole("link", { name: /Someone/ })).toBeNull();
  });

  it("keeps the events that enough outlets reported", async () => {
    const seen = vi.fn();
    render(<Page seen={seen} />);
    const least = await screen.findByRole("combobox", { name: "Number of outlets" });
    expect(within(least).getByRole("option", { name: "3 outlets or more (1)" })).toBeTruthy();
    // A minimum that would empty the list is not offered.
    expect(within(least).queryByRole("option", { name: /^5 outlets/ })).toBeNull();
    fireEvent.change(least, { target: { value: "2" } });
    expect(seen).toHaveBeenLastCalledWith({ outlets: 2 });
    expect(screen.getByText(/^1 event: 1 on the map/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByText(/^5 events:/)).toBeTruthy();
  });

  it("says which days nobody read, and what is not listed", async () => {
    fetchIncidents.mockResolvedValue(
      overview({ incidents: list, unreadDays: ["2026-12-16"], yearOnly: 2 }),
    );
    render(<Page />);
    await screen.findByText(/1 grey day: posts not read for\s+events/);
    expect(screen.getByTitle("16 Dec 2026: 0 events, posts not read for events")).toBeTruthy();
    expect(screen.getByText(/Not listed: 2 events dated only to a year/)).toBeTruthy();
  });

  describe("the nights", () => {
    const night = (over: object) => ({
      night: "2026-12-20",
      outlets: 1,
      reports: [],
      systems: [],
      ...over,
    });
    beforeEach(() =>
      fetchIncidents.mockResolvedValue(
        overview({
          incidents: list,
          nights: [
            night({ launched: 311, stopped: 230 }),
            night({ night: "2026-12-22", stopped: 114 }),
          ],
        }),
      ),
    );

    it("reads the latest, and the others with the keyboard; a night without a report is no zero", async () => {
      render(<Page />);
      const night = await screen.findByRole("slider", { name: "Night" });
      const read = () => night.getAttribute("aria-valuetext");
      expect(read()).toBe(
        "Night to 22 Dec 2026: 114 shot down or suppressed, number launched not reported",
      );
      fireEvent.change(night, { target: { value: "1" } });
      expect(read()).toBe("Night to 21 Dec 2026: no count read from our sources");
      expect(screen.getByText(/no count read from our sources/)).toBeTruthy();
      fireEvent.change(night, { target: { value: "0" } });
      expect(read()).toBe("Night to 20 Dec 2026: 311 launched, 230 shot down or suppressed (74 %)");
      expect(screen.getByText("2 of 3 nights with a count")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Show as table" }));
      expect(screen.getAllByText("311").length).toBeGreaterThan(0);
    });

    it("goes away with a filter it cannot match", async () => {
      render(<Page start={{ kind: "capture" }} />);
      await screen.findByText("No event matches these filters.");
      expect(screen.queryByRole("slider", { name: "Night" })).toBeNull();
    });
  });

  it("asks once for panels that show the same period", async () => {
    render(
      <>
        <Page />
        <Page />
      </>,
    );
    await waitFor(() => expect(screen.getAllByText(/^5 events:/)).toHaveLength(2));
    expect(fetchIncidents).toHaveBeenCalledTimes(1);
  });
});
