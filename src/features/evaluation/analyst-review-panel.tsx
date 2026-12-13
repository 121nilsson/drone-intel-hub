import { pct } from "@/shared/ui/format";
import { useMemo } from "react";
import type { ClaimIssue, Drone } from "@/entities/drone/types";
import { GROUND_TEXT, groundAudit } from "@/entities/drone/contradiction-grounds";
import { ListRow, Panel, Tag } from "@/shared/ui/primitives";

function tally(drones: readonly Drone[]) {
  const t = { confirmed: 0, value: 0, unit: 0, system: 0, attribute: 0 };
  for (const d of drones)
    for (const s of d.specs)
      for (const c of s.claims) {
        // A hand-entered correction is the analyst's own claim, not a verdict on a report.
        if (!c.review || c.extractionEngine === "analyst") continue;
        if (c.review.verdict === "confirmed") t.confirmed++;
        else t[c.review.issue ?? "value"]++;
      }
  return t;
}

/** The reasons a claim was ruled out, as the summary counts them. */
const ISSUE_COUNT: Record<ClaimIssue, string> = {
  value: "wrong figure",
  unit: "wrong unit or parse",
  system: "about another system",
  attribute: "about another attribute",
};

/**
 * What analysts' claim verdicts have taught the automation, and how the contradiction check's
 * grounds hold up against them. The audit is a spot check: the check's bar no longer moves with it.
 */
export function AnalystReviewPanel({ drones }: { drones: readonly Drone[] }) {
  const t = useMemo(() => tally(drones), [drones]);
  const audit = useMemo(
    () => [...groundAudit(drones)].sort(([, a], [, b]) => b.outliers - a.outliers),
    [drones],
  );
  const total = t.confirmed + t.value + t.unit + t.system + t.attribute;
  return (
    <Panel title="Analyst claim reviews">
      <p className="text-sm text-muted-foreground">
        {total === 0
          ? "No claim has been reviewed yet. Open a source chip under a spec on a system page to confirm or reject it."
          : `${t.confirmed} confirmed · ${t.value} ${ISSUE_COUNT.value} · ${t.unit} ${ISSUE_COUNT.unit} · ${t.system} ${ISSUE_COUNT.system} · ${t.attribute} ${ISSUE_COUNT.attribute}.`}
      </p>
      <p className="mt-2 text-xs text-muted-foreground">
        Every review is scored as ground truth: rule sandboxes, shadow scoring and this page's
        evaluation all score the heuristic against it, and it is replayed as a regression test. The
        contradiction check sets a report aside only on machine evidence (a failed check, an earned
        objection, a confirmed pick, or independent outlets); the list below shows how each ground
        has fared against reviews, and nothing reads it to act.
      </p>
      {audit.length > 0 && (
        <ul className="mt-3 divide-y divide-border border-t border-border">
          {audit.map(([ground, a]) => {
            const n = a.agreed + a.disagreed;
            return (
              <ListRow
                key={ground}
                title={ground === "none" ? "before grounds were required" : GROUND_TEXT[ground]}
                subtitle={`${a.outliers} set aside · ${n} reviewed${n ? ` · ${pct(a.agreed / n)} agreed` : ""}`}
                meta={
                  <Tag tone={a.disagreed > 0 ? "danger" : "muted"} mono>
                    {ground}
                  </Tag>
                }
              />
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
