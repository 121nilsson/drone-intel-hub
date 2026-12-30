import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { systemNamed } from "@/entities/drone/find-systems";
import type { LedgerState } from "@/shared/contracts/ledger-repo";
import { useDrones, useSystemNames } from "@/shared/infra/use-services";
import { Field, Input, Select } from "@/shared/ui/fields";

const STATES: { value: LedgerState | ""; label: string }[] = [
  { value: "", label: "Every decision" },
  { value: "taken_back", label: "Taken back" },
  { value: "undoable", label: "Can be undone here" },
];

/** A system by name. The address keeps its id, so a link from a dossier fills the same field. */
function SystemField({
  target,
  onChange,
}: {
  target: string | undefined;
  onChange: (target: string | undefined) => void;
}) {
  const drones = useDrones();
  const shown = useSystemNames();
  const entry = target ? drones.find((d) => d.id === target) : undefined;
  const known = entry && shown.text(entry);
  const [typed, setTyped] = useState<string | null>(null);
  const names = useMemo(
    () => [...new Set(drones.map(shown.text))].sort((a, b) => a.localeCompare(b)),
    [drones, shown],
  );
  const pick = (text: string) => {
    if (!text.trim()) {
      setTyped(null);
      onChange(undefined);
      return;
    }
    const hit = systemNamed(drones, text, shown);
    setTyped(hit ? null : text);
    if (hit) onChange(hit.id);
  };
  return (
    <Field
      label="System"
      hint={typed && !names.includes(typed) ? "Pick a name from the list" : undefined}
    >
      {(id) => (
        <>
          <div className="relative">
            {/* The icon gives way to a browser's clear button, and replaces its arrow for the list
                (Chromium's picker indicator, Safari's list button). */}
            <Input
              id={id}
              type="search"
              list={`${id}-names`}
              placeholder="Any system"
              className="peer placeholder-shown:pr-8 [&::-webkit-calendar-picker-indicator]:hidden! [&::-webkit-list-button]:hidden!"
              value={typed ?? known ?? target ?? ""}
              onChange={(e) => pick(e.target.value)}
            />
            <Search
              className="pointer-events-none absolute top-1/2 right-2.5 hidden size-4 -translate-y-1/2 text-muted-foreground peer-placeholder-shown:block"
              aria-hidden
            />
          </div>
          <datalist id={`${id}-names`}>
            {names.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </>
      )}
    </Field>
  );
}

/** What narrows the ledger besides the kind: its state, the loop that decided and the system. */
export function LedgerFilters({
  state,
  loop,
  target,
  loops,
  onState,
  onLoop,
  onTarget,
}: {
  state: LedgerState | undefined;
  loop: string | undefined;
  target: string | undefined;
  /** Decisions per loop; undefined until they are counted. */
  loops: Record<string, number> | undefined;
  onState: (state: LedgerState | undefined) => void;
  onLoop: (loop: string | undefined) => void;
  onTarget: (target: string | undefined) => void;
}) {
  const names = Object.entries(loops ?? {}).sort((a, b) => b[1] - a[1]);
  return (
    <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-1">
      <Field label="Show">
        {(id) => (
          <Select
            id={id}
            className="w-full"
            value={state ?? ""}
            onChange={(e) => onState((e.target.value || undefined) as LedgerState | undefined)}
          >
            {STATES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="Loop">
        {(id) => (
          <Select
            id={id}
            className="w-full"
            value={loop ?? ""}
            onChange={(e) => onLoop(e.target.value || undefined)}
          >
            <option value="">Every loop</option>
            {loop && !loops?.[loop] && <option value={loop}>{loop}</option>}
            {names.map(([name, n]) => (
              <option key={name} value={name}>
                {name} ({n.toLocaleString("en-US")})
              </option>
            ))}
          </Select>
        )}
      </Field>
      <SystemField target={target} onChange={onTarget} />
    </div>
  );
}
