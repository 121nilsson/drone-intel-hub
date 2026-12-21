import { describe, expect, it } from "vitest";
import type { Candidate, Extraction } from "@/entities/drone/types";
import type { IntelExtractor } from "@/shared/contracts/ai";
import { newShadowMetrics, shadowStep } from "@/shared/infra/evaluation/autonomy";
import type { EvalFixture } from "@/shared/infra/evaluation/evaluation";
import { runSandbox } from "@/shared/infra/evaluation/sandbox";

/**
 * The rule loops run in the web server's process. A loop that reads text after text without
 * letting a timer run leaves /health unanswered, and the healthcheck then kills the server with
 * every job in it (2026-12-15 to 2026-12-21, six nights of seven).
 */

/** Counts readings since a timer last ran: what a request would have had to wait for. */
async function longestRun(
  job: (extractor: () => IntelExtractor, read: () => void) => Promise<unknown>,
) {
  let since = 0;
  let longest = 0;
  let reads = 0;
  let stopped = false;
  const tick = () => {
    since = 0;
    if (!stopped) setTimeout(tick, 0);
  };
  const read = () => {
    reads++;
    longest = Math.max(longest, ++since);
  };
  const extractor = (): IntelExtractor => ({
    tier: 1,
    label: "counting",
    extract: async () => {
      read();
      return { aliases: [], specs: [], rfBands: [], systems: [], confidence: 0.5 } as never;
    },
  });
  tick();
  try {
    await job(extractor, read);
  } finally {
    stopped = true;
  }
  return { longest, reads };
}

const text = (i: number) =>
  `Report ${i}: SPARTA was seen near the front, flight range 40 km, again.`;

const candidate = (i: number): Candidate =>
  ({
    id: `c${i}`,
    source: `tg:test/${i}`,
    raw: text(i),
    status: "queued",
    createdAt: new Date(Date.UTC(2026, 11, 20, 0, i)).toISOString(),
    extraction: { aliases: [], specs: [], rfBands: [], systems: [], confidence: 0.5 } as Extraction,
  }) as unknown as Candidate;

const items = Array.from({ length: 40 }, (_, i) => i);

describe("rule loops let the server answer", () => {
  it("the sandbox lets a timer run at least once per text it reads", async () => {
    const fixtures: EvalFixture[] = items.map((i) => ({
      id: `fx${i}`,
      source: "tg:test/fx",
      text: `Fixture. ${text(i)}`,
      expect: [],
      status: "approved",
    }));
    const r = await longestRun((extractor) =>
      runSandbox({
        fixtures,
        candidates: items.map(candidate),
        catalog: [],
        baseline: extractor(),
        proposed: extractor(),
        terms: ["sparta"],
      }),
    );
    // Every fixture and every affected candidate, once with and once without the rule.
    expect(r.reads).toBe(160);
    expect(r.longest).toBeLessThanOrEqual(2);
  });

  it("the search for a rule's terms lets a timer run between chunks of texts", async () => {
    const r = await longestRun((extractor, read) =>
      runSandbox({
        fixtures: Array.from({ length: 60 }, (_, i) => ({
          id: `fx${i}`,
          source: "tg:test/fx",
          get text() {
            read();
            return text(i);
          },
          expect: [],
        })),
        candidates: [],
        catalog: [],
        baseline: extractor(),
        proposed: extractor(),
        terms: ["unmentioned"],
        controlSize: 0,
      }),
    );
    expect(r.reads).toBe(60);
    expect(r.longest).toBeLessThanOrEqual(20);
  });

  it("the shadow step lets a timer run at least once per report it scores", async () => {
    const r = await longestRun((extractor) =>
      shadowStep(
        newShadowMetrics("2026-12-19T00:00:00.000Z"),
        items.map(candidate),
        [],
        extractor(),
        extractor(),
      ),
    );
    expect(r.reads).toBe(80);
    expect(r.longest).toBeLessThanOrEqual(2);
  });
});
