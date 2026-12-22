import { describe, expect, it } from "vitest";
import {
  AGE_OUT_MS,
  LONG_AGE_OUT_MS,
  QUEUE_STANDINGS,
  STANDING_LABELS,
  learnedNegativeKeys,
  queueStandings,
  standingBreakdown,
  type QueueStandingKind,
} from "@/entities/drone/queue-standing";
import { MIN_WEIGHT } from "@/entities/source/outlet-record";
import { phoneticKey } from "@/entities/drone/name-key";
import type { Candidate, Drone, Extraction } from "@/entities/drone/types";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

const drone = (id: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "UA",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: iso(NOW - 90 * DAY),
  updatedAt: iso(NOW - 90 * DAY),
  ...over,
});

const extraction = (over: Partial<Extraction> = {}): Extraction => ({
  aliases: [],
  operators: [],
  specs: [],
  rfBands: [],
  confidence: 0.6,
  rationale: "",
  metadata: { schemaVersion: 2, engine: "combined", analyzedAt: "" },
  ...over,
});

const candidate = (id: string, source: string, over: Partial<Candidate> = {}): Candidate => ({
  id,
  raw: "report",
  source: `${source} · https://example.com/${id}`,
  createdAt: iso(NOW - DAY),
  tier: 2,
  extraction: extraction({ name: "Vampire" }),
  status: "pending",
  ...over,
});

const stand = (
  cs: Candidate[],
  ctx: Partial<Parameters<typeof queueStandings>[0]> = {},
  drones: Drone[] = [],
) => queueStandings({ candidates: cs, drones, now: NOW, ...ctx });

describe("queue standings", () => {
  it("names a standing for every reason the code lets a candidate stay", () => {
    const old = iso(NOW - 40 * DAY);
    const cs: Candidate[] = [
      candidate("none", "A", { extraction: extraction() }),
      candidate("org", "A", { extraction: extraction({ name: "Azov Brigade" }) }),
      candidate("short", "A", { extraction: extraction({ name: "Foo" }) }),
      candidate("neg-old", "X", {
        status: "discarded",
        resolvedBy: "analyst",
        extraction: extraction({ name: "Sparrow" }),
      }),
      candidate("neg", "A", { extraction: extraction({ name: "Sparrow" }) }),
      candidate("weak", "A", { extraction: extraction({ name: "Hornet", confidence: 0.3 }) }),
      candidate("heur", "A", {
        extraction: extraction({
          name: "Mosquito",
          metadata: { schemaVersion: 2, engine: "heuristic", analyzedAt: "" },
        }),
      }),
      candidate("one", "Alpha", { extraction: extraction({ name: "Scorpion" }) }),
      candidate("w1", "Beta", { extraction: extraction({ name: "Falcon" }) }),
      candidate("w2", "Gamma", { extraction: extraction({ name: "Falcon" }) }),
      candidate("r1", "Delta", { extraction: extraction({ name: "Raven" }) }),
      candidate("r2", "Epsilon", { extraction: extraction({ name: "Raven" }) }),
      candidate("m-new", "A", { extraction: extraction({ name: "Lancet", matchId: "lancet-3" }) }),
      candidate("m-asked", "A", {
        adjudicatedAt: iso(NOW - DAY),
        extraction: extraction({ name: "Lancet", matchId: "lancet-3" }),
      }),
      candidate("m-gone", "A", { extraction: extraction({ name: "Gone", matchId: "removed" }) }),
      candidate("kn", "A", { extraction: extraction({ name: "Hawk" }) }),
      candidate("ns", "Zeta", {
        adjudicatedAt: iso(NOW - DAY),
        refusedEntryId: "hawk",
        extraction: extraction({ name: "Hawk" }),
      }),
      candidate("old-one", "A", {
        createdAt: old,
        extraction: extraction({ name: "Oldname" }),
      }),
    ];
    const weights = new Map([
      [phoneticKey("Beta"), MIN_WEIGHT],
      [phoneticKey("Gamma"), MIN_WEIGHT],
    ]);
    const s = stand(cs, { outletWeights: weights }, [drone("lancet-3"), drone("hawk")]);
    const kind = (id: string) => s.get(id)?.standing;
    expect(kind("none")).toBe("no_name");
    expect(kind("org")).toBe("not_a_system");
    expect(kind("short")).toBe("unusable_name");
    expect(kind("neg")).toBe("suppressed");
    expect(kind("weak")).toBe("low_confidence");
    expect(kind("heur")).toBe("unreviewed");
    expect(kind("one")).toBe("awaiting_second_outlet");
    expect(kind("w1")).toBe("weak_outlets");
    expect(kind("r1")).toBe("ready");
    expect(kind("kn")).toBe("known_name");
    expect(kind("ns")).toBe("namesake");
    expect(kind("m-new")).toBe("awaiting_adjudication");
    expect(kind("m-asked")).toBe("unsettled_match");
    expect(kind("m-gone")).toBe("dangling_match");
    // Every candidate that is not pending has no standing.
    expect(s.has("neg-old")).toBe(false);
    // The closed list is complete and every kind has a label.
    const seen = new Set([...s.values()].map((x) => x.standing)) as Set<QueueStandingKind>;
    for (const k of QUEUE_STANDINGS) {
      expect(STANDING_LABELS[k]).toBeTruthy();
      expect(seen.has(k)).toBe(true);
    }
    // The breakdown counts them in the closed list's order.
    const rows = standingBreakdown(s);
    expect(rows.reduce((n, r) => n + r.count, 0)).toBe(s.size);
    expect(rows.map((r) => r.standing)).toEqual(QUEUE_STANDINGS.filter((k) => seen.has(k)));
  });

  it("says what resolves it and when, with the date the discard falls due", () => {
    const s = stand([
      candidate("org", "A", { extraction: extraction({ name: "Azov Brigade" }) }),
      candidate("one", "Alpha", { extraction: extraction({ name: "Scorpion" }) }),
    ]);
    const due = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    expect(s.get("org")?.resolves).toContain(`discarded on ${due(NOW - DAY + AGE_OUT_MS)}`);
    expect(s.get("org")?.ageOut).toEqual({ reason: "not_a_system", due: NOW - DAY + AGE_OUT_MS });
    expect(s.get("one")?.resolves).toContain("second independent outlet");
    expect(s.get("one")?.resolves).toContain(due(NOW - DAY + LONG_AGE_OUT_MS));
    expect(s.get("one")?.ageOut?.reason).toBe("uncorroborated");
  });

  it("says 'on the next sync' once the date has passed", () => {
    const s = stand([
      candidate("org", "A", {
        createdAt: iso(NOW - 9 * DAY),
        extraction: extraction({ name: "Azov Brigade" }),
      }),
    ]);
    expect(s.get("org")?.resolves).toContain("discarded on the next sync");
  });

  it("with the drain off a name that cannot resolve is left to an analyst", () => {
    const s = stand([candidate("org", "A", { extraction: extraction({ name: "Azov Brigade" }) })], {
      drain: false,
    });
    expect(s.get("org")?.ageOut).toBeUndefined();
    expect(s.get("org")?.resolves).toContain("an analyst decides");
  });

  it("reads an unreviewed candidate through its post", () => {
    const heur = extraction({
      name: "Mosquito",
      metadata: { schemaVersion: 2, engine: "heuristic", analyzedAt: "" },
    });
    const withPost = candidate("p", "A", { dispatchId: "d1", extraction: heur });
    const noPost = candidate("n", "A", { extraction: heur });
    const base = { hasText: true, handedBack: false, queued: false };
    const state = (over: Partial<typeof base>) => (id: string) =>
      id === "d1" ? { ...base, ...over } : undefined;
    const fresh = stand([withPost, noPost], { posts: state({}) });
    expect(fresh.get("p")?.ageOut).toBeUndefined();
    expect(fresh.get("p")?.resolves).toContain("handed back");
    expect(fresh.get("n")?.ageOut?.reason).toBe("unreviewed");
    const again = stand([withPost], { posts: state({ handedBack: true }) });
    expect(again.get("p")?.ageOut?.reason).toBe("unreviewed");
    const queued = stand([withPost], { posts: state({ handedBack: true, queued: true }) });
    expect(queued.get("p")?.ageOut).toBeUndefined();
  });

  it("does not count an age-out that only says nobody backed the report as a negative", () => {
    const out = (id: string, source: string, reason?: Candidate["agedOut"]) =>
      candidate(id, source, {
        status: "discarded",
        resolvedBy: "auto",
        extraction: extraction({ name: "Vampire", confidence: 0.3 }),
        ...(reason ? { agedOut: reason } : {}),
      });
    const at = iso(NOW);
    const quiet = ["uncorroborated", "unsettled", "unreviewed"] as const;
    for (const reason of quiet) {
      const cs = ["A", "B", "C"].map((o) => out(o, o + "-outlet", { at, reason }));
      expect(learnedNegativeKeys(cs).size).toBe(0);
    }
    for (const reason of ["not_a_system", "low_confidence"] as const) {
      const cs = ["A", "B", "C"].map((o) => out(o, o + "-outlet", { at, reason }));
      expect(learnedNegativeKeys(cs).has(phoneticKey("Vampire"))).toBe(true);
    }
    // And the pre-existing, unmarked auto discard still counts.
    expect(
      learnedNegativeKeys(["A", "B", "C"].map((o) => out(o, o + "-outlet"))).has(
        phoneticKey("Vampire"),
      ),
    ).toBe(true);
  });
});
