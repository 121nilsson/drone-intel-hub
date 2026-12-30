// @vitest-environment jsdom
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { CapabilitiesPanel } from "@/features/dossier/capabilities-panel";
import { PictureTimeline } from "@/features/dossier/picture-timeline";
import { WhoSaysSo } from "@/features/dossier/who-says-so";
import { STORED_NAMES } from "./fixtures/stored-names";

const NONE: never[] = [];
const monitored = vi.hoisted(() => ({ sources: [] as unknown[] }));
const fetchPostsAbout = vi.hoisted(() => vi.fn());
vi.mock("@/shared/infra/storage/store.functions", () => ({ fetchPostsAbout }));
vi.mock("@/shared/infra/use-services", () => ({
  useSystemNames: () => STORED_NAMES,
  useDispatches: () => NONE,
  useSources: () => monitored.sources,
}));
vi.mock("@/features/dossier/provenance-sheet", () => ({ ProvenanceSheet: () => null }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));

const claim = (value: number, unit: string, state: string) =>
  ({
    value,
    raw: `${value} ${unit}`,
    sourceUnit: unit,
    sourceUnitBasis: "value_text",
    source: "Outlet · https://outlet.example/a/very/long/address",
    sourceId: "o|1",
    date: "2026-12-01T00:00:00.000Z",
    verification: {
      state,
      checks:
        state === "uncertain"
          ? [
              {
                kind: "attribute_words",
                rule: "attribute_words.plan",
                verdict: state,
                applicable: true,
              },
            ]
          : [],
    },
  }) as unknown as SpecClaim;
const spec = (label: string, semantic: string, unit: string, ...claims: SpecClaim[]) =>
  ({
    key: label.toLowerCase(),
    label,
    semantic,
    unit,
    discoveredBy: "ai",
    claims,
  }) as SpecAttribute;
const drone = {
  id: "one",
  name: "One",
  domain: "Air",
  scope: "unmanned",
  operators: [],
  evolution: [],
  specs: [
    spec("Range", "range.max", "km", claim(2000, "km", "uncertain")),
    spec("Speed", "speed.max", "km/h", claim(200, "km/h", "verified")),
  ],
} as unknown as Drone;

beforeEach(() => {
  fetchPostsAbout.mockReset();
  monitored.sources = [];
});
afterEach(cleanup);

describe("what it can do", () => {
  it("gives each figure its standing and sources, and says why one is unconfirmed", () => {
    render(<CapabilitiesPanel drone={drone} catalog={NONE} />);
    expect(
      screen.getByRole("button", { name: /Range.*2,000 km.*Unconfirmed.*1 source/ }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: /Speed.*200 km\/h.*Confirmed/ })).toBeVisible();
    expect(
      screen.getByText("Range: the report describes a plan. Waits for the second reader."),
    ).toBeVisible();
  });

  it("opens a figure to its claims, one at a time", () => {
    render(<CapabilitiesPanel drone={drone} catalog={NONE} />);
    const [range, speed] = screen.getAllByRole("button");
    fireEvent.click(range!);
    expect(screen.getByRole("region", { name: /^Range/ })).toHaveTextContent(/Outlet/);
    fireEvent.click(speed!);
    expect(screen.queryByRole("region", { name: /^Range/ })).toBeNull();
    expect(screen.getByRole("region", { name: /^Speed/ })).toBeVisible();
  });

  it("says that a figure has only the own side's word when that is so of every source", () => {
    monitored.sources = [{ id: "o", name: "Outlet", kind: "milblogger", alignment: "RU" }];
    const other = { ...claim(2000, "km", "verified"), source: "Other", sourceId: "x|1" };
    const specs = [
      spec("Range", "range.max", "km", claim(2000, "km", "verified"), other),
      spec("Speed", "speed.max", "km/h", claim(200, "km/h", "verified")),
    ];
    render(<CapabilitiesPanel drone={{ ...drone, origin: "RU", specs }} catalog={NONE} />);
    expect(screen.getByRole("button", { name: /^Speed.*1 source · own side only/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Range.*2 sources$/ })).toBeVisible();
  });

  it("says so when no figure counts", () => {
    render(<CapabilitiesPanel drone={{ ...drone, specs: [] }} catalog={NONE} />);
    expect(screen.getByText(/No report the catalogue counts/)).toBeVisible();
  });
});

describe("who says so", () => {
  it("shows no number until the archive is counted, then the archive's", async () => {
    let answer!: (rows: unknown) => void;
    fetchPostsAbout.mockReturnValue(new Promise((r) => (answer = r)));
    render(<WhoSaysSo drone={drone} />);
    expect(screen.getByText("Counting the archive…")).toBeVisible();
    expect(screen.queryByText(/0 posts/)).toBeNull();
    answer([{ sourceId: "a", sourceName: "A", posts: 1200 }]);
    expect(await screen.findByText("1,200 posts from 1 outlet.")).toBeVisible();
    expect(screen.getByText("Whole archive")).toBeVisible();
  });

  it.each([
    ["the storage cannot count", () => fetchPostsAbout.mockResolvedValue(null)],
    ["the count fails", () => fetchPostsAbout.mockRejectedValue(new Error("down"))],
  ])("says plainly that only loaded posts are counted when %s", async (_why, reply) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    reply();
    render(<WhoSaysSo drone={drone} />);
    expect(await screen.findByText("Loaded posts only")).toBeVisible();
    expect(screen.getByText(/The archive could not be counted/)).toBeVisible();
    log.mockRestore();
  });
});

describe("what changed the picture", () => {
  it("names the outlet and writes no address out", () => {
    render(<PictureTimeline drone={drone} />);
    expect(screen.getByText("First figure for Range: 2,000 km")).toBeVisible();
    expect(document.body.textContent).not.toMatch(/https?:/);
  });
});
