// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReportedRow } from "@/entities/radar/most-reported";
import { radarResult, type RadarResult } from "@/entities/radar/result";
import type { GapRow } from "@/entities/radar/gaps";
import type { FigureRow } from "@/entities/radar/figures";
import { bothConfirmed, type SplitRow } from "@/entities/radar/maker";
import { checkText, explanations, gapText } from "@/features/radar/copy";
import { RadarPage } from "@/features/radar/radar-page";
import type { RadarAnswer } from "@/shared/contracts/radar";
import { beforeWeeks, readChange, readText } from "@/shared/ui/radar-words";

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
    terms: { taxonomies: [], candidates: [] },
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

const banderol: FigureRow = {
  key: "x|range|range.max",
  id: "x",
  name: "Banderol",
  label: "Range",
  semantic: "range.max",
  before: "50 km",
  after: "160 km",
  day: "2026-12-25",
  dated: true,
  ordered: true,
  week: 0,
  state: "one_later",
  by: ["Defense Express"],
  held: false,
  claims: ["1", "2", "3"],
  unread: 1,
};
const gap = (name: string, over: Partial<GapRow> = {}): GapRow => ({
  id: name,
  name,
  level: { sources: 3, outlets: 3, days: 2, posts: 3 },
  state: "searched",
  figure: "range",
  searches: { noPage: 0, noFigure: 0, unread: 0, gave: 0, takenBack: 0 },
  searchedOn: "2026-12-29",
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
    "Firsts: what a system did for the first time in our posts",
    "Confirmed figures that changed or came into dispute",
    "Reported more than usual",
    "Sources that disagree: the maker against the rest",
    "New technical terms",
    "Information gaps: reported, but no confirmed figure",
    "Side against side",
    "Technology spreading",
    "How early we are, against Wikidata",
  ])
    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
  // Each of the owner's lists by its name, in the order they stand.
  const nav = within(screen.getByRole("navigation", { name: "Sections of the Radar page" }));
  expect(nav.getAllByRole("link").map((a) => a.textContent)).toEqual([
    "In short",
    "What was read",
    "Most reported",
    "Firsts",
    "Changed figures",
    "Sources disagree",
    "New entries",
    "New terms",
    "Information gaps",
    "Not yet",
  ]);
  const panels = nav
    .getAllByRole("link")
    .map((a) => document.querySelector(a.getAttribute("href")!)!);
  for (const [i, panel] of panels.entries())
    if (i)
      expect(panels[i - 1]!.compareDocumentPosition(panel)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

/** Opens what a panel keeps closed under its list. */
const openHow = (id: string) =>
  fireEvent.click(
    within(document.getElementById(id)!).getByRole("button", { name: "How this list is made" }),
  );

const found: ReportedRow["checks"] = [
  { id: "roundup", value: "explains", n: 1, m: 9, unit: "posts" },
  { id: "new_outlets", value: "explains", n: 4, m: 7, unit: "outlets" },
  { id: "own_search", value: "not_seen", m: 9, unit: "posts" },
  { id: "one_side", value: "cannot_tell", why: "sides_unknown", n: 1, m: 7 },
  { id: "identity_change", value: "cannot_tell", why: "not_read" },
];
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
  checks: found,
  ...over,
});

it("shows a row as counts, with what explains it on the row and every check in the opened one", async () => {
  const result = empty();
  result.mostReported = {
    ...result.mostReported,
    over: 2,
    rows: [
      row(),
      row({
        id: "y",
        name: "Orlan",
        steady: 3,
        checks: [{ ...found[2]!, m: 5 }, ...found.slice(3)] as typeof found,
      }),
    ],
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
    table.getByText("More than in any of the four weeks before, also without new outlets"),
  ).toBeInTheDocument();
  expect(table.getByText("More only with the outlets new to the counts")).toBeInTheDocument();
  expect(table.getByText("Not seen in 1 check, cannot tell in 1")).toBeInTheDocument();
  // Said once under the list, and not as two lines in every opened row.
  expect(screen.getByText(/^Not checked for any row yet: a merge or split/)).toBeInTheDocument();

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
  expect(screen.queryByText("A merge or a split")).toBeNull();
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
  const counted = { entries: 10, reported: 55, firsts: 1, users: 5, figures: 1 };
  result.rows = [
    { from: "2026-12-22", ...counted },
    { from: "2026-12-15", ...counted, figures: 4 },
    // Events were not read all of this week, so it is no week to compare firsts with.
    { from: "2026-12-08", ...counted, firsts: 0, users: 0, figures: 2 },
  ];
  result.firsts.rows = [
    {
      ...row({ id: "d", name: "Dan" }),
      firsts: [{ kind: "strike", countries: [], date: "2026-12", before: ["test"] }],
    },
    {
      ...row({ id: "g", name: "Grad" }),
      firsts: [{ kind: "user_abroad", countries: ["UA"], before: [] }],
    },
  ];
  result.figures.rows = [{ ...banderol, state: "disputed", dated: false, ordered: false }];
  result.gaps = { ...result.gaps, over: 19, rows: [gap("IRIS-T"), gap("PAC-3")] };
  result.mostReported.rows = [
    row({ id: "h", name: "Hornet", checks: [{ ...found[0]!, n: 6 } as (typeof found)[number]] }),
  ];
  result.mostReported.above = {
    over: 17,
    rows: [
      {
        id: "h",
        name: "Hornet",
        steady: 6,
        before: { weeks: 4, min: 1, max: 3 },
      },
    ],
  };
  fetchRadar.mockResolvedValue(answer({ latest: night(result) }));
  render(<RadarPage />);
  await screen.findByText("The week in short");
  const short = within(document.getElementById("short")!);
  expect(
    short.getByText(
      "2,995 posts from 66 sources, 22 to 28 Dec. The 4 weeks before had 1,714 to 2,052 posts from 35 to 42 sources. That is 46% more posts than the highest of them, so expect higher counts.",
    ),
  ).toBeInTheDocument();
  expect(short.getByText("Hornet").closest("li")).toHaveTextContent(
    "Hornet6 outlets, was 1 to 3 · round-ups 6 of 9",
  );
  expect(short.getByText(/1 of 17 shown.*some pass by chance/)).toBeInTheDocument();
  expect(short.getByText(/^Not measured yet/)).toBeInTheDocument();
  expect(screen.getAllByText(/^Not measured yet/)).toHaveLength(1);
  // A strike and a user named are never one number.
  expect(short.getByText("Dan").closest("li")).toHaveTextContent(
    "Dan first strike, dated Dec 2026; only tested before. 6 outlets.",
  );
  expect(short.queryByText("Grad")).toBeNull();
  expect(short.getByText(/^5 more systems had a first foreign user named/)).toBeInTheDocument();
  expect(short.getByText("Banderol").closest("li")).toHaveTextContent(
    "Banderol range, 50 km against 160 km. Sources disagree; the report has no date and may be the older one.",
  );
  expect(short.getByText(/^6 more in the 3 weeks before/)).toBeInTheDocument();
  expect(short.getByText(/^19 systems named by at least 3/)).toHaveTextContent(
    "have no confirmed figure, led by IRIS-T and PAC-3.",
  );
  for (const [name, to] of [
    ["What was read", "#read"],
    ["Named by more outlets than in any of the four weeks before", "#reported"],
    ["Firsts we have read of", "#firsts"],
    ["Confirmed figures in dispute or changed", "#figures"],
    ["New in the catalogue", "#new"],
  ])
    expect(short.getByRole("link", { name: name! })).toHaveAttribute("href", to);
  openHow("firsts");
  expect(screen.getByText(/^One stands in the week in which/)).toHaveTextContent(
    "1 system with a first strike, delivery or production this week; 1 the week before. 5 systems with a first foreign user and none of those this week; 5 the week before.",
  );
});

it("says so in the summary when a week has none of it", async () => {
  fetchRadar.mockResolvedValue(answer({ latest: night(empty()) }));
  render(<RadarPage />);
  await screen.findByText("The week in short");
  const short = within(document.getElementById("short")!);
  for (const text of [
    "No system, once the outlets new to the counts are left out.",
    "No first strike, delivery or production this week.",
    "No confirmed figure moved by a third or more, or came into dispute, this week.",
    "No new entry was named by at least 3 outlets.",
    "No system named by at least 3 separate outlets is left to search for.",
  ])
    expect(short.getByText(text)).toBeInTheDocument();
});

it("says what an empty list of changed figures leaves out", async () => {
  const result = empty();
  result.figures.leftOut = { small: 22, uncompared: 2, past: 1, unconfirmed: 23, outside: 21 };
  fetchRadar.mockResolvedValue(answer({ latest: night(result) }));
  render(<RadarPage />);
  await screen.findByText("The week in short");
  const rest =
    " Not listed, over the last 4 weeks: 22 smaller moves or changes of wording, 1 that no longer holds and 2 that could not be compared.";
  const none = "No confirmed figure moved by a third or more, or came into dispute,";
  for (const [id, when] of [
    ["short", "this week"],
    ["figures", "in the last 4 weeks"],
  ])
    expect(
      within(document.getElementById(id!)!).getByText(`${none} ${when}.${rest}`),
    ).toBeInTheDocument();
});

it("says which lists could not be read, instead of that there is nothing in them", async () => {
  const result = empty();
  delete result.newTerms;
  result.unread = ["names", "users", "proof", "terms", "wikidata", "searches"];
  fetchRadar.mockResolvedValue(answer({ latest: night(result) }));
  render(<RadarPage />);
  await screen.findByText("The week in short");
  for (const what of [
    /^The names in the Queue/,
    /^What our readings say of users/,
    /^The technical terms/,
    /^What the gap search has done, and with it this list,/,
  ])
    expect(screen.getByText(what)).toHaveTextContent(/could not be read that night\.$/);
  expect(screen.queryByText("No such name has two outlets behind it.")).toBeNull();
  expect(screen.queryByText("No system of the week is left to search for.")).toBeNull();
  openHow("figures");
  expect(screen.getByText(/^What became of the figures shown on earlier/)).toBeInTheDocument();
});

it("writes one of a thing as one, and names the weeks it compares with", () => {
  const { strip } = empty();
  const [week] = strip.weeks;
  const read = (...weeks: [number, number][]) => ({
    ...strip,
    weeks: weeks.map(([collected, sources]) => ({ ...week!, collected, sources })),
  });
  expect(readText(read([1, 1], [1, 1]))).toBe(
    "1 post from 1 source, 22 to 28 Dec. The week before had 1 post from 1 source. About as much was read.",
  );
  expect(readText(read([3, 2], [0, 0], [1, 1]))).toBe(
    "3 posts from 2 sources, 22 to 28 Dec. The 2 weeks before had 0 to 1 post from 0 to 1 source. That is 200% more posts than the highest of them, so expect higher counts.",
  );
  expect(readText(read([5, 9], [5, 1], [5, 2]))).toMatch(
    /That is more sources than in any of them, so expect higher counts\.$/,
  );
  expect(readText(read([1, 1], [5, 1], [5, 2]))).toMatch(/fewer posts than in any of them/);
  expect(readText(read([5, 1]))).toMatch(/There is no whole week before to compare with\.$/);
  expect(readChange(read([3, 1], [2, 1]))).toBe(
    "50% more posts were read than in the week before, so counts rise for that reason too.",
  );
  expect(beforeWeeks([3])).toBe("3 the week before");
  expect(beforeWeeks([1, 11])).toBe("1 to 11 a week in the 2 weeks before");
});

it("lets a look-back stand out only from three dated posts on", () => {
  const past = (n: number, m: number) =>
    explanations([{ id: "look_back", value: "explains", n, m, unit: "posts" }])[0];
  expect(past(2, 2)).toEqual({ id: "look_back", text: "Past events 2 of 2 dated", most: false });
  expect(past(3, 3)).toMatchObject({ most: true });
  expect(past(1, 3)).toMatchObject({ most: false });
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
  ).toBeInTheDocument();
  openHow("usual");
  expect(
    screen.getByText(/2 more systems had that many outlets and an entry too young for 8 weeks/),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Its outlets were mostly not read, which may explain it: 1 of the 4 outlets/),
  ).toBeInTheDocument();
  const [verdict, weaker] = [
    /^Reported more than usual$/,
    /^Named by more outlets than in any/,
  ].map((text) => screen.getAllByText(text, { selector: "h3 *" })[0]!);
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
      { ...banderol, held: true },
      { ...banderol, key: "b", state: "replaced", before: "1000 km", unread: 0 },
      { ...banderol, key: "c", state: "replaced", dated: false },
    ],
    over: 3,
    leftOut: { small: 41, uncompared: 2, past: 1, unconfirmed: 9, outside: 21 },
  };
  fetchRadar.mockResolvedValue(answer({ latest: night(result) }));
  render(<RadarPage />);
  const firsts = within(await screen.findByRole("table", { name: "Firsts of the week" }));
  expect(
    firsts.getByText("First strike, dated 24 Dec 2026; only tested before."),
  ).toBeInTheDocument();
  expect(screen.getByText(/^The first we have read, not the first in the world/)).toHaveTextContent(
    "events have been read only since 11 Dec 2026",
  );
  openHow("firsts");
  expect(screen.getByText(/Left out is 1 system with a first told this week/)).toBeInTheDocument();
  const table = screen.getByRole("table", {
    name: "Confirmed figures that changed or came into dispute",
  });
  const [differs, replaced, undated] = within(table)
    .getAllByRole("row")
    .filter((r) => within(r).queryByText("Banderol"));
  for (const text of ["One later outlet differs", "One side held", "Defense Express", "25 Dec"])
    expect(within(differs!).getByText(text)).toBeInTheDocument();
  expect(differs).toHaveTextContent("50 km against 160 km");
  // The arrow is for the eye, the word for a screen reader; an undated report has neither.
  expect(replaced).toHaveTextContent("1,000 km →then 160 km");
  expect(within(replaced!).getByText("→")).toHaveAttribute("aria-hidden");
  expect(undated).toHaveTextContent("50 km against 160 km");
  expect(undated).toHaveTextContent("No dateread 25 Dec; may be the older report");
  expect(screen.getByText(/^In 2 of 3 rows the second reader/)).toBeInTheDocument();
  expect(screen.getByText(/variant.s figure or our misreading/)).toHaveTextContent(
    "17 of 200 confirmed values read by hand were wrong (8.5%)",
  );
  openHow("figures");
  expect(
    screen.getByText(/Left out in these weeks: 41 changes of less than a third/),
  ).toHaveTextContent(
    /2 that could not be compared .*, 1 that no longer holds .*, 9 not confirmed on both sides/,
  );
});

const split = (rows: SplitRow[]) => ({
  rows,
  over: rows.length,
  confirmed: rows.filter(bothConfirmed).length,
  figures: 14,
  uncompared: 2,
});
const differs: SplitRow = {
  key: "x|payload",
  id: "x",
  name: "Akinci",
  label: "Вантажність",
  semantic: "payload.capacity",
  one: { value: "1500 kg", standing: "confirmed", by: ["Baykar Tech"], sources: 1, of: 1 },
  other: {
    value: "1350 kg",
    standing: "unconfirmed",
    by: ["Defense Express"],
    sources: 1,
    of: 3,
    why: "the report is about another system with the same name",
  },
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
    "One side not confirmed: more likely our misreading than a disagreement",
    "within what sources may differ",
    "Payload capacity",
    "Вантажність",
    "Baykar Tech (the entry's maker is Baykar)",
    "Not confirmed: the report is about another system with the same name.",
    "Defense Express; 1 of 3 separate outlets",
    "Unconfirmed",
    "The value of the maker.",
    "27 Dec 2026, read by us; the report has no date",
  ])
    expect(table.getByText(text)).toBeInTheDocument();
  expect(
    screen.getByText(
      "14 headline figures have a value from both sides. 1 differs by more than 5% and has a side that is not confirmed. 2 could not be compared, because a side gives no number or another unit.",
    ),
  ).toBeInTheDocument();
  openHow("maker");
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
  openHow("technology");
  expect(screen.getByText(/Left out are 8 parts that fewer than 3/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Technology" })).toHaveAttribute("href", "#technology");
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
  result.promises = result.promises.map((p) =>
    p.id === "wikidata" ? { ...p, weeks: 5, entries: 700, matched: 1 } : p,
  );
  fetchRadar.mockResolvedValue(answer({ latest: night(result) }));
  render(<RadarPage />);
  expect(await screen.findByRole("table", { name: "New technical terms" })).toBeInTheDocument();
  expect(screen.getByText(/A new word is not a new technique/)).toBeInTheDocument();
  openHow("technology");
  expect(
    screen.getByText(/Left out are 85 terms that only one outlet has used/),
  ).toBeInTheDocument();
  const early = screen.getByRole("heading", { name: "How early we are, against Wikidata" });
  expect(early.closest("li")).toHaveTextContent("No date");
  expect(early.closest("li")).toHaveTextContent(
    "We do not store when a Wikidata item was created. Of 700 entries made from reports in the last 5 weeks, 1 has an item we know of.",
  );
});

it("says that nothing is steered when that is switched off", async () => {
  const result = empty();
  result.gaps = { ...result.gaps, over: 1, rows: [gap("IRIS-T")] };
  result.figures = { ...result.figures, over: 1, rows: [banderol] };
  const steers = { on: false, search: true, reader: true };
  fetchRadar.mockResolvedValue(answer({ latest: night(result), steers }));
  render(<RadarPage />);
  const off = await screen.findAllByText(
    /steering is switched off on the server \(radar_steering\)/,
  );
  expect(off.map((p) => p.closest("section")!.id)).toEqual(["figures", "missing"]);
  expect(screen.queryByText(/moved up for it|takes those in turn/)).toBeNull();
});

it("shows eight gaps and the rest when asked", async () => {
  const result = empty();
  const rows = Array.from({ length: 15 }, (_, i) => gap(`gap ${i}`));
  result.gaps = { ...result.gaps, over: 19, rows };
  fetchRadar.mockResolvedValue(answer({ latest: night(result) }));
  render(<RadarPage />);
  const table = await screen.findByRole("table", { name: "Systems without a confirmed figure" });
  expect(within(table).getAllByText(/^gap /)).toHaveLength(8);
  fireEvent.click(screen.getByRole("button", { name: "Show all 15" }));
  expect(within(table).getAllByText(/^gap /)).toHaveLength(15);
  fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));
  expect(within(table).getAllByText(/^gap /)).toHaveLength(8);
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
      "1 source started after the week and 1 gave nothing this week but has since.",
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
  fireEvent.click(screen.getByRole("button", { name: /^Sources, weeks, days and how/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Sources that started/ }));
  expect(screen.getByText("Baykar Tech (2)")).toBeInTheDocument();
  expect(screen.getByText("First (2)")).toBeInTheDocument();
  expect(screen.getByText("Defense Express")).toBeInTheDocument();
});

it("says what each search for a figure gave, and one that was taken back apart", () => {
  const none = { noPage: 0, noFigure: 0, unread: 0, gave: 0, takenBack: 0 };
  const steers = { on: true, search: true, reader: true };
  const text = (searches: Partial<typeof none>, over: Partial<GapRow> = {}) =>
    gapText(gap("y", { searches: { ...none, ...searches }, ...over }), steers);
  const { searchedOn: _, ...never } = gap("y", { state: "not_searched" });
  expect(gapText(never, steers)).toBe("Not searched yet.");
  expect(gapText({ ...never, place: { with: 38, without: 47 } }, steers)).toBe(
    "Not searched yet. Place 38 in the queue (47 without this week's reports).",
  );
  expect(text({ gave: 1 })).toBe("Searched 29 Dec: a figure, not confirmed.");
  // Range is what the search looks for unless a row says otherwise, which stands under the list.
  expect(text({ gave: 1 }, { figure: "speed" })).toBe(
    "Searched 29 Dec: a figure, not confirmed. Looks for its speed.",
  );
  expect(text({ noPage: 2 })).toBe("Searched twice, last 29 Dec: each time no page it could use.");
  expect(text({ noPage: 1, noFigure: 1 })).toBe(
    "Searched twice, last 29 Dec: no page it could use (1); a page without a figure (1).",
  );
  expect(text({ noFigure: 1, takenBack: 1 })).toBe(
    "Searched 29 Dec: a page without a figure. 1 search taken back.",
  );
  expect(text({ takenBack: 1 })).toBe("1 search taken back, last 29 Dec.");
});
