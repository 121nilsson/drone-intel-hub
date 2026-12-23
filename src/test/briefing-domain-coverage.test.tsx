// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { DomainCoverage } from "@/features/briefing/domain-coverage";

afterEach(cleanup);

it("counts drones and counter-drone systems apart, and says how many are not classed", () => {
  render(
    <DomainCoverage
      reported={[
        { drone: { domain: "Air", scope: "unmanned" } },
        { drone: { domain: "Air", scope: "unmanned" } },
        { drone: { domain: "Air", scope: "counter_uas" } },
        { drone: { domain: "Air" } },
        { drone: { domain: "Sea", scope: "other" } },
      ]}
    />,
  );
  const of = (domain: string) =>
    screen.getByText(domain, { exact: false, selector: "dt" }).parentElement!.textContent;
  expect(of("Air")).toBe("Air 42 drones, 1 counter-drone, 1 not classed");
  expect(of("Sea")).toBe("Sea 10 drones, 0 counter-drone, 1 other");
  expect(of("Land")).toBe("Land 00 drones, 0 counter-drone");
});
