import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AUTONOMY_SWITCHES,
  AUTONOMY_SWITCH_NAMES,
  autonomySwitchEnabled,
  catalogRepairMode,
  isButtonSwitch,
} from "@/shared/infra/autonomy/switches.server";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";

afterEach(() => vi.unstubAllEnvs());

describe("autonomy switch reading", () => {
  it("is on when the variable is unset", () => {
    delete process.env["AUTOCORRECT"];
    expect(autonomySwitchEnabled("autocorrect")).toBe(true);
  });

  it("is on when the variable is empty or only spaces", () => {
    vi.stubEnv("AUTOCORRECT", "");
    expect(autonomySwitchEnabled("autocorrect")).toBe(true);
    vi.stubEnv("AUTOCORRECT", "   ");
    expect(autonomySwitchEnabled("autocorrect")).toBe(true);
  });

  it("is off for off in any case", () => {
    for (const value of ["off", "OFF", "Off", "oFf"]) {
      vi.stubEnv("RULES_AUTOPROMOTE", value);
      expect(autonomySwitchEnabled("rules_autopromote")).toBe(false);
    }
  });

  it("ignores surrounding spaces around off", () => {
    vi.stubEnv("AI_VERIFIER", " off ");
    expect(autonomySwitchEnabled("ai_verifier")).toBe(false);
    vi.stubEnv("AI_VERIFIER", "\toff\n");
    expect(autonomySwitchEnabled("ai_verifier")).toBe(false);
  });

  it("is on for on in any case", () => {
    for (const value of ["on", "ON", " on "]) {
      vi.stubEnv("AUTOCORRECT", value);
      expect(autonomySwitchEnabled("autocorrect")).toBe(true);
    }
  });

  it("treats an unrecognised value as on, as the loops always did", () => {
    vi.stubEnv("RULES_AUTOPROMOTE", "no");
    expect(autonomySwitchEnabled("rules_autopromote")).toBe(true);
    vi.stubEnv("RULES_AUTOPROMOTE", "offf");
    expect(autonomySwitchEnabled("rules_autopromote")).toBe(true);
  });

  it("reads AI_VERIFIER case-insensitively (a deliberate change from the old exact match)", () => {
    vi.stubEnv("AI_VERIFIER", "OFF");
    expect(autonomySwitchEnabled("ai_verifier")).toBe(false);
  });

  it("reads each switch from its own variable", () => {
    vi.stubEnv("RULES_AUTOPROMOTE", "off");
    vi.stubEnv("AUTOCORRECT", "on");
    vi.stubEnv("AI_VERIFIER", "on");
    expect(autonomySwitchEnabled("rules_autopromote")).toBe(false);
    expect(autonomySwitchEnabled("autocorrect")).toBe(true);
    expect(autonomySwitchEnabled("ai_verifier")).toBe(true);
  });
});

describe("autonomy switch definitions", () => {
  it("defines every switch with its variable, default on and a description", () => {
    expect([...AUTONOMY_SWITCH_NAMES].sort()).toEqual([
      "ai_challenger",
      "ai_verifier",
      "ai_verifier_vote",
      "alias_drain",
      "analytics_history",
      "archive_look",
      "autocorrect",
      "brief_refresh",
      "briefing_summary",
      "degraded_reread",
      "external_answers",
      "extraction_hints",
      "figure_kind",
      "gap_collection",
      "identity_autoapply",
      "identity_duplicate_jury",
      "identity_family",
      "identity_flight_profile",
      "identity_invariants",
      "identity_jury",
      "identity_kind",
      "identity_merge",
      "identity_retire",
      "identity_review",
      "identity_scope",
      "identity_split",
      "image_copies",
      "image_reader_vote",
      "image_reading",
      "image_review",
      "incident_reading",
      "junk_filter",
      "maker_quotes",
      "media_collection",
      "model_route",
      "notify",
      "page_dates",
      "people_filter",
      "picture_kind",
      "probe_brake",
      "queue_drain",
      "radar_scan",
      "radar_steering",
      "reader_hold",
      "relevance_recovery",
      "rule_probation",
      "rule_replay",
      "rules_autopromote",
      "source_discovery",
      "source_probe",
      "spec_key_healing",
      "spec_key_review",
      "taxonomy_drain",
      "taxonomy_healing",
      "verdict_rejudge",
      "verifier_path_brake",
    ]);
    for (const name of AUTONOMY_SWITCH_NAMES) {
      const s = AUTONOMY_SWITCHES[name];
      expect(s.env).toMatch(/^[A-Z_]+$/);
      // A switch with a button starts off, until somebody presses it.
      expect(s.default).toBe(!isButtonSwitch(name));
      expect(s.description.length).toBeGreaterThan(0);
    }
  });

  it("gives each switch its own variable", () => {
    const envs = AUTONOMY_SWITCH_NAMES.map((n) => AUTONOMY_SWITCHES[n].env);
    expect(new Set(envs).size).toBe(envs.length);
  });
});

describe("scheduled jobs and their switches", () => {
  it("points every switched job at a defined switch", () => {
    const switched = SCHEDULED_TASKS.filter((t) => t.switch !== undefined);
    expect(switched.map((t) => t.name).sort()).toEqual([
      "briefing:summary",
      "dossier:briefs",
      "evaluation:external",
      "evaluation:hints",
      "evaluation:routes",
      "evaluation:rules",
      "evaluation:shadow",
      "identity:aliases",
      "identity:duplicates",
      "identity:families",
      "identity:flight-profile",
      "identity:invariants",
      "identity:jury",
      "identity:kind",
      "identity:maker-quotes",
      "identity:merges",
      "identity:retire",
      "identity:review",
      "identity:scope",
      "identity:splits",
      "incidents:read",
      "media:copies",
      "media:junk",
      "media:kind",
      "media:people",
      "media:people-train",
      "media:read",
      "media:review",
      "media:sweep",
      "ops:analytics",
      "ops:notify",
      "radar:scan",
      "sources:discover",
      "sources:gaps",
      "sources:relevance",
      "sources:sync",
      "spec-keys:review",
      "taxonomy:review",
      "verification:ai",
      "verification:challenge",
      "verification:controls",
      "verification:kind",
      "verification:paths",
      "verification:rejudge",
    ]);
    for (const t of switched)
      expect(AUTONOMY_SWITCH_NAMES).toContain(t.switch as (typeof AUTONOMY_SWITCH_NAMES)[number]);
  });

  it("leaves jobs without an autonomous step unswitched", () => {
    const names = SCHEDULED_TASKS.filter((t) => t.switch === undefined).map((t) => t.name);
    expect(names).toContain("verification:run");
    expect(names).toContain("evaluation:health");
  });
});

describe("catalog repair mode", () => {
  it("writes when unset or unrecognised, previews on `preview`, skips on `off`", () => {
    delete process.env["CATALOG_REPAIR"];
    expect(catalogRepairMode()).toBe("on");
    vi.stubEnv("CATALOG_REPAIR", "");
    expect(catalogRepairMode()).toBe("on");
    vi.stubEnv("CATALOG_REPAIR", "maybe");
    expect(catalogRepairMode()).toBe("on");
    for (const value of ["on", "ON", "On"]) {
      vi.stubEnv("CATALOG_REPAIR", value);
      expect(catalogRepairMode()).toBe("on");
    }
    for (const value of ["preview", "PREVIEW", " Preview "]) {
      vi.stubEnv("CATALOG_REPAIR", value);
      expect(catalogRepairMode()).toBe("preview");
    }
    for (const value of ["off", "OFF"]) {
      vi.stubEnv("CATALOG_REPAIR", value);
      expect(catalogRepairMode()).toBe("off");
    }
  });
});
