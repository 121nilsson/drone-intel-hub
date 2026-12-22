import { afterEach, describe, expect, it, vi } from "vitest";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import { switchesReport } from "@/shared/infra/autonomy/switches-report.server";
import { AUTONOMY_SWITCHES } from "@/shared/infra/autonomy/switches.server";

const ENV = AUTONOMY_SWITCHES.autocorrect.env;
const state = async (name = "autocorrect") =>
  (await switchesReport()).switches.find((s) => s.name === name)!;

afterEach(() => vi.unstubAllEnvs());

describe("switches report", () => {
  it("shows the default when the variable is unset", async () => {
    vi.stubEnv(ENV, undefined as unknown as string);
    delete process.env[ENV];
    expect(await state()).toMatchObject({ on: true, default: true, setExplicitly: false });
  });

  it("shows off when set to off, ignoring case and spaces", async () => {
    vi.stubEnv(ENV, " OFF ");
    expect(await state()).toMatchObject({ on: false, setExplicitly: true });
  });

  it("shows on when set to on", async () => {
    vi.stubEnv(ENV, "on");
    expect(await state()).toMatchObject({ on: true, setExplicitly: true });
  });

  it("treats an empty string as unset", async () => {
    vi.stubEnv(ENV, "");
    expect(await state()).toMatchObject({ on: true, setExplicitly: false });
  });

  it("counts an unrecognised value as on, and says it was set", async () => {
    vi.stubEnv(ENV, "banana");
    expect(await state()).toMatchObject({ on: true, setExplicitly: true });
  });

  it("returns no environment value beyond the switches' own state", async () => {
    vi.stubEnv("SECRET_PROBE_TOKEN", "super-secret-value");
    vi.stubEnv("CATALOG_REPAIR", "on");
    const json = JSON.stringify(await switchesReport());
    expect(json).not.toContain("super-secret-value");
    expect(json).not.toContain("SECRET_PROBE_TOKEN");
    for (const s of (await switchesReport()).switches) {
      if (s.button) continue;
      expect(Object.keys(s).sort()).toEqual(
        ["default", "description", "env", "jobs", "kind", "name", "on", "setExplicitly"].sort(),
      );
    }
  });

  it("says why a switch with a button is off", async () => {
    expect(await state("incident_reading")).toMatchObject({
      on: false,
      default: false,
      button: { offBecause: "not_switched_on" },
    });
    vi.stubEnv(AUTONOMY_SWITCHES.incident_reading.env, "off");
    expect((await state("incident_reading")).button).toEqual({ offBecause: "environment" });
    vi.stubEnv(AUTONOMY_SWITCHES.incident_reading.env, "on");
    expect((await state("incident_reading")).on).toBe(false);
  });

  it("lists the repair mode and the instrumentation flags as settings", async () => {
    vi.stubEnv("CATALOG_REPAIR", "on");
    vi.stubEnv("DISPATCH_CAPTURE", "on");
    vi.stubEnv("DISPATCH_CLAIM_LINEAGE", "");
    vi.stubEnv("NOTIFY_WEBHOOK_URL", "");
    vi.stubEnv("PUBLIC_BASE_URL", "");
    const { settings } = await switchesReport();
    expect(settings.map((s) => [s.env, s.value, s.setExplicitly])).toEqual([
      ["CATALOG_REPAIR", "on", true],
      ["DISPATCH_CAPTURE", "on", true],
      ["DISPATCH_CLAIM_LINEAGE", "off", false],
      ["NOTIFY_WEBHOOK_URL", "not set", false],
      ["PUBLIC_BASE_URL", "not set", false],
    ]);
    // Unset writes: the repair is on unless told to preview or to stop.
    vi.stubEnv("CATALOG_REPAIR", "");
    expect((await switchesReport()).settings[0]).toMatchObject({
      value: "on",
      setExplicitly: false,
    });
    vi.stubEnv("CATALOG_REPAIR", "preview");
    expect((await switchesReport()).settings[0]).toMatchObject({
      value: "preview",
      setExplicitly: true,
    });
  });

  it("puts every scheduled job under its switch, and every named switch exists", async () => {
    const report = await switchesReport();
    for (const t of SCHEDULED_TASKS) {
      if (!t.switch) continue;
      expect(Object.keys(AUTONOMY_SWITCHES)).toContain(t.switch);
      expect(report.switches.find((s) => s.name === t.switch)?.jobs).toContain(t.label);
    }
    expect(report.switches).toHaveLength(Object.keys(AUTONOMY_SWITCHES).length);
  });
});
