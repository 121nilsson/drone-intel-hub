import { afterEach, describe, expect, it, vi } from "vitest";
import { drawSample } from "@/entities/dispatch/relevance-sample";
import { newestFirst, postTime, postedAt, readTime } from "@/entities/dispatch/post-time";
import type { RawDispatch } from "@/entities/dispatch/types";
import { lastReportedAt } from "@/entities/drone/scope-class";
import type { Drone } from "@/entities/drone/types";
import { groupPhotos } from "@/entities/media/gallery";
import { buildBriefing } from "@/features/briefing/briefing-data";
import { summaryBasis } from "@/features/briefing/summary-basis";
import { lastReports } from "@/features/catalog/last-report";
import { reportCoverage } from "@/features/dossier/report-coverage";
import type { DispatchRepository } from "@/shared/contracts/repository";
import { requeueDegraded, requeueFailed, requeueStale } from "@/shared/infra/ingest/requeue";

/**
 * Stored posts carry the date their feed wrote. As text, "Wed, 16 Dec" is above "Fri, 18 Dec" and
 * both are above every ISO time, so the four below read wed16, fri18, iso22, iso17 newest first.
 */
const NOW = Date.parse("2026-12-22T12:00:00Z");
const DATES = {
  iso17: "2026-12-17T08:00:00+00:00",
  wed16: "Wed, 16 Dec 2026 08:26:27 +0000",
  iso22: "2026-12-22T08:00:00.000Z",
  fri18: "Fri, 18 Dec 2026 20:30:00 -0400",
};
const NEWEST_FIRST = ["iso22", "fri18", "iso17", "wed16"];

const post = (id: string, over: Partial<RawDispatch> = {}): RawDispatch => ({
  id,
  sourceId: "s",
  sourceName: "Source",
  externalId: id,
  url: `https://example.org/${id}`,
  text: `Report ${id}.`,
  createdAt: "2026-12-22T09:00:00.000Z",
  status: "processed",
  droneIds: ["one"],
  ...over,
});
const mixed = (over: (id: string) => Partial<RawDispatch> = () => ({})) =>
  Object.entries(DATES).map(([id, publishedAt]) => post(id, { publishedAt, ...over(id) }));
const ids = (posts: readonly { id: string }[]) => posts.map((p) => p.id);

/** A repository that notes which posts were handed back, in order. */
const repo = (rows: RawDispatch[]) => {
  const updated: string[] = [];
  const dispatches = {
    list: () => rows,
    update: (id: string) => updated.push(id),
  } as unknown as DispatchRepository;
  return { dispatches, updated };
};

afterEach(() => vi.unstubAllEnvs());

describe("when a post was published", () => {
  it("reads an ISO and an RSS date of one moment as the same time", () => {
    const at = Date.parse("2026-12-22T08:26:27Z");
    for (const s of [
      "2026-12-22T08:26:27.000Z",
      "2026-12-22T10:26:27+02:00",
      "Tue, 22 Dec 2026 08:26:27 +0000",
      "Tue, 22 Dec 2026 08:26:27 GMT",
      "Tue, 22 Dec 2026 04:26:27 -0400",
      "Tue, 22 Dec 2026 10:26:27 +0200 (CEST)",
      "2026-12-22T08:26:27z",
    ])
      expect(readTime(s)).toBe(at);
  });

  it("reads a date without a zone as UTC, wherever it runs", () => {
    vi.stubEnv("TZ", "America/New_York");
    // Without this the test would prove nothing on a machine that is in UTC.
    expect(new Date("2026-12-22T00:00:00Z").getTimezoneOffset()).toBe(300);
    const at = Date.parse("2026-12-22T08:26:27Z");
    for (const s of ["2026-12-22T08:26:27", "2026-12-22 08:26:27", "Tue, 22 Dec 2026 08:26:27"])
      expect(readTime(s)).toBe(at);
    expect(readTime("Dec 22, 2026 8:26:27 AM")).toBe(at);
    for (const s of ["2026-12-22", "22 Dec 2026"])
      expect(readTime(s)).toBe(Date.parse("2026-12-22T00:00:00Z"));
  });

  it("falls back to when the post was collected, for a missing or an unreadable date", () => {
    const createdAt = "2026-12-20T00:00:00.000Z";
    for (const publishedAt of [undefined, "", "yesterday", "Thu, 01 Jan 1970 00:00:00 GMT"]) {
      expect(postedAt({ publishedAt, createdAt })).toBe(createdAt);
      // Never when it was processed: a re-reading of the archive would make every such post news.
      const reread = post("p", { publishedAt, createdAt, processedAt: "2026-12-22T11:00:00.000Z" });
      expect(postedAt(reread)).toBe(createdAt);
    }
  });

  it("puts a post with no readable date at all last", () => {
    const none = { publishedAt: "soon", createdAt: "" };
    expect(postTime(none)).toBe(0);
    expect(postedAt(none)).toBe("");
    const dated = { createdAt: "2020-01-01T00:00:00Z" };
    expect(newestFirst([none, dated])).toEqual([dated, none]);
  });

  it("sorts mixed formats by time, a tie in the order it came, without touching the input", () => {
    const undated = post("undated", { createdAt: "2026-12-18T00:00:00.000Z" });
    const tie = post("tie", { publishedAt: "2026-12-16T08:26:27Z" });
    const input = [...mixed(), undated, tie];
    const before = ids(input);
    expect(ids(newestFirst(input))).toEqual(["iso22", "fri18", "undated", "iso17", "wed16", "tie"]);
    expect(ids(input)).toEqual(before);
  });
});

describe("posts of both date formats, newest first", () => {
  it("fills the briefing's headlines, dated so that they can be cut to a day", () => {
    const one = { id: "one", name: "One", createdAt: "", specs: [], evolution: [] };
    const brief = buildBriefing([one as unknown as Drone], mixed(), NOW);
    expect(ids(brief.headlines)).toEqual(NEWEST_FIRST);
    // The summary prompt cuts it to ten characters: "Fri, 18 De" told the model nothing.
    expect(brief.context).toContain("- 2026-12-19 Source [One]: Report fri18.");
  });

  it("does not count an undated post as this week's because it was read again", () => {
    const old = post("old", {
      createdAt: "2026-10-01T00:00:00.000Z",
      processedAt: "2026-12-22T07:00:00.000Z",
    });
    expect(buildBriefing([], [old], NOW).reports).toBe(0);
    expect(summaryBasis(NOW, [old], NOW).reportsThen).toBe(0);
  });

  it("places an event's report where the briefing places its post", () => {
    const read = "2026-12-22T07:00:00.000Z";
    const weekly = (over: Partial<RawDispatch>, publishedAt?: string) => {
      const source = { source: "Source", sourceId: "p", date: read, evidence: "", publishedAt };
      const event = { id: "e", kind: "strike", sources: [source] };
      const one = { id: "one", createdAt: "", specs: [], evolution: [], reportedEvents: [event] };
      const brief = buildBriefing([one as unknown as Drone], [post("p", over)], NOW);
      return [brief.reports, brief.events.length];
    };
    // Undated and collected in October, read again today: neither the report nor its event is news.
    expect(weekly({ createdAt: "2026-10-01T00:00:00.000Z", processedAt: read })).toEqual([0, 0]);
    // A date nothing reads, on a post collected today: both are.
    expect(weekly({ publishedAt: "yesterday" }, "yesterday")).toEqual([1, 1]);
  });

  it("orders a dossier's outlets by their newest report and names the last one", () => {
    const drone = { id: "one", origin: "UA", specs: [] } as unknown as Drone;
    const profiles = { byId: new Map(), byOutlet: new Map() };
    const each = reportCoverage(
      drone,
      mixed((id) => ({ sourceId: id, sourceName: id })),
      profiles,
    );
    expect(each.sources.map((s) => s.post.id)).toEqual(NEWEST_FIRST);
    expect(each.last).toBe("2026-12-22T08:00:00.000Z");
    // One outlet: the post behind its link is its newest.
    expect(reportCoverage(drone, mixed(), profiles).sources.map((s) => s.post.id)).toEqual([
      "iso22",
    ]);
  });

  it("dates a system's last report in the catalogue by the newest one", () => {
    expect(lastReports(mixed()).get("one")).toBe("2026-12-22T08:00:00.000Z");
  });

  it("calls the earliest carrier of a photo the first seen, and gives its day", () => {
    const media: RawDispatch["media"] = [
      {
        url: "https://telesco.pe/x.jpg",
        kind: "photo",
        asset: "a".repeat(64),
        width: 800,
        height: 600,
      },
    ];
    const [group] = groupPhotos(mixed(() => ({ media })));
    expect(group!.posts.map((p) => p.dispatchId)).toEqual([...NEWEST_FIRST].reverse());
    expect(group!.firstSeen.at.slice(0, 10)).toBe("2026-12-16");
  });

  it("hands the newest stale posts back first", () => {
    const { dispatches, updated } = repo(mixed(() => ({ pipelineVersion: "older" })));
    expect(requeueStale(dispatches, 2)).toBe(2);
    expect(updated).toEqual(["iso22", "fri18"]);
  });

  it("hands the newest fallback readings back first", () => {
    const degradedRead = { at: "2026-12-20T00:00:00.000Z", notes: [], rereads: 0 };
    const { dispatches } = repo(mixed(() => ({ degradedRead })));
    expect(ids(requeueDegraded(dispatches, 2, NOW))).toEqual(["iso22", "fri18"]);
  });

  it("hands failed posts back newest first", () => {
    const { dispatches, updated } = repo(mixed(() => ({ status: "failed" })));
    requeueFailed(dispatches);
    expect(updated).toEqual(NEWEST_FIRST);
  });

  it("shows the relevance reader a source's newest dropped posts", () => {
    expect(
      ids(
        drawSample(
          mixed(() => ({ status: "irrelevant" })),
          2,
        ),
      ),
    ).toEqual(["iso22", "fri18"]);
  });

  it("places an entry by its newest claim, for the loops that look at recent ones first", () => {
    const entry = (...claims: { publishedAt?: string; date: string }[]) =>
      ({ specs: [{ claims }], updatedAt: "2026-11-01T00:00:00.000Z" }) as unknown as Drone;
    const read = { date: "2026-12-22T11:00:00.000Z" };
    const all = Object.values(DATES).map((publishedAt) => ({ ...read, publishedAt }));
    expect(lastReportedAt(entry(...all))).toBe(Date.parse(DATES.iso22));
    expect(lastReportedAt(entry({ ...read, publishedAt: "soon" }))).toBe(Date.parse(read.date));
    expect(lastReportedAt(entry({ date: "" }))).toBe(Date.parse("2026-11-01T00:00:00.000Z"));
  });
});
