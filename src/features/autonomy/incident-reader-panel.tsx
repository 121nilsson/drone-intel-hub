import type { OutputBudget } from "@/shared/contracts/ai-budget";
import type { IncidentReaderStatus } from "@/shared/contracts/incidents";
import { fetchIncidentReader } from "@/shared/infra/incidents/reader.functions";
import { Panel } from "@/shared/ui/primitives";
import { ButtonSwitch, type SwitchSays } from "./button-switch";
import { useShared } from "./use-shared-load";

/**
 * The incident reader and its button: whether it is on, why it writes nothing when it does not,
 * how it did on posts whose answer is known, and what it has left to read and to spend.
 */

const n = (v: number) => v.toLocaleString("en-US");

/** What the loop does while it is on. */
function saysOf(status: IncidentReaderStatus | null): SwitchSays {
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
  const reader = useShared("ops:incident-reader", fetchIncidentReader);
  const status = reader.data;

  return (
    <Panel id={id} title="Incident reading">
      <p className="text-xs text-muted-foreground">
        A model reads reports worded like an attack and copies out strikes, shootdowns, sightings
        and captures for the Events page.
      </p>
      <ButtonSwitch
        name="incident_reading"
        label="Read incidents"
        says={saysOf(status)}
        failed={reader.error}
        onChanged={reader.reload}
      />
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
