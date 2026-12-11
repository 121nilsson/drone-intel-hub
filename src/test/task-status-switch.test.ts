import { afterEach, describe, expect, it, vi } from "vitest";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import { listTaskStatus } from "@/shared/infra/task-runs.server";

afterEach(() => vi.unstubAllEnvs());

// With no database the port is the null adapter, so the list is built from SCHEDULED_TASKS alone.
describe("listTaskStatus switch field", () => {
  it("carries the switch name and state, and omits both for a job without one", async () => {
    vi.stubEnv("AUTOCORRECT", "off");
    const jobs = await listTaskStatus(new Date("2026-01-01T00:00:00Z"));
    const sync = jobs.find((j) => j.name === "sources:sync")!;
    expect(sync).toMatchObject({ switch: "autocorrect", switchOn: false });
    vi.stubEnv("AUTOCORRECT", "on");
    expect((await listTaskStatus()).find((j) => j.name === "sources:sync")?.switchOn).toBe(true);
    for (const task of SCHEDULED_TASKS.filter((t) => !t.switch)) {
      const j = jobs.find((x) => x.name === task.name)!;
      expect("switch" in j).toBe(false);
      expect("switchOn" in j).toBe(false);
    }
  });
});
