// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { radarResult, type RadarResult } from "@/entities/radar/result";
import { RadarPage } from "@/features/radar/radar-page";
import type { RadarAnswer } from "@/shared/contracts/radar";

/** The Radar page draws a stored night, and says so when there is none, it is old or it failed. */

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
  Link: ({ children }: { children: React.ReactNode }) => <a href="#x">{children}</a>,
}));

const NOW = Date.parse("2026-12-31T03:21:00Z");
const empty = (): RadarResult =>
  radarResult({
    now: NOW,
    recorded: { posts: [], mentions: [] },
    facts: new Map(),
    stored: [],
    queued: [],
    sources: [],
    waiting: { pending: 2, failed: 1 },
    gate: "gate/1",
    networks: new Map(),
    gapMemory: new Map(),
  });
const night = (result: RadarResult, hoursAgo = 1) => ({
  night: "2026-12-31",
  computedAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
  result,
});
const answer = (over: Partial<Extract<RadarAnswer, { status: "server" }>>): RadarAnswer => ({
  status: "server",
  latest: null,
  scanning: true,
  ...over,
});

beforeEach(() => fetchRadar.mockReset());
afterEach(cleanup);

it("says that no night has been counted, and when the next one is", async () => {
  fetchRadar.mockResolvedValue(answer({}));
  render(<RadarPage />);
  expect(screen.getByText("Loading the radar…")).toBeInTheDocument();
  expect(
    await screen.findByText(/No night has been counted yet\. .*03:21 UTC/),
  ).toBeInTheDocument();
});

it("says that there is no database, and that the radar is switched off", async () => {
  fetchRadar.mockResolvedValue({ status: "no_db" });
  render(<RadarPage />);
  expect(await screen.findByText(/there is no database/)).toBeInTheDocument();
  cleanup();
  fetchRadar.mockResolvedValue(answer({ scanning: false }));
  render(<RadarPage />);
  expect(await screen.findByText(/switched off on the server/)).toBeInTheDocument();
});

it("shows a failed load with its reason, and tries again when asked", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fetchRadar.mockRejectedValueOnce(new Error("the database did not answer"));
  render(<RadarPage />);
  expect(await screen.findByRole("alert")).toHaveTextContent("the database did not answer");
  fetchRadar.mockResolvedValue(answer({ latest: night(empty()) }));
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(await screen.findByText("What was read", { selector: "h2 *" })).toBeInTheDocument();
});

it("says how old an old night is, and nothing of the kind of last night's", async () => {
  fetchRadar.mockResolvedValue(answer({ latest: night(empty(), 72) }));
  render(<RadarPage />);
  expect(await screen.findByText(/not last night's/)).toHaveTextContent("3 d");
  cleanup();
  fetchRadar.mockResolvedValue(answer({ latest: night(empty()) }));
  render(<RadarPage />);
  await screen.findByText("Not possible yet", { selector: "h2 *" });
  expect(screen.queryByText(/not last night's/)).toBeNull();
});

it("gives each promise what it needs, how far it is and its date", async () => {
  fetchRadar.mockResolvedValue(answer({ latest: night(empty()) }));
  render(<RadarPage />);
  expect(await screen.findByText(/^0 of 8 recorded weeks under gate\/1/)).toHaveTextContent(
    /at the earliest.*turns on by itself.*Until then/,
  );
  for (const title of [
    "Firsts",
    "Figures that changed or disagree",
    "Reported more than usual",
    "Maker against the rest",
    "Technology spreading",
  ])
    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
});

it("shows a row as counts, with what explains it on the row and the rest behind All checks", async () => {
  const result = empty();
  result.mostReported = {
    over: 1,
    rows: [
      {
        id: "x",
        name: "Lancet",
        level: { sources: 6, outlets: 7, days: 4, posts: 9 },
        firstDay: "2026-12-22",
        lastDay: "2026-12-28",
        carriedBy: 2,
        matched: 1,
        beside: { own_search: 3, no_date: 0, not_live: 0 },
        sides: [{ kind: "media", alignment: "UA", outlets: 7 }],
        events: "maybe_one",
        before: { weeks: 4, min: 1, max: 3 },
        highestIn: 10,
        checks: [
          { id: "more_sources", value: "explains", n: 2, m: 7, unit: "outlets" },
          { id: "roundup", value: "not_seen", m: 9, unit: "posts" },
          { id: "one_side", value: "cannot_tell", why: "sides_unknown", n: 1, m: 7 },
        ],
      },
    ],
  };
  fetchRadar.mockResolvedValue(answer({ latest: night(result) }));
  render(<RadarPage />);
  const row = within((await screen.findByText("Lancet")).closest("li")!);
  expect(
    row.getByText(
      "6 sources (7 outlets) on 4 days this week; in the 4 weeks before 1 to 3 a week. The highest in 11 weeks.",
    ),
  ).toBeInTheDocument();
  expect(row.getByText("May be one story")).toBeInTheDocument();
  expect(
    row.getByText(/Carried word for word by 2 more outlets\. Not counted: 3 from our/),
  ).toBeInTheDocument();
  expect(row.getByText(/^Explains 2 of 7 outlets/)).toBeInTheDocument();
  expect(
    row.getByText(/^Cannot tell: one side only \(known for 1 of 7 outlets\)/),
  ).toBeInTheDocument();
  expect(row.queryByText("Round-ups")).toBeNull();
  fireEvent.click(row.getByRole("button", { name: /All checks/ }));
  expect(row.getByText("Not seen in 9 posts")).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/ruled out|more than usual this/i);
});
