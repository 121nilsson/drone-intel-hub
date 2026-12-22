import { describe, expect, it } from "vitest";
import { buildBriefing } from "@/features/briefing/briefing-data";
import {
  addReportedEvents,
  firstSeen,
  independentOutlets,
  resolveEventDate,
  timeline,
  toReportedEvent,
  withReportedEvents,
} from "@/entities/drone/reported-events";
import { virtualEntry } from "@/entities/drone/identity-group";
import { mergeDroneIntelligence } from "@/entities/drone/merge-intelligence";
import type { Candidate, Drone, ExtractedEvent, Extraction } from "@/entities/drone/types";
import type { RawDispatch } from "@/entities/dispatch/types";
import { AIExtractionSchema } from "@/shared/contracts/extraction.schema";
import { runTwoTier, type PipelineDeps } from "@/shared/infra/ingest/pipeline";
import { stageReanalysis } from "@/shared/infra/ingest/retraction";
import type { DroneRepository } from "@/shared/contracts/repository";
import type { IntelExtractor } from "@/shared/contracts/ai";

const READ = "2026-10-20T00:00:00.000Z";

const drone = (id = "geran", over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "RU",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: READ,
  updatedAt: READ,
  ...over,
});

/** `undefined` clears a field, as a model leaving it null does. */
type Over = { [K in keyof ExtractedEvent]?: ExtractedEvent[K] | undefined };
const seen = (over: Over = {}): ExtractedEvent =>
  ({
    kind: "shootdown",
    date: "12 March",
    place: "Kyiv",
    country: "UA",
    evidence: "shot down over Kyiv on 12 March",
    ...over,
  }) as ExtractedEvent;

const ctx = (source: string, over: Record<string, string> = {}) => ({
  source: `${source} · https://${source.toLowerCase()}.example/a`,
  sourceId: `${source}|1`,
  date: READ,
  publishedAt: "2026-03-14T08:00:00.000Z",
  ...over,
});

describe("event schema tolerance", () => {
  it("drops a malformed event and keeps the rest", () => {
    const parsed = AIExtractionSchema.parse({
      systemExtractions: [
        {
          name: "Shahed-136",
          events: [
            {
              kind: "Shootdown",
              date: "12 March",
              place: "Kyiv",
              country: "Ukraine",
              evidence: "q1",
            },
            { kind: "strike", place: "Odesa" },
            "not an event",
            {
              kind: "banana",
              date: "",
              place: null,
              country: null,
              evidence: " q2 ",
              confidence: "0.7",
            },
            null,
          ],
        },
      ],
    });
    const events = parsed.systemExtractions[0]!.events;
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ kind: "shootdown", country: "UA", evidence: "q1" });
    expect(events[1]).toMatchObject({ kind: "other", evidence: "q2", confidence: 0.7 });
    expect(events[1]!.date).toBeUndefined();
    expect(events[1]!.place).toBeUndefined();
  });

  it("reads a system extraction with no events as having none", () => {
    const parsed = AIExtractionSchema.parse({ systemExtractions: [{ name: "Lancet" }] });
    expect(parsed.systemExtractions[0]!.events).toEqual([]);
  });
});

describe("date resolution against the post", () => {
  const published = "2026-03-14T08:00:00.000Z";
  it.each([
    ["12 March", "2026-03-12"],
    ["on 12th of March", "2026-03-12"],
    ["March 12", "2026-03-12"],
    ["12 March 2025", "2025-03-12"],
    ["2025-03-12", "2025-03-12"],
    ["yesterday", "2026-03-13"],
    ["today", "2026-03-14"],
    ["in August", "2025-08"],
    ["in March", "2026-03"],
    ["August 2024", "2024-08"],
    ["in 2024", "2024"],
    // A day that has not happened yet by the post's date is last year's.
    ["20 March", "2025-03-20"],
  ])("%s -> %s", (wording, expected) => {
    expect(resolveEventDate(wording, published)).toBe(expected);
  });

  // The wordings of stored events that had no date (2026-12-22), read against late December.
  const december = "Tue, 22 Dec 2026 08:26:27 +0000";
  it.each([
    ["Dec. 9", "2026-12-09"],
    ["Dec 9", "2026-12-09"],
    ["Dec.9", "2026-12-09"],
    ["DEC. 9", "2026-12-09"],
    ["9 Dec.", "2026-12-09"],
    ["9 Dec", "2026-12-09"],
    ["9th of Dec.", "2026-12-09"],
    ["Wednesday evening, Dec. 9", "2026-12-09"],
    ["Friday evening, Dec. 4", "2026-12-04"],
    ["beginning at 6 p.m. on Dec. 8", "2026-12-08"],
    ["7:30 Dec. 9", "2026-12-09"],
    ["Nov. 20 this year", "2026-11-20"],
    ["Sept. 14", "2026-09-14"],
    ["Sep 14", "2026-09-14"],
    ["on Dec. 4, 2025", "2025-12-04"],
    ["on 4 Dec. 2025", "2025-12-04"],
    ["on Dec. 4, 1991", "1991-12-04"],
    ["May 5", "2026-05-05"],
    ["Mar. 5", "2026-03-05"],
    ["5 Mar", "2026-03-05"],
    ["Dec. 9 at 10 a.m.", "2026-12-09"],
    ["Dec. 9, 10 a.m.", "2026-12-09"],
    ["Dec. 9, 18:00", "2026-12-09"],
    ["from 18:00 on Monday, 14 December", "2026-12-14"],
    ["Dec. 30", "2025-12-30"],
    ["on Dec 9,2025", "2025-12-09"],
    ["9 December, 18.00", "2026-12-09"],
    ["9 декабря, 18 часов", "2026-12-09"],
    ["December 9, 5 to 7 p.m.", "2026-12-09"],
    ["9 December 10 a.m.", "2026-12-09"],
    ["Su-34, 9 December", "2026-12-09"],
    ["after midday December 9", "2026-12-09"],
    ["у ніч на 9 грудня", "2026-12-09"],
    ["on may 5", "2026-05-05"],
    ["Since may 5", "2026-05-05"],
    ["9 грудня, 18 год.", "2026-12-09"],
    ["9 грудня 18 год", "2026-12-09"],
    ["December 9, 14h00", "2026-12-09"],
    ["December 9, 6 in the evening", "2026-12-09"],
    ["yesterday, the first since December 5", "2026-12-21"],
    ["since Dec. 5", "2026-12-05"],
    ["in may 2025", "2025-05"],
    // The day stated, not the day the post came out.
    ["overnight on Dec. 8", "2026-12-08"],
    ["yesterday, Dec. 8", "2026-12-08"],
    ["Overnight on December 21 (from 18:00 on December 20)", "2026-12-21"],
    ["today (Dec. 22)", "2026-12-22"],
    ["today, after the Dec. 5 attack", "2026-12-22"],
  ])("reads the abbreviated month or the day in %s -> %s", (wording, expected) => {
    expect(resolveEventDate(wording, december)).toBe(expected);
  });

  it.each([
    "Dec. 20/21",
    "Dec. 7-13",
    "Dec. 9–10",
    "Dec. 9 and 10",
    "Dec. 9 to the 11th",
    "9-10 Dec.",
    "8-9-10 Dec.",
    "Dec. 9\u201110",
    "Dec. 9 \u2212 10",
    "Dec. 9 -- 10",
    "Dec. 9 thru 10",
    "Dec. 9 and early on the 10th",
    "Dec. 9 and the morning of the 10th",
    "from the 5th to the 9th of Dec.",
    "overnight on Dec. 13-14",
    "09 DEC 25",
    "Dec 9 '25",
    "9 December 25",
    "two days after the Dec. 5 attack",
    "the week beginning Dec. 7",
    `Dec. 9 ${"and so on ".repeat(30)}`,
    "9 and 10 Dec.",
    "the night of Dec. 10-11",
    "between Dec. 9 and Dec. 16",
    "Between 6:00 p.m. on Thursday, Dec. 3, and 8:00 a.m. on Friday, Dec. 4",
    "Nov. 28 to Dec. 3",
    "November 28 to December 3",
    "before Dec. 8",
    "by Friday, Dec. 18",
    "the week of Dec. 7",
    "Dec. 20 last year",
    "5 may have been hit",
    "it may 5 times",
    "5 mar the record",
    "Dec. 32",
    "Feb. 30",
  ])("gives no day for %s", (wording) => {
    expect(resolveEventDate(wording, december)).toBeUndefined();
  });

  it("gives several days in one month the month, never one of the days", () => {
    for (const wording of [
      "December 5 to 11",
      "2–3 December",
      "1 to 3 December",
      "10-13 декабря",
      "у ніч з 8 на 9 грудня",
      "від 5 до 7 грудня",
      "between the 5th and the 9th of December",
      "Monday 7 and Tuesday 8 December",
    ])
      expect(resolveEventDate(wording, december), wording).toBe("2026-12");
    expect(resolveEventDate("17-27 ноября 2026 года", december)).toBe("2026-11");
  });

  it("keeps different days of one month as different events", () => {
    const at = (date: string) => toReportedEvent(seen({ date }), ctx("Ukrinform"));
    const spans = ["1 to 3 March", "5 to 8 March", "in March", "1 to 3 March"].map(at);
    expect(spans.map((e) => e.date)).toEqual(Array(4).fill("2026-03"));
    expect(withReportedEvents([], spans).map((e) => e.dateLabel)).toEqual([
      "1 to 3 March",
      "5 to 8 March",
      "in March",
    ]);
  });

  it("does not put a report from the first hours of a day in its own time zone a year back", () => {
    expect(resolveEventDate("Dec. 9", "Wed, 09 Dec 2026 00:30:00 +0200")).toBe("2026-12-09");
    expect(resolveEventDate("Jan. 1", "Fri, 01 Jan 2027 00:30:00 +0200")).toBe("2027-01-01");
  });

  it("resolves nothing from a wording that states no date, or a day the month lacks", () => {
    expect(resolveEventDate("recently", published)).toBeUndefined();
    expect(resolveEventDate("31 February", published)).toBeUndefined();
    expect(resolveEventDate(undefined, published)).toBeUndefined();
    expect(resolveEventDate("yesterday", "not a date")).toBeUndefined();
  });

  it("keeps the report's own wording beside the resolved date", () => {
    const e = toReportedEvent(seen({ date: "yesterday" }), ctx("Ukrinform"));
    expect(e.date).toBe("2026-03-13");
    expect(e.dateLabel).toBe("yesterday");
    expect(e.sources[0]!.wording).toBe("yesterday");
  });
});

describe("one event, several sources", () => {
  const one = (outlet: string, e: Over = {}) => toReportedEvent(seen(e), ctx(outlet));

  it("two outlets reporting the same event are one event with two sources", () => {
    const events = withReportedEvents(withReportedEvents(undefined, [one("Ukrinform")]), [
      one("Reuters", { evidence: "Kyiv air defence downed a Shahed on 12 March" }),
    ]);
    expect(events).toHaveLength(1);
    expect(events[0]!.sources.map((s) => s.sourceId)).toEqual(["Ukrinform|1", "Reuters|1"]);
    expect(independentOutlets(events[0]!)).toBe(2);
  });

  it("the same post and quote read twice is not a second source", () => {
    const events = withReportedEvents(withReportedEvents(undefined, [one("Ukrinform")]), [
      one("Ukrinform"),
    ]);
    expect(events).toHaveLength(1);
    expect(events[0]!.sources).toHaveLength(1);
  });

  it("two feeds of one outlet count as one outlet", () => {
    const [a] = withReportedEvents(undefined, [
      one("Ukrinform"),
      toReportedEvent(seen({ evidence: "other words" }), {
        ...ctx("Ukrinform"),
        source: "Ukrinform (War) · https://ukrinform.example/b",
        sourceId: "Ukrinform|2",
      }),
    ]);
    expect(a!.sources).toHaveLength(2);
    expect(independentOutlets(a!)).toBe(1);
  });

  it.each([
    ["place", { place: "Odesa" }],
    ["day", { date: "13 March" }],
    ["kind", { kind: "strike" as const }],
    ["country", { country: "PL" }],
  ])("a different %s is a different event", (_what, change) => {
    const events = withReportedEvents(undefined, [one("Ukrinform"), one("Reuters", change)]);
    expect(events).toHaveLength(2);
  });

  it("never merges on kind alone, and folds the place's case", () => {
    const events = withReportedEvents(undefined, [
      one("A", { place: undefined, country: undefined, date: "1 March" }),
      one("B", { place: undefined, country: undefined, date: "2 March" }),
      one("C", { place: "KYIV" }),
      one("D", { place: "kyiv" }),
    ]);
    expect(events).toHaveLength(3);
  });

  it("a month-only report does not merge into a dated day", () => {
    const events = withReportedEvents(undefined, [
      one("A", { date: "in March" }),
      one("B", { date: "in March", evidence: "again" }),
      one("C"),
    ]);
    expect(events.map((e) => e.sources.length)).toEqual([2, 1]);
  });

  it("orders a timeline newest first and finds the earliest sighting", () => {
    const events = withReportedEvents(undefined, [
      one("A", { date: "12 March" }),
      one("B", { date: "in August", place: "Sumy" }),
      one("C", { date: undefined, place: "Lviv" }),
    ]);
    // Lviv dates itself no further, so the day it was reported (14 March) places it.
    expect(timeline(events).map((e) => e.place)).toEqual(["Lviv", "Kyiv", "Sumy"]);
    const first = firstSeen({ reportedEvents: events });
    // August of 2025 is the earliest dated event.
    expect(first).toMatchObject({ date: "2025-08-01", basis: "event" });
    expect(first!.event.place).toBe("Sumy");
  });
});

describe("the evidence brake on events", () => {
  const POST = "A Shahed was shot down over Kyiv on 12 March. Odesa was quiet.";
  const ai = (events: ExtractedEvent[]): IntelExtractor => ({
    tier: 1,
    label: "ai",
    extract: async () =>
      structuredClone({
        name: "Shahed-136",
        aliases: [],
        operators: [],
        specs: [],
        rfBands: [],
        systems: [{ name: "Shahed-136" }],
        systemExtractions: [
          { name: "Shahed-136", specs: [], rfBands: [], events, confidence: 0.95 },
        ],
        confidence: 0.95,
        rationale: "t",
        metadata: { schemaVersion: 2, engine: "ai", analyzedAt: READ },
      } satisfies Extraction),
  });
  const run = async (events: ExtractedEvent[]) => {
    const upserts: Drone[] = [];
    const cands: Candidate[] = [];
    const deps = {
      drones: {
        list: () => upserts,
        get: (id: string) => upserts.find((d) => d.id === id),
        upsert: (d: Drone) => upserts.push(d),
        remove: () => {},
        search: () => [],
      } as unknown as PipelineDeps["drones"],
      candidates: {
        list: () => cands,
        add: (c: Candidate) => cands.push(c),
        update: () => {},
        remove: () => {},
      },
      tier1: ai(events),
      tier2: ai(events),
      escalationThreshold: 0.6,
      autoMergeThreshold: 0.85,
      autoPromoteThreshold: 0.9,
    } as PipelineDeps;
    await runTwoTier(POST, "Outlet · https://o.example/a", deps, {
      dispatchId: "o|1",
      publishedAt: "2026-03-14T08:00:00.000Z",
    });
    return upserts.at(-1);
  };

  it("files an event whose quote is in the post and drops one whose quote is not", async () => {
    const d = await run([
      seen({ evidence: "shot down over Kyiv on 12 March" }),
      seen({ place: "Odesa", evidence: "a drone struck Odesa harbour" }),
    ]);
    expect(d?.reportedEvents).toHaveLength(1);
    const [e] = d!.reportedEvents!;
    expect(e).toMatchObject({
      kind: "shootdown",
      date: "2026-03-12",
      place: "Kyiv",
      country: "UA",
    });
    expect(e!.sources[0]).toMatchObject({ sourceId: "o|1", extractionEngine: "ai" });
  });

  it("files none when every quote is missing from the post", async () => {
    const d = await run([seen({ evidence: "never written anywhere" })]);
    expect(d?.reportedEvents).toBeUndefined();
  });
});

describe("merging into an entry", () => {
  it("mergeDroneIntelligence files events under the entry, once per post", () => {
    const extraction: Extraction = {
      aliases: [],
      operators: [],
      specs: [],
      rfBands: [],
      events: [seen()],
      confidence: 0.9,
      rationale: "",
    };
    const once = mergeDroneIntelligence(drone(), extraction, "Ukrinform|1", {
      source: "Ukrinform · https://ukrinform.example/a",
      publishedAt: "2026-03-14T08:00:00.000Z",
    });
    const twice = mergeDroneIntelligence(once, extraction, "Ukrinform|1", {
      source: "Ukrinform · https://ukrinform.example/a",
      publishedAt: "2026-03-14T08:00:00.000Z",
    });
    expect(twice.reportedEvents).toHaveLength(1);
    expect(twice.reportedEvents![0]!.sources).toHaveLength(1);
    expect(twice.reportedEvents![0]!.date).toBe("2026-03-12");
  });
});

describe("re-analysis retracts only that post's source", () => {
  it("removes the post from an event's sources and drops an event nothing else reports", () => {
    const shared = withReportedEvents(undefined, [
      toReportedEvent(seen(), ctx("Ukrinform")),
      toReportedEvent(seen({ evidence: "also" }), ctx("Reuters")),
    ]);
    const alone = toReportedEvent(seen({ place: "Odesa" }), ctx("Ukrinform"));
    const d = drone("geran", { reportedEvents: [...shared, alone] });
    const store = new Map([[d.id, d]]);
    const repo = {
      list: () => [...store.values()],
      get: (id: string) => store.get(id),
      upsert: (doc: Drone) => void store.set(doc.id, doc),
      remove: () => {},
      search: () => [],
    } as unknown as DroneRepository;
    const post = {
      id: "Ukrinform|1",
      sourceName: "Ukrinform",
      url: "https://ukrinform.example/a",
    } as RawDispatch;
    const after = stageReanalysis(post, repo).drones.get("geran")!;
    expect(after.reportedEvents).toHaveLength(1);
    expect(after.reportedEvents![0]!.sources.map((s) => s.sourceId)).toEqual(["Reuters|1"]);
    // The stored document is untouched until commit.
    expect(store.get("geran")!.reportedEvents).toHaveLength(2);
  });

  it("leaves an entry with no event from the post as the same document", () => {
    const d = drone("geran", {
      reportedEvents: [toReportedEvent(seen(), ctx("Reuters"))],
    });
    const repo = {
      list: () => [d],
      get: () => d,
      upsert: () => {},
      remove: () => {},
      search: () => [],
    } as unknown as DroneRepository;
    const post = { id: "Ukrinform|1", sourceName: "Ukrinform", url: "u" } as RawDispatch;
    expect(stageReanalysis(post, repo).drones.get("geran")).toBe(d);
  });
});

describe("a merge group's reader view", () => {
  it("unions events across members, one event with the sources of both", () => {
    const a = drone("a", {
      reportedEvents: [toReportedEvent(seen(), ctx("Ukrinform"))],
    });
    const b = drone("b", {
      reportedEvents: [
        toReportedEvent(seen({ evidence: "second outlet" }), ctx("Reuters")),
        toReportedEvent(seen({ place: "Lviv" }), ctx("Reuters")),
      ],
    });
    const view = virtualEntry([a, b]);
    expect(view.reportedEvents).toHaveLength(2);
    const kyiv = view.reportedEvents!.find((e) => e.place === "Kyiv")!;
    expect(kyiv.sources).toHaveLength(2);
    // The stored members are not changed.
    expect(a.reportedEvents![0]!.sources).toHaveLength(1);
  });
});

describe("the briefing", () => {
  const now = Date.parse("2026-03-15T00:00:00.000Z");
  it("lists the events the week's reports state, and puts them in the context", () => {
    const fresh = toReportedEvent(seen(), ctx("Ukrinform"));
    const old = toReportedEvent(seen({ place: "Odesa" }), {
      ...ctx("Reuters"),
      date: "2026-01-01T00:00:00.000Z",
      publishedAt: "2026-01-02T00:00:00.000Z",
    });
    const d = drone("shahed", { name: "Shahed-136", reportedEvents: [fresh, old] });
    const brief = buildBriefing([d], [], now);
    expect(brief.events.map((w) => w.event.place)).toEqual(["Kyiv"]);
    expect(brief.events[0]!.outlets).toBe(1);
    expect(brief.context).toContain("shootdown - Shahed-136, Kyiv (UA), 2026-03-12, 1 outlet");
    expect(brief.context).not.toContain("Odesa");
  });

  it("leaves the context as it was when no event was reported", () => {
    const brief = buildBriefing([drone()], [], now);
    expect(brief.events).toEqual([]);
    expect(brief.context).not.toContain("Events");
  });
});

describe("addReportedEvents", () => {
  it("returns the same entry when there is nothing to add", () => {
    const d = drone();
    expect(addReportedEvents(d, undefined, ctx("A"))).toBe(d);
    expect(addReportedEvents(d, [], ctx("A"))).toBe(d);
  });
});
