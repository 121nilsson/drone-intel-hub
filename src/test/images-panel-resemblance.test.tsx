import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { Drone } from "@/entities/drone/types";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { MediaAsset } from "@/entities/media/types";
import { ImagesPanel } from "@/features/dossier/images-panel";

const A = "a".repeat(64);
const B = "b".repeat(64);
const fetchMediaAssets = vi.hoisted(() => vi.fn());
const fetchResemblances = vi.hoisted(() => vi.fn());
vi.mock("@/shared/infra/media/media.functions", () => ({
  fetchMediaAssets,
  fetchResemblances,
  fetchMediaStatus: vi.fn(),
  removeImage: vi.fn(),
}));
const post = {
  id: "p1",
  sourceName: "Channel",
  url: "https://example.org/p1",
  createdAt: "2026-12-02T10:00:00Z",
  droneIds: ["d1"],
  media: [{ url: "u", kind: "photo", asset: A, width: 800, height: 600, phash: "0".repeat(16) }],
} as unknown as RawDispatch;
vi.mock("@/shared/infra/use-services", () => ({
  useDispatches: () => [post],
  useServices: () => ({ drones: { list: () => [] } }),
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
  fetchMediaAssets.mockReset().mockResolvedValue([]);
  fetchResemblances.mockReset().mockResolvedValue([]);
});
afterEach(cleanup);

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
