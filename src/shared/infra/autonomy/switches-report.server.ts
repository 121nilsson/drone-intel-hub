import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import type {
  ButtonState,
  SettingState,
  SwitchesReport,
  SwitchState,
} from "@/shared/contracts/switches-report";
import {
  AUTONOMY_SWITCHES,
  AUTONOMY_SWITCH_NAMES,
  autonomySwitchEnabled,
  catalogRepairMode,
  dispatchCaptureEnabled,
  dispatchClaimLineageEnabled,
  isButtonSwitch,
  type ButtonSwitchName,
} from "./switches.server";
import { storedSwitch } from "./stored-switches.server";

const isSet = (env: string) => (process.env[env] ?? "").trim() !== "";

const jobsFor = (name: string) =>
  SCHEDULED_TASKS.filter((t) => t.switch === name).map((t) => t.label);

/** A setting that cannot be read is shown as off, as its loop treats it, and hides no other switch. */
async function buttonState(name: ButtonSwitchName): Promise<{ on: boolean } & ButtonState> {
  try {
    return await storedSwitch(name);
  } catch (e) {
    console.error(`[switches] could not read the setting of ${name}`, e);
    return { on: false, offBecause: "unreadable" };
  }
}

/** Every switch's state now, read at call time. Only the switches' own variables are consulted. */
export async function switchesReport(): Promise<SwitchesReport> {
  const switches = await Promise.all(
    AUTONOMY_SWITCH_NAMES.map(async (name): Promise<SwitchState> => {
      const def = AUTONOMY_SWITCHES[name];
      const { on, ...button } = isButtonSwitch(name)
        ? await buttonState(name)
        : { on: autonomySwitchEnabled(name) };
      return {
        kind: "switch",
        name,
        env: def.env,
        on,
        default: def.default,
        setExplicitly: isSet(def.env),
        description: def.description,
        jobs: jobsFor(name),
        ...(isButtonSwitch(name) ? { button } : {}),
      };
    }),
  );
  const settings: SettingState[] = [
    {
      kind: "setting",
      name: "catalog_repair",
      env: "CATALOG_REPAIR",
      value: catalogRepairMode(),
      setExplicitly: isSet("CATALOG_REPAIR"),
      description:
        "What the catalogue repair does after a sync. off skips it, preview gives the same report and writes nothing, anything else (unset included) writes its corrections, at most 100 entries and the system links of 100 deals a sync, and removes the candidates an earlier reading of the same post left behind (all of them, not bounded and not in the ledger). A counterpart link or payload observation it took out, and the date an event had before it was read again from the report's wording, and the systems a deal was filed under, can be put back from its Ledger row, and a figure it put back that a re-read had dropped can be rejected there.",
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
    {
      kind: "setting",
      name: "notify_webhook",
      env: "NOTIFY_WEBHOOK_URL",
      value: isSet("NOTIFY_WEBHOOK_URL") ? "set" : "not set",
      setExplicitly: isSet("NOTIFY_WEBHOOK_URL"),
      description:
        "Where alerts and the daily digest are sent. Only whether it is set is shown: the address may carry a secret.",
      jobs: [],
    },
    {
      kind: "setting",
      name: "public_base_url",
      env: "PUBLIC_BASE_URL",
      value: isSet("PUBLIC_BASE_URL") ? "set" : "not set",
      setExplicitly: isSet("PUBLIC_BASE_URL"),
      description:
        "The address links in the feed and in notifications are built on. Unset, the feed uses the address it was requested at and notifications carry paths only.",
      jobs: [],
    },
  ];
  return { switches, settings };
}
