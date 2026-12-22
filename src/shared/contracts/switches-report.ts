/** What the Operations page shows about the autonomy switches. */
export interface SwitchState {
  kind: "switch";
  name: string;
  env: string;
  on: boolean;
  default: boolean;
  /** The environment sets the variable to a non-empty value (an unrecognised value counts as on). */
  setExplicitly: boolean;
  description: string;
  /** Labels of the scheduled jobs that name this switch. */
  jobs: string[];
  /** Turned on and off on the Operations page instead of in the environment. */
  button?: ButtonState;
}

export interface ButtonState {
  /** Why it is off: the environment forbids it, nobody has switched it on, or nobody can tell. */
  offBecause?: "environment" | "not_switched_on" | "unreadable";
  /** When it was last switched, as an ISO time. */
  changedAt?: string;
}

/** A setting that is not an on/off loop switch: the catalogue repair mode and instrumentation flags. */
export interface SettingState {
  kind: "setting";
  name: string;
  env: string;
  /** Current value in words: `preview`, `on`, `off` for the repair mode; `on` or `off` for a flag. */
  value: string;
  setExplicitly: boolean;
  description: string;
  jobs: string[];
}

export interface SwitchesReport {
  switches: SwitchState[];
  settings: SettingState[];
}
