import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import type { SettingState, SwitchesReport } from "@/shared/contracts/switches-report";
import {
  AUTONOMY_SWITCHES,
  AUTONOMY_SWITCH_NAMES,
  autonomySwitchEnabled,
  catalogRepairMode,
  dispatchCaptureEnabled,
  dispatchClaimLineageEnabled,
} from "./switches.server";

const isSet = (env: string) => (process.env[env] ?? "").trim() !== "";

const jobsFor = (name: string) =>
  SCHEDULED_TASKS.filter((t) => t.switch === name).map((t) => t.label);

/** Every switch's state now, read at call time. Only the switches' own variables are consulted. */
export function switchesReport(): SwitchesReport {
  const switches = AUTONOMY_SWITCH_NAMES.map((name) => {
    const def = AUTONOMY_SWITCHES[name];
    return {
      kind: "switch" as const,
      name,
      env: def.env,
      on: autonomySwitchEnabled(name),
      default: def.default,
      setExplicitly: isSet(def.env),
      description: def.description,
      jobs: jobsFor(name),
    };
  });
  const settings: SettingState[] = [
    {
      kind: "setting",
      name: "catalog_repair",
      env: "CATALOG_REPAIR",
      value: catalogRepairMode(),
      setExplicitly: isSet("CATALOG_REPAIR"),
      description:
        "What the catalogue repair does after a sync. on writes its corrections, off skips it, anything else (unset included) previews: the same report, nothing written.",
      jobs: [],
    },
    {
      kind: "setting",
      name: "dispatch_capture",
      env: "DISPATCH_CAPTURE",
      value: dispatchCaptureEnabled() ? "on" : "off",
      setExplicitly: isSet("DISPATCH_CAPTURE"),
      description:
        "Instrumentation within the source sync. Opt-in: only the value on enables it. It does not switch a loop.",
      jobs: [],
    },
    {
      kind: "setting",
      name: "dispatch_claim_lineage",
      env: "DISPATCH_CLAIM_LINEAGE",
      value: dispatchClaimLineageEnabled() ? "on" : "off",
      setExplicitly: isSet("DISPATCH_CLAIM_LINEAGE"),
      description:
        "Opt-in metadata for analysis of rows already enrolled by dispatch capture. Only the value on enables it.",
      jobs: [],
    },
  ];
  return { switches, settings };
}
