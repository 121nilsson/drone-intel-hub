import { useEffect, useState } from "react";
import type { ProviderBudget } from "@/shared/contracts/ai-budget";
import { directions } from "@/entities/ops/ai-budget";
import { useServices } from "@/shared/infra/use-services";
import { Panel } from "@/shared/ui/primitives";

const amount = (n: number) => n.toLocaleString("en", { maximumFractionDigits: 2 });
const utc = (iso: string) => iso.slice(0, 16).replace("T", " ") + " UTC";

export function BudgetPanel() {
  const { budgetSummary } = useServices();
  const [rows, setRows] = useState<ProviderBudget[]>([]);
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
  return (
    <Panel title="Provider budgets">
      {failed && (
        <p role="alert">
          Budget refresh failed. Any displayed balances are from the last successful read.
        </p>
      )}
      <p className="mb-3 text-xs text-muted-foreground">
        Account units are weighted and shared across providers on that account. Provider caps use
        raw tokens. Balances include pending estimates.
      </p>
      <div className="grid gap-3 lg:grid-cols-2">
        {rows.map((row) => (
          <div key={row.provider} className="border border-border p-3 text-xs">
            <h3 className="mb-2 font-mono text-accent">
              {row.provider} / {row.account}
            </h3>
            {"error" in row ? (
              <p role="alert">{row.error}. Capped calls are paused.</p>
            ) : (
              <>
                {directions.map((dir) => {
                  const { daily, rawRemaining } = row.limits[dir];
                  if (!daily && rawRemaining === null) return null;
                  return (
                    <div key={dir} className="mb-2">
                      <strong className="uppercase">{dir}</strong>
                      {daily && (
                        <p>
                          {amount(daily.remaining)} of {amount(daily.allowance)} left today ·{" "}
                          {amount(daily.weeklyRemaining)} left this week
                        </p>
                      )}
                      {rawRemaining !== null && <p>{amount(rawRemaining)} raw tokens left today</p>}
                      {(daily?.remaining === 0 || rawRemaining === 0) && (
                        <p className="text-accent">
                          Exhausted until{" "}
                          {utc(daily?.weeklyRemaining === 0 ? row.nextWeek : row.nextDay)}
                        </p>
                      )}
                    </div>
                  );
                })}
                <p className="text-muted-foreground">
                  Day resets {utc(row.nextDay)} · Week resets {utc(row.nextWeek)}
                </p>
                {row.estimated && <p>Estimated opening balance for the first week</p>}
                {row.incomplete > 0 && <p>{row.incomplete} attempts with incomplete usage</p>}
              </>
            )}
          </div>
        ))}
      </div>
    </Panel>
  );
}
