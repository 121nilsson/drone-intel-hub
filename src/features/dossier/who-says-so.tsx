import { Megaphone } from "lucide-react";
import { useMemo } from "react";
import type { Drone } from "@/entities/drone/types";
import { useDispatches } from "@/shared/infra/use-services";
import { Panel } from "@/shared/ui/primitives";
import { loadedCounts, reportSides, type SideRow } from "./report-sides";
import { useSourceProfiles } from "./source-profiles";
import { useArchiveReports } from "./use-archive-reports";

const count = (n: number, one: string) =>
  `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;

/** Outlets named on a side's line; the rest are counted. */
const NAMED = 4;

const outletsText = (row: SideRow) => {
  const rest = row.outlets.length - NAMED;
  const named = row.outlets.slice(0, rest > 1 ? NAMED : undefined).map((o) => o.name);
  return named.join(", ") + (rest > 1 ? ` and ${rest} more` : "");
};

/** Reports about the system by the side of their source, over the whole archive when it can be counted. */
export function WhoSaysSo({ drone }: { drone: Drone }) {
  const archive = useArchiveReports(drone);
  const dispatches = useDispatches();
  const profiles = useSourceProfiles();
  const counts = useMemo(
    () => (archive.state === "counted" ? archive.counts : loadedCounts(drone, dispatches)),
    [archive, drone, dispatches],
  );
  const { posts, outlets, sides } = useMemo(
    () => reportSides(counts, profiles),
    [counts, profiles],
  );
  const loadedOnly = archive.state === "unavailable";
  // A side the catalogue is often asked about is listed at zero too; the others only when used.
  const shown = sides.filter((s) => s.posts > 0 || s.id === "ukrainian" || s.id === "russian");
  return (
    <Panel
      icon={Megaphone}
      title="Who says so"
      right={
        <span className="text-xs text-muted-foreground">
          {loadedOnly ? "Loaded posts only" : "Whole archive"}
        </span>
      }
    >
      {archive.state === "counting" ? (
        <p className="text-sm text-muted-foreground">Counting the archive…</p>
      ) : posts === 0 ? (
        <p className="text-sm text-muted-foreground">
          {loadedOnly
            ? "None of the posts loaded here names this system. The archive could not be counted."
            : "No post in the archive is filed under this system."}
        </p>
      ) : (
        <>
          <p className="text-sm">
            {count(posts, "post")} from {count(outlets, "outlet")}
            {loadedOnly && ", among the newest posts only: the archive could not be counted"}.
          </p>
          <ul aria-label="Posts by side" className="mt-3 space-y-3">
            {shown.map((row) => (
              <li key={row.id}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span>{row.label}</span>
                  <span className="font-mono text-xs tabular-nums">{count(row.posts, "post")}</span>
                </div>
                <span
                  aria-hidden
                  className="mt-1 block h-1.5 overflow-hidden rounded-full bg-secondary"
                >
                  <span
                    className="block h-full rounded-full bg-primary"
                    style={{ width: `${(row.posts / posts) * 100}%` }}
                  />
                </span>
                {row.posts > 0 && (
                  <p className="mt-1 text-xs text-muted-foreground">{outletsText(row)}</p>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">
            Who writes about the system, by the side stored for each source. It does not confirm a
            figure.
          </p>
        </>
      )}
    </Panel>
  );
}
