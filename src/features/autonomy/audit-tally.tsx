import { pctPrecise } from "@/shared/ui/format";
import { Stat } from "@/shared/ui/stat";

export function Tally({
  label,
  t,
}: {
  label: string;
  t: { answered: number; errors: number; cannotTell: number; upperBound: number };
}) {
  return (
    <Stat
      label={label}
      value={`${t.errors} of ${t.answered}`}
      hint={`wrong${t.answered ? `, at most ${pctPrecise(t.upperBound)}` : ""}; ${t.cannotTell} could not be told`}
    />
  );
}
