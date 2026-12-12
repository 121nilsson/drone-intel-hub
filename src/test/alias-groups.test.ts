import { describe, expect, it } from "vitest";
import { groupAliasCandidates } from "@/entities/drone/alias-groups";
import type { AliasStanding, AliasStandingKind } from "@/entities/drone/alias-standing";
import type { AliasClaim } from "@/entities/drone/types";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const DAY = 86_400_000;

const claim = (id: string): AliasClaim =>
  ({
    id,
    alias: id,
    status: "candidate",
    source: "src",
    firstSeen: "2026-11-01T00:00:00.000Z",
  }) as AliasClaim;

const standing = (kind: AliasStandingKind, due?: number): AliasStanding => ({
  standing: kind,
  label: kind,
  reason: kind,
  resolves: kind,
  ...(due === undefined ? {} : { ageOut: { due } }),
});

describe("waiting alias candidates, grouped by standing", () => {
  const claims = [claim("a"), claim("b"), claim("c"), claim("d"), claim("e")];
  const standings = new Map<string, AliasStanding>([
    ["a", standing("descriptive", NOW + 9 * DAY)],
    ["b", standing("descriptive", NOW + 9 * DAY)],
    ["c", standing("awaiting_second_source", NOW + 30 * DAY)],
    ["d", standing("awaiting_second_source", NOW + 40 * DAY)],
    ["e", standing("other_system", NOW + 5 * DAY)],
  ]);

  it("counts each group and says what happens to it and when", () => {
    const groups = groupAliasCandidates(claims, standings, NOW);
    expect(groups.map((g) => [g.standing, g.count])).toEqual([
      ["descriptive", 2],
      ["other_system", 1],
      ["awaiting_second_source", 2],
    ]);
    expect(groups[0]!.sentence).toBe("2 descriptions, not names, set aside on 2026-12-20.");
    expect(groups[1]!.sentence).toBe("1 name of another system, set aside on 2026-12-16.");
    expect(groups[2]!.sentence).toBe(
      "2 waiting for a second source, set aside from 2027-01-10 to 2027-01-20.",
    );
    expect(groups[0]!.claims.map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("says an analyst decides when no rule sets a group aside", () => {
    const g = groupAliasCandidates([claim("a")], new Map([["a", standing("contested")]]), NOW);
    expect(g[0]!.sentence).toBe(
      "1 tied to another system too, no rule sets them aside; an analyst decides.",
    );
  });

  it("puts a candidate with no standing in a group of its own and drops empty groups", () => {
    const g = groupAliasCandidates([claim("x")], new Map(), NOW);
    expect(g).toHaveLength(1);
    expect(g[0]!.standing).toBe("other");
    expect(groupAliasCandidates([], new Map(), NOW)).toEqual([]);
  });

  it("names an overdue date as the next run", () => {
    const g = groupAliasCandidates(
      [claim("a"), claim("b")],
      new Map([
        ["a", standing("descriptive", NOW - DAY)],
        ["b", standing("descriptive", NOW + 3 * DAY)],
      ]),
      NOW,
    );
    expect(g[0]!.sentence).toBe(
      "2 descriptions, not names, set aside from the next run to 2026-12-14.",
    );
  });
});
