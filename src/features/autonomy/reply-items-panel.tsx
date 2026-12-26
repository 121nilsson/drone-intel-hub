import { useMemo } from "react";
import type { ReplyList } from "@/entities/drone/reply-items";
import { useDispatches } from "@/shared/infra/use-services";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { Panel } from "@/shared/ui/primitives";
import { Explain } from "@/shared/ui/explain";
import { replyItemRows, type ReplyListRow } from "./reply-items";

const DAYS = 7;
/** From this share of a list on, the count is marked: a list that loses this much has a fault. */
const HIGH_SHARE = 0.1;

const LABEL: Record<ReplyList, string> = {
  specs: "Figures",
  components: "Parts",
  payloads: "Payloads",
  sensors: "Sensors",
  events: "Events",
  systems: "Systems named",
  systemExtractions: "Readings per system",
};

const mono = "font-mono text-xs tabular-nums";
const columns: readonly Column<ReplyListRow>[] = [
  { id: "list", header: "List", cell: (r) => LABEL[r.list] },
  { id: "listed", header: "Listed", align: "right", className: mono, cell: (r) => r.listed },
  {
    id: "dropped",
    header: "Dropped",
    align: "right",
    className: mono,
    cell: (r) => (
      <span className={r.dropped / r.listed >= HIGH_SHARE ? "text-warning" : undefined}>
        {r.dropped}
        {r.dropped > 0 && ` (${Math.max(1, Math.round((r.dropped / r.listed) * 100))} %)`}
      </span>
    ),
  },
  { id: "posts", header: "Posts it hit", align: "right", className: mono, cell: (r) => r.posts },
];

/**
 * How much of what the models listed the schema dropped because it could not read it. Every part a
 * model named was lost that way for months, and nothing showed it.
 */
export function ReplyItemsPanel({ id }: { id?: string }) {
  const dispatches = useDispatches();
  const { posts, rows, quoteMissing } = useMemo(
    () => replyItemRows(dispatches, new Date(Date.now() - DAYS * 86_400_000).toISOString()),
    [dispatches],
  );
  const listed = rows.filter((r) => r.listed > 0);
  return (
    <Panel id={id} title="What reading lost">
      {posts === 0 ? (
        <p className="text-sm text-muted-foreground">
          No post loaded here has been read with this count in the last {DAYS} days.
        </p>
      ) : (
        <>
          <p className="mb-3 text-sm">
            {posts} {posts === 1 ? "post" : "posts"} read in the last {DAYS} days, of those loaded
            here. {quoteMissing} more{" "}
            {quoteMissing === 1 ? "part, payload or sensor" : "parts, payloads and sensors"} could
            be read and went because they had no quote where one is owed, or one the post does not
            hold.
          </p>
          <DataTable
            bare
            cards={false}
            label="Items the models listed and items dropped as unreadable"
            columns={columns}
            rows={listed}
            rowKey={(r) => r.list}
          />
        </>
      )}
      <div className="mt-4">
        <Explain>
          <p>
            A model answers with lists: figures, parts, payloads and so on. An item without a field
            the system needs is dropped on its own, so one bad item does not cost the whole answer.
            A few are expected. A list that loses a tenth or more is marked, since that is a fault
            in how the answer is read and not in the reports. Nothing is changed by this count.
          </p>
        </Explain>
      </div>
    </Panel>
  );
}
