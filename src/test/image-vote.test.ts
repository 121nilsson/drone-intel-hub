import { describe, expect, it, vi } from "vitest";
import { stampImageVotes, type ImageStandings } from "@/entities/drone/image-vote";
import { claimGrade } from "@/entities/drone/claim-review";
import { readerStanding } from "@/entities/media/reader-controls";
import type { Drone, SpecClaim } from "@/entities/drone/types";

const AT = "2026-12-11T12:00:00.000Z";
const earned = readerStanding({ decided: 60, errors: 0 });
const lacking = readerStanding({ decided: 5, errors: 0 });
const standings = (latin = earned, cyrillic = lacking): ImageStandings => ({ latin, cyrillic });
const reader = { provider: "p", model: "m1" };

const imageVerification = {
  state: "uncertain" as const,
  checks: [
    {
      id: "image_text",
      kind: "image_text" as const,
      verdict: "uncertain" as const,
      applicable: true,
      // The reader whose transcription carries the quote (provider/model).
      reader: "p/m1",
      verifierVersion: "t",
      at: AT,
    },
  ],
  confidence: 0.3,
  coverage: 0,
  independentSources: 1,
  verifierVersion: "t",
  at: AT,
};
const claim = (id: string, over: Partial<SpecClaim> = {}): SpecClaim => ({
  id,
  value: 100,
  source: "o",
  date: AT,
  evidence: "range of 100 km",
  verification: imageVerification,
  ...over,
});
const drone = (...claims: SpecClaim[]): Drone =>
  ({
    id: "d1",
    name: "D1",
    specs: [{ key: "range", label: "Range", discoveredBy: "ai", claims }],
  }) as unknown as Drone;
const claimsOf = (d: Drone) => d.specs[0]!.claims;

describe("stampImageVotes", () => {
  it("stamps only an image claim in a script with an earned standing", () => {
    const cyr = claim("cyr", { evidence: "дальність 100 км" });
    const plain = claim("plain", { verification: { ...imageVerification, checks: [] } });
    const { drone: out, changes } = stampImageVotes(
      drone(claim("lat"), cyr, plain),
      standings(),
      reader,
      AT,
    );
    const [lat, cy, pl] = claimsOf(out);
    expect(lat!.imageVote).toEqual({ script: "latin", provider: "p", model: "m1", at: AT });
    expect(claimGrade(lat!)).toBe("confirmed");
    expect(cy!.imageVote).toBeUndefined();
    expect(pl!.imageVote).toBeUndefined();
    expect(changes).toMatchObject([{ claimId: "lat", to: "applied", script: "latin" }]);
  });

  it("never stamps a claim an analyst reviewed", () => {
    const reviewed = claim("r", { review: { verdict: "rejected", at: AT, by: "analyst" } });
    const { drone: out, changes } = stampImageVotes(drone(reviewed), standings(), reader, AT);
    expect(claimsOf(out)[0]!.imageVote).toBeUndefined();
    expect(changes).toEqual([]);
  });

  it("is idempotent: a standing vote from the same reader is left alone", () => {
    const first = stampImageVotes(drone(claim("a")), standings(), reader, AT).drone;
    const again = stampImageVotes(first, standings(), reader, "2026-12-12T00:00:00.000Z");
    expect(again.drone).toBe(first);
    expect(again.changes).toEqual([]);
  });

  it("unapplies when the standing is lost, the reader changes, or the switch is off", () => {
    const voted = stampImageVotes(drone(claim("a")), standings(), reader, AT).drone;
    const lost = stampImageVotes(voted, standings(lacking), reader, AT);
    expect(claimsOf(lost.drone)[0]!.imageVote).toBeUndefined();
    expect(lost.changes).toMatchObject([{ claimId: "a", to: "unapplied", script: "latin" }]);
    expect(claimGrade(claimsOf(lost.drone)[0]!)).toBe("unconfirmed");

    // Another model has the standing now, but it did not read this text: its vote does not cover it.
    const other = stampImageVotes(voted, standings(), { provider: "p", model: "m2" }, AT);
    expect(claimsOf(other.drone)[0]!.imageVote).toBeUndefined();
    expect(other.changes.map((c) => c.to)).toEqual(["unapplied"]);

    const off = stampImageVotes(voted, null, null, AT);
    expect(claimsOf(off.drone)[0]!.imageVote).toBeUndefined();
    expect(off.changes.map((c) => c.to)).toEqual(["unapplied"]);
  });

  it("gives no vote for text another reader read, text with no known reader, or a flagged post", () => {
    const noReader = { ...imageVerification.checks[0]!, reader: undefined };
    const unknown = claim("u", {
      verification: { ...imageVerification, checks: [noReader] } as never,
    });
    const others = claim("o", {
      verification: {
        ...imageVerification,
        checks: [{ ...imageVerification.checks[0]!, reader: "q/m1" }],
      },
    });
    const flagged = claim("f", { lineage: { injectionSuspect: true } as never });
    const out = stampImageVotes(drone(unknown, others, flagged), standings(), reader, AT);
    expect(claimsOf(out.drone).map((c) => c.imageVote)).toEqual([undefined, undefined, undefined]);
    expect(out.changes).toEqual([]);
  });

  it("takes a vote back from a claim that no longer rests on an image", () => {
    const stale = claim("a", {
      imageVote: { script: "latin", provider: "p", model: "m1", at: AT },
      verification: { ...imageVerification, state: "verified", checks: [] },
    });
    const out = stampImageVotes(drone(stale), standings(), reader, AT);
    expect(claimsOf(out.drone)[0]!.imageVote).toBeUndefined();
    expect(out.changes.map((c) => c.to)).toEqual(["unapplied"]);
  });
});

// The server side: the switch, the standings and the ledger events.
const events: Array<Record<string, unknown>> = [];
const standingsMock = vi.fn();
vi.mock("@/shared/infra/autonomy/ledger.server", () => ({
  recordAutonomyEvent: async (e: Record<string, unknown>) => void events.push(e),
}));
vi.mock("@/shared/infra/media/reader-controls.server", () => ({
  imageReaderStandings: () => standingsMock(),
}));

describe("stampImageReaderVotes (server)", () => {
  const repo = (d: Drone) => {
    let current = d;
    return {
      list: () => [current],
      upsert: (next: Drone) => void (current = next),
      flush: async () => {},
      get: () => current,
    };
  };

  it("writes a ledger event per vote, and switch off takes every vote back", async () => {
    const { stampImageReaderVotes } = await import("@/shared/infra/verification/image-vote.server");
    events.length = 0;
    standingsMock.mockResolvedValue({ ...reader, standings: standings() });
    const r = repo(drone(claim("a")));
    await stampImageReaderVotes(r as never);
    expect(r.get().specs[0]!.claims[0]!.imageVote).toBeDefined();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: "image_vote_applied", reversible: true });
    expect(events[0]!["after"]).toMatchObject({
      script: "latin",
      provider: "p",
      model: "m1",
      decided: 60,
    });

    await stampImageReaderVotes(r as never);
    expect(events).toHaveLength(1);

    vi.stubEnv("IMAGE_READER_VOTE", "off");
    await stampImageReaderVotes(r as never);
    vi.unstubAllEnvs();
    expect(r.get().specs[0]!.claims[0]!.imageVote).toBeUndefined();
    expect(events.map((e) => e["action"])).toEqual(["image_vote_applied", "image_vote_unapplied"]);
  });
});
