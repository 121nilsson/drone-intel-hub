// @vitest-environment jsdom
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReportedEvent, ReportedEventSource } from "@/entities/drone/types";
import { EventsPanel } from "@/features/dossier/events-panel";

const store = vi.hoisted(() => ({ posts: [] as unknown[], assets: [] as unknown[] }));
vi.mock("@/shared/infra/media/media.functions", () => ({
  fetchMediaAssets: vi.fn(() => Promise.resolve(store.assets)),
  fetchResemblances: vi.fn(() => Promise.resolve([])),
  fetchMediaStatus: vi.fn(),
  removeImage: vi.fn(),
}));
vi.mock("@/shared/infra/use-services", () => ({ useDispatches: () => store.posts }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));

const A = "a".repeat(64);
const src = (
  evidence: string,
  post = "1",
  outlet = "Defence Weekly",
  publishedAt = "Wed, 16 Dec 2026 09:40:39 +0000",
): ReportedEventSource => ({
  source: `${outlet} · https://example.org/${post}`,
  sourceId: post,
  evidence,
  date: "2026-12-22T00:12:06.173Z",
  publishedAt,
});
const event = (id: string, over: Partial<ReportedEvent>): ReportedEvent => ({
  id,
  kind: "delivery",
  sources: [src(`Sentence ${id}`)],
  ...over,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T12:00:00Z") });
  store.posts = [];
  store.assets = [];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("EventsPanel", () => {
  const events = [
    event("undated", { place: "Ukraine", country: "UA" }),
    event("ahead", { date: "2030", dateLabel: "first quarter of 2030", country: "CH" }),
    event("past", { date: "2026-12-14", kind: "other" }),
  ];

  it("shows the report's words, a whole date and what holds for every row", () => {
    render(<EventsPanel events={events} />);
    expect(screen.getByText("3 events from 1 report. Each rests on one outlet.")).toBeVisible();
    expect(screen.getAllByText(/^“Sentence/).map((e) => e.textContent)).toEqual([
      "“Sentence ahead”",
      "“Sentence past”",
      "“Sentence undated”",
    ]);
    expect(screen.getAllByText("16 Dec 2026")).toHaveLength(3);
    expect(screen.getByText("first quarter of 2030")).toBeVisible();
    for (const heading of ["Ahead", "December 2026", "Date not stated"])
      expect(screen.getByText(heading)).toBeVisible();
    expect(document.body.textContent).not.toMatch(/Wed, 16/);
  });

  it("does not pass the day a post was read off as the day it was published", () => {
    const { publishedAt: _none, ...unpublished } = src("Sentence x");
    render(<EventsPanel events={[event("x", { sources: [unpublished] })]} />);
    expect(screen.getByText("read 22 Dec 2026")).toBeVisible();
  });

  it("opens the reports behind an event that has several, and says how many outlets", () => {
    render(
      <EventsPanel
        events={[
          event("a", {
            date: "2026-12-16",
            sources: [src("Rheinmetall won an order"), src("An order was won", "2", "Field News")],
          }),
        ]}
      />,
    );
    expect(screen.getByText("1 event from 2 reports. 1 has more than one outlet.")).toBeVisible();
    expect(screen.getByText("2 outlets")).toBeVisible();
    expect(screen.queryByText("“An order was won”")).toBeNull();
    const toggle = screen.getByRole("button", { name: "2 reports" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("“An order was won”")).toBeVisible();
    expect(screen.getByRole("link", { name: /Field News/ })).toHaveAttribute(
      "href",
      "https://example.org/2",
    );
  });

  it("shows a post's picture once, however many events the post states, with its warning", async () => {
    store.posts = [
      {
        id: "1",
        sourceName: "Defence Weekly",
        createdAt: "2026-12-16T10:00:00Z",
        media: [{ url: "u", kind: "photo", asset: A, width: 800, height: 600 }],
      },
    ];
    store.assets = [{ id: A, reading: { kind: "render", graphic: true, regions: [], text: "" } }];
    render(<EventsPanel events={events} />);
    expect(screen.getAllByRole("img", { name: /Defence Weekly|image/i })).toHaveLength(1);
    expect(await screen.findByText("render or graphic, not a sighting")).toBeVisible();
  });

  it("filters a long list by kind, cuts it, and places undated events by their report", () => {
    const many = [
      ...Array.from({ length: 14 }, (_, i) =>
        event(`s${i}`, { kind: "strike", ...(i ? { date: "2026-12-10" } : {}) }),
      ),
      event("d", { date: "2026-12-01" }),
    ];
    render(<EventsPanel events={many} />);
    expect(
      screen.getByText(/1 states no date and sits on the day it was reported\./),
    ).toBeVisible();
    expect(screen.getByText("16 December 2026")).toBeVisible();
    expect(screen.queryByText("Date not stated")).toBeNull();
    // The group is cut at 11 of its 13; its heading counts them all.
    expect(screen.getByText("10 December 2026").parentElement).toHaveTextContent(/13/);
    expect(screen.getAllByText(/^“Sentence/)).toHaveLength(12);
    fireEvent.click(screen.getByRole("button", { name: "Show 3 more events" }));
    expect(screen.getAllByText(/^“Sentence/)).toHaveLength(15);
    const filter = within(screen.getByRole("group", { name: "Kind of event" }));
    fireEvent.click(filter.getByRole("button", { name: /Delivery/ }));
    expect(screen.getAllByText(/^“Sentence/).map((e) => e.textContent)).toEqual(["“Sentence d”"]);
  });

  it("previews what has happened before what lies ahead, without headings", () => {
    render(<EventsPanel preview events={[...events, event("x", { date: "2026-12-15" })]} />);
    expect(screen.getAllByText(/^“Sentence/).map((e) => e.textContent)).toEqual([
      "“Sentence undated”",
      "“Sentence x”",
      "“Sentence past”",
    ]);
    expect(screen.queryByText("Ahead")).toBeNull();
  });

  it("says so when nothing is reported, and has no preview then", () => {
    const { container } = render(<EventsPanel events={[]} preview />);
    expect(container).toBeEmptyDOMElement();
    render(<EventsPanel events={undefined} />);
    expect(screen.getByText(/No sightings/)).toBeVisible();
  });
});
