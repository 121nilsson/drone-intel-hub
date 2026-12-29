import { describe, expect, it, vi } from "vitest";
import { storedIdsOf } from "@/shared/infra/sources/stored-ids.server";

describe("storedIdsOf", () => {
  it("asks for the source's own posts and answers with the page's ids", async () => {
    const held = vi.fn(async (ids: string[]) => ids.filter((id) => id.endsWith("/a")));
    const stored = await storedIdsOf(
      "kratos",
      held,
    )(["web:https://x.test/a", "web:https://x.test/b"]);
    expect(held).toHaveBeenCalledWith([
      "kratos|web:https://x.test/a",
      "kratos|web:https://x.test/b",
    ]);
    expect([...stored]).toEqual(["web:https://x.test/a"]);
  });

  it("answers none when the database fails, so the failure is not booked on the source", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = storedIdsOf("kratos", () => Promise.reject(new Error("connect ECONNREFUSED")));
    expect((await failing(["web:https://x.test/a"])).size).toBe(0);
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});
