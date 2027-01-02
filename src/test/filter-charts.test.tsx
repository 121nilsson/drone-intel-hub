// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FilterCharts } from "@/features/images/filter-charts";
import { parseImagesSearch } from "@/features/images/search";
import type {
  FilterHistory,
  PictureHistoryReport,
} from "@/shared/contracts/picture-history-report";
import type { ServiceRun } from "@/shared/contracts/picture-history-repo";

const fns = vi.hoisted(() => ({ fetchPictureHistory: vi.fn() }));
vi.mock("@/shared/infra/media/media.functions", () => fns);
afterEach(cleanup);

const heldOut = {
  people: 286,
  caught: 265,
  others: 298,
  wrong: 5,
  hardware: 298,
  hardwareWrong: 5,
};
const filter = (
  name: FilterHistory["filter"],
  more: Partial<FilterHistory> = {},
): FilterHistory => ({
  filter: name,
  setAside: [
    { day: "2027-01-01", pictures: 0 },
    { day: "2027-01-02", pictures: 0 },
  ],
  wrong: [],
  limit: 0.16,
  versions: [],
  ...more,
});
const run = (more: Partial<ServiceRun> = {}): ServiceRun => ({
  run: "media:junk:2027-01-02T13:52:00.000Z",
  at: "2027-01-02T13:52:00.000Z",
  task: "media:junk",
  device: "NPU, whole blocks",
  pictures: 12,
  failed: 0,
  modelMedianMs: 20.1,
  modelP95Ms: 23,
  answerMedianMs: 7100,
  answerP95Ms: 9100,
  wallMs: 110_000,
  failure: null,
  ...more,
});
const report = (more: Partial<PictureHistoryReport> = {}): PictureHistoryReport => ({
  from: "2027-01-01",
  to: "2027-01-02",
  filters: [filter("people"), filter("junk"), filter("kind")],
  service: { set: true, runs: [] },
  ...more,
});
const mount = async (r: PictureHistoryReport) => {
  fns.fetchPictureHistory.mockResolvedValue(r);
  render(<FilterCharts />);
  await screen.findByText("Pictures set aside per day");
};
const plots = () =>
  screen.queryAllByRole("img").map((i) => i.getAttribute("aria-label")?.replace(/ in .*/, ""));

describe("the charts of the picture filters", () => {
  it("says there is nothing yet instead of drawing an empty chart", async () => {
    await mount(report());
    expect(plots()).toEqual([]);
    expect(screen.getByText(/No run is recorded yet/)).toBeTruthy();
    expect(screen.getAllByText(/20 decided pictures are needed/)).toHaveLength(3);
  });

  it("draws the share of mistakes with its range and limit, and says when they are too few", async () => {
    await mount(
      report({
        filters: [
          filter("people"),
          filter("junk", {
            wrong: [{ day: "2027-01-02", flagged: 3, wrong: 1, low: 0.02, high: 0.86 }],
            versions: [
              { version: 1, createdAt: "2027-01-02T00:53:00.000Z", state: "acting", heldOut },
              { version: 2, createdAt: "2027-01-02T04:53:00.000Z", state: "refused", heldOut },
            ],
          }),
          filter("kind"),
        ],
      }),
    );
    expect(plots()).toEqual(["Junk filter", "Junk filter"]);
    expect(screen.getByText(/1 of 3 \(33.3%\) wrong, at most 86%.*too few to tell/)).toBeTruthy();
    expect(screen.getByText("Limit 16%")).toBeTruthy();
    expect(screen.getByText(/Version 1: found 265 of 286.*1 refused, not drawn/)).toBeTruthy();
  });

  it("keeps the model's own time apart from the app's wait, and shows a run that was cut short", async () => {
    await mount(
      report({
        service: {
          set: true,
          runs: [
            run({
              run: "a",
              at: "2027-01-02T12:52:00.000Z",
              pictures: 0,
              modelMedianMs: null,
              answerMedianMs: null,
              failure: "fetch failed",
            }),
            run(),
          ],
        },
      }),
    );
    expect(plots()).toEqual(["Time per picture", "Pictures per run"]);
    expect(screen.getByText("20.1 ms")).toBeTruthy();
    expect(screen.getByText("7.1 s")).toBeTruthy();
    expect(screen.getByText(/1 run was cut short; the table says why/)).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: /Runs of the second image model, as a table/ }),
    );
    expect(screen.getAllByText("fetch failed").length).toBeGreaterThan(0);
  });

  it("marks a run that was cut short after the last good one, and says it above the old times", async () => {
    const after = { pictures: 0, modelMedianMs: null, answerMedianMs: null, failure: "timeout" };
    await mount(
      report({
        service: {
          set: true,
          runs: [
            run({ run: "a", at: "2027-01-02T12:52:00.000Z" }),
            run(),
            run({ run: "c", at: "2027-01-02T14:52:00.000Z", ...after }),
          ],
        },
      }),
    );
    const time = screen.getByRole("img", { name: /Time per picture/ });
    expect(time.textContent).toContain("Cut short: timeout");
    expect(screen.getByRole("status").textContent).toContain("was cut short: timeout");
    const dot = [...time.querySelectorAll("title")].find((t) => t.textContent?.includes("Model"));
    fireEvent.click(dot!.parentElement!);
    expect(screen.getByText(/Model · 20.1 ms/, { selector: "p" })).toBeTruthy();
  });

  it("says so when the history cannot be read", async () => {
    fns.fetchPictureHistory.mockRejectedValue(new Error("down"));
    render(<FilterCharts />);
    expect((await screen.findByRole("alert")).textContent).toContain("down");
  });

  it("has an address of its own", () => {
    expect(parseImagesSearch({ tab: "charts" })).toEqual({ tab: "charts" });
  });
});
