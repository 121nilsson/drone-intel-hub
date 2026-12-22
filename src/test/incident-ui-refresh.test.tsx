// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventsMapPanel } from "@/features/briefing/events-map-panel";
import {
  forgetIncidents,
  useIncidents,
  type IncidentsResult,
} from "@/shared/infra/incidents/use-incidents";
import { incident, place } from "./incident-ui-fixtures";

const fetchIncidents = vi.hoisted(() => vi.fn());
vi.mock("@/shared/infra/incidents/incidents.functions", () => ({ fetchIncidents }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: string }) => <a href="/events">{children}</a>,
  useNavigate: () => () => {},
}));

const START = Date.parse("2026-12-22T12:00:00Z");
const answer = (id: string) => ({
  days: 7,
  incidents: [incident({ id, place: place() }), incident({ id: `${id}-2`, unplaced: "no_place" })],
  generatedAt: "2026-12-22T12:00:00Z",
});

/** What each render was told, as the briefing's summary would see it. */
let renders: IncidentsResult[] = [];
function Probe() {
  renders.push(useIncidents(7));
  return null;
}
/** The first incident of every render in which the week was said to be settled. */
const settled = () => [
  ...new Set(
    renders
      .filter((r) => r.status !== "loading" && !r.refreshing)
      .map((r) => r.data?.incidents[0]!.id),
  ),
];
const show = async () => {
  renders = [];
  await act(async () => void render(<Probe />));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Past the minute after the last test's `forgetIncidents`.
  vi.setSystemTime(START);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.setSystemTime(0);
  forgetIncidents();
  vi.useRealTimers();
  vi.restoreAllMocks();
  fetchIncidents.mockReset();
});

describe("the incidents at hand", () => {
  it("are not settled while a stale answer is being refreshed", async () => {
    fetchIncidents.mockResolvedValueOnce(answer("old")).mockResolvedValueOnce(answer("new"));
    await show();
    expect(settled()).toEqual(["old"]);
    cleanup();
    vi.setSystemTime(START + 121_000);
    await show();
    // The old answer is shown meanwhile, but never as the final one, from the first render on.
    expect(renders[0]!.data?.incidents[0]!.id).toBe("old");
    expect(settled()).toEqual(["new"]);
  });

  it("are settled at once while they are fresh", async () => {
    fetchIncidents.mockResolvedValue(answer("a"));
    await show();
    cleanup();
    await show();
    expect(settled()).toEqual(["a"]);
    expect(fetchIncidents).toHaveBeenCalledTimes(1);
  });

  it("are dropped after a change, with an answer that was on its way", async () => {
    let late = (_: unknown) => {};
    fetchIncidents.mockReturnValueOnce(new Promise((r) => (late = r)));
    await show();
    cleanup();
    forgetIncidents();
    late(answer("before"));
    fetchIncidents.mockResolvedValueOnce(answer("maybe-before"));
    await show();
    expect(settled()).toEqual(["maybe-before"]);
    cleanup();
    // The server may have answered from its own cache for a minute, so that one is not kept.
    vi.setSystemTime(START + 61_000);
    fetchIncidents.mockResolvedValueOnce(answer("after"));
    await show();
    expect(settled()).toEqual(["after"]);
  });
});

describe("the map in the briefing", () => {
  const panel = (week: Partial<IncidentsResult>) =>
    render(
      <EventsMapPanel week={{ status: "ready", refreshing: false, retry: () => {}, ...week }} />,
    );

  it("names the kinds it counts", async () => {
    panel({ data: answer("a") as never });
    expect(document.body.textContent).toContain(
      "On the map are 1 of the 2 strikes, shootdowns, sightings and captures reported this week",
    );
    await screen.findByRole("group", { name: /^Map of the week/ });
  });

  it("keeps what it has when a refresh fails, and says so", async () => {
    panel({ status: "failed", error: "down", data: answer("a") as never });
    expect(screen.getByRole("alert").textContent).toContain("could not be refreshed");
    await screen.findByRole("button", { name: /^Kramatorsk/ });
  });

  it("shows only the failure when it has nothing", () => {
    panel({ status: "failed", error: "down" });
    expect(screen.getByRole("alert").textContent).toContain("could not be loaded: down");
    expect(screen.queryByText("Loading map…")).toBeNull();
  });
});
