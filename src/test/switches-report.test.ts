import { afterEach, describe, expect, it, vi } from "vitest";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import { switchesReport } from "@/shared/infra/autonomy/switches-report.server";
import { AUTONOMY_SWITCHES } from "@/shared/infra/autonomy/switches.server";

const ENV = AUTONOMY_SWITCHES.autocorrect.env;
const state = (name = "autocorrect") => switchesReport().switches.find((s) => s.name === name)!;

afterEach(() => vi.unstubAllEnvs());

describe("switches report", () => {
  it("shows the default when the variable is unset", () => {
    vi.stubEnv(ENV, undefined as unknown as string);
    delete process.env[ENV];
    expect(state()).toMatchObject({ on: true, default: true, setExplicitly: false });
  });

  it("shows off when set to off, ignoring case and spaces", () => {
    vi.stubEnv(ENV, " OFF ");
    expect(state()).toMatchObject({ on: false, setExplicitly: true });
  });

  it("shows on when set to on", () => {
    vi.stubEnv(ENV, "on");
    expect(state()).toMatchObject({ on: true, setExplicitly: true });
  });

  it("treats an empty string as unset", () => {
    vi.stubEnv(ENV, "");
    expect(state()).toMatchObject({ on: true, setExplicitly: false });
  });

  it("counts an unrecognised value as on, and says it was set", () => {
    vi.stubEnv(ENV, "banana");
    expect(state()).toMatchObject({ on: true, setExplicitly: true });
  });

  it("returns no environment value beyond the switches' own state", () => {
    vi.stubEnv("SECRET_PROBE_TOKEN", "super-secret-value");
    vi.stubEnv("CATALOG_REPAIR", "on");
    const json = JSON.stringify(switchesReport());
    expect(json).not.toContain("super-secret-value");
    expect(json).not.toContain("SECRET_PROBE_TOKEN");
    for (const s of switchesReport().switches) {
      expect(Object.keys(s).sort()).toEqual(
        ["default", "description", "env", "jobs", "kind", "name", "on", "setExplicitly"].sort(),
      );
    }
  });

  it("lists the repair mode and the instrumentation flags as settings", () => {
    vi.stubEnv("CATALOG_REPAIR", "on");
    vi.stubEnv("DISPATCH_CAPTURE", "on");
    vi.stubEnv("DISPATCH_CLAIM_LINEAGE", "");
    vi.stubEnv("NOTIFY_WEBHOOK_URL", "");
    vi.stubEnv("PUBLIC_BASE_URL", "");
    const settings = switchesReport().settings;
    expect(settings.map((s) => [s.env, s.value, s.setExplicitly])).toEqual([
      ["CATALOG_REPAIR", "on", true],
      ["DISPATCH_CAPTURE", "on", true],
      ["DISPATCH_CLAIM_LINEAGE", "off", false],
      ["NOTIFY_WEBHOOK_URL", "not set", false],
      ["PUBLIC_BASE_URL", "not set", false],
    ]);
    // Unset writes: the repair is on unless told to preview or to stop.
    vi.stubEnv("CATALOG_REPAIR", "");
    expect(switchesReport().settings[0]).toMatchObject({ value: "on", setExplicitly: false });
    vi.stubEnv("CATALOG_REPAIR", "preview");
    expect(switchesReport().settings[0]).toMatchObject({ value: "preview", setExplicitly: true });
  });

  it("puts every scheduled job under its switch, and every named switch exists", () => {
    const report = switchesReport();
    for (const t of SCHEDULED_TASKS) {
      if (!t.switch) continue;
      expect(Object.keys(AUTONOMY_SWITCHES)).toContain(t.switch);
      expect(report.switches.find((s) => s.name === t.switch)?.jobs).toContain(t.label);
    }
    expect(report.switches).toHaveLength(Object.keys(AUTONOMY_SWITCHES).length);
  });
});
