import { describe, expect, it } from "vitest";
import { consensus } from "@/entities/drone/consensus";
import { catalogueView } from "@/entities/drone/identity-group";
import { mergeCandidates } from "@/entities/drone/merge-gate";
import { nextReviewTarget } from "@/entities/drone/system-review";
import { tensionQueue, tensionScores } from "@/entities/drone/tension";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";

const NOW = Date.parse("2026-12-06T12:00:00Z");

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "IR",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

const claim = (value: number, source: string): SpecClaim =>
  ({
    id: `${source}-${value}`,
    value,
    raw: `${value} km/h`,
    source,
    date: "2026-02-01",
  }) as SpecClaim;
const speed = (...values: number[]): SpecAttribute => ({
  key: "speed",
  label: "Speed",
  unit: "km/h",
  discoveredBy: "ai",
  claims: values.map((v, i) => claim(v, `outlet-${i}`)),
});
const origins = (...countries: string[]) =>
  countries.map((country, i) => ({ country, source: `s${i}`, candidateId: `c${i}`, at: "" }));
const review = (relations: NonNullable<Drone["identityReview"]>["relations"], claims = 1) => ({
  at: "2026-12-01T00:00:00Z",
  claims,
  posts: 1,
  aliases: 0,
  relations,
});

describe("the tension queue", () => {
  it("puts the entry with the most signals first and keeps the reasons that made it", () => {
    const messy = drone("messy", "Shahed 136", {
      specs: [speed(10, 100, 1000, 10000)],
      origin: "RU",
      originClaims: origins("IR", "IR", "IR"),
      aliasClaims: [
        {
          id: "alias-x",
          alias: "Geran-2",
          status: "candidate",
          firstSeen: "",
          conflictWithDroneIds: ["calm"],
        },
      ],
      identityReview: review([
        { kind: "same_as", other: "Calm", otherId: "calm", quote: "q", postId: "p" },
      ]),
    });
    const twin = drone("twin", "Shahed-136");
    const calm = drone("calm", "Calm");
    const lonely = drone("lonely", "Lonely", { specs: [speed(10, 100, 1000, 10000)] });
    expect(consensus(lonely.specs[0]!).disputed).toBe(true);
    const stored = [calm, lonely, twin, messy];
    const queue = tensionQueue(stored, catalogueView(stored));
    expect(queue[0]!.entry.id).toBe("messy");
    expect(queue[0]!.reasons.map((r) => r.signal).sort()).toEqual([
      "alias_conflict",
      "disputed_consensus",
      "duplicate_group",
      "origin_dispute",
      "phonetic_twin",
      "same_as_unread",
    ]);
    expect(queue[0]!.score).toBe(queue[0]!.reasons.reduce((n, r) => n + r.weight, 0));
    // Scores are ranked, and an entry with nothing wrong is not in the queue.
    expect(queue.map((q) => q.score)).toEqual([...queue.map((q) => q.score)].sort((a, b) => b - a));
    const calmEntry = queue.find((q) => q.entry.id === "calm");
    expect(calmEntry?.reasons.map((r) => r.signal)).toEqual(["same_as_unread"]);
  });

  it("ignores a same_as proposal once the pair is merged or refused, and never ranks a merged donor", () => {
    const proposal = review([
      { kind: "same_as", other: "B", otherId: "b", quote: "q", postId: "p" },
    ]);
    const open = [drone("a", "Alpha", { identityReview: proposal }), drone("b", "Bravo")];
    expect(
      tensionQueue(open, catalogueView(open))
        .map((q) => q.entry.id)
        .sort(),
    ).toEqual(["a", "b"]);

    const refused = [
      drone("a", "Alpha", {
        identityReview: proposal,
        mergeReview: { verdict: "rejected", with: "b", at: "", by: "analyst" },
      }),
      drone("b", "Bravo"),
    ];
    expect(tensionQueue(refused, catalogueView(refused))).toEqual([]);

    const merged = [
      drone("a", "Alpha", { identityReview: proposal }),
      drone("b", "Bravo", {
        mergedInto: "a",
        mergedBy: "analyst",
        mergedAt: "2026-12-01T00:00:00Z",
      }),
    ];
    const view = catalogueView(merged);
    expect(view).toHaveLength(1);
    expect(tensionQueue(merged, view)).toEqual([]);
  });

  it("is what the merge loop reads as a candidate: phonetic twins already pair up", () => {
    const view = catalogueView([drone("a", "Shahed 136"), drone("b", "Shahed-136")]);
    expect(mergeCandidates(view).map((p) => [p.a.id, p.b.id])).toEqual([["a", "b"]]);
  });
});

describe("the AI read follows the tension, among entries that are due", () => {
  const withClaims = (id: string, over: Partial<Drone> = {}) =>
    drone(id, id.toUpperCase(), { specs: [speed(1, 2)], ...over });
  const readAt = (at: string, claims = 2) => ({ at, claims, posts: 1, aliases: 0, relations: [] });
  const old = new Date(NOW - 20 * 86_400_000).toISOString();
  const recent = new Date(NOW - 86_400_000).toISOString();

  it("takes a due entry with tension before a due entry without, whichever is older", () => {
    const calm = withClaims("calm", { identityReview: readAt(old) });
    const tense = withClaims("tense", { identityReview: readAt(old + "") });
    const never = withClaims("never");
    const scores = new Map([["tense", 5]]);
    expect(nextReviewTarget([calm, tense, never], NOW, scores)?.id).toBe("tense");
    // Without tension the order is what it was: never read first.
    expect(nextReviewTarget([calm, tense, never], NOW)?.id).toBe("never");
    expect(nextReviewTarget([calm, tense, never], NOW, new Map())?.id).toBe("never");
  });

  it("takes the higher tension of two due entries, and never one that is not due", () => {
    const low = withClaims("low", { identityReview: readAt(old) });
    const high = withClaims("high", { identityReview: readAt(old) });
    expect(
      nextReviewTarget(
        [low, high],
        NOW,
        new Map([
          ["low", 1],
          ["high", 4],
        ]),
      )?.id,
    ).toBe("high");

    const notDue = withClaims("hot", { identityReview: readAt(recent) });
    const due = withClaims("due", { identityReview: readAt(old) });
    expect(nextReviewTarget([notDue, due], NOW, new Map([["hot", 99]]))?.id).toBe("due");
    // Read recently with nothing new: nothing to pick, however tense, so no run re-reads it.
    expect(nextReviewTarget([notDue], NOW, new Map([["hot", 99]]))).toBeUndefined();
    // It becomes due again when it gains claims.
    const grown = { ...notDue, specs: [speed(1, 2, 3)] };
    expect(nextReviewTarget([grown], NOW, new Map([["hot", 99]]))?.id).toBe("hot");
  });

  it("scores a stored id the same as its view entry", () => {
    const stored = [
      drone("a", "Alpha", {
        identityReview: review([
          { kind: "same_as", other: "C", otherId: "c", quote: "q", postId: "p" },
        ]),
      }),
      drone("b", "Bravo", {
        mergedInto: "a",
        mergedBy: "analyst",
        mergedAt: "2026-12-01T00:00:00Z",
      }),
      drone("c", "Charlie"),
    ];
    const scores = tensionScores(tensionQueue(stored, catalogueView(stored)));
    expect(scores.get("b")).toBe(scores.get("a"));
    expect(scores.get("a")).toBeGreaterThan(0);
  });
});
