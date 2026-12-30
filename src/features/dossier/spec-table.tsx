import { useMemo } from "react";
import { capabilityOf } from "@/entities/drone/capabilities";
import { familyFigures, familyGroups } from "@/entities/drone/family-figures";
import { groupSpecs } from "@/entities/drone/spec-groups";
import { specIdentity } from "@/entities/drone/claim-review";
import { type Drone, type SpecAttribute } from "@/entities/drone/types";
import { useSystemNames } from "@/shared/infra/use-services";
import { Eyebrow } from "@/shared/ui/primitives";
import { KeyFigures } from "./key-figures";
import { rangeText } from "./family-figures-text";
import { VariantLines } from "./family-figures-view";
import { useConsensusOptions } from "./figure-change";
import { useClaimSheet } from "./use-claim-sheet";

/**
 * The consensus table. A family (Geran) reports its variants' figures - a range and one line per
 * variant - and keeps the figures filed on the family itself in a section of their own, with no
 * consensus headline: the piston and the jet reported under one name are not one aircraft's speed.
 * Any other entry, and a family none of whose variants holds a figure, gets the plain table.
 */
export function SpecTable({ drone, catalog = [] }: { drone: Drone; catalog?: readonly Drone[] }) {
  const options = useConsensusOptions(drone);
  const names = useSystemNames();
  const family = useMemo(
    () => familyFigures(drone, catalog, options, names.of),
    [drone, catalog, options, names.of],
  );
  if (!family) return <OwnSpecTable drone={drone} />;
  return (
    <div className="space-y-6" data-testid="family-specs">
      <section aria-label="Figures by variant">
        <Eyebrow>By variant ({family.variants.map((v) => v.name).join(", ")})</Eyebrow>
        {familyGroups(family).map((g) => (
          <div key={g.id} className="mt-3">
            <Eyebrow>{g.label}</Eyebrow>
            <ul className="divide-y divide-border">
              {g.attributes.map((a) => (
                <li key={a.spec.key} className="py-2" data-testid={`family-spec-${a.spec.key}`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-sm">{a.spec.label}</span>
                    <span className="font-mono text-primary">
                      {rangeText(a)}
                      {a.range && (
                        <span className="ml-2 text-xs text-muted-foreground">
                          across {a.lines.length} variants
                        </span>
                      )}
                    </span>
                  </div>
                  <VariantLines attribute={a} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
      {drone.specs.length > 0 && (
        <section aria-label="Reported for the family as a whole">
          <Eyebrow>Reported for the family as a whole</Eyebrow>
          <p className="text-xs text-muted-foreground">
            Posts that name the family and not one variant. These are reports, not a figure for any
            one aircraft, so no consensus is shown.
          </p>
          <FamilyReports drone={drone} />
        </section>
      )}
    </div>
  );
}

/** What was filed on the family itself: the claims of each attribute, with no figure over them. */
function FamilyReports({ drone }: { drone: Drone }) {
  const { chips, sheet } = useClaimSheet(drone, useConsensusOptions());
  return (
    <>
      {groupSpecs(drone.specs).map((g) => (
        <div key={g.id} className="mt-3">
          <Eyebrow>{g.label}</Eyebrow>
          <ul className="divide-y divide-border">
            {g.specs.map((s, i) => (
              <li key={`${specIdentity(s)}|${i}`} className="py-2" data-testid={`spec-${s.key}`}>
                <p className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  {s.label}
                  <span className="font-mono text-xs text-muted-foreground">
                    {s.claims.length} report{s.claims.length === 1 ? "" : "s"}
                  </span>
                </p>
                {chips(s)}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {sheet}
    </>
  );
}

function OwnSpecTable({ drone }: { drone: Drone }) {
  const options = useConsensusOptions(drone);
  const { chips, sheet } = useClaimSheet(drone, options);
  const figures = useMemo(
    () => new Map(drone.specs.map((s) => [s, capabilityOf(s, options)])),
    [drone.specs, options],
  );
  // This index is just a React key for the displayed row, never a claim placement.
  const rowKeys = useMemo(
    () => new Map(drone.specs.map((s, i) => [s, `${specIdentity(s)}|${i}`])),
    [drone.specs],
  );
  // What sources disagree on is read first; every attribute has one row, there or in its group.
  const sections = useMemo(() => {
    const disputed = (s: SpecAttribute) => !!figures.get(s)?.figure.disputed;
    const first = groupSpecs(drone.specs)
      .flatMap((g) => g.specs)
      .filter(disputed);
    return [
      ...(first.length ? [{ id: "disputed", label: "Disputed", specs: first }] : []),
      ...groupSpecs(drone.specs.filter((s) => !disputed(s))),
    ];
  }, [drone.specs, figures]);
  return (
    <>
      <KeyFigures
        sections={sections}
        read={(s) => figures.get(s) ?? capabilityOf(s, options)}
        rowKey={(s) => rowKeys.get(s)!}
        chips={chips}
      />
      {sheet}
    </>
  );
}
