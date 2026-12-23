import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_DOCUMENT_CHARS, storePut } from "@/shared/infra/storage/store.functions";

const { put } = vi.hoisted(() => ({ put: vi.fn() }));
vi.mock("@/shared/infra/storage/backend.server", () => ({
  createBackend: () => ({ documents: () => ({ put }) }),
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

const entry = (chars: number) => ({ id: "geran", text: "x".repeat(chars) });

describe("the size limit on a document a browser saves", () => {
  beforeEach(() => put.mockReset().mockResolvedValue(999));

  it("saves an entry the server's loops have grown past half a million characters", async () => {
    // geran on 2026-12-24: every brief written from its page was refused at the old 500,000.
    const doc = entry(561_000);
    await expect(storePut({ data: { c: "drones", doc, expectedRev: 998 } })).resolves.toEqual({
      ok: true,
      rev: 999,
    });
    expect(put).toHaveBeenCalledWith("drones", doc, 998, undefined);
  });

  it("refuses a runaway document before it reaches storage, and says how large it was", async () => {
    const doc = entry(MAX_DOCUMENT_CHARS);
    await expect(storePut({ data: { c: "drones", doc, expectedRev: 1 } })).rejects.toThrow(
      `Document too large: ${JSON.stringify(doc).length} characters, the limit is ${MAX_DOCUMENT_CHARS}`,
    );
    expect(put).not.toHaveBeenCalled();
  });
});
