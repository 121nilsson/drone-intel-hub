// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { radarResult } from "@/entities/radar/result";
import { RadarPanel } from "@/features/briefing/radar-panel";
import type { RadarAnswer } from "@/shared/contracts/radar";
import { NOW, entry, everyDay, post, radarInput, range, says } from "./radar-input";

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
  const [old, later] = [post("a", 3, ["x"]), post("b", 0, ["x"])];
  const changed = entry("x", {
    name: "Banderol",
    specs: [range(says(old, 1000), says(later, 160))],
  });
  const result = radarResult(
    radarInput([...everyDay(5), old, later, post("a", 0, ["y"])], [changed], { now: NOW }),
  );
  const first = { ...result.mostReported.rows[0]!, checks: [] };
  result.firsts.rows = [
    { id: "dan", name: "Dan", firsts: [{ kind: "strike", countries: [], before: ["test"] }] },
    { id: "grad", name: "Grad", firsts: [{ kind: "user_abroad", countries: ["UA"], before: [] }] },
  ].map((r) => ({ ...first, ...r })) as typeof result.firsts.rows;
  result.mostReported.above = {
    over: 17,
    rows: ["Geran-2", "Hornet", "SPY-6", "Orlan"].map((name, i) => ({
      id: name,
      name,
      steady: 9 - i,
      before: { weeks: 4, min: 1, max: 3 },
    })),
  };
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

it("gives the week in short, three systems at most, its dates and the way to the page", async () => {
  const computedAt = new Date(Date.now() - 5 * 3_600_000).toISOString();
  fetchRadar.mockResolvedValue(answer({ night: "2027-03-31", computedAt, result: night() }));
  render(<RadarPanel />);
  expect(
    await screen.findByText(
      "13% more posts were read than in the highest of the 4 weeks before, so counts rise for that reason too.",
    ),
  ).toBeVisible();
  expect(screen.getByText("Geran-2").closest("li")).toHaveTextContent(
    "Geran-29 outlets, was 1 to 3",
  );
  expect(screen.getByText("Hornet").closest("li")).toHaveTextContent("Hornet8, was 1 to 3");
  expect(screen.queryByText("Orlan")).toBeNull();
  expect(screen.getByText(/3 of 17 shown; some pass by chance/)).toBeInTheDocument();
  // Each change by name. A first foreign user is another thing and is not told here.
  expect(screen.getByText("Dan").closest("p")).toHaveTextContent(
    "First strike we have read of: Dan. In dispute: Banderol range, 1,000 km against 160 km.",
  );
  expect(screen.queryByText("Grad")).toBeNull();
  // It is not the Briefing's own seven days, so it gives its dates; its age only when it is late.
  expect(screen.getByText("22 to 28 Mar")).toBeInTheDocument();
  expect(screen.queryByText(/counted/i, { selector: "span" })).toBeNull();
  expect(document.body.textContent).not.toMatch(/this week|below/i);
  expect(screen.getByRole("link", { name: "Open radar" })).toHaveAttribute("href", "/radar");
});

it("says what was looked for when no figure is listed", async () => {
  const result = night();
  result.figures = {
    ...result.figures,
    rows: [],
    leftOut: { small: 1, uncompared: 0, past: 0, unconfirmed: 5, outside: 0 },
  };
  fetchRadar.mockResolvedValue(
    answer({ night: "2027-03-31", computedAt: new Date().toISOString(), result }),
  );
  render(<RadarPanel />);
  expect((await screen.findByText("Dan")).closest("p")).toHaveTextContent(
    "No confirmed figure moved by a third or more, or came into dispute, in that week. Not listed, over the last 4 weeks: 1 smaller move or change of wording.",
  );
});

it("gives the age of a night that is late", async () => {
  const computedAt = new Date(Date.now() - 72 * 3_600_000).toISOString();
  fetchRadar.mockResolvedValue(answer({ night: "2027-03-31", computedAt, result: night() }));
  render(<RadarPanel />);
  expect(await screen.findByText(/^counted/)).toHaveTextContent("3 d");
});

it("says why there is no night to draw", async () => {
  const unreadable: RadarAnswer = { ...answer(null), unreadable: "2027-03-31" } as RadarAnswer;
  const off: RadarAnswer = { ...answer(null), scanning: false } as RadarAnswer;
  for (const [none, why] of [
    [answer(null), /^No night has been counted yet\. One is counted within a few minutes/],
    [unreadable, /^The night of 31 Mar was stored by another version of the app/],
    [off, /switched off on the server/],
    [{ status: "no_db" } as const, /there is no database/],
  ] as const) {
    fetchRadar.mockResolvedValue(none);
    render(<RadarPanel />);
    expect(await screen.findByText(why)).toBeInTheDocument();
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
  expect(await screen.findByText(/^No night has been counted yet/)).toBeInTheDocument();
});
