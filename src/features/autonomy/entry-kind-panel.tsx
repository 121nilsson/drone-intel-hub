import { ENTRY_KINDS } from "@/entities/drone/entry-kind";
import type { EntryKind } from "@/entities/drone/types";
import type { EntryKindStatus } from "@/shared/contracts/entry-kind";
import { fetchEntryKind } from "@/shared/infra/identity/entry-kind.functions";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { TimeAgo } from "@/shared/ui/time-ago";
import { Panel, Tag } from "@/shared/ui/primitives";
import { ButtonSwitch, type SwitchSays } from "./button-switch";
import { useShared } from "./use-shared-load";

/**
 * The two readers that say what an entry is, and their button: how often each was wrong with each
 * answer on names whose kind is known, which answers therefore count, and what was decided.
 */

const ANSWER: Record<EntryKind, string> = {
  unmanned: "Unmanned",
  counter_uas: "Counter-UAS",
  other: "Another product",
  not_a_system: "No system",
};
const n = (v: number) => v.toLocaleString("en-US");
const percent = (v: number) => `${(v * 100).toFixed(1)} %`;
const modelOf = (reader: string) => reader.split("/").at(-1) ?? reader;

function saysOf(s: EntryKindStatus | null): SwitchSays {
  if (s && s.readers.length < 2)
    return {
      tag: "on, not reading",
      tone: "warning",
      why: "It needs two AI readers from different model families.",
    };
  const votes = s && ENTRY_KINDS.filter((k) => s.readers.every((r) => s.standing[r]?.[k].votes));
  if (votes && !votes.length)
    return {
      tag: "on, measuring",
      tone: "warning",
      why: "The readers are asked names whose kind is known. Nothing is decided until both have earned a vote for an answer.",
    };
  return { tag: "on", tone: "success", why: "It reads every 6 hours." };
}

const Taken = ({ made, takenBack }: { made: number; takenBack: number }) => (
  <>
    {n(made)}, {n(takenBack)} taken back
  </>
);

const columns = (status: EntryKindStatus): Column<EntryKind>[] => [
  { id: "answer", header: "Answer", cell: (k) => ANSWER[k] },
  ...status.readers.map((r): Column<EntryKind> => ({
    id: r,
    header: modelOf(r),
    cell: (k) => {
      const s = status.standing[r]?.[k];
      return s?.decided
        ? `${s.errors} wrong of ${s.decided}, at most ${percent(s.bound)}`
        : "not given yet";
    },
  })),
  {
    id: "counts",
    header: "Counts",
    inCard: "aside",
    cell: (k) =>
      status.readers.every((r) => status.standing[r]?.[k].votes) ? (
        <Tag tone="success">yes</Tag>
      ) : (
        <Tag tone="muted">not yet</Tag>
      ),
  },
];

export function EntryKindPanel({ id }: { id?: string }) {
  const kind = useShared("ops:entry-kind", fetchEntryKind);
  const status = kind.data;
  return (
    <Panel id={id} title="What each entry is">
      <p className="text-xs text-muted-foreground">
        Two models from different families read the reports filed under an entry without a scope and
        say whether it is unmanned, counter-UAS, another product or no system. Both must agree, each
        quoting a report.
      </p>
      <ButtonSwitch
        name="identity_kind"
        label="Read what entries are"
        says={saysOf(status)}
        failed={kind.error}
        onChanged={kind.reload}
      />
      {status && status.readers.length > 1 && (
        <>
          <div className="mt-3 text-xs tabular-nums">
            <DataTable
              bare
              label="Names whose kind is known"
              columns={columns(status)}
              rows={[...ENTRY_KINDS]}
              rowKey={(k) => k}
            />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            How often each was wrong when it gave that answer, on names whose kind Wikidata gives,
            in the last {status.bar.windowDays} days. An answer counts when both have given it at
            least {status.bar.controls} times and are proven under {percent(status.bar.budget)}{" "}
            wrong. The proof is 95 % sure for one look, and is read after every run.
          </p>
          <p className="mt-2 text-sm tabular-nums">
            Scopes set: <Taken {...status.scoped} />. Entries retired: <Taken {...status.retired} />
            . Without a scope: {n(status.open)}, of which {n(status.read)} read.
          </p>
          {status.lastRun && (
            <p className="mt-1 text-xs text-muted-foreground">
              Last run <TimeAgo iso={status.lastRun.at} />: {status.lastRun.reason}
            </p>
          )}
        </>
      )}
    </Panel>
  );
}
