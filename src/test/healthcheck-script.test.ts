import { describe, expect, it } from "vitest";
import { decide, GRACE_MS, MISSES_TO_RESTART } from "../../scripts/healthcheck.mjs";

const old = GRACE_MS + 1;

describe("the container healthcheck", () => {
  it("passes on a 200 and clears earlier misses", () => {
    expect(decide({ answered: true, ok: true, misses: 2, serverAgeMs: old })).toEqual({
      exitCode: 0,
      misses: 0,
      kill: false,
    });
  });

  it("reports a 503 (database down) as unhealthy but never kills a server that answers", () => {
    let misses = 0;
    for (let i = 0; i < 10; i++) {
      const d = decide({ answered: true, ok: false, misses, serverAgeMs: old });
      expect(d).toEqual({ exitCode: 1, misses: 0, kill: false });
      misses = d.misses;
    }
  });

  it("kills a server that gives no answer the set number of times in a row", () => {
    let misses = 0;
    const kills: boolean[] = [];
    for (let i = 0; i < MISSES_TO_RESTART; i++) {
      const d = decide({ answered: false, ok: false, misses, serverAgeMs: old });
      kills.push(d.kill);
      misses = d.misses;
    }
    expect(kills).toEqual([...Array(MISSES_TO_RESTART - 1).fill(false), true]);
    expect(misses).toBe(0);
  });

  it("never kills a young server, whose migrations may hold every request", () => {
    const d = decide({ answered: false, ok: false, misses: 20, serverAgeMs: GRACE_MS - 1 });
    expect(d.kill).toBe(false);
    expect(d.exitCode).toBe(1);
  });

  it("never kills when it cannot find the server process", () => {
    expect(decide({ answered: false, ok: false, misses: 20, serverAgeMs: null }).kill).toBe(false);
  });
});
