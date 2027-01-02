// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Candidate } from "@/entities/drone/types";
import { CandidateCard } from "@/features/intake/candidate-card";
import { analysisOfCandidate } from "@/shared/infra/ingest/analysis-context";
import { LocalDispatchRepository } from "@/shared/infra/storage/local-repository";

/**
 * "Deep analyze" on the Queue page read a candidate's words as if they had been pasted: without the
 * post's id, a report taken off an entry was filed there again, and the image text, the date, the
 * photos and the injection flag were lost.
 */
const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  services: {} as Record<string, unknown>,
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  Link: () => null,
}));
vi.mock("@/shared/infra/ingest/pipeline", async (original) => ({
  ...(await original<object>()),
  runTwoTier: mocks.run,
}));
vi.mock("@/shared/infra/services-context", async (original) => {
  const { createContext } = await import("react");
  return { ...(await original<object>()), Ctx: createContext(mocks.services) };
});

const post: RawDispatch = {
  id: "src|1",
  sourceId: "src",
  sourceName: "Channel",
  externalId: "1",
  url: "https://t.me/channel/1",
  text: "The new drone was shown today.",
  contentHash: "00000000000000ff",
  publishedAt: "2026-12-30T10:00:00Z",
  createdAt: "2026-12-30T11:00:00Z",
  status: "processed",
  imageText: [{ asset: "abcdef0123", text: "Range 120 km", model: "m", provider: "p", at: "x" }],
  injectionSuspect: { at: "2026-12-30T11:00:00Z", patterns: ["role: system"] },
  candidateIds: ["c1", "c2"],
  droneIds: ["bober"],
} as unknown as RawDispatch;

const candidate: Candidate = {
  id: "c1",
  raw: post.text,
  source: `Channel · ${post.url}`,
  dispatchId: post.id,
  createdAt: "2026-12-30T11:00:00Z",
  tier: 1,
  status: "pending",
  extraction: {
    name: "Zephyr-9",
    aliases: [],
    operators: [],
    specs: [],
    rfBands: [],
    confidence: 0.5,
    rationale: "",
  },
};

const withPost = (d: RawDispatch) => {
  const dispatches = new LocalDispatchRepository();
  dispatches.add(d);
  return dispatches;
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Deep analyze on the Queue page", () => {
  it("reads the stored post, with what goes with it, and links the post to the new reading", async () => {
    const dispatches = withPost(post);
    const update = vi.fn();
    const none: never[] = [];
    Object.assign(mocks.services, {
      dispatches,
      candidates: { load: async () => {}, update },
      settings: {},
      drones: { subscribe: () => () => {}, list: () => none, catalogue: () => none },
      seed: { drones: none },
    });
    mocks.run.mockResolvedValue({
      kind: "auto-merged",
      droneId: "zephyr-9",
      candidate: { id: "c9" },
    });
    render(
      <CandidateCard
        c={candidate}
        system={{ name: "Zephyr-9" } as never}
        outlets={1}
        now={Date.parse("2027-01-01T00:00:00Z")}
      />,
    );
    for (const name of [/^Details/, /Decide yourself/]) {
      const open = screen.queryByRole("button", { name });
      if (open) fireEvent.click(open);
    }
    fireEvent.click(await screen.findByRole("button", { name: /deep analy/i }));
    await waitFor(() => expect(update).toHaveBeenCalled());

    const [text, source, , context] = mocks.run.mock.calls[0]!;
    expect(text).toContain("The new drone was shown today.");
    expect(text).toContain("Range 120 km");
    expect(source).toBe(candidate.source);
    expect(context).toMatchObject({
      dispatchId: post.id,
      url: post.url,
      ownText: post.text,
      imageText: expect.stringContaining("Range 120 km"),
      publishedAt: post.publishedAt,
      contentHash: post.contentHash,
      injectionSuspect: true,
    });
    expect(update).toHaveBeenCalledWith("c1", expect.objectContaining({ supersededBy: "c9" }));
    expect(dispatches.list()[0]).toMatchObject({
      candidateIds: ["c2", "c9"],
      droneIds: ["bober", "zephyr-9"],
    });
  });
});

describe("what a candidate is read again from", () => {
  const kept: Candidate = {
    ...candidate,
    imageText: "Range 120 km",
    publishedAt: "2026-12-30T10:00:00Z",
    photos: ["00000000000000ff"],
    injectionSuspect: true,
  };

  it("is what it kept of the post when the post's text is gone", async () => {
    const r = await analysisOfCandidate(kept, withPost({ ...post, text: "", imageText: [] }));
    expect(r.post).toBeUndefined();
    expect(r.text).toBe(`${post.text}\n\nRange 120 km`);
    expect(r.context).toMatchObject({
      dispatchId: post.id,
      ownText: post.text,
      imageText: "Range 120 km",
      publishedAt: kept.publishedAt,
      photos: kept.photos,
      injectionSuspect: true,
    });
  });

  it("follows the analyst who cleared the post's flag", async () => {
    const cleared = {
      ...post,
      injectionReview: { verdict: "cleared", at: "2026-12-31T00:00:00Z", by: "analyst" },
    } as RawDispatch;
    const r = await analysisOfCandidate(kept, withPost(cleared));
    expect(r.context.injectionSuspect).toBeUndefined();
  });

  it("is its own words alone for pasted text", async () => {
    const { dispatchId: _, ...pasted } = candidate;
    const r = await analysisOfCandidate(pasted, withPost(post));
    expect(r).toEqual({ text: post.text, source: candidate.source, context: {} });
  });
});
