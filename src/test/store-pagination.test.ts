import { describe, expect, it, vi } from "vitest";
import { PostgresStore } from "@/shared/infra/postgres/postgres-store.server";
import {
  storeLoadDocuments,
  storeLoadPage,
  storeLoadVersions,
  storeQueueVersions,
} from "@/shared/infra/storage/store.functions";

const { unsafe } = vi.hoisted(() => ({ unsafe: vi.fn() }));
vi.mock("@/shared/infra/storage/backend.server", () => ({
  createBackend: () => ({ documents: () => new PostgresStore(() => ({ unsafe }) as never) }),
}));

// Run both sides of the server function without the HTTP transport.
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    handler: (fn: unknown) => fn,
    validator: (check: (value: unknown) => unknown) => ({
      handler:
        (fn: (value: unknown) => unknown) =>
        async ({ data }: { data: unknown }) =>
          fn({ data: check(data) }),
    }),
  }),
}));

describe("PostgreSQL page boundaries", () => {
  const stamp = "2026-01-01T00:00:00.123456Z";
  const row = (id: string) => ({ id, stamp, rev: 1, data: { id } });

  it("resumes inside a timestamp tie after a size cut, keeping database precision", async () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({
      ...row(String(i)),
      data: { id: String(i), text: "x".repeat(460_000) },
    }));
    unsafe.mockResolvedValueOnce(rows).mockResolvedValueOnce(rows.slice(9));
    const first = JSON.parse(await storeLoadPage({ data: { c: "candidates", offset: 0 } }));
    expect(first.items).toHaveLength(9);
    expect(first.hasMore).toBe(true);
    expect(first.next).toEqual({ createdAt: stamp, id: "8" });
    const last = JSON.parse(
      await storeLoadPage({ data: { c: "candidates", offset: 9, after: first.next } }),
    );
    expect(unsafe).toHaveBeenLastCalledWith(expect.not.stringContaining("offset"), [
      201,
      stamp,
      "8",
    ]);
    expect(last.items[0].doc.id).toBe("9");
    expect(last.hasMore).toBe(false);
  });

  it("limits the last dispatch page to the remaining window", async () => {
    unsafe.mockResolvedValueOnce([row("b")]);
    const after = { createdAt: stamp, id: "a" };
    const page = JSON.parse(
      await storeLoadPage({ data: { c: "dispatches", offset: 2999, after } }),
    );
    expect(unsafe).toHaveBeenLastCalledWith(expect.stringContaining("id > $3"), [1, stamp, "a"]);
    expect(page.hasMore).toBe(false);
  });

  it("rejects malformed or misplaced cursors before querying", async () => {
    unsafe.mockClear();
    const after = { createdAt: stamp, id: "a" };
    await expect(storeLoadPage({ data: { c: "drones", offset: 1, after } })).rejects.toThrow(
      "Invalid page cursor",
    );
    await expect(
      storeLoadPage({
        data: { c: "dispatches", offset: 1, after: { ...after, createdAt: "yesterday" } },
      }),
    ).rejects.toThrow("Invalid page cursor");
    expect(unsafe).not.toHaveBeenCalled();
  });
});

describe("reading only what changed", () => {
  it("lists versions in the order and within the window the pages have", async () => {
    unsafe.mockResolvedValueOnce([{ id: "b", version: "3.91" }]);
    expect(JSON.parse(await storeLoadVersions({ data: { c: "dispatches" } }))).toEqual([
      ["b", "3.91"],
    ]);
    const sql = String(unsafe.mock.lastCall?.[0]);
    expect(sql).toContain("order by created_at desc, id asc limit 3000");
    expect(sql).not.toContain("data");
  });

  it("cuts a large answer and names what did not fit", async () => {
    const rows = ["a", "b", "c"].map((id) => ({
      rev: 1,
      version: "1.5",
      data: { id, text: "x".repeat(1_500_000) },
    }));
    unsafe.mockResolvedValueOnce(rows);
    const answer = JSON.parse(
      await storeLoadDocuments({ data: { c: "drones", ids: ["a", "b", "c", "gone"] } }),
    );
    expect(answer.items.map((e: { doc: { id: string } }) => e.doc.id)).toEqual(["a", "b"]);
    expect(answer.items[0].version).toBe("1.5");
    expect(answer.rest).toEqual(["c"]);
  });

  it("refuses more ids than a page holds before querying", async () => {
    unsafe.mockClear();
    const ids = Array.from({ length: 201 }, (_, i) => String(i));
    await expect(storeLoadDocuments({ data: { c: "drones", ids } })).rejects.toThrow("Invalid ids");
    await expect(storeLoadDocuments({ data: { c: "drones", ids: [] } })).rejects.toThrow();
    expect(unsafe).not.toHaveBeenCalled();
  });
});

describe("the queue without the settled candidates", () => {
  it("lists the waiting ones and the ones asked for, without their documents", async () => {
    unsafe.mockResolvedValueOnce([{ id: "a", version: "0.5" }]);
    expect(JSON.parse(await storeQueueVersions({ data: { also: ["b"] } }))).toEqual([["a", "0.5"]]);
    const [sql, values] = unsafe.mock.lastCall as [string, unknown[]];
    expect(sql).toContain("where status = 'pending' or id = any($1::text[])");
    expect(sql).not.toContain("data");
    expect(values).toEqual([["b"]]);
  });

  it("refuses a list no tab would hold before querying", async () => {
    unsafe.mockClear();
    const also = Array.from({ length: 2001 }, (_, i) => String(i));
    await expect(storeQueueVersions({ data: { also } })).rejects.toThrow("Invalid ids");
    await expect(storeQueueVersions({ data: { also: [""] } })).rejects.toThrow("Invalid ids");
    expect(unsafe).not.toHaveBeenCalled();
  });
});
