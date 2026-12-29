// @vitest-environment jsdom
import { createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { RouterProvider } from "@tanstack/react-router";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LinksSearch } from "@/features/links/links-state";
import type { SetLinksUrl } from "@/features/links/links-page";

const page = vi.hoisted(() => ({ props: undefined as unknown }));
vi.mock("@/features/links/links-page", () => ({
  LinksPage: (props: unknown) => {
    page.props = props;
    return null;
  },
}));
const now = () => page.props as { url: LinksSearch; setUrl: SetLinksUrl };

afterEach(cleanup);

describe("the address of the links page", () => {
  it("makes another object a step to go back from, and a filter none", async () => {
    const { Route } = await import("@/routes/links");
    const root = createRootRoute();
    const links = Route.update({
      id: "/links",
      path: "/links",
      getParentRoute: () => root,
    } as never);
    const history = createMemoryHistory({ initialEntries: ["/links?focus=system:a"] });
    render(
      <RouterProvider
        router={createRouter({ routeTree: root.addChildren([links]), history }) as never}
      />,
    );
    await waitFor(() => expect(now()?.url).toEqual({ focus: "system:a" }));

    await act(async () => now().setUrl({ focus: "system:a", quoted: true }));
    await waitFor(() => expect(now().url.quoted).toBe(true));
    expect(history.length).toBe(1);

    await act(async () => now().setUrl({ focus: "system:b" }, { push: true }));
    await waitFor(() => expect(now().url.focus).toBe("system:b"));
    expect(history.length).toBe(2);
    await act(async () => history.back());
    await waitFor(() => expect(now().url).toEqual({ focus: "system:a", quoted: true }));
  });
});
