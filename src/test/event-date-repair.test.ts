import { describe, expect, it } from "vitest";
import { withDatesReread } from "@/entities/drone/event-date-repair";
import { addReportedEvents, retractEventSources } from "@/entities/drone/reported-events";
import type { Drone, ReportedEvent, ReportedEventSource } from "@/entities/drone/types";
import { inflectedMonth } from "@/entities/normalization/dates";
import { repairRemovals } from "@/features/autonomy/repair-removals";
import type { DroneRepository, ProcurementRepository } from "@/shared/contracts/repository";
import { restoreEventDate } from "@/shared/infra/catalog/repair-restore";
import { repairCatalog, repairLedgerEntry } from "@/shared/infra/ingest/repair-catalog";

/** Stored events whose wording states a date that an earlier reading missed ("Dec. 9"). */

const AT = "2026-12-23T00:00:00.000Z";
const PUBLISHED = "Tue, 08 Dec 2026 17:48:14 +0000";

const source = (id: string, wording?: string): ReportedEventSource => ({
  source: `Outlet ${id}`,
  sourceId: id,
  evidence: `quote ${id}`,
  date: "2026-12-10T00:00:00.000Z",
  publishedAt: PUBLISHED,
  ...(wording ? { wording } : {}),
});

const event = (id: string, wording?: string, over: Partial<ReportedEvent> = {}): ReportedEvent => ({
  id,
  kind: "other",
  country: "PL",
  ...(wording ? { dateLabel: wording } : {}),
  sources: [source(id, wording)],
  ...over,
});

const stored = (reportedEvents: ReportedEvent[]) => {
  const drone = {
    id: "patriot",
    name: "Patriot",
    aliases: [],
    domain: "Air",
    origin: "US",
    operators: [],
    propulsion: "Unknown",
    summary: "",
    specs: [],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: "",
    updatedAt: "",
    reportedEvents,
  } as Drone;
  const docs = new Map([[drone.id, drone]]);
  return {
    get: (id: string) => docs.get(id),
    list: () => [...docs.values()],
    upsert: (d: Drone) => void docs.set(d.id, d),
  } as unknown as DroneRepository;
};
const dates = (reportedEvents: ReportedEvent[] = []) => withDatesReread({ reportedEvents });
const noDeals = { list: () => [] } as unknown as ProcurementRepository;

describe("dates for stored events", () => {
  it("fills a missing date and leaves every other event as it is", () => {
    const dated = event("b", "December 5", { date: "2026-12-05" });
    const vague = event("c", "earlier this month");
    const range = event("d", "Dec. 20/21");
    const got = dates([event("a", "Dec. 7"), dated, vague, range])!;
    expect(got.events).toEqual([event("a", "Dec. 7", { date: "2026-12-07" }), dated, vague, range]);
    expect(got.dated).toEqual([{ id: "a", date: "2026-12-07", was: [event("a", "Dec. 7")] }]);
    expect(dates(got.events)).toBeUndefined();
    expect(dates()).toBeUndefined();
  });

  it("corrects a date the wording does not give, and takes off one where it gives none", () => {
    const span = event("a", "December 5 to 11", { date: "2026-12-05" });
    const nights = event("b", "overnight on Dec. 13-14", { date: "2026-12-14" });
    const got = dates([span, nights])!;
    expect(got.events).toEqual([{ ...span, date: "2026-12" }, event("b", nights.dateLabel)]);
    expect(got.dated).toEqual([
      { id: "a", date: "2026-12", was: [span] },
      { id: "b", was: [nights] },
    ]);
    expect(dates(got.events)).toBeUndefined();
  });

  it("keeps a stored date that one report still gives, or that has no wording beside it", () => {
    const date = "2026-12-03";
    const both = [source("a", "2–3 December"), source("b", "3 December")];
    expect(dates([event("a", "2–3 December", { date, sources: both })])).toBeUndefined();
    expect(dates([event("a", undefined, { date })])).toBeUndefined();
  });

  it("joins a corrected event with the one it is, and no undated one with another", () => {
    const wrong = event("a", "overnight on December 7", { date: "2026-12-08" });
    const right = event("b", "December 7", { date: "2026-12-07" });
    const got = dates([wrong, right])!;
    expect(got.events).toHaveLength(1);
    expect(got.dated).toEqual([{ id: "a", date: "2026-12-07", was: [wrong, right] }]);
    // Losing its date does not make it the undated event another report of that day told of.
    const nights = event("c", "Dec. 6-7", { date: "2026-12-07" });
    expect(dates([nights, event("d")])!.events.map((e) => e.id)).toEqual(["c", "d"]);
  });

  it("leaves an event undated when not every report of it gives that date", () => {
    for (const other of [undefined, "Monday", "Nov. 17"])
      expect(
        dates([event("a", "Dec. 7", { sources: [source("a", "Dec. 7"), source("b", other)] })]),
      ).toBeUndefined();
  });

  it("makes it one event with the one it turns out to be, in either order", () => {
    const abbreviated = event("a", "Dec. 7");
    const full = event("b", "7 грудня", { date: "2026-12-07" });
    for (const events of [
      [abbreviated, full],
      [full, abbreviated],
    ]) {
      const got = dates(events)!;
      expect(got.events).toHaveLength(1);
      expect(got.events[0]).toMatchObject({ id: events[0]!.id, date: "2026-12-07" });
      expect(got.events[0]!.sources.map((s) => s.sourceId)).toEqual(
        events.map((e) => e.sources[0]!.sourceId),
      );
      expect(got.dated[0]!.was).toEqual(events);
    }
  });

  it("does not join two events the entry already kept apart", () => {
    const twin = (id: string) => event(id, "7 December", { date: "2026-12-07", place: "Rzeszow" });
    const got = dates([twin("a"), twin("b"), event("c", "Dec. 7")])!;
    expect(got.events.map((e) => e.id)).toEqual(["a", "b", "c"]);
    // Nor through the event dated here, whichever comes first.
    const near = event("c", "Dec. 7", { place: "Rzeszow" });
    expect(dates([near, twin("a"), twin("b")])!.events.map((e) => e.id)).toEqual(["c", "b"]);
  });
});

describe("the catalogue repair", () => {
  const events = () => [
    event("a", "Dec. 7"),
    event("b", "7 грудня", { date: "2026-12-07" }),
    event("c", "Dec. 5"),
  ];
  /** The rows of the run's ledger event, which is stored as JSON. */
  const rowsOf = (drones: DroneRepository) =>
    repairRemovals(
      JSON.parse(JSON.stringify(repairLedgerEntry(repairCatalog(drones, noDeals))!.before)),
    ).flatMap((r) => (r.kind === "event_date" ? [r] : []));

  it("dates them, records what they were, and is done after one run", () => {
    const drones = stored(events());
    const preview = repairCatalog(drones, noDeals, { apply: false });
    expect(preview.entries.map((e) => e.kind)).toEqual(["event_date", "event_date"]);
    expect(drones.get("patriot")!.reportedEvents).toEqual(events());

    const rep = repairCatalog(drones, noDeals);
    expect(repairLedgerEntry(rep)!.after.byKind).toEqual({ event_date: 2 });
    expect(drones.get("patriot")!.reportedEvents!.map((e) => [e.id, e.date])).toEqual([
      ["a", "2026-12-07"],
      ["c", "2026-12-05"],
    ]);
    expect(repairCatalog(drones, noDeals).entries).toEqual([]);
  });

  it("can be taken back from its ledger event, and then stays taken back", () => {
    const drones = stored(events());
    const [joined, single] = rowsOf(drones);
    const [a, b, c] = events();
    restoreEventDate("patriot", joined!.dated, { drones }, AT);
    const back = restoreEventDate("patriot", single!.dated, { drones }, AT)!;
    expect(back.reportedEvents).toEqual([a, b, c]);
    expect(repairCatalog(drones, noDeals).entries).toEqual([]);
    // Asked twice, there is nothing left to put back.
    expect(restoreEventDate("patriot", joined!.dated, { drones }, AT)).toBeUndefined();
    expect(restoreEventDate("gone", joined!.dated, { drones }, AT)).toBeUndefined();
  });

  it("keeps a report filed since, and does not bring back one taken away since", () => {
    const drones = stored(events());
    const [joined, single] = rowsOf(drones);
    const now = drones.get("patriot")!;
    const later = source("later", "7 December");
    drones.upsert({
      ...now,
      reportedEvents: now.reportedEvents!.map((e) => ({
        ...e,
        // The post behind "a" was read again and no longer reports it; a new one arrived on each.
        sources: [...e.sources.filter((s) => s.sourceId !== "a"), later],
      })),
    });
    const one = restoreEventDate("patriot", joined!.dated, { drones }, AT)!;
    expect(one.reportedEvents!.map((e) => [e.date, e.sources.map((s) => s.sourceId)])).toEqual([
      ["2026-12-07", ["b", "later"]],
      ["2026-12-05", ["c", "later"]],
    ]);
    const two = restoreEventDate("patriot", single!.dated, { drones }, AT)!;
    expect(two.reportedEvents!.map((e) => [e.date, e.sources.map((s) => s.sourceId)])).toEqual([
      ["2026-12-07", ["b", "later"]],
      [undefined, ["c"]],
      ["2026-12-05", ["later"]],
    ]);
  });

  it("stays taken back when the post is read again", () => {
    const drones = stored([event("c", "Dec. 5")]);
    const back = restoreEventDate("patriot", rowsOf(drones)[0]!.dated, { drones }, AT)!;
    const read = [
      { kind: "other" as const, country: "PL", evidence: "quote c", date: "Dec. 5" },
      { kind: "other" as const, country: "PL", evidence: "another quote", date: "Dec. 5" },
    ];
    const { source: from, sourceId, date, publishedAt } = source("c");
    const ctx = { source: from, sourceId: sourceId!, date, publishedAt: publishedAt! };
    const reportedEvents = retractEventSources(back.reportedEvents!, () => true);
    for (const drone of [{ ...back, reportedEvents }, back])
      expect(
        addReportedEvents(drone, read, ctx).reportedEvents!.map((e) => [e.dateLabel, e.date]),
      ).toEqual([
        ["Dec. 5", undefined],
        ["Dec. 5", "2026-12-05"],
      ]);
  });

  it("leaves the other events of the same quote alone, also when asked twice", () => {
    // One sentence, told of two places: stored live for the strikes on the Crimean Bridge.
    const quote = source("a", "Nov. 17");
    const two = [
      event("x", "Nov. 17", { sources: [quote] }),
      event("y", "Nov. 17", { sources: [quote], country: "UA" }),
    ];
    const drones = stored(two);
    const [x, y] = rowsOf(drones);
    const once = restoreEventDate("patriot", x!.dated, { drones }, AT)!;
    expect(once.reportedEvents).toEqual([two[0], { ...two[1], date: "2026-11-17" }]);
    expect(restoreEventDate("patriot", x!.dated, { drones }, AT)).toBeUndefined();
    expect(drones.get("patriot")!.reportedEvents).toEqual(once.reportedEvents);
    // The next repair run does not date the one put back, and the other can still be put back.
    expect(repairCatalog(drones, noDeals).entries).toEqual([]);
    expect(restoreEventDate("patriot", y!.dated, { drones }, AT)!.reportedEvents).toEqual(two);
  });

  it("puts back an event of an entry that is merged into another", () => {
    const drones = stored([event("c", "Dec. 5")]);
    drones.upsert({ ...drones.get("patriot")!, id: "keeper", reportedEvents: [] });
    drones.upsert({ ...drones.get("patriot")!, mergedInto: "keeper" });
    const [row] = rowsOf(drones);
    expect(row!.droneId).toBe("patriot");
    restoreEventDate("patriot", row!.dated, { drones }, AT);
    expect(drones.get("patriot")!.reportedEvents).toEqual([event("c", "Dec. 5")]);
    expect(drones.get("keeper")!.reportedEvents).toEqual([]);
  });

  it("puts a corrected date back, and a re-read of the post keeps it", () => {
    const wrong = [
      event("a", "December 5 to 11", { date: "2026-12-05" }),
      event("b", "overnight on Dec. 13-14", { date: "2026-12-14" }),
    ];
    const drones = stored(wrong);
    const rows = rowsOf(drones);
    expect(drones.get("patriot")!.reportedEvents!.map((e) => e.date)).toEqual([
      "2026-12",
      undefined,
    ]);
    for (const r of rows) restoreEventDate("patriot", r.dated, { drones }, AT);
    const back = drones.get("patriot")!;
    expect(back.reportedEvents).toEqual(wrong);
    expect(repairCatalog(drones, noDeals).entries).toEqual([]);
    for (const r of rows)
      expect(restoreEventDate("patriot", r.dated, { drones }, AT)).toBeUndefined();
    const { source: from, sourceId, date, publishedAt } = source("a");
    const again = addReportedEvents(
      {
        ...back,
        reportedEvents: retractEventSources(back.reportedEvents!, (s) => s.sourceId === "a"),
      },
      [{ kind: "other", country: "PL", evidence: "quote a", date: "December 5 to 11" }],
      { source: from, sourceId: sourceId!, date, publishedAt: publishedAt! },
    );
    expect(again.reportedEvents!.map((e) => e.date)).toEqual(["2026-12-14", "2026-12-05"]);
  });

  it("takes two runs back in either order", () => {
    const drones = stored([event("a", "Dec. 7")]);
    const [first] = rowsOf(drones);
    const now = drones.get("patriot")!;
    drones.upsert({ ...now, reportedEvents: [...now.reportedEvents!, event("c", "Dec 7")] });
    const [second] = rowsOf(drones);
    restoreEventDate("patriot", first!.dated, { drones }, AT);
    const back = restoreEventDate("patriot", second!.dated, { drones }, AT)!;
    expect(back.reportedEvents).toEqual([event("a", "Dec. 7"), event("c", "Dec 7")]);
    expect(repairCatalog(drones, noDeals).entries).toEqual([]);
  });

  it("reads a malformed row as nothing", () => {
    const good = event("a", "Dec. 7");
    const row = (events: unknown) => ({ eventDates: [{ droneId: "patriot", events }] });
    for (const events of [
      "x",
      [null],
      [{ id: "a", date: "2026-12-07", was: [] }],
      [{ id: "a", was: [good] }],
      [{ id: "a", date: "2026-12-07", was: [good, { ...good, kind: "party" }] }],
      [{ id: "a", date: "2026-12-07", was: [{ ...good, sources: [{}] }] }],
    ])
      expect(repairRemovals(row(events))).toEqual([]);
  });
});

it("leaves the running-text month reader on full names only", () => {
  for (const word of ["Dec", "Mar", "mar", "may", "Sept"])
    expect(inflectedMonth(word)).toBeUndefined();
});
