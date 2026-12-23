import type { FamilyAttribute } from "@/entities/drone/family-figures";
import { SystemChip } from "@/shared/ui/links";
import { Tag, StandingTag } from "@/shared/ui/primitives";
import { backing } from "./family-figures-text";
import { grouped } from "@/shared/ui/format";

/**
 * A family's figures by variant (entities/drone/family-figures.ts): the pieces the key figures and
 * the specification table share. Each variant's line carries its own consensus value and state, so
 * a disputed or unconfirmed figure reads as such per variant and no line reads as the family's.
 */

/** One line per variant: its name, its consensus figure and its state. */
export function VariantLines({ attribute }: { attribute: FamilyAttribute }) {
  return (
    <ul className="space-y-0.5 text-xs">
      {attribute.lines.map((l) => (
        <li
          key={l.id}
          className="flex flex-wrap items-baseline gap-x-2"
          data-testid={`variant-line-${l.id}`}
        >
          <SystemChip id={l.id} name={l.name} />
          <span className="font-mono text-primary">{grouped(l.consensus.display)}</span>
          <span className="text-muted-foreground">{backing(l)}</span>
          {l.consensus.disputed && <StandingTag state="disputed" />}
          {l.consensus.unconfirmed && <StandingTag state="unconfirmed" />}
        </li>
      ))}
    </ul>
  );
}
