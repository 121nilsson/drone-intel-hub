// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Drone, SpecAttribute } from "@/entities/drone/types";
import { SpecTable } from "@/features/dossier/spec-table";
import type { ClaimSelection } from "@/features/dossier/provenance-types";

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
  return { ...(await importOriginal<object>()), useSourceProfiles: () => profiles };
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
  it("opens a claim in the second same-key row and reports an ambiguous selection", () => {
    const maximum = spec("Maximum speed", "speed.max", "first", "First report");
    const cruise = spec("Cruise speed", "speed.cruise", "second", "Second report");
    const drone = { id: "system", name: "System", specs: [maximum, cruise] } as Drone;
    const { rerender } = render(<SpecTable drone={drone} />);
    fireEvent.click(screen.getAllByRole("button", { name: /second report/i })[0]!);
    expect(screen.getByLabelText("Selected claim")).toHaveTextContent("Cruise speed: second");

    const duplicated = { ...maximum, claims: [{ ...maximum.claims[0]!, id: "second" }] };
    rerender(<SpecTable drone={{ ...drone, specs: [duplicated, cruise] }} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/matches more than one row/);
    expect(screen.queryByLabelText("Selected claim")).not.toBeInTheDocument();
  });
});
