import { f1Bound } from "@/entities/drone/wilson";
import { Card, Tag, Eyebrow } from "@/shared/ui/primitives";
import type { Prf, ReferenceCoverage } from "@/shared/infra/evaluation/evaluation";
import { pct } from "@/shared/ui/format";

export function Kpi({ label, v }: { label: string; v: Prf }) {
  const bound = f1Bound(v);
  return (
    <Card className="p-3">
      <Eyebrow as="div">{label}</Eyebrow>
      <div className="mt-1 text-2xl font-semibold">F1 {v.f1.toFixed(2)}</div>
      <div className="font-mono text-xs text-muted-foreground">
        P {pct(v.precision)} · R {pct(v.recall)}
      </div>
      <div className="font-mono text-xs text-muted-foreground">
        {bound
          ? `${bound.lower.toFixed(2)} to ${bound.upper.toFixed(2)}, ${bound.cases} cases`
          : "no cases"}
      </div>
    </Card>
  );
}

/** Reference coverage beside a score: how much of what it was measured over is actually verified. */
export function Coverage({ c }: { c: ReferenceCoverage }) {
  return (
    <Tag tone={c.ratio >= 0.7 ? "success" : c.ratio >= 0.3 ? "warning" : "danger"} mono>
      ref {pct(c.ratio)} of {c.scored}
    </Tag>
  );
}
