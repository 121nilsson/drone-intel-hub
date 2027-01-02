// @vitest-environment jsdom
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SearchInput } from "@/shared/ui/fields";

type PageProps = { url: Record<string, string>; setUrl: (next: Record<string, string>) => void };
vi.mock("@/features/catalog/catalog-page", () => ({
  CatalogPage: ({ url, setUrl }: PageProps) => (
    <SearchInput label="Search" value={url["q"] ?? ""} onChange={(q) => setUrl({ q })} />
  ),
}));

afterEach(cleanup);

/** The Catalog's own route, so the text goes through the real address. */
async function openCatalog(q: string) {
  const { Route } = await import("@/routes/catalog");
  const root = createRootRoute();
  const route = Route.update({
    id: "/catalog",
    path: "/catalog",
    getParentRoute: () => root,
  } as never);
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: [`/catalog?q=${q}`] }),
  });
  render(<RouterProvider router={router as never} />);
  const box = await screen.findByRole<HTMLInputElement>("searchbox");
  return { box, router, q: () => (router.state.location.search as { q?: string }).q };
}

/** One key as a browser does it: the text and the caret change before React hears of it. */
function press(box: HTMLInputElement, letter: string) {
  const at = box.selectionStart!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  set.call(box, box.value.slice(0, at) + letter + box.value.slice(at));
  box.setSelectionRange(at + 1, at + 1);
  box.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("a search field whose text is the page's address", () => {
  it("keeps the caret where the letters are typed", async () => {
    const { box, q } = await openCatalog("shahed-136");
    box.focus();
    box.setSelectionRange(2, 2);
    await act(async () => press(box, "X"));
    await waitFor(() => expect(q()).toBe("shXahed-136"));
    await act(async () => press(box, "Y"));
    await waitFor(() => expect(q()).toBe("shXYahed-136"));
    expect(box.value).toBe("shXYahed-136");
    expect(box.selectionStart).toBe(4);
  });

  it("follows an address changed from elsewhere, and its clear button", async () => {
    const { box, router, q } = await openCatalog("shahed");
    await act(async () => press(box, "s"));
    await waitFor(() => expect(q()).toMatch(/s/));
    await act(() => router.navigate({ to: "/catalog", search: { q: "orlan" } } as never));
    await waitFor(() => expect(box.value).toBe("orlan"));
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    await waitFor(() => expect(q() ?? "").toBe(""));
    expect(box.value).toBe("");
  });

  it("shows the value again once left, when the page did not take what was typed", () => {
    render(<SearchInput label="Search" value="kept" onChange={() => {}} />);
    const box = screen.getByRole<HTMLInputElement>("searchbox");
    fireEvent.change(box, { target: { value: "refused" } });
    fireEvent.blur(box);
    expect(box.value).toBe("kept");
  });
});
