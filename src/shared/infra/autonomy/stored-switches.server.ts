import { serverServices } from "@/shared/infra/server-services.server";
import { recordAutonomyEvent } from "./ledger.server";
import {
  AUTONOMY_SWITCHES,
  autonomySwitchEnabled,
  isButtonSwitch,
  type AutonomySwitchName,
  type ButtonSwitchName,
} from "./switches.server";
import type { ButtonState } from "@/shared/contracts/switches-report";

/**
 * Switches with a button on the Operations page. The setting is kept in `sync_state` and read at
 * call time, so pressing the button works without a restart. The environment can only forbid: its
 * "off" wins over the button, and any other value leaves the button to decide.
 */

const slot = (name: ButtonSwitchName) => `switch:${name}`;

const isOn = (stored: unknown): boolean => {
  try {
    const value: unknown = typeof stored === "string" ? JSON.parse(stored) : stored;
    return (value as { on?: unknown } | null)?.on === true;
  } catch {
    return false;
  }
};

/** The switch now, and why it is off. Throws when the setting cannot be read. */
export async function storedSwitch(name: ButtonSwitchName): Promise<{ on: boolean } & ButtonState> {
  const row = (await serverServices().syncState.readSlots([slot(name)]))?.[0];
  const changed = row?.lastSync ? { changedAt: row.lastSync.toISOString() } : {};
  if (process.env[AUTONOMY_SWITCHES[name].env]?.trim().toLowerCase() === "off")
    return { on: false, offBecause: "environment", ...changed };
  return isOn(row?.lastResult)
    ? { on: true, ...changed }
    : { on: false, offBecause: "not_switched_on", ...changed };
}

/** Whether a switch is on, wherever its setting is kept. */
export const switchOn = async (name: AutonomySwitchName): Promise<boolean> =>
  isButtonSwitch(name) ? (await storedSwitch(name)).on : autonomySwitchEnabled(name);

/** Presses the button. Pressing it to what it already says writes nothing. */
export async function setStoredSwitch(
  name: string,
  on: boolean,
): Promise<{ on: boolean } & ButtonState> {
  if (!Object.hasOwn(AUTONOMY_SWITCHES, name) || !isButtonSwitch(name as AutonomySwitchName))
    throw new Error("this switch has no button; it is set in the environment");
  const button = name as ButtonSwitchName;
  const { syncState } = serverServices();
  const before = isOn((await syncState.readSlots([slot(button)]))?.[0]?.lastResult);
  if (before !== on) {
    if (!(await syncState.writeSlot(slot(button), { on })))
      throw new Error("no database configured");
    await recordAutonomyEvent({
      action: "switch_changed",
      actor: "analyst",
      actorKind: "analyst",
      targetCollection: "switches",
      targetId: button,
      verdict: on ? "on" : "off",
      before: { on: before },
      after: { on },
      reason: `${button} switched ${on ? "on" : "off"} on the Operations page`,
      // Undone by pressing the button again, which is a row of its own.
      reversible: false,
    });
  }
  return await storedSwitch(button);
}
