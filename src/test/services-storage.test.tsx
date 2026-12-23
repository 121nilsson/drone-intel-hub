// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ServicesProvider } from "@/shared/infra/services";
import { useServices } from "@/shared/infra/use-services";

const { getStoreStatus, storeLoadPage, storeSeed } = vi.hoisted(() => ({
  getStoreStatus: vi.fn(),
  storeLoadPage: vi.fn(),
  storeSeed: vi.fn(),
}));

// The provider imports RemoteStore at module scope, so every server-function export it knows
// must exist even when this test never selects the server backend.
vi.mock("@/shared/infra/storage/store.functions", () => ({
  getStoreStatus,
  storeLoadPage,
  storeSeed,
  storePut: vi.fn(),
  storeRemove: vi.fn(),
  storeClaim: vi.fn(),
  storeRelease: vi.fn(),
}));

const attemptReports = new Set<unknown>();

function Probe() {
  const svc = useServices();
  attemptReports.add(svc.attemptReport);
  return (
    <div>
      <span data-testid="state">{svc.attached ? "attached" : "blocked"}</span>
      <span data-testid="error">{svc.storageError ?? ""}</span>
      <span data-testid="warning">{svc.storageWarning ?? ""}</span>
      <span data-testid="briefs">{svc.briefWriter}</span>
      <button onClick={() => void svc.continueInBrowser()}>Use browser</button>
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
  attemptReports.clear();
  getStoreStatus.mockReset();
  storeLoadPage.mockReset();
  storeSeed.mockReset();
});

/**
 * The status call decides whether the catalog lives on the server. When it fails, the old
 * provider silently attached localStorage - giving the analyst a second, unsynced catalog while
 * the server's copy was still there. These tests pin the fail-loud behaviour and the explicit
 * escape hatch.
 */
describe("storage selection", () => {
  it("does not open browser storage when the server status is unreachable", async () => {
    getStoreStatus.mockRejectedValue(new Error("server offline"));
    render(
      <ServicesProvider>
        <Probe />
      </ServicesProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("state").textContent).toBe("blocked"));
    expect(screen.getByTestId("error").textContent).toMatch(/could not be reached/);
    expect(localStorage.getItem("dti.drones.v1")).toBeNull();
  });

  it("opens browser storage only after the analyst explicitly asks for it", async () => {
    getStoreStatus.mockRejectedValue(new Error("server offline"));
    render(
      <ServicesProvider>
        <Probe />
      </ServicesProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("state").textContent).toBe("blocked"));

    fireEvent.click(screen.getByRole("button", { name: "Use browser" }));

    await waitFor(() => expect(screen.getByTestId("state").textContent).toBe("attached"));
    await waitFor(() => expect(screen.getByTestId("warning").textContent).toMatch(/not synced/));
    expect(localStorage.getItem("dti.drones.v1")).not.toBeNull();
  });

  it("keeps the attempt report loader when the storage state changes", async () => {
    getStoreStatus.mockRejectedValue(new Error("server offline"));
    render(
      <ServicesProvider>
        <Probe />
      </ServicesProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("error").textContent).not.toBe(""));
    fireEvent.click(screen.getByRole("button", { name: "Use browser" }));
    await waitFor(() => expect(screen.getByTestId("warning").textContent).toMatch(/not synced/));

    // A new loader makes the attempt panel reload and forget the rows and filters the reader opened.
    expect(attemptReports.size).toBe(1);
  });

  it("does not fall back to local data when only part of the server catalog opens", async () => {
    getStoreStatus.mockResolvedValue({ postgres: true, provider: null, providerError: null });
    storeSeed.mockResolvedValue({ ok: true });
    storeLoadPage.mockImplementation(({ data }: { data: { c: string } }) =>
      data.c === "sources"
        ? Promise.reject(new Error("sources table unavailable"))
        : Promise.resolve(JSON.stringify({ initialized: false, items: [], hasMore: false })),
    );

    render(
      <ServicesProvider>
        <Probe />
      </ServicesProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("state").textContent).toBe("blocked"));
    expect(screen.getByTestId("error").textContent).toMatch(
      /server catalog could not be opened.*sources table unavailable/,
    );
    expect(localStorage.getItem("dti.drones.v1")).toBeNull();

    // The explicit fallback is still available, and it switches every repository, not just the
    // ones that failed to open on the server.
    fireEvent.click(screen.getByRole("button", { name: "Use browser" }));
    await waitFor(() => expect(screen.getByTestId("state").textContent).toBe("attached"));
    expect(localStorage.getItem("dti.drones.v1")).not.toBeNull();
  });
});

/** "page" is the only answer that lets an opened dossier spend tokens, so nothing may default to it. */
describe("who writes the briefs", () => {
  const show = () =>
    render(
      <ServicesProvider>
        <Probe />
      </ServicesProvider>,
    );
  const briefs = () => screen.getByTestId("briefs").textContent;

  it("is the button until the server has answered, and when it never does", async () => {
    getStoreStatus.mockRejectedValue(new Error("server offline"));
    show();
    expect(briefs()).toBe("button");
    await waitFor(() => expect(screen.getByTestId("error").textContent).not.toBe(""));
    fireEvent.click(screen.getByRole("button", { name: "Use browser" }));
    await waitFor(() => expect(screen.getByTestId("state").textContent).toBe("attached"));
    expect(briefs()).toBe("button");
  });

  it.each([
    ["job", "page"],
    ["button", "button"],
  ])("follows a server that says %s, and is %s in a browser catalogue", async (said, after) => {
    getStoreStatus.mockResolvedValue({ postgres: true, provider: null, briefs: said });
    storeLoadPage.mockRejectedValue(new Error("tables unavailable"));
    show();
    await waitFor(() => expect(briefs()).toBe(said));
    await waitFor(() => expect(screen.getByTestId("error").textContent).not.toBe(""));
    fireEvent.click(screen.getByRole("button", { name: "Use browser" }));
    await waitFor(() => expect(screen.getByTestId("state").textContent).toBe("attached"));
    expect(briefs()).toBe(after);
  });
});
