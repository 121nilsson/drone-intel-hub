// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import type { MediaAsset } from "@/entities/media/types";
import { ImagesPage } from "@/features/images/images-page";
import { parseImagesSearch, type ImagesSearch } from "@/features/images/search";
import type { ImagePage, PeopleFilterReport } from "@/shared/contracts/image-library";
import { STORED_NAMES } from "./fixtures/stored-names";

const A = "a".repeat(64);
const B = "b".repeat(64);
const fns = vi.hoisted(() => ({
  fetchImagePage: vi.fn(),
  fetchPeopleFilter: vi.fn(),
  setImageMark: vi.fn(),
  setImageVerdict: vi.fn(),
  removeImage: vi.fn(),
  undoPeopleFilterVersion: vi.fn(),
  fetchLinkedPictures: vi.fn(),
  fetchMediaAssets: vi.fn(),
}));
vi.mock("@/shared/infra/media/media.functions", () => fns);
const drones = vi.hoisted(() => [
  { id: "d1", name: "Lancet", aliases: [], domain: "air", claims: [], specs: [] },
]);
vi.mock("@/shared/infra/use-services", () => {
  const services = { drones: { list: () => drones } };
  return {
    useSystemNames: () => STORED_NAMES,
    useAttached: () => true,
    useDrones: () => drones,
    useServices: () => services,
  };
});
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/systems/d1">{children}</a>,
}));

const asset = (id: string, more: Partial<MediaAsset> = {}): MediaAsset => ({
  id,
  mime: "image/png",
  bytes: 1,
  width: 80,
  height: 60,
  thumb: true,
  storedAt: "2026-12-20T00:00:00Z",
  firstDispatchId: "p",
  ...more,
});
const post = {
  id: "p",
  sourceName: "Outlet",
  url: "https://x/1",
  at: "2026-12-20T00:00:00Z",
  opening: "A post",
};
const counts = {
  all: 100,
  set_aside: 1,
  junk: 0,
  unsure: 1,
  missed: 0,
  wrong: 0,
  people: 0,
  unread: 2,
  marked: 0,
  linked: 0,
};
const pageOf = (...assets: MediaAsset[]) =>
  ({ images: assets.map((a) => ({ asset: a, post })), total: 100, counts }) as unknown as ImagePage;

const mount = (search: ImagesSearch = {}) => {
  const onSearch = vi.fn();
  render(<ImagesPage search={search} onSearch={onSearch} />);
  return onSearch;
};
beforeEach(() => {
  for (const f of Object.values(fns)) f.mockReset();
  fns.fetchImagePage.mockResolvedValue(
    pageOf(
      asset(A, { screen: { version: 1, score: 1, people: true, at: "", run: "people:x" } }),
      asset(B),
    ),
  );
});
afterEach(cleanup);
const tiles = async () =>
  (await screen.findAllByRole("listitem")).filter((l) => within(l).queryAllByRole("img").length);

describe("the Images page", () => {
  it("says what decides where a picture is shown, and takes a mark for every copy", async () => {
    fns.setImageMark.mockResolvedValue({
      ok: true,
      mark: { value: "system", at: "2026-12-26T00:00:00Z" },
      ids: [A, B],
    });
    mount();
    const [first, second] = await tiles();
    expect(first!.textContent).toContain("Set aside by the filter");
    fireEvent.click(within(first!).getByRole("button", { name: "System" }));
    await waitFor(() => expect(first!.textContent).toContain("Marked by you"));
    expect(second!.textContent).toContain("Marked by you");
    expect(fns.setImageMark).toHaveBeenCalledWith({ data: { id: A, value: "system" } });
  });

  it("marks a picture as not relevant, and the same press again takes it back", async () => {
    fns.setImageMark.mockResolvedValueOnce({
      ok: true,
      mark: { value: "irrelevant", at: "x" },
      ids: [A],
    });
    fns.setImageMark.mockResolvedValueOnce({ ok: true, mark: null, ids: [A] });
    mount();
    const [first] = await tiles();
    const button = within(first!).getByRole("button", { name: "Not relevant" });
    fireEvent.click(button);
    await waitFor(() => expect(first!.textContent).toContain("Hidden by you"));
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /^Read as people/ }).textContent).toContain("0");
    fireEvent.click(button);
    await waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("false"));
    expect(fns.setImageMark).toHaveBeenLastCalledWith({ data: { id: A, value: null } });
  });

  it("shows a refusal and changes nothing", async () => {
    fns.setImageMark.mockResolvedValue({ ok: false, reason: "the image was removed" });
    mount();
    const [first] = await tiles();
    fireEvent.click(within(first!).getByRole("button", { name: "People" }));
    expect((await screen.findByRole("alert")).textContent).toContain("the image was removed");
    expect(first!.textContent).toContain("Set aside by the filter");
  });

  it("links a picture to a system by its name", async () => {
    fns.setImageVerdict.mockResolvedValue({
      ok: true,
      verdicts: { d1: { verdict: "fits", at: "2026-12-26T00:00:00Z" } },
    });
    mount();
    const [first] = await tiles();
    fireEvent.click(within(first!).getByRole("button", { name: "Link to a system" }));
    fireEvent.change(within(first!).getByPlaceholderText("Name of the system…"), {
      target: { value: "lanc" },
    });
    fireEvent.click(within(first!).getByRole("button", { name: /Lancet/ }));
    await waitFor(() => expect(first!.textContent).toContain("Linked to Lancet"));
    expect(fns.setImageVerdict).toHaveBeenCalledWith({
      data: { id: A, droneId: "d1", verdict: "fits" },
    });
  });

  it("deletes only after a second press, and the picture leaves the page", async () => {
    fns.removeImage.mockResolvedValue({ ok: true, removed: [A], posts: 1 });
    mount();
    const [first] = await tiles();
    fireEvent.click(within(first!).getByRole("button", { name: "Delete the picture" }));
    expect(fns.removeImage).not.toHaveBeenCalled();
    const buttons = within(first!).getAllByRole("button");
    fireEvent.click(buttons.find((b) => /^(remove|delete)/i.test(b.textContent ?? ""))!);
    await waitFor(async () => expect(await tiles()).toHaveLength(1));
  });

  it("keeps the choice in the address and drops what it does not know", async () => {
    const onSearch = mount({ view: "set_aside", from: 96 });
    await tiles();
    expect(fns.fetchImagePage).toHaveBeenCalledWith({ data: { view: "set_aside", offset: 96 } });
    fireEvent.click(screen.getByRole("button", { name: /^Read as people/ }));
    expect(onSearch).toHaveBeenCalledWith({ view: "people" });
    expect(parseImagesSearch({ view: "nope", from: "-1", tab: "x" })).toEqual({});
    expect(parseImagesSearch({ view: "unread", from: "48", system: " d1 " })).toEqual({
      view: "unread",
      from: 48,
      system: "d1",
    });
  });

  it("goes on after the last picture still in the view, so none is passed over", async () => {
    const flagged = { version: 1, score: 1, people: true, at: "", run: "people:x" };
    fns.fetchImagePage.mockResolvedValue({
      ...pageOf(asset(A, { screen: flagged }), asset(B, { screen: flagged })),
      counts: { ...counts, set_aside: 60, marked: 0 },
    });
    fns.setImageMark.mockResolvedValue({ ok: true, mark: { value: "hide", at: "x" }, ids: [A] });
    const onSearch = mount({ view: "set_aside", from: 48 });
    const [first] = await tiles();
    fireEvent.click(within(first!).getByRole("button", { name: "People" }));
    await waitFor(() => expect(first!.textContent).toContain("Hidden by you"));
    expect(screen.getByRole("button", { name: /^Marked by you/ }).textContent).toContain("1");
    expect(screen.getByRole("button", { name: /^Set aside/ }).textContent).toContain("59");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    // Two were shown and one of them left the view.
    expect(onSearch).toHaveBeenCalledWith({ view: "set_aside", from: 49 });
  });

  it("shows what the filter misses, and a picture leaves once a mark says the filter was right", async () => {
    const read = { kind: "people" } as NonNullable<MediaAsset["reading"]>;
    const page = pageOf(asset(A, { reading: read }), asset(B, { reading: read }));
    page.images[0]!.filter = { people: false, control: true };
    page.images[1]!.filter = { people: false, control: false };
    fns.fetchImagePage.mockResolvedValue({ ...page, counts: { ...counts, missed: 2 } });
    fns.setImageMark.mockResolvedValue({ ok: true, mark: { value: "system", at: "x" }, ids: [A] });
    mount({ view: "missed" });
    const [first, second] = await tiles();
    expect(first!.textContent).toContain("Control picture");
    expect(second!.textContent).not.toContain("Control picture");
    const chip = screen.getByRole("button", { name: /^Missed by the filter/ });
    expect(chip.textContent).toContain("2");
    fireEvent.click(within(first!).getByRole("button", { name: "System" }));
    await waitFor(() => expect(chip.textContent).toContain("1"));
  });

  it("says that no version is in use rather than that nothing is wrong", async () => {
    fns.fetchImagePage.mockResolvedValue({ ...pageOf(), filterVersion: null });
    mount({ view: "wrong" });
    expect(await screen.findByText(/No version of the filter is in use/)).toBeTruthy();
  });

  it("counts a mark on a picture nobody had read against what the filter said of it", async () => {
    const passed = { version: 1, score: -1, people: false, at: "", run: "people:x" };
    fns.fetchImagePage.mockResolvedValue(pageOf(asset(A, { screen: passed }), asset(B)));
    fns.setImageMark.mockResolvedValue({ ok: true, mark: { value: "hide", at: "x" }, ids: [A] });
    mount();
    const [first] = await tiles();
    fireEvent.click(within(first!).getByRole("button", { name: "People" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Missed by the filter/ }).textContent).toContain(
        "1",
      ),
    );
  });

  it("passes no picture over when copies on another page changed too", async () => {
    fns.setImageMark.mockResolvedValue({
      ok: true,
      mark: { value: "hide", at: "x" },
      ids: [A, "f".repeat(64)],
    });
    fns.fetchImagePage.mockResolvedValue({ ...pageOf(asset(A), asset(B)), counts });
    const onSearch = mount({ from: 48 });
    const [first] = await tiles();
    fireEvent.click(within(first!).getByRole("button", { name: "People" }));
    await waitFor(() => expect(first!.textContent).toContain("Hidden by you"));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onSearch).toHaveBeenCalledWith({ from: 49 });
  });

  it("shows how the filter does, against what, and why nothing is set aside", async () => {
    const heldOut = {
      people: 112,
      caught: 89,
      others: 394,
      wrong: 1,
      hardware: 270,
      hardwareWrong: 1,
    };
    const version = {
      version: 1,
      createdAt: "2026-12-26T00:00:00Z",
      model: "m",
      learned: { people: 1, others: 1, byAnalyst: 0 },
      heldOut,
      state: "acting" as const,
      stateAt: "2026-12-26T00:00:00Z",
      reason: "first",
      replaces: null,
    };
    const report: PeopleFilterReport = {
      acting: true,
      current: version,
      field: {
        flagged: 3,
        wrong: 1,
        hardwareWrong: 0,
        passed: 10,
        missed: 2,
        bound: 0.7,
        standing: "too few to tell",
      },
      setAside: 41,
      broughtBack: 0,
      goesBackTo: null,
      versions: [version],
      runs: [],
      waiting: { open: 0, known: 5 },
      model: "m",
      cpuPercent: 25,
      newAnswers: { since: 4, needed: 50 },
    };
    fns.fetchPeopleFilter.mockResolvedValue(report);
    mount({ tab: "filter" });
    expect(await screen.findByText(/Too few to tell yet/)).toBeTruthy();
    expect(screen.getAllByText(/89 of 112/).length).toBeGreaterThan(0);
    expect(screen.getByText("The model has not run yet.")).toBeTruthy();
    cleanup();
    fns.fetchPeopleFilter.mockResolvedValue({
      ...report,
      acting: false,
      reason: "the people_filter switch is off",
    });
    mount({ tab: "filter" });
    expect(await screen.findByText(/Nothing is set aside: the people_filter switch/)).toBeTruthy();
  });
});
