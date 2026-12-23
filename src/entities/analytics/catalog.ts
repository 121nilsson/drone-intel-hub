import { UNKNOWN_ORIGIN } from "../drone/origin-audit";
import { consensus } from "../drone/consensus";
import { headlineCount } from "../drone/headline-count";
import type { Drone } from "../drone/types";
import { ratio, sum } from "./charts";
export const metadata = [
  "Known origin",
  "Manufacturer",
  "Scope",
  "Alias",
  "Specification",
  "Cyrillic name",
];
export const fields = (d: Drone) => [
  !!d.origin &&
    d.origin !== UNKNOWN_ORIGIN &&
    d.origin !== "-" &&
    !/^(unknown|xx|unk|—|\?)$/i.test(d.origin),
  !!d.manufacturer,
  !!d.scope,
  !!d.aliases.length,
  !!d.specs.length,
  !!d.cyrillic,
];
export const completeness = (d: Drone) => ratio(fields(d).filter(Boolean).length, metadata.length);
export function catalogueMetrics(view: Drone[]) {
  const specs = view.flatMap((d) => d.specs);
  const claims = specs.flatMap((s) => s.claims);
  const headline = headlineCount(view);
  return {
    headlineConfirmed: headline.confirmed,
    headlineSystems: headline.systems,
    entries: view.length,
    claims: claims.length,
    verified: claims.filter((c) => c.verification?.state === "verified").length,
    ...(view.length ? { coverage: sum(view.map(completeness)) / view.length } : {}),
    ...(specs.length
      ? { disputed: ratio(specs.filter((s) => consensus(s).disputed).length, specs.length) }
      : {}),
  };
}
