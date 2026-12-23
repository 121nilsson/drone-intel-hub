import { useState } from "react";
import { Switch } from "@/components/ui/switch";
import type { OutputBudget } from "@/shared/contracts/ai-budget";
import type { IncidentReaderStatus } from "@/shared/contracts/incidents";
import type { SwitchState } from "@/shared/contracts/switches-report";
import { setSwitch } from "@/shared/infra/autonomy/switches.functions";
import { fetchIncidentReader } from "@/shared/infra/incidents/reader.functions";
import { Panel, Tag } from "@/shared/ui/primitives";
import { useSwitches } from "./use-operations-status";
import { useShared } from "./use-shared-load";

/**
 * The incident reader and its button: whether it is on, why it writes nothing when it does not,
 * how it did on posts whose answer is known, and what it has left to read and to spend.
 */

const SWITCH = "incident_reading";
const n = (v: number) => v.toLocaleString("en-US");

function stateOf(s: SwitchState, status: IncidentReaderStatus | null) {
  if (s.button?.offBecause === "environment")
    return { tag: "off", tone: "warning", why: `${s.env}=off in the environment overrides this.` };
  if (s.button?.offBecause === "unreadable")
    return {
      tag: "unknown",
      tone: "warning",
      why: "Its setting could not be read from the database. Nothing is read until it can be.",
    };
  if (!s.on) return { tag: "off", tone: "muted", why: "It has not been switched on." };
  if (status?.stopped)
    return { tag: "on, not reading", tone: "warning", why: `Not reading: ${status.stopped}.` };
  if (status?.newPostsWait)
    return { tag: "on, archive only", tone: "warning", why: status.newPostsWait };
  return { tag: "on", tone: "success", why: "It reads every 15 minutes." };
}

function Spend({ label, budget }: { label: string; budget: OutputBudget }) {
  return (
    <Row label={label}>
      {n(budget.used)} of {n(budget.ceiling)} output tokens
      {budget.percent !== undefined && `, ${budget.percent}% of the account's day`}
    </Row>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-x-4 border-t border-border py-2 sm:grid-cols-[14rem_1fr]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 tabular-nums">{children}</dd>
    </div>
  );
}

function Controls({ status }: { status: IncidentReaderStatus }) {
  const { standing: s, bar } = status;
  if (!s.answered)
    return <>Not asked yet. They are asked on the first run after it is switched on.</>;
  return (
    <>
      {s.found} of {s.incidentPosts} incidents found (needs {Math.round(bar.foundShare * 100)} %),{" "}
      {s.invented} invented on {s.traps} posts without one (at most {bar.maxInvented})
      {s.answered < s.controls && `; ${s.answered} of ${s.controls} answered`}
      {s.failed.length > 0 && (
        <span className="block text-muted-foreground">Wrong on {s.failed.join("; ")}</span>
      )}
    </>
  );
}

export function IncidentReaderPanel({ id }: { id?: string }) {
  const switches = useSwitches();
  const reader = useShared("ops:incident-reader", fetchIncidentReader);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setting = switches.data?.switches.find((s) => s.name === SWITCH);
  const status = reader.data;
  const state = setting && stateOf(setting, status);
  const failed = error ?? switches.error ?? reader.error;

  const change = async (on: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await setSwitch({ data: { name: SWITCH, on } });
      switches.reload();
      reader.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel id={id} title="Incident reading">
      <p className="text-xs text-muted-foreground">
        A model reads reports worded like an attack and copies out strikes, shootdowns, sightings
        and captures for the Events page.
      </p>
      {failed && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error ? "Not changed" : "Could not be read"}: {failed}
        </p>
      )}
      {!setting && !failed && <p className="mt-2 text-xs text-muted-foreground">Loading…</p>}
      {setting && state && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <Switch
            aria-label="Read incidents"
            checked={setting.on}
            disabled={
              busy ||
              (!!setting.button?.offBecause && setting.button.offBecause !== "not_switched_on")
            }
            onCheckedChange={change}
          />
          <Tag tone={state.tone as "success" | "warning" | "muted"} mono>
            {state.tag}
          </Tag>
          <span className="min-w-0">{state.why}</span>
        </div>
      )}
      {status && (
        <dl className="mt-3 text-sm">
          <Row label="Reads with">
            {status.reader ? `${status.reader.provider}, ${status.reader.model}` : "no provider"}
          </Row>
          <Row label="Posts with a known answer">
            <Controls status={status} />
          </Row>
          <Row label="New posts waiting">{n(status.waiting)}</Row>
          <Row label={`Older posts, ${status.backfillDays} days back`}>
            {n(status.backfillLeft)} left
            {status.backfillLeft > 0 && status.queued > status.queueLimit && (
              <>
                {" "}
                · wait while more than {status.queueLimit} posts are in the ordinary queue (
                {n(status.queued)} now)
              </>
            )}
          </Row>
          <Row label="Against the main extraction">
            {status.agreement.placed
              ? `${n(status.agreement.placedFound)} of ${n(status.agreement.placed)} events with a place found again; the others stay, marked`
              : "No event with a place has had all its posts read yet"}
          </Row>
          <Spend label="Used today, new posts" budget={status.today} />
          <Spend label="Used today, older posts" budget={status.backfill} />
        </dl>
      )}
    </Panel>
  );
}
