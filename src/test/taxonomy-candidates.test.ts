import { describe, expect, it } from "vitest";
import {
  byReach,
  candidateReach,
  candidateWaits,
  systemsPerTerm,
  termQuote,
} from "@/entities/drone/taxonomy-candidates";
import { termUse } from "@/entities/drone/taxonomy-healing";
import type { SupportPost } from "@/entities/drone/alias-support";
import type { Drone } from "@/entities/drone/types";
import {
  SEEDED_TERMS,
  storedTerm,
  type TaxonomyCandidate,
} from "@/entities/normalization/taxonomy";

const NOW = Date.parse("2026-12-20T00:00:00Z");
const terms = SEEDED_TERMS.map((t) => storedTerm(t));
const on = { healing: true, drain: true };

const drone = (id: string, over: Partial<Drone>) =>
  ({ id, name: id, propulsion: "Unknown", rf: [], ...over }) as unknown as Drone;

const candidate = (rawTerm: string, over: Partial<TaxonomyCandidate> = {}): TaxonomyCandidate => ({
  id: `propulsion/${rawTerm}`,
  taxonomy: "propulsion",
  rawTerm,
  status: "candidate",
  occurrences: 2,
  firstSeen: "2026-12-01T00:00:00.000Z",
  lastSeen: "2026-12-10T00:00:00.000Z",
  sources: [],
  ...over,
});

const post = (id: string, outlet: string, text: string): SupportPost => ({ id, outlet, text });

describe("systems per term", () => {
  it("counts a system once per term, by its stored id or by what its text says", () => {
    const n = systemsPerTerm([
      drone("a", { propulsionId: "electric" }),
      drone("b", { propulsion: "electric motor" }),
      drone("c", {}),
      drone("d", {
        rf: [{ band: "Starlink" }, { band: "Starlink", notes: "backup" }] as Drone["rf"],
      }),
    ]);
    expect(n.get("propulsion/electric")).toBe(2);
    expect(n.get("protocol/starlink")).toBe(1);
    expect(n.get("propulsion/turbojet")).toBeUndefined();
  });
});

describe("the systems a string touches", () => {
  const drones = [
    drone("a", { propulsion: "Hirth 3503" }),
    drone("b", { propulsion: "Hirth 3503 engine", propulsionId: "piston" }),
    drone("c", { propulsion: "DLE60" }),
  ];
  const list = [candidate("DLE60", { occurrences: 40 }), candidate("Hirth 3503")];
  const reach = candidateReach(list, drones);

  it("names them and counts the ones without a term", () => {
    expect(reach.get("propulsion/Hirth 3503")).toEqual({
      systems: [
        { id: "a", name: "a" },
        { id: "b", name: "b" },
      ],
      unfiled: 1,
    });
  });

  it("puts the string that touches most systems first, not the one reported most", () => {
    expect([...list].sort(byReach(reach)).map((c) => c.rawTerm)).toEqual(["Hirth 3503", "DLE60"]);
  });
});

describe("the quote", () => {
  it("is a sentence as the post writes it, from the post the loop counted", () => {
    const posts = [
      post("p1", "A", "The Hirth 3503 was seen."),
      post("p2", "B", "It flew. The Hirth 3503 two-stroke engine drives it."),
    ];
    const use = termUse("Hirth 3503", "propulsion", posts, terms);
    expect(termQuote("Hirth 3503", posts, use)).toEqual({
      passage: "The Hirth 3503 two-stroke engine drives it.",
      postId: "p2",
    });
  });

  it("keeps the string in view when the sentence is cut, and is absent when no post has it", () => {
    const long = `${"word ".repeat(100)}Hirth 3503 ${"word ".repeat(100)}`;
    expect(termQuote("Hirth 3503", [post("p", "A", long)])?.passage).toContain("Hirth 3503");
    expect(termQuote("Hirth 3503", [post("p", "A", "Nothing here.")])).toBeUndefined();
  });
});

describe("what a string waits for", () => {
  const waits = (c: TaxonomyCandidate, posts: SupportPost[], loops = on) =>
    candidateWaits(c, termUse(c.rawTerm, c.taxonomy, posts, terms), terms, loops, NOW).join(" ");
  const two = "The Hirth 3503 two-stroke engine drives it.";

  it("says that no source names a drive, that one does, or that sources disagree", () => {
    const c = candidate("Hirth 3503");
    expect(waits(c, [])).toContain("No source that counts does yet");
    expect(waits(c, [post("1", "Alpha", two)])).toContain("1 independent source names");
    expect(
      waits(c, [
        post("1", "Alpha", two),
        post("2", "Beta", "A Hirth 3503 two-stroke unit was shown."),
        post("3", "Gamma", "The Hirth 3503 turbojet was found."),
      ]),
    ).toContain("but others name Turbojet (1)");
  });

  it("says when most reports use the string for something else", () => {
    const other = ["Hirth 3503 was sold.", "A Hirth 3503 crate.", "The Hirth 3503 manual."];
    expect(
      waits(candidate("Hirth 3503"), [
        post("1", "Alpha", two),
        post("2", "Beta", "A Hirth 3503 two-stroke unit was shown."),
        ...other.map((t, i) => post(`o${i}`, `Other ${i}`, t)),
      ]),
    ).toContain("only 40 % of its use in the 5 newest posts");
  });

  it("says that nothing is missing once the gate passes", () => {
    expect(
      waits(candidate("Hirth 3503"), [
        post("1", "Alpha", two),
        post("2", "Beta", "A Hirth 3503 two-stroke unit was shown."),
      ]),
    ).toContain("a coming run maps it");
  });

  it("says when the string is read again and when it is set aside", () => {
    const text = waits(
      candidate("Hirth 3503", { occurrences: 1, checkedAt: "2026-12-19T00:00:00.000Z" }),
      [],
    );
    expect(text).toContain("read again 2026-12-26");
    expect(text).toContain("Set aside 2026-12-31 unless a second report uses it.");
  });

  it("does not promise what a switched-off loop will not do", () => {
    const off = waits(candidate("Hirth 3503", { occurrences: 1 }), [], {
      healing: false,
      drain: false,
    });
    expect(off).toBe("The loop that maps terms is off, so nothing reads for it.");
  });

  it("says that a platform string is never mapped by the system", () => {
    expect(waits(candidate("odd frame", { taxonomy: "installation" }), [])).toContain(
      "maps propulsion only",
    );
  });

  it("says so when a name filed here keeps the built-in lexicon's reading from holding", () => {
    const stored = terms.map((t) =>
      t.canonicalId === "rocket" ? { ...t, aliases: [...t.aliases, "jet"] } : t,
    );
    expect(candidateWaits(candidate("jet"), undefined, stored, on, NOW)[0]).toContain(
      "The built-in lexicon reads it as Turbojet",
    );
  });

  it("does not promise to settle a string on a term an analyst took it away from", () => {
    const text = candidateWaits(
      candidate("jet", { vetoed: ["turbojet"] }),
      undefined,
      terms,
      on,
      NOW,
    ).join(" ");
    expect(text).toContain("an analyst took it away from Turbojet");
    expect(text).not.toContain("the next run settles it");
  });
});
