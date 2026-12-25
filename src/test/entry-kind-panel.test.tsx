// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ENTRY_KINDS, kindStanding } from "@/entities/drone/entry-kind";
import type { Drone, EntryKind } from "@/entities/drone/types";
import { EntryKindPanel } from "@/features/autonomy/entry-kind-panel";
import { ScopeBadge, ScopeQuotes } from "@/features/dossier/scope-badge";
import type { EntryKindStatus } from "@/shared/contracts/entry-kind";

let on = false;
let status: EntryKindStatus;
const setSwitch = vi.hoisted(() => vi.fn());
vi.mock("@/shared/infra/autonomy/switches.functions", () => ({
  fetchSwitches: async () => ({
    switches: [
      {
        name: "identity_kind",
        env: "IDENTITY_KIND",
        on,
        button: on ? {} : { offBecause: "not_switched_on" },
        jobs: [],
      },
    ],
    settings: [],
  }),
  setSwitch,
}));
vi.mock("@/shared/infra/identity/entry-kind.functions", () => ({
  fetchEntryKind: async () => status,
}));

const standing = (decided: number) =>
  Object.fromEntries(
    ENTRY_KINDS.map((k) => [k, kindStanding({ other: { decided, errors: 0 } }, k)]),
  ) as Record<EntryKind, ReturnType<typeof kindStanding>>;

beforeEach(() => {
  on = false;
  status = {
    readers: ["relay:relay/first-1", "relay:relay/second-2"],
    standing: { "relay:relay/first-1": standing(40), "relay:relay/second-2": standing(40) },
    bar: { controls: 20, budget: 0.1, windowDays: 30 },
    scoped: { made: 12, takenBack: 1 },
    retired: { made: 2, takenBack: 0 },
    open: 1234,
    read: 56,
  };
});
afterEach(cleanup);

describe("What each entry is, on the Operations page", () => {
  it("shows which answers count and what was decided, and switches it on", async () => {
    setSwitch.mockImplementation(async ({ data }) => {
      on = data.on;
      return { on };
    });
    render(<EntryKindPanel />);
    const control = await screen.findByRole("switch", { name: "Read what entries are" });
    expect(control).not.toBeChecked();
    const table = within(await screen.findByRole("table", { name: "Names whose kind is known" }));
    expect(table.getAllByText("0 wrong of 40, at most 7.2 %")).toHaveLength(2);
    expect(table.getAllByText("yes")).toHaveLength(1);
    expect(table.getAllByText("not yet")).toHaveLength(3);
    expect(screen.getByText(/12, 1 taken back/)).toBeInTheDocument();
    fireEvent.click(control);
    expect(await screen.findByText("It reads every 6 hours.")).toBeInTheDocument();
    expect(setSwitch).toHaveBeenCalledWith({ data: { name: "identity_kind", on: true } });
  });

  it("says that it only measures while no answer has a vote", async () => {
    on = true;
    status = {
      ...status,
      standing: Object.fromEntries(status.readers.map((r) => [r, standing(3)])),
    };
    render(<EntryKindPanel />);
    expect(await screen.findByText("on, measuring")).toBeInTheDocument();
  });
});

describe("who set the scope, on the entry's page", () => {
  const drone = {
    scope: "unmanned",
    scopeAuto: {
      at: "2026-12-25T07:33:00Z",
      scope: "unmanned",
      sources: 0,
      quotes: [],
      basis: {
        readers: ["a", "b"],
        quotes: ["a", "b"].map((reader) => ({ reader, postId: "p", quote: "The K7 is a drone." })),
      },
    },
  } as unknown as Drone;

  it("names the readers and quotes a shared sentence once", () => {
    render(
      <>
        <ScopeBadge drone={drone} />
        <ScopeQuotes drone={drone} />
      </>,
    );
    expect(screen.getByText(/set by two AI readers/)).toBeInTheDocument();
    expect(screen.getAllByText("“The K7 is a drone.”")).toHaveLength(1);
  });

  it("shows no quotes once an analyst has set it", () => {
    const own = { ...drone, scopeReview: { scope: "unmanned", at: "", by: "analyst" } } as Drone;
    render(<ScopeQuotes drone={own} />);
    expect(screen.queryByText(/K7/)).toBeNull();
  });
});
