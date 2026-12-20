import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { FleetRow } from "@/entities/ops/ai-performance";
import { StatusBadges } from "./performance/status-badges";
import { directions } from "@/entities/ops/ai-budget";
import { useServices } from "@/shared/infra/use-services";
import { Panel } from "@/shared/ui/primitives";

const amount = (n: number) => n.toLocaleString("en", { maximumFractionDigits: 2 });
const utc = (iso: string) => iso.slice(0, 16).replace("T", " ") + " UTC";

/** `bare`: without a panel of its own, inside a fold of another panel. */
export function BudgetPanel({ bare = false, id }: { bare?: boolean; id?: string } = {}) {
  const { budgetSummary } = useServices();
  const [rows, setRows] = useState<FleetRow[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!budgetSummary) return;
    let active = true;
    const refresh = async () => {
      try {
        const result = await budgetSummary();
        if (active) {
          setRows(result);
          setFailed(false);
        }
      } catch {
        if (active) setFailed(true);
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 60000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [budgetSummary]);
  if (!rows.length && !failed) return null;
  const body = (
    <>
      {failed && (
        <p role="alert">
          Budget refresh failed. Any displayed balances are from the last successful read.
        </p>
      )}
      <p className="mb-3 text-xs text-muted-foreground">
        Account units are weighted and shared across providers on that account. Provider caps use
        raw tokens. Balances include pending estimates.
      </p>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {rows.map((row) => (
          <div key={row.provider} className="inset-panel p-3 text-xs">
            <h3 className="mb-2 flex flex-wrap items-center justify-between gap-1 font-mono text-foreground">
              {row.provider} / {row.account}
              <StatusBadges row={row} />
            </h3>
            {"error" in row ? (
              <p role="alert">{row.error}. Capped calls are paused.</p>
            ) : (
              row.status && (
                <>
                  {directions.map((dir) => {
                    const { daily, rawRemaining } = row.status!.limits[dir];
                    if (!daily && rawRemaining === null) return null;
                    return (
                      <div key={dir} className="mb-2">
                        <span className="font-medium capitalize">{dir}</span>
                        {daily && (
                          <p>
                            {amount(daily.remaining)} of {amount(daily.allowance)} left today ·{" "}
                            {amount(daily.weeklyRemaining)} left this week
                            <span className="mt-1 block h-1 bg-muted">
                              <span
                                className="block h-full bg-primary"
                                style={{
                                  width: daily.allowance
                                    ? Math.min(100, (daily.remaining / daily.allowance) * 100) + "%"
                                    : "0%",
                                }}
                              />
                            </span>
                          </p>
                        )}
                        {rawRemaining !== null && (
                          <p>{amount(rawRemaining)} raw tokens left today</p>
                        )}
                        {(daily?.remaining === 0 || rawRemaining === 0) && (
                          <p className="text-warning">
                            Exhausted until{" "}
                            {utc(
                              daily?.weeklyRemaining === 0
                                ? row.status!.nextWeek
                                : row.status!.nextDay,
                            )}
                          </p>
                        )}
                      </div>
                    );
                  })}
                  <p className="text-muted-foreground">
                    Day resets {utc(row.status!.nextDay)} · Week resets {utc(row.status!.nextWeek)}
                  </p>
                  {row.status.estimated && <p>Estimated opening balance for the first week</p>}
                  {row.status.incomplete > 0 && (
                    <p>{row.status.incomplete} attempts with incomplete usage</p>
                  )}
                </>
              )
            )}
          </div>
        ))}
      </div>
    </>
  );
  if (bare) return <div className="space-y-3">{body}</div>;
  return (
    <Panel
      id={id}
      title="Provider budgets"
      right={
        <Link to="/ai-performance" className="text-xs text-primary">
          View charts →
        </Link>
      }
    >
      {body}
    </Panel>
  );
}
