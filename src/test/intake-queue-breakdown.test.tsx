// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Candidate } from "@/entities/drone/types";
import type { QueueStanding } from "@/entities/drone/queue-standing";
import { CandidateRow } from "@/features/intake/candidate-row";
import { QueueBreakdown } from "@/features/intake/queue-breakdown";
import type { StandingGroup } from "@/features/intake/queue-plan";
import { STORED_NAMES } from "./fixtures/stored-names";

vi.mock("@/shared/infra/use-services", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSystemNames: () => STORED_NAMES,
}));

afterEach(cleanup);

const NOW = Date.parse("2026-12-12T12:00:00Z");

const candidate = (id: string): Candidate =>
  ({
    id,
    raw: "report",
    source: "Outlet A · https://example.com/" + id,
    createdAt: "2026-12-10T00:00:00.000Z",
    tier: 2,
    extraction: { name: id, confidence: 0.6, specs: [], rfBands: [], aliases: [], operators: [] },
    status: "pending",
  }) as unknown as Candidate;

const group = (standing: StandingGroup["standing"], ids: string[]): StandingGroup => ({
  standing,
  label: `Label ${standing}`,
  resolves: `Sentence ${standing}`,
  count: ids.length,
  recent: 1,
  next: { kind: "date", due: Date.parse("2027-01-10T00:00:00Z") },
  nextCount: ids.length,
  candidates: ids.map(candidate),
});

describe("the queue breakdown", () => {
  const groups = [group("ready", ["a"]), group("awaiting_second_outlet", ["b", "c"])];

  it("leads with each standing's count, sentence and date, and renders no candidate while closed", () => {
    const children = vi.fn(() => <p>the open candidates</p>);
    render(
      <QueueBreakdown groups={groups} open={null} onToggle={() => {}}>
        {children}
      </QueueBreakdown>,
    );
    expect(screen.getByText("Label awaiting_second_outlet")).toBeInTheDocument();
    expect(screen.getByText("Sentence awaiting_second_outlet")).toBeInTheDocument();
    expect(screen.getByText("2 on 2027-01-10")).toBeInTheDocument();
    expect(screen.getAllByText("1 came in the last 7 days")).toHaveLength(2);
    expect(children).not.toHaveBeenCalled();
  });

  it("renders only the open standing's candidates", () => {
    const children = vi.fn((g: StandingGroup) => <p>{g.candidates.length} rows</p>);
    const onToggle = vi.fn();
    render(
      <QueueBreakdown groups={groups} open="awaiting_second_outlet" onToggle={onToggle}>
        {children}
      </QueueBreakdown>,
    );
    expect(children).toHaveBeenCalledTimes(1);
    expect(screen.getByText("2 rows")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Label awaiting_second_outlet"));
    expect(onToggle).toHaveBeenCalledWith(null);
  });
});

describe("a candidate row", () => {
  const standing = {
    standing: "awaiting_second_outlet",
    label: "Waiting for a second outlet",
    resolves: "sentence",
    ageOut: { reason: "uncorroborated", due: Date.parse("2027-01-10T00:00:00Z") },
  } as QueueStanding;

  it("is one line with name, outlet, age and date, and does not render the card", () => {
    render(
      <ul>
        <CandidateRow
          c={candidate("Geran IV")}
          system={{ name: "Geran IV" }}
          outlets={1}
          standing={standing}
          now={NOW}
        />
      </ul>,
    );
    expect(screen.getByText("Geran IV")).toBeInTheDocument();
    expect(screen.getByText("Outlet A")).toBeInTheDocument();
    expect(screen.getByText("2 days")).toBeInTheDocument();
    expect(screen.getByText("2027-01-10")).toBeInTheDocument();
    expect(screen.queryByText("Decide yourself")).toBeNull();
    expect(screen.queryByRole("button", { name: "Promote" })).toBeNull();
  });
});
