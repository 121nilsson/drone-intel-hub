import { describe, expect, it } from "vitest";
import type { Drone } from "@/entities/drone/types";
import { computeRelatedIntel, strongestLinks, type GraphEdge } from "@/shared/ui/intel-graph";

const edge = (type: GraphEdge["type"], targetId: string, strength = 0.9): GraphEdge => ({
  type,
  targetId,
  targetLabel: targetId,
  strength,
  evidence: [type],
  deepLink: { route: `/systems/${targetId}` },
});

describe("the strongest links", () => {
  it("shows a system once, in the group of its strongest tie", () => {
    const r = strongestLinks(
      [
        edge("rf-overlap", "a", 1),
        edge("lineage", "a"),
        edge("ew-interaction", "b"),
        edge("shared-component", "c", 0.8),
        edge("counterpart", "d", 1),
      ],
      10,
    );
    expect(r.groups.map((g) => [g.id, g.links.map((l) => l.id)])).toEqual([
      ["family", ["a"]],
      ["countermeasures", ["b"]],
      ["components", ["c"]],
      ["other", ["d"]],
    ]);
    expect(r).toMatchObject({ shown: 4, systems: 4, weak: 0 });
  });

  it("counts a shared band or operator alone as weak and never lists it", () => {
    const r = strongestLinks(
      [edge("rf-overlap", "a", 1), edge("shared-operator", "b"), edge("lineage", "c")],
      10,
    );
    expect(r).toMatchObject({ shown: 1, systems: 3, weak: 2 });
  });

  it("lists ten and counts all, without the system's own disputed figures", () => {
    const many = Array.from({ length: 30 }, (_, i) => edge("lineage", `s${i}`));
    const r = strongestLinks([...many, edge("spec-dispute", "spec:x:range")], 10);
    expect(r).toMatchObject({ shown: 10, systems: 30 });
  });
});

describe("shared components", () => {
  const system = (id: string, components: object[]) =>
    ({
      id,
      name: id,
      aliases: [],
      operators: [],
      rf: [],
      specs: [],
      counterpartIds: [],
      evolution: [],
      components,
    }) as unknown as Drone;
  const linked = (a: object[], b: object[]) =>
    computeRelatedIntel("a", [system("a", a), system("b", b)], [], []).edges.flatMap((e) =>
      e.type === "shared-component" ? e.evidence : [],
    );

  it("are not an engine of an unknown maker on both", () => {
    const engine = { part: "Engine / motor", manufacturer: "Unknown", origin: "??" };
    expect(linked([engine], [engine])).toEqual([]);
  });

  it("are the same model, or parts of one named maker", () => {
    const telefly = { part: "Engine / motor", manufacturer: "Telefly", origin: "CN" };
    expect(linked([telefly], [telefly])).toEqual([
      "Shared parts: Engine / motor",
      "Shared manufacturers: Telefly",
    ]);
    const chip = (manufacturer: string) => ({
      part: "Microcontroller",
      model: "STM32",
      manufacturer,
      origin: "CH",
    });
    expect(linked([chip("Unknown")], [chip("ST")])).toEqual(["Shared parts: STM32"]);
  });
});
