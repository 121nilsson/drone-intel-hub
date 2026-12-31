// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { radarResult } from "@/entities/radar/result";
import { RadarPanel } from "@/features/briefing/radar-panel";
import type { RadarAnswer } from "@/shared/contracts/radar";
import { NOW, entry, everyDay, radarInput } from "./radar-input";

/** The Briefing's card draws the radar's stored night, and one line when there is none. */

const fetchRadar = vi.hoisted(() => vi.fn<() => Promise<RadarAnswer>>());
vi.mock("@/shared/infra/radar/radar.functions", () => ({ fetchRadar }));
vi.mock("@/shared/infra/use-services", () => ({
  useSystemNames: () => ({
    of: (d: { name: string }) => d.name,
    text: (d: { name: string }) => d.name,
    original: () => undefined,
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

const steers = { on: true, search: true, reader: true };
const night = () => {
  const result = radarResult(radarInput(everyDay(5), [entry("x")], { now: NOW }));
  result.mostReported.above = {
    over: 17,
    rows: ["Geran-2", "Hornet", "SPY-6", "Orlan"].map((name, i) => ({
      id: name,
      name,
      steady: 9 - i,
      before: { weeks: 4, min: 1, max: 3 },
      moreRead: false,
    })),
  };
  result.newEntries.over = 10;
  result.rows[0] = { ...result.rows[0]!, firsts: 6, figures: 1 };
  return result;
};
const answer = (latest: Extract<RadarAnswer, { status: "server" }>["latest"]): RadarAnswer => ({
  status: "server",
  latest,
  scanning: true,
  steers,
});

beforeEach(() => fetchRadar.mockReset());
afterEach(cleanup);

it("gives the week in short, three systems at most, the night's age and the way to the page", async () => {
  const computedAt = new Date(Date.now() - 5 * 3_600_000).toISOString();
  fetchRadar.mockResolvedValue(answer({ night: "2027-03-31", computedAt, result: night() }));
  render(<RadarPanel />);
  expect(
    await screen.findByText(/^7 posts from 1 source; 7 posts from 1 sources in/),
  ).toBeVisible();
  expect(screen.getByText("Hornet").closest("li")).toHaveTextContent("Hornet8, was 1 to 3");
  expect(screen.queryByText("Orlan")).toBeNull();
  expect(screen.getByText(/3 of 17 shown; some pass by chance/)).toBeInTheDocument();
  expect(screen.getByText(/^10 new systems named by at least 3 outlets/)).toHaveTextContent(
    "10 new systems named by at least 3 outlets, 6 systems with a first we have read of, and 1 case where a report of the week changed or contradicts a confirmed figure.",
  );
  expect(screen.getByText(/^Counted/)).toHaveTextContent("5 h");
  expect(screen.getByRole("link", { name: "Open radar" })).toHaveAttribute("href", "/radar");
});

it("says in one line that there is no night to draw, whatever the reason", async () => {
  const unreadable: RadarAnswer = { ...answer(null), unreadable: "2027-03-31" } as RadarAnswer;
  for (const none of [answer(null), unreadable, { status: "no_db" } as const]) {
    fetchRadar.mockResolvedValue(none);
    render(<RadarPanel />);
    expect(await screen.findByText("There is no counted week to show yet.")).toBeInTheDocument();
    expect(screen.queryByText(/^Counted/)).toBeNull();
    cleanup();
  }
});

it("says that it could not be loaded, and tries again when asked", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fetchRadar.mockRejectedValueOnce(new Error("no answer"));
  render(<RadarPanel />);
  expect(await screen.findByRole("alert")).toHaveTextContent("no answer");
  fetchRadar.mockResolvedValue(answer(null));
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("There is no counted week to show yet.")).toBeInTheDocument();
});
