// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { capabilityOf } from "@/entities/drone/capabilities";
import type { SpecAttribute } from "@/entities/drone/types";
import { ClaimChip } from "@/features/dossier/claim-chip";
import { FigureDetails } from "@/features/dossier/figure-details";
import { KeyFigures } from "@/features/dossier/key-figures";
import { claim } from "./verifier-rule-cases";

// One list: a new one each time would look like changed data to a hook.
const NO_SOURCES: never[] = [];
vi.mock("@/shared/infra/use-services", () => ({ useSources: () => NO_SOURCES }));

afterEach(cleanup);

const range: SpecAttribute = {
  key: "range",
  label: "Range",
  unit: "km",
  canonicalUnit: "km",
  semantic: "range.max",
  discoveredBy: "ai",
  claims: [
    claim({ id: "a", value: 87, raw: "87 km", evidence: "87 km from a fighter" }),
    claim({ id: "b", value: 52, raw: "52 km", evidence: "52 km from a drone" }),
  ],
};

describe("a figure whose report gives several values", () => {
  it("names the others beside the value and says what they may be when opened", () => {
    render(
      <KeyFigures
        sections={[{ id: "s", label: "Performance", specs: [range] }]}
        read={(s) => capabilityOf(s)}
        chips={() => null}
        rowKey={(s) => s.key}
      />,
    );
    expect(screen.getByText("87 km")).toBeInTheDocument();
    expect(screen.getByText("also 52 km")).toBeInTheDocument();
    render(<FigureDetails of={capabilityOf(range)} chips={null} />);
    expect(screen.getByText(/^Militarnyi also gives 52 km\./)).toBeInTheDocument();
  });
});

describe("the day on a claim's chip", () => {
  const read = claim({ date: "2026-12-24T03:00:00.000Z" });

  it("is the publication, and otherwise says it is the day of reading", () => {
    const { rerender } = render(
      <ClaimChip claim={read} published="Wed, 02 Dec 2026 08:26:27 +0000" onOpen={() => {}} />,
    );
    expect(screen.getByText("· 2026-12-02")).toBeInTheDocument();
    rerender(<ClaimChip claim={read} onOpen={() => {}} />);
    expect(screen.getByText("· read 2026-12-24")).toBeInTheDocument();
  });
});
