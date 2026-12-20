// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import type { MediaStatus } from "@/shared/contracts/media-report";
import { MediaPanel } from "@/features/autonomy/media-panel";

const fetchMediaStatus = vi.hoisted(() => vi.fn());
vi.mock("@/shared/infra/media/media.functions", () => ({
  fetchMediaStatus,
  fetchMediaAssets: vi.fn(),
  removeImage: vi.fn(),
}));
vi.mock("@/shared/infra/use-services", () => ({
  useDispatches: () => [
    {
      id: "1",
      media: [
        { url: "u", kind: "photo", asset: "a".repeat(64) },
        { url: "v", kind: "photo", error: "gone" },
      ],
    },
    { id: "2" },
  ],
}));

const reading: MediaStatus["reading"] = {
  enabled: true,
  readers: [{ provider: "openai", model: "gpt-vision" }],
  tokens: { used: { input: 1200, output: 80 }, ceiling: { input: 2_000_000, output: 200_000 } },
};

beforeEach(() => fetchMediaStatus.mockReset());
afterEach(cleanup);

describe("MediaPanel", () => {
  it("says exactly why nothing is stored", async () => {
    const s: MediaStatus = {
      store: { available: false, unavailable: "MEDIA_DIR is not set" },
      collecting: true,
      reading,
      stats: null,
      budgets: null,
      unavailable: "no database",
    };
    fetchMediaStatus.mockResolvedValue(s);
    render(<MediaPanel />);
    expect(await screen.findByText(/MEDIA_DIR is not set/)).toBeTruthy();
    expect(screen.getByText(/no database/)).toBeTruthy();
  });

  it("shows the budgets, the daily table and the posts' own counts", async () => {
    const s: MediaStatus = {
      store: { available: true, location: "/app/media" },
      collecting: true,
      reading,
      stats: {
        files: 12,
        bytes: 1_200_000_000,
        removed: 1,
        read: 5,
        unread: 7,
        byDay: [{ day: "2026-12-10", files: 4, bytes: 3_400_000 }],
      },
      budgets: {
        dailyBytes: 500_000_000,
        maxBytes: 20_000_000_000,
        storedToday: 3_400_000,
        storedTotal: 1_200_000_000,
      },
    };
    fetchMediaStatus.mockResolvedValue(s);
    render(<MediaPanel />);
    expect(await screen.findByText("1.2 GB of 20.0 GB")).toBeTruthy();
    expect(screen.getByText("3.4 MB of 500.0 MB")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Stored per day/ }));
    expect(screen.getByText("2026-12-10")).toBeTruthy();
    expect(screen.getByText("1 of 2")).toBeTruthy();
    expect(screen.getByText(/1 link expired/)).toBeTruthy();
  });

  it("names the switch when collection is off", async () => {
    fetchMediaStatus.mockResolvedValue({
      store: { available: true, location: "/app/media" },
      collecting: false,
      reading,
      stats: null,
      budgets: null,
    });
    render(<MediaPanel />);
    expect(await screen.findByText(/media_collection switch is off/)).toBeTruthy();
  });

  it("says which models read pictures and what they cost today", async () => {
    fetchMediaStatus.mockResolvedValue({
      store: { available: true, location: "/app/media" },
      collecting: true,
      reading,
      stats: null,
      budgets: null,
    });
    render(<MediaPanel />);
    expect(await screen.findByText(/openai \(gpt-vision\)/)).toBeTruthy();
    expect(screen.getByText(/1,200 of 2,000,000 input tokens/)).toBeTruthy();
  });

  it("says why nothing is read when no vision model is set", async () => {
    fetchMediaStatus.mockResolvedValue({
      store: { available: true, location: "/app/media" },
      collecting: true,
      reading: {
        ...reading,
        readers: [],
        reason: "no vision model is set: set <PROVIDER>_VISION_MODEL",
      },
      stats: null,
      budgets: null,
    });
    render(<MediaPanel />);
    expect(
      await screen.findByText(/No pictures are being read: no vision model is set/),
    ).toBeTruthy();
  });
});
