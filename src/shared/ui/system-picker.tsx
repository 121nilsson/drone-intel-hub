import { useMemo, useState } from "react";
import { evidenceOf, evidenceText } from "@/entities/drone/evidence";
import { findSystems } from "@/entities/drone/find-systems";
import type { Drone } from "@/entities/drone/types";
import { useSystemNames } from "@/shared/infra/use-services";
import { SearchInput } from "./fields";
import { Btn } from "./primitives";

/** Finds a system by name: a list of 1,500 names is searched, not scrolled. */
export function SystemPicker({
  label,
  options,
  onPick,
  placeholder = "Name of another system…",
}: {
  label: string;
  options: readonly Drone[];
  onPick: (id: string) => void;
  placeholder?: string;
}) {
  const [typed, setTyped] = useState("");
  const names = useSystemNames();
  const found = useMemo(
    () => findSystems(options, typed, { nameOf: names.of }),
    [options, typed, names],
  );
  return (
    <div className="space-y-1.5">
      <SearchInput label={label} value={typed} onChange={setTyped} placeholder={placeholder} />
      {typed.trim() && (
        <ul aria-label={`${label}: matches`} className="divide-y divide-border inset-panel">
          {found.map((d) => (
            <li key={d.id}>
              <Btn
                variant="quiet"
                onClick={() => {
                  setTyped("");
                  onPick(d.id);
                }}
                className="h-auto w-full flex-wrap justify-between gap-x-3 py-1.5 text-left whitespace-normal"
              >
                <span className="min-w-0 font-medium">
                  {names.of(d)}
                  {names.original(d.id) && (
                    <span className="ml-2 font-mono text-xs text-muted-foreground">
                      {names.original(d.id)}
                    </span>
                  )}
                </span>
                <span className="font-mono text-xs text-muted-foreground">
                  {d.domain} · {evidenceText(evidenceOf(d))}
                </span>
              </Btn>
            </li>
          ))}
          {!found.length && (
            <li className="px-3 py-2 text-sm text-muted-foreground">No system by that name.</li>
          )}
        </ul>
      )}
    </div>
  );
}
