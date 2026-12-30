// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { countryText } from "@/entities/normalization/country";
import { figureParts } from "@/features/catalog/card-figures";
import { cardLine } from "@/features/catalog/catalog-list";
import { CatalogCard } from "@/features/catalog/catalog-rows";
import { CountryBadge, CountryFlag } from "@/shared/ui/country-badge";
import { STORED_NAMES } from "./fixtures/stored-names";

vi.mock("@/shared/infra/media/media.functions", () => ({ fetchMediaAssets: vi.fn() }));
vi.mock("@/shared/infra/use-services", () => ({ useSystemNames: () => STORED_NAMES }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
afterEach(cleanup);

const range = (value: number, state: "verified" | "uncertain"): SpecAttribute => ({
  key: "range_max",
  label: "Range",
  unit: "km",
  discoveredBy: "ai",
  claims: [
    {
      value,
      raw: `${value} km`,
      sourceUnit: "km",
      sourceUnitBasis: "value_text",
      source: "Outlet",
      sourceUrl: "https://example.com/a",
      confidence: 0.9,
      timestamp: "2026-12-19T08:00:00.000Z",
      verification: { state, checks: [] },
    } as unknown as SpecClaim,
  ],
});
const drone = (over: Partial<Drone> = {}): Drone =>
  ({
    id: "a",
    name: "Alpha",
    aliases: [],
    domain: "Air",
    origin: "UA",
    operators: [],
    rf: [],
    specs: [],
    ...over,
  }) as unknown as Drone;
const card = (over?: Partial<Drone>) =>
  render(<CatalogCard d={drone(over)} pictures={undefined} />).container.querySelector("article")!;

describe("a system's card", () => {
  it("shows a figure with its unit, its sources and that no check has confirmed it", () => {
    const text = card({ specs: [range(2000, "uncertain")] }).textContent;
    expect(text).toContain("2,000 km");
    expect(text).toContain("1 source · unconfirmed");
    expect(text).toContain("0 of 1 confirmed");
  });

  it("says that sources disagree, and that no report gave a unit", () => {
    const [a, b] = [450, 2000].map((v) => range(v, "verified").claims[0]!);
    const claims = [a!, { ...b!, source: "Other", sourceUrl: "https://example.org/b" }];
    expect(card({ specs: [{ ...range(450, "verified"), claims }] }).textContent).toContain(
      "2 sources · disputed",
    );
    cleanup();
    const { sourceUnit: _u, sourceUnitBasis: _b, ...bare } = a!;
    const text = card({
      specs: [{ ...range(450, "verified"), claims: [{ ...bare, raw: "450" }] }],
    }).textContent;
    expect(text).toContain("450Range1 source · unit not evidenced");
  });

  it("does not call a confirmed figure unconfirmed", () => {
    const text = card({ specs: [range(450, "verified")] }).textContent;
    expect(text).toContain("450 km");
    expect(text).not.toContain("unconfirmed");
    expect(text).toContain("1 of 1 confirmed");
  });

  it("says once that there is no figure, and that the maker is not known", () => {
    expect(card().textContent).toBe("AlphaUkraine · Maker not known · AirNo headline figure");
  });

  it("names five users by flag and the rest as a number that lists them", () => {
    card({ operators: ["BG", "PL", "UA", "RS", "BA", "RU", "NATO", "??"] });
    expect(screen.getAllByRole("img")).toHaveLength(5);
    expect(screen.getByText("+2")).toBeInTheDocument();
    expect(screen.getByText("Russia, NATO")).toBeInTheDocument();
  });
});

describe("a figure split for a list", () => {
  it.each([
    ["2500 km", "2,500", "km"],
    ["1800–2500 km", "1,800–2,500", "km"],
    ["≥100 km", "≥100", "km"],
    ["approximately 180 km per hour", "~180", "km/h"],
    ["450 (unit not evidenced)", "450", undefined],
    ["450+", "450+", undefined],
  ])("%s", (display, value, unit) => {
    expect(figureParts(display)).toEqual(unit ? { value, unit } : { value });
  });

  it.each([
    "above Mach 5",
    "3 hours and 20 minutes",
    "up to roughly 12 hours",
    "15 meter/second",
    "30+ miles (48+ km)",
    "20 rounds per minute",
  ])("leaves a report's own wording whole: %s", (display) => {
    expect(figureParts(display)).toEqual({ text: display });
  });
});

it("says a maker recorded as its country once, and that an origin is not known", () => {
  const d = { origin: "IR", manufacturer: "Iran", domain: "Air", scope: "unmanned" } as const;
  expect(cardLine(d)).toBe("Iran · Air · Unmanned");
  expect(cardLine({ origin: "??", domain: "Land" } as Drone)).toBe(
    "Origin not known · Maker not known · Land",
  );
});

it("finds and names a country in a filter by its code, its name, or that it is not known", () => {
  expect(["IR", "SU", "NATO", "??"].map(countryText)).toEqual([
    "IR Iran",
    "SU Soviet Union",
    "NATO",
    "Unknown",
  ]);
});

it("draws no flag for an unknown country, and writes out what has none", () => {
  const { container } = render(
    <>
      <CountryBadge code="??" />
      <CountryFlag code="NATO" />
      <CountryFlag code="SU" />
    </>,
  );
  expect(container.querySelector(".fi")).toBeNull();
  expect(screen.getByRole("img", { name: "Soviet Union" })).toBeInTheDocument();
  expect(container.textContent).toBe("UnknownNATOSU");
});
