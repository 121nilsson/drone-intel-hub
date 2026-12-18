// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { DispatchMedia, MediaAsset } from "@/entities/media/types";
import { MediaThumbs } from "@/shared/ui/media/media-thumbs";

vi.mock("@/shared/infra/media/media.functions", () => ({
  fetchMediaAssets: vi.fn(),
  fetchMediaStatus: vi.fn(),
  removeImage: vi.fn(),
}));

afterEach(cleanup);

const A = "a".repeat(64);
const B = "b".repeat(64);
const stored = (asset: string, extra: Partial<DispatchMedia> = {}): DispatchMedia => ({
  url: "https://cdn4.telesco.pe/file/secret.jpg",
  kind: "photo",
  asset,
  ...extra,
});
const withReading = (kind: "render" | "wreckage", graphic: boolean): MediaAsset =>
  ({ id: "x", reading: { kind, graphic, text: "", regions: [] } }) as unknown as MediaAsset;

const imgs = () => [...document.querySelectorAll("img")];

describe("MediaThumbs", () => {
  it("only ever serves the app's own copy, never the source's address", () => {
    const { container } = render(
      <MediaThumbs
        media={[
          stored(A),
          stored(B, { kind: "video_thumb" }),
          { url: "https://telesco.pe/z.jpg", kind: "photo", error: "gone" },
        ]}
        blur
        sourceName="Channel"
        onOpen={() => {}}
      />,
    );
    expect(imgs()).toHaveLength(2);
    for (const i of imgs()) expect(i.getAttribute("src")).toMatch(/^\/media\//);
    expect(container.innerHTML).not.toContain("telesco.pe");
    expect(container.innerHTML).not.toMatch(/srcset|url\(/);
    expect(screen.getByText("video still")).toBeTruthy();
  });

  it("shows images that are not stored as text, with the common reason", () => {
    const { container } = render(
      <MediaThumbs
        media={[
          { url: "https://telesco.pe/1.jpg", kind: "photo", error: "gone" },
          { url: "https://telesco.pe/2.jpg", kind: "photo", error: "gone" },
        ]}
        blur
        onOpen={() => {}}
      />,
    );
    expect(imgs()).toHaveLength(0);
    expect(screen.getByText("2 images, not stored (link expired)")).toBeTruthy();
    expect(container.innerHTML).not.toContain("telesco.pe");
  });

  it("is blurred by default and can be revealed from the keyboard-reachable Show button", () => {
    render(<MediaThumbs media={[stored(A)]} blur sourceName="C" onOpen={() => {}} />);
    expect(imgs()[0]!.className).toContain("blur");
    fireEvent.click(screen.getByRole("button", { name: "Show image" }));
    expect(imgs()[0]!.className).not.toContain("blur");
  });

  it("keeps a graphic reading blurred with the global blur off, and does not blur a render", () => {
    render(
      <MediaThumbs
        media={[stored(A), stored(B)]}
        blur={false}
        assets={
          new Map([
            [A, withReading("wreckage", true)],
            [B, withReading("render", false)],
          ])
        }
        onOpen={() => {}}
      />,
    );
    const [first, second] = imgs();
    expect(first!.className).toContain("blur");
    expect(second!.className).not.toContain("blur");

    cleanup();
    render(
      <MediaThumbs
        media={[stored(B)]}
        blur
        assets={new Map([[B, withReading("render", false)]])}
        onOpen={() => {}}
      />,
    );
    expect(imgs()[0]!.className).not.toContain("blur");
  });

  it("says how many more there are and opens at that index", () => {
    const onOpen = vi.fn();
    render(
      <MediaThumbs
        media={[A, B, "c".repeat(64)].map((a) => stored(a))}
        max={2}
        blur
        onOpen={onOpen}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show 1 more images" }));
    expect(onOpen).toHaveBeenCalledWith(2);
  });
});
