// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReportedRow } from "@/entities/radar/most-reported";
import { radarResult, type RadarResult } from "@/entities/radar/result";
import type { GapRow } from "@/entities/radar/gaps";
import type { SplitRow } from "@/entities/radar/maker";
import { checkText, gapText } from "@/features/radar/copy";
import { RadarPage } from "@/features/radar/radar-page";
import type { RadarAnswer } from "@/shared/contracts/radar";

/** The Radar page draws a stored night, and says so when there is none, it is old or it failed. */

const fetchRadar = vi.hoisted(() => vi.fn<() => Promise<RadarAnswer>>());
vi.mock("@/shared/infra/radar/radar.functions", () => ({ fetchRadar }));
vi.mock("@/shared/infra/use-services", () => ({
  useSystemNames: () => ({
    of: (d: { name: string }) => d.name,
    text: (d: { name: string }) => d.name,
    original: () => undefined,
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, search }: { children: React.ReactNode; to: string; search?: object }) => (
    <a
      href={`${to}?${new URLSearchParams(Object.entries(search ?? {}).map(([k, v]) => [k, String(v)]))}`}
    >
      {children}
    </a>
  ),
}));

const NOW = Date.parse("2026-12-31T03:21:00Z");
const empty = (): RadarResult =>
  radarResult({
    now: NOW,
    recorded: { posts: [], mentions: [] },
    facts: new Map(),
    stored: [],
    queued: [],
    sources: [],
    waiting: { pending: 2, failed: 1 },
    gate: "gate/1",
    networks: new Map(),
    began: "2026-12-30T03:21:00.000Z",
    searches: { memory: new Map(), made: [], reports: new Map() },
    operators: [],
    shown: [],
    taxonomies: [],
    candidates: [],
    wikidata: [],
  });
const night = (result: RadarResult, hoursAgo = 1) => ({
  night: "2026-12-31",
  computedAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
  result,
});
const answer = (over: Partial<Extract<RadarAnswer, { status: "server" }>>): RadarAnswer => ({
  status: "server",
  latest: null,
  scanning: true,
  steers: { on: true, search: true, reader: true },
  ...over,
});

beforeEach(() => fetchRadar.mockReset());
afterEach(cleanup);

it("says that no night has been counted, and when the next one is", async () => {
  fetchRadar.mockResolvedValue(answer({}));
  render(<RadarPage />);
  expect(screen.getByText("Loading the radar…")).toBeInTheDocument();
  expect(
    await screen.findByText(/No night has been counted yet\. .*03:21 UTC/),
  ).toBeInTheDocument();
});

it("says that there is no database, and that the radar is switched off", async () => {
  fetchRadar.mockResolvedValue({ status: "no_db" });
  render(<RadarPage />);
  expect(await screen.findByText(/there is no database/)).toBeInTheDocument();
  cleanup();
  fetchRadar.mockResolvedValue(answer({ scanning: false }));
  render(<RadarPage />);
  expect(await screen.findByText(/switched off on the server/)).toBeInTheDocument();
});

it("shows a failed load with its reason, and tries again when asked", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fetchRadar.mockRejectedValueOnce(new Error("the database did not answer"));
  render(<RadarPage />);
  expect(await screen.findByRole("alert")).toHaveTextContent("the database did not answer");
  fetchRadar.mockResolvedValue(answer({ latest: night(empty()) }));
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(await screen.findByText("What was read", { selector: "h2 *" })).toBeInTheDocument();
});

it("says how old an old night is, and nothing of the kind of last night's", async () => {
  fetchRadar.mockResolvedValue(answer({ latest: night(empty(), 72) }));
  render(<RadarPage />);
  expect(await screen.findByText(/not last night's/)).toHaveTextContent("3 d");
  cleanup();
  fetchRadar.mockResolvedValue(answer({ latest: night(empty()) }));
  render(<RadarPage />);
  await screen.findByText("Not possible yet", { selector: "h2 *" });
  expect(screen.queryByText(/not last night's/)).toBeNull();
});

it("names the switch when it is off, and calls a night old only when it is", async () => {
  fetchRadar.mockResolvedValue(answer({ latest: night(empty()), scanning: false }));
  render(<RadarPage />);
  expect(
    await screen.findByText(
      "The nightly count is switched off on the server (radar_scan). This is the last one, from 31 Dec.",
    ),
  ).toBeInTheDocument();
  cleanup();
  fetchRadar.mockResolvedValue(answer({ latest: night(empty()), unreadable: "2027-01-01" }));
  render(<RadarPage />);
  expect(await screen.findByText(/not last night's/)).toHaveTextContent(
    /not last night's.*A newer one, of 1 Jan, was stored by another version/,
  );
});

it("gives each promise what it needs, how far it is and its date", async () => {
  fetchRadar.mockResolvedValue(answer({ latest: night(empty()) }));
  render(<RadarPage />);
  // The day the recording began, not the day the first week that counts did.
  const waits = await screen.findByText(/^0 of 8 recorded weeks under filter version 1/);
  expect(waits).toHaveTextContent(/The recording began on 30 Dec 2026\..*Until then/);
  expect(waits.closest("li")).toHaveTextContent(/Earliest \d+ \w+ 2027/);
  expect(screen.getByText(/turns on by itself/)).toBeInTheDocument();
  expect(screen.getByText(/known for 0% of 0 claims, and it takes 60%/)).toHaveTextContent(
    /No day can be computed/,
  );
  for (const title of [
    "Firsts",
    "Figures that changed or disagree",
    "Reported more than usual",
    "Maker against the rest",
    "New technical terms",
    "Side against side",
    "Technology spreading",
  ])
    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
});

const row = (over: Partial<ReportedRow> = {}): ReportedRow => ({
  id: "x",
  name: "Lancet",
  level: { sources: 6, outlets: 7, days: 4, posts: 9 },
  firstDay: "2026-12-22",
  lastDay: "2026-12-28",
  carriedBy: 2,
  matched: 1,
  beside: { own_search: 3, no_date: 0, not_live: 0 },
  sides: [
    { kind: "media", alignment: "UA", outlets: 5 },
    { platform: "Telegram", outlets: 2 },
  ],
  events: "maybe_one",
  before: { weeks: 4, min: 1, max: 3 },
  weekly: [3, 1, 2, 3, 0],
  steady: 5,
  highestIn: 10,
  checks: [
    { id: "roundup", value: "explains", n: 1, m: 9, unit: "posts" },
    { id: "new_outlets", value: "explains", n: 4, m: 7, unit: "outlets" },
    { id: "own_search", value: "not_seen", m: 9, unit: "posts" },
    { id: "one_side", value: "cannot_tell", why: "sides_unknown", n: 1, m: 7 },
  ],
  ...over,
});

it("shows a row as counts, with what explains it on the row and every check in the opened one", async () => {
  const result = empty();
  result.mostReported = {
    ...result.mostReported,
    over: 2,
    rows: [row(), row({ id: "y", name: "Orlan", steady: 3, checks: [] })],
  };
  fetchRadar.mockResolvedValue(answer({ latest: night(result) }));
  render(<RadarPage />);
  const table = within(await screen.findByRole("table", { name: "Most reported systems" }));
  const line = within(table.getByText("Lancet").closest("tr")!);
  for (const text of ["6", "1 to 3", "5", "9", "4"])
    expect(line.getByText(text)).toBeInTheDocument();
  // The largest part first.
  expect(
    line
      .getByText("New to the counts 4 of 7")
      .compareDocumentPosition(line.getByText("Round-ups 1 of 9")),
  ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(
    table.getByText("Above all four weeks before, also without outlets new to the counts"),
  ).toBeInTheDocument();
  expect(table.getByText("Above only with the outlets new to the counts")).toBeInTheDocument();
  expect(table.getByText("Nothing found in the checks that could be made")).toBeInTheDocument();

  expect(screen.queryByText("Not seen in 9 posts.")).toBeNull();
  fireEvent.click(line.getByRole("button", { name: "Details for Lancet" }));
  for (const text of [
    "6 separate outlets (7 in all) in 9 posts on 4 days, 22 Dec to 28 Dec.",
    "Separate outlets by week, this one first: 6, 3, 1, 2, 3, 0. The highest in 11 weeks.",
    "By outlet: 5 speak for UA, 2 with no known side.",
    "5 news outlets, 2 of unknown kind (2 on Telegram).",
    "2 more outlets copied the text.",
    "Not counted: 3 from our own search and 1 that may be about it and was not linked to it.",
    "Not seen in 9 posts.",
    "Cannot tell: the side is known for 1 of 7 outlets.",
  ])
    expect(screen.getByText(text)).toBeInTheDocument();
  expect(screen.getByText("May be one story")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Its events of the week" })).toHaveAttribute(
    "href",
    "/events?system=x&days=30&from=2026-12-22&to=2026-12-28",
  );
  expect(screen.getByRole("link", { name: "Search the Feed for this name" })).toHaveAttribute(
    "href",
    "/dispatches?q=Lancet",
  );
  // One row is open at a time, and closes again.
  fireEvent.click(table.getByRole("button", { name: "Details for Orlan" }));
  expect(screen.queryByText("Not seen in 9 posts.")).toBeNull();
  fireEvent.click(table.getByRole("button", { name: "Details for Orlan" }));
  expect(screen.queryByText("May be one story")).toBeNull();
  expect(document.body.textContent).not.toMatch(/ruled out|more than usual this/i);
});

it("says what more reading does to a system by the two shares it compared", () => {
  const now = { posts: 21, of: 1622 };
  const before = { posts: 116, of: 4931, weeks: 4 };
  expect(checkText({ id: "more_volume", value: "not_seen", now, before })).toBe(
    "Not seen: its posts did not rise. 21 posts this week, against 116 in the 4 weeks before, 29 a week",
  );
  expect(
    checkText({
      id: "more_volume",
      value: "not_seen",
      now: { posts: 19, of: 1622 },
      before: { posts: 24, of: 4931, weeks: 4 },
    }),
  ).toMatch(
    /its share of what we read grew too.* 19 of the 1,622 .*\(1\.2%\), against 24 of 4,931 .*\(0\.5%\)$/,
  );
  expect(
    checkText({ id: "more_volume", value: "explains", now: { posts: 30, of: 3000 }, before }),
  ).toMatch(/^Explains the rise: its share .* did not grow\. .*\(1\.0%\), against .*\(2\.4%\)$/);
});

it("sums the week up in a few lines: a count each, and no verdict", async () => {
  const result = empty();
  const [week] = result.strip.weeks;
  const read = (collected: number, sources: number) => ({ ...week!, collected, sources });
  result.strip = {
    ...result.strip,
    weeks: [read(2995, 66), read(2052, 42), read(1714, 35), read(1900, 40), read(1800, 41)],
  };
  result.rows = [{ from: "2026-12-22", entries: 10, reported: 55, firsts: 6, figures: 1 }];
  result.mostReported.above = {
    over: 17,
    rows: [
      {
        id: "h",
        name: "Hornet",
        steady: 6,
        before: { weeks: 4, min: 1, max: 3 },
        moreRead: true,
      },
    ],
  };
  fetchRadar.mockResolvedValue(answer({ latest: night(result) }));
  render(<RadarPage />);
  const short = within((await screen.findByText("Hornet")).closest("section")!);
  expect(
    short.getByText(
      "2,995 posts from 66 sources; 1,714 to 2,052 posts from 35 to 42 sources in the 4 weeks before. Expect higher counts below.",
    ),
  ).toBeInTheDocument();
  expect(short.getByText("Hornet").closest("li")).toHaveTextContent(
    "Hornet6, was 1 to 3 (more posts read may explain it)",
  );
  expect(short.getByText(/1 of 17 shown.*a system can pass this by chance/)).toBeInTheDocument();
  expect(short.getByText(/^Not measured yet/)).toBeInTheDocument();
  expect(screen.getAllByText(/^Not measured yet/)).toHaveLength(1);
  expect(short.getByText(/with a first we have read of this week/)).toHaveTextContent(
    "6 systems with a first we have read of this week, and 1 case where a report of the week changed or contradicts a confirmed figure.",
  );
  expect(short.getByRole("link", { name: "6 systems" })).toHaveAttribute("href", "#firsts");
  expect(short.getByRole("link", { name: "1 case" })).toHaveAttribute("href", "#figures");
});

const usualRow = { steady: 9, usual: { weeks: 8, min: 1, max: 4, median: 2.5 } };

it("gives the verdict its own list once there is one, before the weaker line of the summary", async () => {
  const result = empty();
  result.promises = result.promises.filter((p) => p.id !== "more_than_usual");
  result.moreThanUsual = {
    weeks: 8,
    rows: [{ ...row(), ...usualRow }],
    over: 1,
    tooNew: 2,
    silent: [
      {
        id: "q",
        name: "Orlan",
        usual: { weeks: 8, min: 0, max: 5, median: 3 },
        weeksReported: 6,
        outlets: 4,
        read: 1,
        beside: 0,
      },
    ],
    silentOver: 1,
    earlier: [
      { from: "2026-12-15", more: 3, silent: 0 },
      { from: "2026-12-08", more: 5, silent: 1 },
    ],
  };
  fetchRadar.mockResolvedValue(answer({ latest: night(result) }));
  render(<RadarPage />);
  const list = within(
    await screen.findByRole("table", { name: "Systems reported more than usual" }),
  );
  expect(list.getByText("1 to 4, median 2.5, in 8 weeks")).toBeInTheDocument();
  expect(
    screen.getByText(/1 system this week; 3 to 5 a week in the 2 earlier weeks with 8 to compare/),
  ).toHaveTextContent(/2 more systems had that many outlets and an entry too young for 8 weeks/);
  expect(
    screen.getByText(/Its outlets were mostly not read, which may explain it: 1 of the 4 outlets/),
  ).toBeInTheDocument();
  const [verdict, weaker] = [/^Reported more than usual$/, /^Above all four weeks before/].map(
    (text) => screen.getAllByText(text, { selector: "h3" })[0]!,
  );
  expect(verdict!.compareDocumentPosition(weaker!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(
    screen.queryByText(/recorded weeks under filter version/, { selector: "li *" }),
  ).toBeNull();
});

it("shows firsts as what we have read, and changed figures with what each may be", async () => {
  const result = empty();
  result.firsts = {
    ...result.firsts,
    rows: [
      {
        ...row({ name: "Dan" }),
        firsts: [{ kind: "strike", countries: [], date: "2026-12-24", before: ["test"] }],
      },
    ],
    over: 1,
    single: 1,
  };
  result.figures = {
    ...result.figures,
    rows: [
      {
        key: "x|range",
        id: "x",
        name: "Banderol",
        label: "Range",
        before: "50 km",
        after: "160 km",
        day: "2026-12-25",
        dated: true,
        week: 0,
        state: "one_later",
        by: ["Defense Express"],
        held: true,
        claims: ["1", "2", "3"],
        unread: 1,
      },
    ],
    over: 1,
    leftOut: { small: 41, unconfirmed: 9, outside: 21 },
  };
  fetchRadar.mockResolvedValue(answer({ latest: night(result) }));
  render(<RadarPage />);
  const firsts = within(await screen.findByRole("table", { name: "Firsts of the week" }));
  expect(firsts.getByText("Strike, dated 24 Dec 2026. Only tested before.")).toBeInTheDocument();
  expect(screen.getByText(/A first we have read is not a first in the world/)).toHaveTextContent(
    "events have been read since 11 Dec 2026",
  );
  expect(screen.getByText(/Left out is 1 system with a first told this week/)).toBeInTheDocument();
  const figures = within(screen.getByRole("table", { name: "Figures that changed or disagree" }));
  expect(figures.getByText("One side held")).toBeInTheDocument();
  expect(figures.getByText(/One later outlet says something else/)).toHaveTextContent(
    "Defense Express, 25 Dec. 1 of the 3 values behind it is not read by the second reader, which takes it first.",
  );
  expect(screen.getByText(/variant.s figure or our misreading/)).toHaveTextContent("17 were wrong");
  expect(
    screen.getByText(/Left out in these weeks: 41 changes too small.*, 9 not confirmed/),
  ).toBeInTheDocument();
});

const split = (rows: SplitRow[]) => ({ rows, over: rows.length, figures: 14 });
const differs: SplitRow = {
  key: "x|payload",
  id: "x",
  name: "Akinci",
  label: "Payload capacity",
  one: { value: "1500 kg", standing: "confirmed", by: ["Baykar Tech"], sources: 1, of: 1 },
  other: { value: "1350 kg", standing: "unconfirmed", by: ["Defense Express"], sources: 1, of: 3 },
  far: false,
  shown: { value: "1500 kg", standing: "confirmed", disputed: false },
  shows: "one",
  since: "2026-12-27",
  dated: false,
  entryMaker: "Baykar",
};

it("sets the maker's value beside the others', and says what the other groupings wait for", async () => {
  const result = empty();
  result.whoSays = {
    maker: split([differs]),
    known: { claims: 8556, known: 2180, need: 0.6 },
  };
  fetchRadar.mockResolvedValue(answer({ latest: night(result) }));
  render(<RadarPage />);
  const table = within(
    await screen.findByRole("table", { name: "Figures where the maker and others differ" }),
  );
  for (const text of [
    "Closer than that, but more than 5 % apart",
    "The entry names Baykar as its maker.",
    "Defense Express; 1 of 3 separate outlets",
    "Unconfirmed",
    "The value of the maker.",
    "27 Dec 2026, when we read it",
  ])
    expect(table.getByText(text)).toBeInTheDocument();
  expect(
    screen.getByText(/^14 headline figures have a value from both, and 1 is more than 5 % apart/),
  ).toBeInTheDocument();
  expect(screen.getByText(/known for 25% of 8,556 claims\. Russian/)).toBeInTheDocument();
  expect(screen.queryByText("Russian against Ukrainian sources")).toBeNull();
});

it("gives the other groupings and the spreading parts their lists once they are there", async () => {
  const result = empty();
  result.promises = [];
  result.whoSays = {
    maker: split([]),
    known: { claims: 10, known: 6, need: 0.6 },
    sides: split([{ ...differs, far: true }]),
    official: split([]),
  };
  delete result.newTerms;
  result.spreading = {
    from: "2027-01-20",
    to: "2027-02-16",
    rows: [
      {
        key: "family|tj150",
        label: "TJ150",
        before: [{ id: "a", name: "Shahed 238", origin: "IR" }],
        added: [
          { id: "b", name: "Geran-3", origin: "RU" },
          { id: "c", name: "Dan", origin: "??" },
        ],
        countries: ["RU"],
        level: { sources: 3, outlets: 4, days: 2, posts: 5 },
        firstDay: "2027-02-01",
        lastDay: "2027-02-10",
      },
    ],
    over: 1,
    few: 8,
  };
  fetchRadar.mockResolvedValue(answer({ latest: night(result) }));
  render(<RadarPage />);
  expect(
    await screen.findByRole("table", {
      name: "Figures where Russian and Ukrainian sources differ",
    }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "Official against independent sources" }),
  ).toBeInTheDocument();
  const parts = within(screen.getByRole("table", { name: "Parts read on more systems" }));
  for (const text of ["Shahed 238 (IR)", "Geran-3 (RU) and Dan", "Russia"])
    expect(parts.getByText(text)).toBeInTheDocument();
  expect(screen.getByText(/Left out are 8 parts that fewer than 3/)).toBeInTheDocument();
  expect(screen.queryByText("New technical terms")).toBeNull();
  expect(screen.queryByText("Not possible yet")).toBeNull();
  expect(screen.queryByRole("link", { name: "Not yet" })).toBeNull();
});

it("lists new terms as a count and no trend, and says what a lead over Wikidata lacks", async () => {
  const result = empty();
  result.newTerms = {
    since: "2026-12-03",
    rows: [
      {
        id: "t",
        term: "flapping",
        taxonomy: "propulsion",
        systems: 2,
        outlets: 4,
        firstSeen: "2026-12-13",
      },
    ],
    over: 1,
    single: 85,
  };
  result.newEntries.wikidata = { weeks: 5, entries: 700, matched: 1 };
  fetchRadar.mockResolvedValue(answer({ latest: night(result) }));
  render(<RadarPage />);
  expect(await screen.findByRole("table", { name: "New technical terms" })).toBeInTheDocument();
  expect(screen.getByText(/This is no trend/)).toBeInTheDocument();
  expect(
    screen.getByText(/Left out are 85 terms that only one outlet has used/),
  ).toBeInTheDocument();
  expect(screen.getByText(/^How long before Wikidata/)).toHaveTextContent(
    "Of 700 entries made from reports in the last 5 weeks, 1 has a Wikidata item we know of, and we store the item but not the day it was created.",
  );
});

it("says that nothing is steered when that is switched off", async () => {
  const steers = { on: false, search: true, reader: true };
  fetchRadar.mockResolvedValue(answer({ latest: night(empty()), steers }));
  render(<RadarPage />);
  expect(await screen.findAllByText(/^This list steers nothing now.*radar_steering/)).toHaveLength(
    2,
  );
  expect(screen.queryByText(/^What it steers/)).toBeNull();
});

it("says what changed in our own reading, and which sources it touched", async () => {
  const result = empty();
  const source = { platform: "Web" as const, week: 0, before: [0, 0, 0, 0], since: 2 };
  result.strip.sources = [
    { ...source, id: "a", name: "First", change: "after" },
    { ...source, id: "b", name: "Baykar Tech", before: [0, 0, 0, 7], change: "paused" },
    {
      ...source,
      id: "c",
      name: "Defense Express",
      week: 9,
      before: [9, 9, 9, 9],
      datesBegan: true,
    },
  ];
  fetchRadar.mockResolvedValue(answer({ latest: night(result) }));
  render(<RadarPage />);
  expect(
    await screen.findByText(
      "1 source started after the week and 1 gave none this week and some since.",
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/^1 source read without dates in the four weeks before has given dated posts/),
  ).toBeInTheDocument();
  expect(
    screen.getByText(
      /^On 31 Dec web pages began to get the publication date .* until then none could\.$/,
    ),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /^Sources that started/ }));
  expect(screen.getByText("Baykar Tech (2)")).toBeInTheDocument();
  expect(screen.getByText("First (2)")).toBeInTheDocument();
  expect(screen.getByText("Defense Express")).toBeInTheDocument();
});

it("says what each search for a figure gave, and one that was taken back apart", () => {
  const none = { noPage: 0, noFigure: 0, unread: 0, gave: 0, takenBack: 0 };
  const text = (searches: Partial<typeof none>, state: GapRow["state"] = "searched") =>
    gapText({
      id: "y",
      name: "y",
      level: { sources: 3, outlets: 3, days: 2, posts: 3 },
      state,
      figure: "range",
      searches: { ...none, ...searches },
      ...(state === "searched" ? { searchedOn: "2026-12-29" } : {}),
    });
  expect(text({}, "not_searched")).toBe("Looks for its range first.");
  expect(text({ noPage: 2 })).toBe(
    "Searched twice, last on 29 Dec: each found no page it could use. Looks for its range next.",
  );
  expect(text({ noPage: 1, noFigure: 1 })).toBe(
    "Searched twice, last on 29 Dec: 1 found no page it could use, 1 found a page, which gave no figure. Looks for its range next.",
  );
  expect(text({ noFigure: 1, takenBack: 1 })).toBe(
    "Searched once, last on 29 Dec: found a page, which gave no figure. 1 search taken back besides. Looks for its range next.",
  );
  expect(text({ takenBack: 1 })).toBe(
    "1 search taken back, last on 29 Dec. Looks for its range next.",
  );
});
