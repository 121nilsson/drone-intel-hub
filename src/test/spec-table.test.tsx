// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Drone, SpecAttribute } from "@/entities/drone/types";
import { SpecTable } from "@/features/dossier/spec-table";
import type { ClaimSelection } from "@/features/dossier/provenance-types";
import { STORED_NAMES } from "./fixtures/stored-names";

vi.mock("@/shared/infra/use-services", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSystemNames: () => STORED_NAMES,
}));

vi.mock("@/features/dossier/provenance-sheet", () => ({
  ProvenanceSheet: ({ selection }: { selection: ClaimSelection | null }) =>
    selection && (
      <output aria-label="Selected claim">
        {selection.spec.label}: {selection.claim.id}
      </output>
    ),
}));

// The table dates figures by the posts' publication dates; this test has no services to read them.
vi.mock("@/features/dossier/figure-change", async (importOriginal) => {
  const options = {};
  return { ...(await importOriginal<object>()), useConsensusOptions: () => options };
});

// Nor to know whose word each source is.
vi.mock("@/features/dossier/source-profiles", async (importOriginal) => {
  const profiles = { byId: new Map(), byOutlet: new Map() };
  const names = new Map();
  return {
    ...(await importOriginal<object>()),
    useSourceProfiles: () => profiles,
    useOutletNames: () => names,
  };
});

afterEach(cleanup);

function spec(label: string, semantic: string, id: string, source: string): SpecAttribute {
  return {
    key: "speed",
    label,
    semantic,
    discoveredBy: "ai",
    claims: [{ id, source, value: 30, date: "2026-10-01" }],
  };
}

describe("claim selection in the specification table", () => {
  it("gives each attribute one row that opens to its sources, preserving row identity", () => {
    const cruise = spec("Cruise speed", "speed.cruise", "second", "Second report");
    const maximum = spec("Maximum speed", "speed.max", "first", "First report");
    const drone = { id: "system", name: "System", specs: [cruise, maximum] } as Drone;
    const { container } = render(<SpecTable drone={drone} />);
    const rows = container.querySelectorAll("button[aria-expanded]");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Maximum speed");
    expect(rows[1]).toHaveTextContent("Cruise speed");
    expect(screen.queryByRole("button", { name: /second report/i })).toBeNull();
    fireEvent.click(rows[1]!);
    expect(rows[1]).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: /second report/i }));
    expect(screen.getByLabelText("Selected claim")).toHaveTextContent("Cruise speed: second");
  });

  it("lists what sources disagree on first, and no attribute twice", () => {
    const claim = (id: string, value: number) => ({
      id,
      source: `${id} · https://${id}.example/1`,
      value,
      raw: `${value} km/h`,
      sourceUnit: "km/h",
      sourceUnitBasis: "value_text" as const,
      date: "2026-10-01",
    });
    const range = { ...spec("Range", "range.max", "a", "A"), key: "range", unit: "km" };
    const speed = {
      ...spec("Maximum speed", "speed.max", "b", "B"),
      unit: "km/h",
      claims: [claim("one", 100), claim("two", 900)],
    };
    const drone = { id: "system", name: "System", specs: [range, speed] } as Drone;
    const { container } = render(<SpecTable drone={drone} />);
    const rows = container.querySelectorAll("button[aria-expanded]");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(/Maximum speed.*Disputed/);
    expect(screen.queryByText("Conf.")).toBeNull();
  });

  it("opens a claim in the second same-key row and reports an ambiguous selection", () => {
    const maximum = spec("Maximum speed", "speed.max", "first", "First report");
    const cruise = spec("Cruise speed", "speed.cruise", "second", "Second report");
    const drone = { id: "system", name: "System", specs: [maximum, cruise] } as Drone;
    const { rerender } = render(<SpecTable drone={drone} />);
    fireEvent.click(screen.getByRole("button", { name: /cruise speed/i }));
    fireEvent.click(screen.getByRole("button", { name: /second report/i }));
    expect(screen.getByLabelText("Selected claim")).toHaveTextContent("Cruise speed: second");

    const duplicated = { ...maximum, claims: [{ ...maximum.claims[0]!, id: "second" }] };
    rerender(<SpecTable drone={{ ...drone, specs: [duplicated, cruise] }} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/matches more than one row/);
    expect(screen.queryByLabelText("Selected claim")).not.toBeInTheDocument();
  });
});
