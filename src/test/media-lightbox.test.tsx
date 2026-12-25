// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PhotoGroup } from "@/entities/media/gallery";
import type { MediaAsset } from "@/entities/media/types";
import { MediaLightbox, type LightboxItem } from "@/shared/ui/media/media-lightbox";

const removeImage = vi.hoisted(() => vi.fn());
vi.mock("@/shared/infra/media/media.functions", () => ({
  fetchMediaAssets: vi.fn(),
  fetchMediaStatus: vi.fn(),
  removeImage,
}));

const A = "a".repeat(64);
const item: LightboxItem = {
  media: { url: "https://telesco.pe/a.jpg", kind: "photo", asset: A, width: 800, height: 600 },
  dispatchId: "p1",
  sourceName: "Channel",
  at: "2026-12-02T10:00:00Z",
  postUrl: "https://example.org/post/1",
};
const earlier = { dispatchId: "p0", sourceName: "Earlier", at: "2026-12-01T08:00:00Z", url: "u" };
const group: PhotoGroup = {
  key: A,
  asset: A,
  shownIn: earlier,
  firstSeen: earlier,
  posts: [],
  outlets: 3,
  assets: ["a".repeat(64)],
};
const asset = (withdrawn: boolean): MediaAsset =>
  ({
    id: A,
    reading: {
      kind: "system_photo",
      graphic: false,
      text: "ABC-12",
      regions: [],
      resembles: {
        droneId: "d1",
        name: "Shahed-136",
        why: "shape",
        ...(withdrawn ? { withdrawn: { at: "t", by: "m", reason: "wing differs" } } : {}),
      },
    },
  }) as unknown as MediaAsset;

beforeEach(() => removeImage.mockReset());
afterEach(cleanup);

describe("MediaLightbox", () => {
  it("asks for confirmation before removing, then calls removeImage and hides the image", async () => {
    removeImage.mockResolvedValue({ ok: true, removed: [A], posts: 1 });
    const onClose = vi.fn();
    const onRemoved = vi.fn();
    render(
      <MediaLightbox
        items={[item]}
        index={0}
        onClose={onClose}
        blur={false}
        onRemoved={onRemoved}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove image" }));
    expect(removeImage).not.toHaveBeenCalled();
    expect(screen.getByText(/never stored again/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete for good" }));
    await waitFor(() => expect(removeImage).toHaveBeenCalledWith({ data: { id: A } }));
    await waitFor(() => expect(onRemoved).toHaveBeenCalledWith(A));
    expect(onClose).toHaveBeenCalled();
  });

  it("hides every stored size of the picture the removal took, and closes when none is left", async () => {
    const B = "b".repeat(64);
    removeImage.mockResolvedValue({ ok: true, removed: [A, B], posts: 3 });
    const onClose = vi.fn();
    const onRemoved = vi.fn();
    const other = { ...item, media: { ...item.media, asset: B } };
    render(
      <MediaLightbox
        items={[item, other]}
        index={0}
        onClose={onClose}
        blur={false}
        onRemoved={onRemoved}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove image" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete for good" }));
    await waitFor(() => expect(onRemoved).toHaveBeenCalledWith(B));
    expect(onRemoved).toHaveBeenCalledWith(A);
    expect(onClose).toHaveBeenCalled();
  });

  it("opens the first picture when the caller's index is outside the list", () => {
    render(<MediaLightbox items={[item]} index={-1} onClose={() => {}} blur={false} />);
    expect(screen.getByText("Image 1 of 1")).toBeTruthy();
  });

  it("does not remove when cancelled", () => {
    render(<MediaLightbox items={[item]} index={0} onClose={() => {}} blur={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove image" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(removeImage).not.toHaveBeenCalled();
  });

  it("says first seen here, not first published, and counts outlets", () => {
    render(
      <MediaLightbox items={[item]} index={0} onClose={() => {}} groups={[group]} blur={false} />,
    );
    expect(screen.getByText("First seen here 2026-12-01 · Earlier")).toBeTruthy();
    expect(screen.getByText("Carried by 3 outlets")).toBeTruthy();
  });

  it("lists the other posts that carried the photo, and its versions", () => {
    const later = {
      dispatchId: "p1",
      sourceName: "Defence Blog (RSS)",
      at: "2026-12-16T09:34:54Z",
      url: "https://defence-blog.com/?p=105263",
    };
    const shared = {
      ...group,
      posts: [earlier, later],
      outlets: 2,
      assets: ["a".repeat(64), "b".repeat(64)],
    };
    render(
      <MediaLightbox items={[item]} index={0} onClose={() => {}} groups={[shared]} blur={false} />,
    );
    expect(screen.getByText("Carried by 2 outlets · 2 versions")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /^Open version/ })).toHaveLength(1);
    expect(screen.getByText("Also published by")).toBeTruthy();
    const link = screen.getByText("2026-12-16 · Defence Blog (RSS)").closest("a");
    expect(link?.getAttribute("href")).toBe(later.url);
    expect(screen.queryByText("2026-12-01 · Earlier")).toBeNull();
  });

  it("shows the app's own copy and the original post only as a link", () => {
    render(<MediaLightbox items={[item]} index={0} onClose={() => {}} blur={false} />);
    const img = document.querySelector("img")!;
    expect(img.getAttribute("src")).toBe(`/media/${A}`);
    expect(document.body.innerHTML).not.toContain("telesco.pe");
    expect(screen.getByText("Open original post").closest("a")!.getAttribute("href")).toBe(
      "https://example.org/post/1",
    );
  });

  it("shows a resemblance as unconfirmed and strikes it when withdrawn", () => {
    const { rerender } = render(
      <MediaLightbox
        items={[item]}
        index={0}
        onClose={() => {}}
        blur={false}
        assets={new Map([[A, asset(false)]])}
      />,
    );
    const live = screen.getByText(/resembles Shahed-136 · unconfirmed/);
    expect(live.className).not.toContain("line-through");
    expect(screen.getByText("Text a model read in this image")).toBeTruthy();
    rerender(
      <MediaLightbox
        items={[item]}
        index={0}
        onClose={() => {}}
        blur={false}
        assets={new Map([[A, asset(true)]])}
      />,
    );
    expect(screen.getByText(/resembles Shahed-136 · unconfirmed/).className).toContain(
      "line-through",
    );
    expect(screen.getByText(/wing differs/)).toBeTruthy();
  });

  it("says a second reader did not agree when the resemblance is withdrawn, and keeps the note", () => {
    render(
      <MediaLightbox
        items={[item]}
        index={0}
        onClose={() => {}}
        blur={false}
        assets={new Map([[A, asset(true)]])}
      />,
    );
    expect(screen.getByText(/A second reader did not agree: wing differs/)).toBeTruthy();
    expect(screen.queryByText(/Second reader agrees/)).toBeNull();
  });

  it("says when a second reader agrees", () => {
    const a = asset(false);
    a.reading!.resembles!.reviewed = { at: "t", provider: "mistral", model: "m", agrees: true };
    render(
      <MediaLightbox
        items={[item]}
        index={0}
        onClose={() => {}}
        blur={false}
        assets={new Map([[A, a]])}
      />,
    );
    expect(screen.getByText("Second reader agrees")).toBeTruthy();
  });

  it("names the kind of picture in plain words and keeps the read text in a collapsed block", () => {
    render(
      <MediaLightbox
        items={[item]}
        index={0}
        onClose={() => {}}
        blur={false}
        assets={new Map([[A, asset(false)]])}
      />,
    );
    expect(screen.getByText(/photograph of a system/)).toBeTruthy();
    const toggle = screen.getByRole("button", { name: "Text a model read in this image" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("ABC-12")).toBeNull();
  });

  it("renders the text a model read as text, never as markup", () => {
    const hostile = "<img src=x onerror=alert(1)>";
    const a = asset(false);
    a.reading!.text = hostile;
    render(
      <MediaLightbox
        items={[item]}
        index={0}
        onClose={() => {}}
        blur={false}
        assets={new Map([[A, a]])}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Text a model read in this image" }));
    expect(screen.getByText(hostile)).toBeTruthy();
    expect(document.querySelector("img[onerror]")).toBeNull();
    expect(document.querySelectorAll("img")).toHaveLength(1);
  });

  it("says instruction-like text was not passed on", () => {
    const a = asset(false);
    a.reading!.injectionPatterns = ["ignore previous"];
    render(
      <MediaLightbox
        items={[item]}
        index={0}
        onClose={() => {}}
        blur={false}
        assets={new Map([[A, a]])}
      />,
    );
    expect(
      screen.getByText(
        "This text looks like an instruction to a model and was not passed on to the analysis.",
      ),
    ).toBeTruthy();
  });

  it("shows no note about text when the reading has none, and no link when the post is unknown", () => {
    const a = asset(false);
    a.reading!.text = "";
    render(
      <MediaLightbox
        items={[{ ...item, postUrl: undefined }]}
        index={0}
        onClose={() => {}}
        blur={false}
        assets={new Map([[A, a]])}
      />,
    );
    expect(screen.queryByText("Text a model read in this image")).toBeNull();
    expect(screen.queryByText("Open original post")).toBeNull();
  });
});
