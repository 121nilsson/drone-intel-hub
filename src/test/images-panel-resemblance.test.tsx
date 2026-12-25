// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Drone } from "@/entities/drone/types";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { MediaAsset } from "@/entities/media/types";
import { ImagesPanel } from "@/features/dossier/images-panel";
import { DossierImages } from "@/features/dossier/removed-images";
import { removeImage } from "@/shared/infra/media/media.functions";

const A = "a".repeat(64);
const B = "b".repeat(64);
const fetchMediaAssets = vi.hoisted(() => vi.fn());
const fetchResemblances = vi.hoisted(() => vi.fn());
const setImageVerdict = vi.hoisted(() => vi.fn());
const fetchPicturePosts = vi.hoisted(() => vi.fn());
vi.mock("@/shared/infra/media/media.functions", () => ({
  fetchMediaAssets,
  fetchResemblances,
  fetchPicturePosts,
  fetchMediaStatus: vi.fn(),
  removeImage: vi.fn(),
  setImageVerdict,
}));
const post = {
  id: "p1",
  sourceName: "Channel",
  url: "https://example.org/p1",
  createdAt: "2026-12-02T10:00:00Z",
  droneIds: ["d1"],
  media: [{ url: "u", kind: "photo", asset: A, width: 800, height: 600, phash: "0".repeat(16) }],
} as unknown as RawDispatch;
const more = vi.hoisted(() => ({ posts: [] as unknown[] }));
vi.mock("@/shared/infra/use-services", () => ({
  useDispatches: () => [post, ...more.posts],
  useServices: () => ({ drones: { list: () => [{ id: "d2" }, { id: "d3" }] } }),
}));

const reading = (droneId: string, extra = {}) => ({
  at: "2026-12-10T10:00:00Z",
  model: "m",
  promptVersion: "p",
  kind: "system_photo",
  graphic: false,
  text: "",
  regions: [],
  resembles: { droneId, name: "Shahed-136", why: "swept delta wing, pusher propeller", ...extra },
});
const asset = (id: string, r: object): MediaAsset =>
  ({
    id,
    mime: "image/png",
    bytes: 1,
    width: 800,
    height: 600,
    thumb: true,
    storedAt: "2026-12-03T10:00:00Z",
    firstDispatchId: "p9",
    reading: r,
  }) as MediaAsset;

const drone = { id: "d1", name: "Shahed-136" } as Drone;

beforeEach(() => {
  more.posts = [];
  fetchMediaAssets.mockReset().mockResolvedValue([]);
  fetchResemblances.mockReset().mockResolvedValue([]);
  fetchPicturePosts.mockReset().mockResolvedValue([]);
});
afterEach(cleanup);

describe("ImagesPanel", () => {
  it("keeps a removed image out of a newly opened dossier panel", async () => {
    vi.mocked(removeImage).mockResolvedValueOnce({ ok: true, removed: [A], posts: 1 });
    const panel = (key: string) => (
      <DossierImages>
        <ImagesPanel key={key} drone={drone} />
      </DossierImages>
    );
    const { rerender } = render(panel("first"));
    fireEvent.click(screen.getByRole("button", { name: "Open Image from Channel" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove image" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete for good" }));
    await screen.findByText(/No stored image/);
    rerender(panel("second"));
    expect(screen.queryByRole("button", { name: /^Open Image from/ })).toBeNull();
    expect(await screen.findByText(/No stored image/)).toBeInTheDocument();
  });

  it("opens the picture a tile shows when it is clicked", () => {
    // The tile once asked for the place of an object the list did not hold, and the page crashed.
    more.posts = [
      {
        ...post,
        id: "p2",
        sourceName: "Other",
        createdAt: "2026-12-01T10:00:00Z",
        media: [{ ...post.media![0]!, asset: "c".repeat(64) }],
      },
    ];
    render(<ImagesPanel drone={drone} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Image from Other" }));
    expect(screen.getByText("Image 2 of 2")).toBeTruthy();
    expect(screen.getByText("Other", { selector: "dd" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove image" })).toBeTruthy();
  });
});

describe("ImagesPanel resemblance", () => {
  it("lists a picture no post carries under an unconfirmed heading, with the reader's reason", async () => {
    fetchResemblances.mockResolvedValue([
      asset(B, reading("d1", { reviewed: { at: "t", provider: "p", model: "m", agrees: true } })),
    ]);
    render(<ImagesPanel drone={drone} />);
    expect(
      await screen.findByText("A model says these resemble this system · unconfirmed"),
    ).toBeTruthy();
    expect(screen.getByText("swept delta wing, pusher propeller")).toBeTruthy();
    expect(screen.getByText("Second reader agrees")).toBeTruthy();
    expect(fetchResemblances).toHaveBeenCalledWith({ data: { droneIds: ["d1"] } });
    // Only the app's own copy is ever a picture.
    for (const img of document.querySelectorAll("img"))
      expect(img.getAttribute("src")).toMatch(/^\/media\//);
  });

  it("does not repeat a picture the panel already shows: it gets the note inline", async () => {
    const a = asset(A, reading("d1"));
    fetchMediaAssets.mockResolvedValue([a]);
    fetchResemblances.mockResolvedValue([a]);
    render(<ImagesPanel drone={drone} />);
    expect(
      await screen.findByText("A model says this resembles this system · unconfirmed"),
    ).toBeTruthy();
    await waitFor(() => expect(fetchResemblances).toHaveBeenCalled());
    expect(screen.queryByText("A model says these resemble this system · unconfirmed")).toBeNull();
    expect(document.querySelectorAll("li img")).toHaveLength(1);
  });

  it("shows no third section when nothing resembles this system", async () => {
    render(<ImagesPanel drone={drone} />);
    await waitFor(() => expect(fetchResemblances).toHaveBeenCalled());
    expect(screen.queryByText(/these resemble this system/)).toBeNull();
  });

  it("does not list a struck resemblance", async () => {
    fetchResemblances.mockResolvedValue([
      asset(B, reading("d1", { withdrawn: { at: "t", by: "second reader", reason: "r" } })),
    ]);
    render(<ImagesPanel drone={drone} />);
    await waitFor(() => expect(fetchResemblances).toHaveBeenCalled());
    expect(screen.queryByText(/these resemble this system/)).toBeNull();
  });
});

describe("ImagesPanel: posts that only mention the system, and crops of one photo", () => {
  const C = "c".repeat(64);
  const mention = {
    ...post,
    id: "p3",
    sourceName: "Roundup",
    text: "Weekly news\n\nAmong others a Shahed-136 was seen.",
    droneIds: ["d1", "d2", "d3"],
    media: [{ ...post.media![0]!, asset: C }],
  };

  it("lists them in a closed row of their own, and the viewer does not walk into it", async () => {
    more.posts = [mention];
    render(<ImagesPanel drone={drone} />);
    const row = await screen.findByRole("button", { name: /From posts that mention this system/ });
    expect(screen.queryByRole("button", { name: "Open Image from Roundup" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open Image from Channel" }));
    expect(screen.getByText("Image 1 of 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(row);
    expect(screen.getByRole("button", { name: "Open Image from Roundup" })).toBeTruthy();
  });

  it("shows two crops as one tile with its versions", async () => {
    more.posts = [{ ...mention, text: "Shahed-136 over the city" }];
    fetchMediaAssets.mockResolvedValue([
      { ...asset(A, reading("d1")), copies: [C] },
      { ...asset(C, reading("d1")), copies: [A] },
    ]);
    render(<ImagesPanel drone={drone} />);
    expect(await screen.findByText("2 outlets · 2 versions")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Open Image from/ })).toHaveLength(1);
  });

  it("taking a thumb back clears it on every copy of the photo", async () => {
    more.posts = [{ ...mention, text: "Shahed-136 over the city" }];
    const thumb = (verdict: string, at: string) => ({ verdicts: { d1: { verdict, at } } });
    fetchMediaAssets.mockResolvedValue([
      { ...asset(A, reading("d1")), copies: [C], ...thumb("not_this", "2026-12-01") },
      { ...asset(C, reading("d1")), copies: [A], ...thumb("fits", "2026-12-02") },
    ]);
    setImageVerdict.mockResolvedValue({ ok: true, verdicts: {} });
    render(<ImagesPanel drone={drone} />);
    fireEvent.click(await screen.findByRole("button", { name: /press again to take it back/ }));
    await waitFor(() => expect(setImageVerdict).toHaveBeenCalledTimes(2));
    expect(setImageVerdict.mock.calls.map(([c]) => [c.data.id, c.data.verdict]).sort()).toEqual([
      [A, null],
      [C, null],
    ]);
  });
});

describe("ImagesPanel: posts older than the ones the browser holds", () => {
  const older = {
    ...post,
    id: "p-old",
    sourceName: "Archive",
    createdAt: "2026-11-01T10:00:00Z",
    media: [{ ...post.media![0]!, asset: B, phash: "f0".repeat(8) }],
  };

  it("shows their pictures, and never a post twice or against the browser's fresher copy", async () => {
    // The archive's copy of p1 still lists a picture the browser's copy no longer has.
    const stale = {
      ...post,
      sourceName: "Stale",
      media: [{ ...older.media[0]!, asset: "d".repeat(64) }],
    };
    fetchPicturePosts.mockResolvedValue([stale, older]);
    render(<ImagesPanel drone={drone} />);
    expect(await screen.findByRole("button", { name: "Open Image from Archive" })).toBeTruthy();
    expect(fetchPicturePosts).toHaveBeenCalledWith({ data: { droneIds: ["d1"] } });
    expect(screen.queryByRole("button", { name: "Open Image from Stale" })).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Open Image from/ })).toHaveLength(2);
  });

  it("says so when they cannot be loaded, and keeps the newer pictures", async () => {
    fetchPicturePosts.mockRejectedValue(new Error("down"));
    render(<ImagesPanel drone={drone} />);
    expect(await screen.findByText(/earlier posts could not be loaded/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Image from Channel" })).toBeTruthy();
  });

  it("does not claim there is no image before the archive has answered", async () => {
    let answer: (v: unknown[]) => void = () => {};
    fetchPicturePosts.mockReturnValue(new Promise((done) => (answer = done)));
    render(<ImagesPanel drone={{ id: "d9", name: "Other" } as Drone} />);
    expect(screen.queryByText(/No stored image/)).toBeNull();
    answer([]);
    expect(await screen.findByText(/No stored image/)).toBeTruthy();
  });
});
