// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SystemPicture } from "@/entities/media/system-picture";
import { useSystemPicture } from "@/shared/ui/media/use-system-picture";

const fetchMediaAssets = vi.hoisted(() => vi.fn());
vi.mock("@/shared/infra/media/media.functions", () => ({ fetchMediaAssets }));

const d = { id: "a" };
const choices = ["new", "old"].map((asset) => ({
  media: { url: "", kind: "photo", asset },
  sourceName: "Outlet",
  copies: [asset],
  filed: new Map(),
})) as SystemPicture[];

describe("the picture on a card", () => {
  beforeEach(() => {
    fetchMediaAssets.mockReset();
  });

  it("waits for the readings, so a face is never shown and then swapped out", async () => {
    let answer!: (v: unknown) => void;
    fetchMediaAssets.mockReturnValue(new Promise((r) => (answer = r)));
    const { result } = renderHook(() => useSystemPicture(d, choices));
    expect(result.current).toMatchObject({ picture: undefined, ready: false });
    answer([{ id: "new", reading: { kind: "people" } }]);
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.picture?.media.asset).toBe("old");
  });

  it("falls back to the newest when the readings cannot be fetched", async () => {
    fetchMediaAssets.mockRejectedValue(new Error("down"));
    const { result } = renderHook(() => useSystemPicture(d, choices));
    await waitFor(() => expect(result.current.picture?.media.asset).toBe("new"));
  });

  it("keeps the picture shown while a later one is being looked up", async () => {
    fetchMediaAssets.mockResolvedValueOnce([{ id: "old", reading: { kind: "other" } }]);
    const { result, rerender } = renderHook((c: SystemPicture[]) => useSystemPicture(d, c), {
      initialProps: choices.slice(1),
    });
    await waitFor(() => expect(result.current.picture?.media.asset).toBe("old"));
    let answer!: (v: unknown) => void;
    fetchMediaAssets.mockReturnValueOnce(new Promise((r) => (answer = r)));
    rerender(choices);
    expect(result.current.picture?.media.asset).toBe("old");
    answer([{ id: "new", reading: { kind: "system_photo" } }]);
    await waitFor(() => expect(result.current.picture?.media.asset).toBe("new"));
  });

  it("keeps the picture shown while another copy of it is being looked up", async () => {
    fetchMediaAssets.mockResolvedValueOnce([]);
    const only = choices.slice(0, 1);
    const { result, rerender } = renderHook((c: SystemPicture[]) => useSystemPicture(d, c), {
      initialProps: only,
    });
    await waitFor(() => expect(result.current.picture?.media.asset).toBe("new"));
    let answer!: (v: unknown) => void;
    fetchMediaAssets.mockReturnValueOnce(new Promise((r) => (answer = r)));
    rerender([{ ...only[0]!, copies: ["new", "repost"] }]);
    expect(result.current.picture?.media.asset).toBe("new");
    answer([{ id: "repost", reading: { kind: "other" } }]);
    await waitFor(() => expect(fetchMediaAssets).toHaveBeenCalledTimes(2));
    expect(result.current.picture?.media.asset).toBe("new");
  });

  it("looks up the crops a record names before it chooses", async () => {
    const filed = new Map([["crop", { media: choices[0]!.media, others: new Set<string>() }]]);
    fetchMediaAssets.mockImplementation(({ data }: { data: { ids: string[] } }) =>
      Promise.resolve(
        data.ids.includes("crop")
          ? [{ id: "crop", reading: { kind: "people" } }]
          : [{ id: "new", copies: ["crop"] }],
      ),
    );
    const cropped = [{ ...choices[0]!, filed }];
    const { result } = renderHook(() => useSystemPicture(d, cropped));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.picture).toBeUndefined();
    expect(fetchMediaAssets).toHaveBeenCalledTimes(2);
  });

  it("waits again when another system takes its place", async () => {
    fetchMediaAssets.mockResolvedValueOnce([]);
    const { result, rerender } = renderHook(
      (p: { id: string; c: SystemPicture[] }) => useSystemPicture(p, p.c),
      { initialProps: { id: "a", c: choices.slice(1) } },
    );
    await waitFor(() => expect(result.current.ready).toBe(true));
    fetchMediaAssets.mockReturnValueOnce(new Promise(() => undefined));
    rerender({ id: "b", c: choices.slice(0, 1) });
    expect(result.current).toMatchObject({ picture: undefined, ready: false });
  });

  it("asks for nothing until the card is near the screen", () => {
    const { result } = renderHook(() => useSystemPicture(d, choices, false));
    expect(fetchMediaAssets).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ picture: undefined, ready: false });
  });
});
