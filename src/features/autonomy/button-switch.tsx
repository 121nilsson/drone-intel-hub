import { useState, type ReactNode } from "react";
import { Switch } from "@/components/ui/switch";
import type { SwitchState } from "@/shared/contracts/switches-report";
import { setSwitch } from "@/shared/infra/autonomy/switches.functions";
import { Tag } from "@/shared/ui/primitives";
import { useSwitches } from "./use-operations-status";

export interface SwitchSays {
  tag: string;
  tone: "success" | "warning" | "muted";
  why: string;
}

/** Why a switch with a button is off; undefined when it is on, which its panel explains. */
function offSays(s: SwitchState): SwitchSays | undefined {
  if (s.button?.offBecause === "environment")
    return { tag: "off", tone: "warning", why: `${s.env}=off in the environment overrides this.` };
  if (s.button?.offBecause === "unreadable")
    return {
      tag: "unknown",
      tone: "warning",
      why: "Its setting could not be read from the database. Nothing is read until it can be.",
    };
  return s.on ? undefined : { tag: "off", tone: "muted", why: "It has not been switched on." };
}

/**
 * A switch that is set on this page: the button, whether it is on, and why. `says` is what the
 * panel knows about the loop while it is on; `failed` an error of the panel's own reading.
 */
export function ButtonSwitch({
  name,
  label,
  says,
  failed,
  onChanged,
}: {
  name: string;
  label: string;
  says: SwitchSays;
  failed: string | null;
  onChanged: () => void;
}): ReactNode {
  const switches = useSwitches();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setting = switches.data?.switches.find((s) => s.name === name);
  const problem = error ?? switches.error ?? failed;
  const state = setting && (offSays(setting) ?? says);

  const change = async (on: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await setSwitch({ data: { name, on } });
      switches.reload();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {problem && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error ? "Not changed" : "Could not be read"}: {problem}
        </p>
      )}
      {!setting && !problem && <p className="mt-2 text-xs text-muted-foreground">Loading…</p>}
      {setting && state && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <Switch
            aria-label={label}
            checked={setting.on}
            disabled={
              busy ||
              (!!setting.button?.offBecause && setting.button.offBecause !== "not_switched_on")
            }
            onCheckedChange={change}
          />
          <Tag tone={state.tone} mono>
            {state.tag}
          </Tag>
          <span className="min-w-0">{state.why}</span>
        </div>
      )}
    </>
  );
}
