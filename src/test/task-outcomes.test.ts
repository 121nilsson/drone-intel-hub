import { describe, expect, it } from "vitest";
import {
  challengerOutcome,
  entailmentOutcome,
  externalOutcome,
  gapsOutcome,
  imageReadingOutcome,
  heartbeatOutcome,
  imageReviewOutcome,
  notifyOutcome,
  probeOutcome,
  recallOutcome,
} from "@/shared/infra/task-runs.server";

import { SHARE_SPENT } from "@/entities/ops/loop-shares";
import { NOTHING_DONE } from "@/shared/contracts/task-run-repo";

/** Whether a run that achieved nothing says so. The reasons are ones stored in December 2026. */

const read = { ran: true, read: 0, failed: 0, textAdded: 0, requeued: 0 };
const probes = { ran: true, probed: 0, checks: 0, wrong: 0, missed: 0, failed: 0 };

describe("a run that had work and finished none of it", () => {
  it("is an alert with the reason first", () => {
    const review = { ran: true, reviewed: 0, kept: 0, withdrawn: 0, cutShort: true };
    for (const o of [
      imageReviewOutcome({ ...review, reason: "the vision providers are unavailable" }),
      imageReadingOutcome({ ...read, cutShort: true, reason: "provider unavailable: 503" }),
      gapsOutcome({ ran: true, searched: 0, stored: 0, cutShort: true, reason: "HTTP 500" }),
    ]) {
      expect(o.status).toBe("alert");
      expect(o.summary).toMatch(/^Nothing done: (the vision|provider|HTTP)/);
    }
  });

  it("waits for the day's AI allowance without an alert, unless it runs once a day", () => {
    for (const reason of ["daily token ceiling reached", SHARE_SPENT]) {
      expect(imageReadingOutcome({ ...read, cutShort: true, reason })).toEqual({
        status: "skipped",
        summary: reason,
      });
      expect(probeOutcome({ ...probes, reason }).status).toBe("alert");
    }
  });

  it("is ok when some of the work was done, or there was none", () => {
    expect(imageReadingOutcome({ ...read, read: 3, cutShort: true, reason: "503" }).status).toBe(
      "ok",
    );
    const none = { ran: true, posts: 0, claims: 0, contradicted: 0, controls: 0 };
    expect(challengerOutcome({ ...none, reason: "nothing to challenge" }).status).toBe("ok");
    // Asked about 25 posts and heard nothing.
    const silent = { ...none, posts: 25, controls: 3, cutShort: true, reason: "no answer" };
    expect(challengerOutcome(silent).summary).toMatch(/^Nothing done: no answer/);
    expect(probeOutcome({ ...probes, probed: 2, reason: "ok" }).status).toBe("ok");
  });

  it("is a skip when it did not run", () => {
    expect(probeOutcome({ ...probes, ran: false, reason: "switched off" })).toEqual({
      status: "skipped",
      summary: "switched off",
    });
  });
});

it("says so in every alert that means no work, which the idle rule reads", () => {
  const reader = {
    ...{ ran: true, posts: 0, claims: 0, supported: 0, unsupported: 0, contradicted: 0 },
    ...{ notFound: 0, uncertain: 0, deferred: 25, unanswered: 25, noReader: 0 },
    tokens: { input: 0, output: 0 },
  };
  const failed = { ran: true, reason: "failed", failed: ["alerts: 500"], digestSent: false };
  for (const o of [
    entailmentOutcome({ ...reader, reason: "25 post(s) got no answer" }),
    heartbeatOutcome({ pinged: false, reason: "not pinged" }),
    notifyOutcome({ ...failed, alertsSent: 0 }),
    recallOutcome({ ran: true, reason: "", stored: false, failure: "Reference fetch failed" }),
  ]) {
    expect(o.status).toBe("alert");
    expect(o.summary.startsWith(NOTHING_DONE)).toBe(true);
  }
  for (const o of [
    entailmentOutcome({ ...reader, posts: 2, reason: "x" }),
    notifyOutcome({ ...failed, alertsSent: 1 }),
  ])
    expect(o.summary.startsWith(NOTHING_DONE)).toBe(false);
  const spent = { ...reader, unanswered: 0, reason: "daily token ceiling reached" };
  expect(entailmentOutcome(spent).status).toBe("skipped");
});

it("alerts for a Wikidata run cut short, also when it searched some of the catalogue", () => {
  const run = { ran: true, reason: "Wikidata limited the requests", cutShort: true };
  expect(externalOutcome({ ...run, items: 0 }).summary).toBe(
    "Nothing done: Wikidata limited the requests",
  );
  expect(externalOutcome({ ...run, items: 200 })).toEqual({
    status: "alert",
    summary: "Wikidata limited the requests",
  });
  expect(externalOutcome({ ran: true, reason: "ok", items: 1600 }).status).toBe("ok");
});
