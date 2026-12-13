import { afterEach, describe, expect, it, vi } from "vitest";
import type { StorageBackend } from "@/shared/contracts/backend";
import { runHeartbeat } from "@/shared/infra/ops/heartbeat.server";
import { health, serveHealth } from "@/shared/infra/ops/health.server";
import { setServerServices } from "@/shared/infra/server-services.server";

const URL_SET = "https://hc-ping.example/abc-secret";

function withDatabase(ping: () => Promise<void>) {
  const backend = {
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
  } as unknown as StorageBackend;
  setServerServices({
    backend,
    ops: { ping, backupRuns: async () => [] },
  });
}

afterEach(() => setServerServices(null));

describe("health", () => {
  it("is healthy with no database configured, and says so", async () => {
    setServerServices({
      backend: { kind: "none", capabilities: { revisions: false, sql: false } } as StorageBackend,
    });
    expect(await health()).toMatchObject({ ok: true, db: "none" });
  });

  it("answers 503 with the reason when the database does not answer", async () => {
    withDatabase(async () => {
      throw new Error("connection refused");
    });
    const res = await serveHealth();
    expect(res.status).toBe(503);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ ok: false, db: "down", error: "connection refused" });
  });

  it("counts a database that hangs as down instead of hanging itself", async () => {
    vi.useFakeTimers();
    try {
      withDatabase(() => new Promise(() => {}));
      const pending = health();
      await vi.advanceTimersByTimeAsync(3_001);
      expect(await pending).toMatchObject({ ok: false, db: "down" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("heartbeat", () => {
  it("sends nothing without HEARTBEAT_URL", async () => {
    const fetchImpl = vi.fn();
    const r = await runHeartbeat(fetchImpl as unknown as typeof fetch, undefined);
    expect(r).toEqual({ pinged: false, reason: "HEARTBEAT_URL is not set" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("pings while healthy, without following a redirect", async () => {
    withDatabase(async () => {});
    const fetchImpl = vi.fn(async () => new Response("OK", { status: 200 }));
    expect(await runHeartbeat(fetchImpl as unknown as typeof fetch, URL_SET)).toEqual({
      pinged: true,
      reason: "pinged",
    });
    expect(fetchImpl).toHaveBeenCalledWith(URL_SET, expect.objectContaining({ redirect: "error" }));
  });

  it("stays silent when the database is down, so the outside watcher raises the alarm", async () => {
    withDatabase(async () => {
      throw new Error("connection refused");
    });
    const fetchImpl = vi.fn();
    const r = await runHeartbeat(fetchImpl as unknown as typeof fetch, URL_SET);
    expect(r.pinged).toBe(false);
    expect(r.reason).toContain("database is down");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails the run when the watcher refuses the ping, without naming the address", async () => {
    withDatabase(async () => {});
    const fetchImpl = vi.fn(async () => new Response("nope", { status: 404 }));
    const err = await runHeartbeat(fetchImpl as unknown as typeof fetch, URL_SET).catch(
      (e: Error) => e,
    );
    expect(String(err)).toContain("404");
    expect(String(err)).not.toContain("abc-secret");
  });
});

describe("HEARTBEAT_URL", () => {
  it("is a setting only as an http(s) address", async () => {
    const { heartbeatUrl } = await import("@/shared/infra/ops/env.server");
    const prev = process.env["HEARTBEAT_URL"];
    try {
      for (const [raw, want] of [
        ["https://hc-ping.com/x", "https://hc-ping.com/x"],
        ["  ", undefined],
        ["file:///etc/passwd", undefined],
        ["not a url", undefined],
      ] as const) {
        process.env["HEARTBEAT_URL"] = raw;
        expect(heartbeatUrl()).toBe(want);
      }
    } finally {
      if (prev === undefined) delete process.env["HEARTBEAT_URL"];
      else process.env["HEARTBEAT_URL"] = prev;
    }
  });
});
