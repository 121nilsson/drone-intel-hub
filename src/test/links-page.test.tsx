// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DealReports } from "@/features/procurement/deal-row";
import { RelatedPanel, StrongestLinks } from "@/features/dossier/related-panel";
import { catalogueView } from "@/entities/drone/identity-group";
import { componentKey } from "@/entities/drone/component-key";
import { deals as dealsOf } from "@/entities/procurement/deals";
import type { Drone } from "@/entities/drone/types";
import type { Procurement } from "@/entities/procurement/types";
import { FamiliesPage } from "@/features/families/families-page";
import { LinksPage } from "@/features/links/links-page";
import { withTab, type LinksSearch } from "@/features/links/links-state";
import { SupplyChainPage } from "@/features/supply-chain/supply-chain-page";
import { deal, drone, part } from "./link-graph-fixtures";
import { STORED_NAMES } from "./fixtures/stored-names";

const store = vi.hoisted(() => ({
  attached: true,
  drones: [] as unknown[],
  deals: [] as unknown[],
  posts: vi.fn(),
}));
vi.mock("@/shared/infra/use-services", () => ({
  useSystemNames: () => STORED_NAMES,
  useAttached: () => store.attached,
  useDrones: () => store.drones,
  useProcurementList: () => store.deals,
  useServices: () => ({ catalog: {} }),
}));
vi.mock("@/shared/infra/storage/store.functions", () => ({ fetchLinkPosts: store.posts }));
vi.mock("@/shared/infra/identity/variant-support.functions", () => ({
  fetchVariantSupport: () => new Promise(() => {}),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => () => {},
  Link: ({ children, to, search }: { children: ReactNode; to: string; search?: object }) => (
    <a href={`${to}?${new URLSearchParams(search as Record<string, string>)}`}>{children}</a>
  ),
}));

const QUOTE = "Kite carries the Kometa-M antenna made by Alpha";
const catalog = (): Drone[] => [
  drone("kite", {
    name: "Kite",
    aliases: ["Змій"],
    manufacturer: "Alpha",
    components: [part({ part: "Antenna", model: "Kometa-M", evidence: QUOTE, sourceId: "p1" })],
  }),
  drone("hawk", { name: "Hawk", manufacturer: "Alpha", counterpartIds: ["kite"] }),
  drone("owl", { name: "Owl", manufacturer: "Beta", variantOfId: "hawk" }),
  drone("eagle", { name: "Eagle", variantOfId: "owl" }),
  drone("lone", { name: "Lone" }),
];
const contracts = (): Procurement[] => [
  deal("d1", { company: "Alpha", systemIds: ["kite"], notes: "Contract: Alpha sold Kite" }),
];

const drawnAt = (id: string) =>
  document.querySelector(`[data-node="${id}"]`)?.getAttribute("transform");
const edges = () =>
  [...document.querySelectorAll("[data-edge]")].map((e) => [
    e.getAttribute("data-edge"),
    e.getAttribute("data-basis"),
  ]);
const viewAt = () => screen.getByTestId("links-view").getAttribute("transform");
const panel = () => within(screen.getByRole("complementary", { name: "Chosen object" }));

/** The page with an address that behaves like the browser's: pushed steps can be gone back over. */
const history: LinksSearch[] = [];
let goBack: () => void;
let reload: () => void;
function Host({ start }: { start: LinksSearch }) {
  const [url, setUrl] = useState(start);
  const [, again] = useState(0);
  reload = () => again((n) => n + 1);
  goBack = () => setUrl(history.pop()!);
  return (
    <LinksPage
      url={url}
      setUrl={(next, { push = false } = {}) => {
        if (push) history.push(url);
        setUrl(next);
      }}
    />
  );
}
const open = async (start: LinksSearch) => {
  render(<Host start={start} />);
  await screen.findByRole("heading", { name: "Links" });
};

beforeEach(() => {
  history.length = 0;
  store.attached = true;
  store.drones = catalog();
  store.deals = contracts();
  store.posts.mockReset().mockResolvedValue([]);
});
afterEach(cleanup);

describe("the links page", () => {
  it("waits for the store before it says anything about it", async () => {
    store.attached = false;
    render(<Host start={{ focus: "system:kite" }} />);
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(screen.getByText("Loading links…")).toBeVisible();
  });

  it("starts from a search by any name, and from what is best connected", async () => {
    await open({});
    expect(screen.getByRole("button", { name: /Alpha/ })).toBeVisible();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "змій" } });
    fireEvent.click(within(screen.getByRole("list", { name: "Matches" })).getByRole("button"));
    expect(drawnAt("system:kite")).toBeTruthy();
    expect(history).toEqual([{}]);
  });

  it("puts the matches away when the reader turns to something else, not what was typed", async () => {
    await open({ focus: "system:kite" });
    const field = screen.getByRole("searchbox");
    const matches = () => screen.queryByRole("list", { name: "Matches" });
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "o" } });
    expect(matches()).toBeVisible();
    fireEvent.pointerDown(within(matches()!).getAllByRole("button")[0]!);
    expect(matches()).toBeVisible();
    fireEvent.pointerDown(document.querySelector("[data-node]")!);
    expect(matches()).toBeNull();
    expect(field).toHaveValue("o");
    fireEvent.change(field, { target: { value: "ow" } });
    expect(matches()).toBeVisible();
    act(() => screen.getByRole("button", { name: "Isolate" }).focus());
    expect(matches()).toBeNull();
    act(() => field.focus());
    expect(matches()).toBeVisible();
  });

  it("keeps the matches when a press inside them focuses what lies around the field", async () => {
    await open({ tab: "compare" });
    const field = screen.getAllByRole("searchbox").at(-1)!;
    const matches = () => screen.queryByRole("list", { name: "Matches" });
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "o" } });
    // What a browser does when the scrollbar is pressed.
    act(() => field.closest<HTMLElement>('[tabindex="-1"]')!.focus());
    expect(matches()).toBeVisible();
  });

  it("brings the matches back to a field that never lost the focus", async () => {
    await open({ focus: "system:kite" });
    const field = screen.getByRole("searchbox");
    const matches = () => screen.queryByRole("list", { name: "Matches" });
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "o" } });
    fireEvent.pointerDown(document.body);
    expect(matches()).toBeNull();
    fireEvent.pointerDown(field);
    expect(matches()).toBeVisible();
    fireEvent.pointerDown(document.body);
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(matches()).toBeVisible();
  });

  it("is searched with the keyboard alone, and says how many it found", async () => {
    await open({ focus: "system:kite" });
    const field = screen.getByRole("searchbox");
    const key = (name: string) => fireEvent.keyDown(document.activeElement!, { key: name });
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "l" } });
    const rows = within(screen.getByRole("list", { name: "Matches" })).getAllByRole("button");
    expect(rows.length).toBeGreaterThan(1);
    expect(screen.getByText(`${rows.length} matches`)).toHaveAttribute("role", "status");
    key("ArrowDown");
    expect(rows[0]).toHaveFocus();
    key("ArrowDown");
    expect(rows[1]).toHaveFocus();
    key("ArrowUp");
    key("ArrowUp");
    expect(field).toHaveFocus();
    for (const _ of rows) key("ArrowDown");
    key("ArrowDown");
    expect(rows.at(-1)).toHaveFocus();
    key("Escape");
    expect(field).toHaveFocus();
    expect(field).toHaveValue("");
    expect(screen.queryByRole("list", { name: "Matches" })).toBeNull();
  });

  it("says plainly that an address leads nowhere, and offers somewhere to start", async () => {
    await open({ focus: "system:gone" });
    expect(screen.getByText(/Nothing in the catalogue has this address/)).toBeVisible();
    expect(screen.getByRole("button", { name: /Alpha/ })).toBeVisible();
  });

  it("says so when an object has no link", async () => {
    await open({ focus: "system:lone" });
    expect(screen.getByText(/No link is recorded for/)).toHaveTextContent("Lone");
  });

  it("shows a node's links when it is clicked, and a line's quote when that is", async () => {
    await open({ focus: "system:kite" });
    fireEvent.click(document.querySelector('[data-node="org:alpha"]')!);
    expect(panel().getByRole("heading", { name: "Alpha" })).toBeVisible();
    const line = document.querySelector('[data-basis="quoted"][data-edge*="kometa"]')!;
    fireEvent.click(line);
    expect(panel().getByText(`“${QUOTE}”`)).toBeVisible();
    expect(panel().getByText("A quote names both")).toBeVisible();
    await waitFor(() => expect(store.posts).toHaveBeenCalledWith({ data: { ids: ["p1"] } }));
  });

  it("says in the past tense what a system is only reported to have had", async () => {
    store.deals = [];
    const quote = "Kite had, at one point, Starlink-based control";
    store.drones = [
      drone("kite", {
        name: "Kite",
        components: [part({ part: "Starlink", evidence: quote, sourceId: "p1" })],
      }),
      drone("tern", {
        name: "Tern",
        components: [
          part({ part: "Starlink", evidence: "Tern has a Starlink terminal", sourceId: "p2" }),
        ],
      }),
    ];
    await open({ focus: "system:kite" });
    fireEvent.click(panel().getByRole("button", { name: /^Connections/ }));
    expect(panel().getByRole("list", { name: "had the part" })).toBeVisible();
    fireEvent.click(panel().getByRole("button", { name: "Evidence" }));
    expect(panel().getByText(/^Earlier use\./)).toBeVisible();
    cleanup();
    await open({ focus: "system:tern" });
    expect(panel().getByRole("list", { name: "has the part" })).toBeVisible();
    fireEvent.click(panel().getByRole("button", { name: "Evidence" }));
    expect(panel().queryByText(/^Earlier use\./)).toBeNull();
  });

  it("opens the evidence on a link that has a quote, not on the first in the list", async () => {
    await open({ focus: "system:kite" });
    fireEvent.click(panel().getByRole("button", { name: "Evidence" }));
    expect(panel().getByText(`“${QUOTE}”`)).toBeVisible();
  });

  it("shows as many more as it says, also when some of them are opened already", async () => {
    store.drones = [
      drone("hub", { name: "Hub", manufacturer: "Gamma", counterpartIds: ["kite"] }),
      ...Array.from({ length: 45 }, (_, i) => drone(`s${i}`, { manufacturer: "Gamma" })),
      ...catalog(),
      drone("tern", { name: "Tern", components: [part({ part: "Antenna", model: "Kometa M12" })] }),
    ];
    await open({ focus: "system:hub", open: ["family:kometa"] });
    fireEvent.click(document.querySelector('[data-node="system:kite"]')!);
    const drawn = () => document.querySelectorAll("[data-node]").length;
    const before = drawn();
    const button = panel().getByRole("button", { name: /^Show \d+ more$/ });
    const said = Number(/\d+/.exec(button.textContent!)![0]);
    fireEvent.click(button);
    expect(drawn() - before).toBe(said);
    expect(said).toBeGreaterThan(4);
    expect(panel().getByRole("heading", { name: "Kite" })).toHaveFocus();
  });

  it("writes on a line which way its words are read", async () => {
    await open({ focus: "system:owl" });
    const said = [...document.querySelectorAll("svg text")].map((t) => t.textContent);
    expect(said.filter((t) => /variant/.test(t ?? ""))).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^(← is a variant of|is a variant of [→↑↓])$/),
      ]),
    );
  });

  it.each([
    ["is on its way", () => new Promise(() => {}), "Looking up the post…"],
    ["is gone", () => Promise.resolve([]), "The post is no longer stored."],
    ["cannot be read", () => Promise.reject(new Error("down")), /could not be looked up/],
    [
      "does not hold the quote",
      () => Promise.resolve([{ id: "p1", source: "X", url: "", text: "Something else entirely" }]),
      /this quote is not in it/,
    ],
  ])("keeps the line and the quote as they are when the post %s", async (_why, reply, says) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    store.posts.mockImplementation(reply);
    await open({ focus: "system:kite" });
    const before = edges();
    fireEvent.click(document.querySelector('[data-basis="quoted"][data-edge*="kometa"]')!);
    expect(await screen.findByText(says)).toBeVisible();
    expect(screen.getByText(`“${QUOTE}”`)).toBeVisible();
    expect(edges()).toEqual(before);
    log.mockRestore();
  });

  it("counts reprints of one text as one independent source", async () => {
    const ids = ["p1", "p2", "p3"];
    store.drones = [
      drone("kite", {
        name: "Kite",
        components: ids.map((sourceId) =>
          part({ part: "Antenna", model: "Kometa-M", evidence: QUOTE, sourceId }),
        ),
      }),
    ];
    store.posts.mockResolvedValue(
      ids.map((id) => ({ id, source: "One outlet", url: "", text: QUOTE, contentHash: "same" })),
    );
    await open({ focus: "system:kite" });
    fireEvent.click(document.querySelector('[data-edge*="kometa"]')!);
    expect(await screen.findByText("3 reports, 1 independent source")).toBeVisible();
  });

  it("moves nothing that is drawn when a node is opened or the store is read again", async () => {
    await open({ focus: "system:kite" });
    const ids = [...document.querySelectorAll("[data-node]")].map((n) =>
      n.getAttribute("data-node")!,
    );
    const places = () => ids.map(drawnAt);
    fireEvent.click(document.querySelector('[data-node="org:alpha"]')!);
    const [before, view] = [places(), viewAt()];

    store.drones = [...catalog(), drone("new", { name: "New", counterpartIds: ["kite"] })];
    act(() => reload());
    await waitFor(() => expect(drawnAt("system:new")).toBeTruthy());
    expect(places()).toEqual(before);
    expect(viewAt()).toBe(view);
    expect(panel().getByRole("heading", { name: "Alpha" })).toBeVisible();

    fireEvent.click(document.querySelector('[data-more="system:owl"]')!);
    expect(drawnAt("system:eagle")).toBeTruthy();
    expect(places()).toEqual(before);
    expect(viewAt()).toBe(view);
  });

  it("keeps what is chosen and where it stands when its entry is merged into another", async () => {
    await open({ focus: "system:kite" });
    fireEvent.click(document.querySelector('[data-node="system:hawk"]')!);
    const [stood, view] = [drawnAt("system:hawk"), viewAt()];
    store.drones = catalogueView([
      ...catalog().map((d) => (d.id === "hawk" ? { ...d, mergedInto: "falcon" } : d)),
      drone("falcon", { name: "Falcon", counterpartIds: ["kite"] }),
    ]);
    act(() => reload());
    await waitFor(() => expect(drawnAt("system:falcon")).toBe(stood));
    expect(viewAt()).toBe(view);
    expect(panel().getByRole("heading", { name: "Falcon" })).toBeVisible();
  });

  it("shows a family's parts beside it, and takes nothing away for them", async () => {
    const fitted = (id: string, model: string) =>
      drone(id, { name: id, components: [part({ part: "Antenna", model })] });
    store.deals = [];
    store.drones = [
      fitted("kite", "Kometa-M"),
      fitted("hawk", "Kometa-M"),
      fitted("tern", "Kometa M12"),
    ];
    await open({ focus: "system:kite" });
    const ids = () =>
      [...document.querySelectorAll("[data-node]")].map((n) => n.getAttribute("data-node"));
    const before = ids();
    expect(before).toEqual(["system:kite", "family:kometa", "system:hawk", "system:tern"]);
    fireEvent.click(document.querySelector('[data-node="family:kometa"]')!);
    fireEvent.click(screen.getByRole("button", { name: "Fit the drawing" }));
    const at = [before.map((id) => drawnAt(id!)), viewAt()];
    fireEvent.click(panel().getByRole("button", { name: "Show shared parts" }));
    expect(ids()).toEqual(expect.arrayContaining(before));
    expect(ids()).toHaveLength(5);
    expect([before.map((id) => drawnAt(id!)), viewAt()]).toEqual(at);
    fireEvent.click(panel().getByRole("button", { name: "Collapse" }));
    expect(ids()).toEqual(before);
  });

  it("offers no parts to show where no two systems share one, nor to collapse them", async () => {
    const fitted = (id: string, model: string) =>
      drone(id, { name: id, components: [part({ part: "Antenna", model })] });
    store.deals = [];
    store.drones = [fitted("kite", "Kometa-M"), fitted("hawk", "Kometa M12")];
    // An address from before may still have it opened.
    for (const opened of [{}, { open: ["family:kometa"] }]) {
      await open({ focus: "family:kometa", ...opened });
      expect(document.querySelectorAll("[data-node]")).toHaveLength(3);
      expect(panel().queryByRole("button", { name: /^Show|^Collapse/ })).toBeNull();
      expect(panel().getByRole("button", { name: /hawk.*Antenna \(Kometa M12\)/ })).toBeVisible();
      cleanup();
    }
  });

  it("can collapse a family whose shared parts found no room in a full drawing", async () => {
    const m8 = [part({ part: "Antenna", model: "Kometa M8" })];
    store.deals = [];
    store.drones = [
      drone("kite", { name: "Kite", manufacturer: "Alpha", components: m8 }),
      drone("hawk", { name: "Hawk", components: m8 }),
      drone("tern", { components: [part({ part: "Antenna", model: "Kometa M12" })] }),
      ...Array.from({ length: 90 }, (_, i) => drone(`s${i}`, { manufacturer: "Alpha" })),
    ];
    await open({ focus: "system:kite", open: ["org:alpha", "family:kometa"] });
    const line = () => document.querySelector('[data-edge="system:kite|carries|family:kometa"]');
    expect(document.querySelectorAll("[data-node]")).toHaveLength(80);
    expect(line()).toBeNull();
    fireEvent.click(document.querySelector('[data-node="family:kometa"]')!);
    fireEvent.click(panel().getByRole("button", { name: "Collapse" }));
    expect(line()).toBeTruthy();
  });

  it("keeps the keyboard's focus near when what was pressed goes away", async () => {
    await open({ focus: "system:kite" });
    fireEvent.click(
      within(panel().getByRole("list", { name: /Connections/ })).getAllByRole("button")[0]!,
    );
    expect(document.activeElement).toHaveTextContent("Kite");
    fireEvent.click(document.querySelector('[data-node="org:alpha"]')!);
    fireEvent.click(panel().getByRole("button", { name: "Centre here" }));
    expect(document.activeElement).toHaveAccessibleName("Links of Alpha");
  });

  it("gives every object its place back when a filter is taken off", async () => {
    await open({ focus: "system:kite" });
    const before = document.querySelectorAll("[data-node]").length;
    const at = [drawnAt("org:alpha"), drawnAt("system:hawk"), viewAt()];
    const chip = screen.getByRole("button", { name: "Organisations" });
    fireEvent.click(chip);
    expect(drawnAt("org:alpha")).toBeUndefined();
    expect(screen.getByText(/\d+ links? hidden/)).toHaveAttribute("role", "status");
    fireEvent.click(chip);
    expect([drawnAt("org:alpha"), drawnAt("system:hawk"), viewAt()]).toEqual(at);
    expect(document.querySelectorAll("[data-node]").length).toBe(before);
  });

  it("goes back to the object looked at before, not to the filter before", async () => {
    await open({ focus: "system:kite" });
    fireEvent.click(document.querySelector('[data-node="org:alpha"]')!);
    fireEvent.click(panel().getByRole("button", { name: "Centre here" }));
    expect(panel().getByRole("heading", { name: "Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Quoted only" }));
    expect(history).toHaveLength(1);
    act(() => goBack());
    expect(panel().getByRole("heading", { name: "Kite" })).toBeVisible();
  });

  it("is walked with the keyboard: arrows step between the objects and Enter opens one", async () => {
    await open({ focus: "system:kite" });
    const first = document.querySelector<SVGGElement>('[data-node="system:kite"]')!;
    expect(first.getAttribute("tabindex")).toBe("0");
    act(() => first.focus());
    fireEvent.keyDown(first, { key: "ArrowRight" });
    const next = document.activeElement!;
    expect(next.getAttribute("data-node")).not.toBe("system:kite");
    fireEvent.keyDown(next, { key: "Enter" });
    expect(next.getAttribute("aria-pressed")).toBe("true");
  });

  it("has the same links as a list, each once", async () => {
    await open({ focus: "system:kite" });
    const count = edges().length;
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    const list = screen.getByRole("list", { name: "Links" });
    const rows = within(list)
      .getAllByRole("button")
      .filter((b) => b.title);
    expect(rows).toHaveLength(count);
    expect(panel().getByText("Choose a link to read its reports.")).toBeVisible();
    fireEvent.click(rows.find((r) => /Kometa/.test(r.textContent!))!);
    expect(panel().getByText(`“${QUOTE}”`)).toBeVisible();
  });

  it("says that the filters hide every link, also as a list", async () => {
    await open({ focus: "system:owl", view: "list", quoted: true });
    expect(panel().getByText(/the filters hide them all/)).toBeVisible();
  });
});

describe("comparing two", () => {
  const between = () => within(screen.getByRole("region", { name: "What connects them" }));
  const pair = (): Drone[] => [
    drone("kite", {
      name: "Kite",
      manufacturer: "Alpha",
      components: [part({ part: "Antenna", model: "Kometa-M", evidence: QUOTE, sourceId: "p1" })],
    }),
    drone("tern", {
      name: "Tern",
      manufacturer: "Beta",
      components: [part({ part: "Antenna", model: "Kometa M12" })],
    }),
    drone("lone", { name: "Lone" }),
  ];

  it("starts from what was looked at, and each choice is a step to go back from", async () => {
    store.drones = pair();
    await open({ focus: "system:kite" });
    fireEvent.click(screen.getByRole("button", { name: "Compare", pressed: false }));
    expect(screen.getByRole("heading", { name: "Kite" })).toBeVisible();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "tern" } });
    fireEvent.click(within(screen.getByRole("list", { name: "Matches" })).getByRole("button"));
    expect(between().getByRole("button", { name: /Kometa/ })).toBeVisible();
    expect(history).toHaveLength(2);
    act(() => goBack());
    expect(screen.queryByRole("heading", { name: "Tern" })).toBeNull();
    act(() => goBack());
    expect(panel().getByRole("heading", { name: "Kite" })).toBeVisible();
  });

  it("shows a quote both sides rest on once", async () => {
    const both = "Kite and Hawk carry the Kometa-M antenna";
    const with1 = {
      components: [part({ part: "Antenna", model: "Kometa-M", evidence: both, sourceId: "p1" })],
    };
    store.drones = [
      drone("kite", { name: "Kite", ...with1 }),
      drone("hawk", { name: "Hawk", ...with1 }),
    ];
    await open({ tab: "compare", a: "system:kite", b: "system:hawk" });
    fireEvent.click(between().getByRole("button", { name: /Kometa/ }));
    expect(screen.getAllByText(`“${both}”`)).toHaveLength(1);
    expect(screen.getByText("Same quote as above.")).toBeVisible();
  });

  it("shows what each side rests on, and the way back to the list", async () => {
    store.drones = pair();
    await open({ tab: "compare", a: "system:kite", b: "system:tern" });
    expect(edges().map((e) => e[1])).toEqual(["grouped", "grouped"]);
    fireEvent.click(between().getByRole("button", { name: /Kometa/ }));
    expect(between().getAllByTestId("link-evidence")).toHaveLength(2);
    expect(between().getByText(`“${QUOTE}”`)).toBeVisible();
    fireEvent.click(between().getByRole("button", { name: "Back to the comparison" }));
    expect(between().getByText("Only recorded for Tern (1)")).toBeVisible();
    expect(screen.getByRole("region", { name: "What connects them" })).toHaveFocus();
  });

  it("goes back to the list when a filter takes away what was opened", async () => {
    store.drones = [...pair(), drone("hub", { name: "Hub", counterpartIds: ["kite", "tern"] })];
    await open({ tab: "compare", a: "system:kite", b: "system:tern" });
    fireEvent.click(between().getByRole("button", { name: /Kometa/ }));
    fireEvent.click(screen.getByRole("button", { name: "Parts" }));
    expect(between().queryByRole("heading", { name: "Kometa" })).toBeNull();
    expect(between().getByRole("button", { name: /Hub/ })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Quoted only" }));
    expect(screen.getByText(/within 6 steps with these filters/)).toBeVisible();
  });

  it("keeps a chosen pair, and else starts from what was last looked at", () => {
    const [a, b, focus] = ["system:a", "system:b", "system:c"];
    expect(withTab({ a, b, focus }, "compare")).toMatchObject({ a, b });
    expect(withTab({ a, focus }, "compare")).toMatchObject({ a: focus });
    expect(withTab({ b, focus }, "compare")).toMatchObject({ a: focus, b });
    expect(withTab({ b, focus: b }, "compare").a).toBeUndefined();
  });

  it("says so when nothing leads from one to the other, or both are one", async () => {
    store.drones = pair();
    await open({ tab: "compare", a: "system:kite", b: "system:lone" });
    expect(screen.getByText(/Nothing recorded connects Kite and Lone/)).toBeVisible();
    cleanup();
    await open({ tab: "compare", a: "system:kite", b: "system:kite" });
    expect(screen.getByText(/These are the same/)).toBeVisible();
    cleanup();
    await open({ tab: "compare", a: "system:gone" });
    expect(screen.getByText(/Nothing in the catalogue has this address/)).toBeVisible();
    cleanup();
    await open({ tab: "compare", a: "system:gone", b: "system:kite" });
    expect(screen.getByText(/Pick another object .* with Kite/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Quoted only" })).toBeNull();
  });

  it("compares a chosen object with the one in the middle", async () => {
    await open({ focus: "system:kite" });
    fireEvent.click(document.querySelector('[data-node="system:hawk"]')!);
    fireEvent.click(panel().getByRole("button", { name: "Compare with Kite" }));
    expect(between().getByText("Linked to each other")).toBeVisible();
    fireEvent.click(between().getByRole("button", { name: /Kite.*counterpart.*Hawk/ }));
    expect(between().getByTestId("link-evidence")).toBeVisible();
  });
});

describe("what is worth a look", () => {
  it("names each system and its maker, and compares the two that are chosen", async () => {
    const fitted = (id: string, name: string, manufacturer: string) =>
      drone(id, { name, manufacturer, components: [part({ part: "Engine", model: "R500" })] });
    store.drones = [fitted("kite", "Kite", "Alpha"), fitted("tern", "Tern", "Beta")];
    await open({ tab: "findings" });
    const systems = within(screen.getByRole("list", { name: "Systems with Engine (R500)" }));
    fireEvent.click(systems.getByRole("button", { name: "Kite Alpha" }));
    expect(systems.getByRole("button", { name: "Kite Alpha" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(systems.getByRole("button", { name: "Tern Beta" }));
    expect(history).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Kite" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Tern" })).toBeVisible();
    expect(screen.getByRole("group", { name: "Comparison" })).toHaveFocus();
  });

  it("marks a system that is only reported to have had the part", async () => {
    const fitted = (id: string, name: string, manufacturer: string, evidence: string) =>
      drone(id, {
        name,
        manufacturer,
        components: [part({ part: "Starlink", evidence, sourceId: id })],
      });
    store.drones = [
      fitted("kite", "Kite", "Alpha", "at one point, Starlink-based control"),
      fitted("tern", "Tern", "Beta", "Tern has a Starlink terminal"),
    ];
    await open({ tab: "findings" });
    expect(screen.getByRole("button", { name: /^Kite Alpha/ })).toHaveTextContent("Earlier use");
    expect(screen.getByRole("button", { name: /^Tern Beta/ })).not.toHaveTextContent("Earlier use");
    cleanup();
    await open({ tab: "compare", a: "system:kite", b: "system:tern" });
    expect(screen.getByText(/Earlier use on Kite$/)).toBeVisible();
    cleanup();
    store.drones = [
      drone("kite", {
        name: "Kite",
        components: [
          part({ part: "Starlink", evidence: "at one point, Starlink-based control" }),
          part({ part: "Antenna", model: "X100", evidence: "Kite has an X100" }),
        ],
      }),
    ];
    store.deals = [];
    const id = (key: string) =>
      `part:${componentKey(part(key === "s" ? { part: "Starlink" } : { part: "Antenna", model: "X100" }))}`;
    await open({ tab: "compare", a: id("s"), b: id("x") });
    expect(screen.getByText(/Earlier use of Starlink$/)).toBeVisible();
  });

  it("says so when there is nothing", async () => {
    await open({ tab: "findings" });
    expect(screen.getByText(/No uncommon part is recorded/)).toBeVisible();
  });
});

describe("the ways in", () => {
  const leadsTo = async (label: string) => {
    const link = screen.getByRole("link", { name: /Explore/ });
    const focus = new URL(link.getAttribute("href")!, "http://x").searchParams.get("focus")!;
    cleanup();
    await open({ focus });
    expect(panel().getByRole("heading", { name: label })).toBeVisible();
  };

  it("lead from a dossier to its system", async () => {
    render(<StrongestLinks droneId="kite" edges={[]} />);
    expect(screen.getByText("No related system found.")).toBeVisible();
    cleanup();
    render(<RelatedPanel droneId="kite" edges={[]} />);
    await leadsTo("Kite");
  });

  it("lead from a family's tree to the system it is of", async () => {
    render(<FamiliesPage />);
    await leadsTo("Hawk");
  });

  it("lead from a part in Supply chain to that part", async () => {
    render(
      <SupplyChainPage
        url={{ tab: "components", sel: componentKey({ part: "Antenna", model: "Kometa-M" }) }}
        setUrl={() => {}}
      />,
    );
    await leadsTo("Antenna (Kometa-M)");
  });

  it("lead from any record of a deal to the deal", async () => {
    const [d] = dealsOf(contracts());
    render(<DealReports d={d!} read={{ reportedAt: () => undefined } as never} />);
    await leadsTo("$10 million · Alpha");
  });
});
