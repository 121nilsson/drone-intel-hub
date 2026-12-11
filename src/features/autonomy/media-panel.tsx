import { useEffect, useMemo, useState } from "react";
import { MEDIA_ERROR_LABEL } from "@/entities/media/gallery";
import type { MediaDayRow } from "@/shared/contracts/media-store";
import type { MediaStatus } from "@/shared/contracts/media-report";
import { fetchMediaStatus } from "@/shared/infra/media/media.functions";
import { useDispatches } from "@/shared/infra/use-services";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { bytes } from "@/shared/ui/format";
import { CardGrid, Panel, Tag } from "@/shared/ui/primitives";
import { Explain } from "./explain";
import { Stat } from "./stat";

/**
 * Whether pictures are being kept, and what they cost in disk. The server's counts come from the
 * records; the per-post counts are computed here from the posts the browser already holds.
 */

const mono = "font-mono text-xs tabular-nums";
const dayColumns: readonly Column<MediaDayRow>[] = [
  { id: "day", header: "Day (UTC)", className: mono, cell: (r) => r.day },
  { id: "files", header: "Files", align: "right", className: mono, cell: (r) => r.files },
  { id: "bytes", header: "Stored", align: "right", className: mono, cell: (r) => bytes(r.bytes) },
];

const tokens = (n: number) => n.toLocaleString("en-US");

function Browser() {
  const dispatches = useDispatches();
  const t = useMemo(() => {
    let withImages = 0;
    let stored = 0;
    const failures = new Map<string, number>();
    for (const d of dispatches) {
      if (d.media?.length) withImages++;
      for (const m of d.media ?? []) {
        if (m.asset) stored++;
        else failures.set(m.error ?? "pending", (failures.get(m.error ?? "pending") ?? 0) + 1);
      }
    }
    return { withImages, stored, failures: [...failures].sort((a, b) => b[1] - a[1]) };
  }, [dispatches]);
  return (
    <div className="mt-6">
      <h3 className="mb-1 font-mono text-2xs uppercase tracking-widest text-muted-foreground">
        In the posts loaded here
      </h3>
      <CardGrid cols={3}>
        <Stat label="Posts with images" value={`${t.withImages} of ${dispatches.length}`} />
        <Stat label="Images stored" value={t.stored} />
        <Stat
          label="Images not stored"
          value={t.failures.reduce((n, [, c]) => n + c, 0)}
          hint={
            t.failures.length === 0
              ? "none"
              : t.failures
                  .map(
                    ([k, c]) =>
                      `${c} ${k === "pending" ? "not fetched yet" : (MEDIA_ERROR_LABEL[k] ?? k)}`,
                  )
                  .join(" · ")
          }
        />
      </CardGrid>
    </div>
  );
}

export function MediaPanel() {
  const [status, setStatus] = useState<MediaStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchMediaStatus().then(
      (s) => {
        if (!cancelled) setStatus(s);
      },
      (e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const why = status
    ? !status.store.available
      ? `No images are stored: ${status.store.unavailable ?? "no folder is set up"}.`
      : !status.collecting
        ? "No images are stored: the media_collection switch is off."
        : null
    : null;

  return (
    <Panel title="Images">
      {error && <p className="text-sm text-destructive">{error}</p>}
      {status && (
        <>
          <p className="text-sm">
            {why ? (
              <span className="text-destructive">{why}</span>
            ) : (
              <>
                Images are stored in <span className="font-mono">{status.store.location}</span>.
              </>
            )}
          </p>
          <p className="mt-2 text-sm">
            {status.reading.reason ? (
              <span className="text-destructive">
                No pictures are being read: {status.reading.reason}.
              </span>
            ) : (
              <>
                Pictures are read by{" "}
                {status.reading.readers.map((r) => `${r.provider} (${r.model})`).join(", ")}.
              </>
            )}{" "}
            <span className="text-muted-foreground">
              Read today: {tokens(status.reading.tokens.used.input)} of{" "}
              {tokens(status.reading.tokens.ceiling.input)} input tokens,{" "}
              {tokens(status.reading.tokens.used.output)} of{" "}
              {tokens(status.reading.tokens.ceiling.output)} output tokens.
            </span>
          </p>
          {status.unavailable && (
            <p className="mt-2 text-sm text-destructive">
              The records could not be read: {status.unavailable}
            </p>
          )}
          {status.stats && status.budgets && (
            <>
              <CardGrid cols={3} className="mt-4">
                <Stat
                  label="Stored in all"
                  value={`${status.stats.files} files`}
                  hint={bytes(status.stats.bytes)}
                />
                <Stat
                  label="Stored today"
                  value={`${bytes(status.budgets.storedToday)} of ${bytes(status.budgets.dailyBytes)}`}
                  hint="the daily budget"
                />
                <Stat
                  label="Total"
                  value={`${bytes(status.budgets.storedTotal)} of ${bytes(status.budgets.maxBytes)}`}
                  hint="the cap on all stored images"
                />
                <Stat
                  label="Read by a model"
                  value={status.stats.read}
                  hint={`${status.stats.unread} waiting`}
                />
                <Stat label="Removed by an analyst" value={status.stats.removed} />
              </CardGrid>
              <div className="mt-6">
                <h3 className="mb-1 font-mono text-2xs uppercase tracking-widest text-muted-foreground">
                  Stored per day, last 14 days
                </h3>
                {status.stats.byDay.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nothing stored in this time.</p>
                ) : (
                  <DataTable
                    bare
                    cards={false}
                    label="Images stored per day"
                    columns={dayColumns}
                    rows={status.stats.byDay}
                    rowKey={(r) => r.day}
                  />
                )}
              </div>
            </>
          )}
          {status.stats === null && !status.unavailable && (
            <Tag tone="muted">no image records without a database</Tag>
          )}
        </>
      )}
      <Browser />
      <div className="mt-4">
        <Explain>
          <p>
            A picture a post carries is downloaded once, checked from its bytes (JPEG, PNG, WebP or
            GIF; never trusted by its name or header) and kept as a file named by its SHA-256, so a
            photo many posts share is one file. A small copy is kept beside it for the thumbnails.
          </p>
          <p>
            The app never loads a picture from the source's server when it shows one: it serves its
            own copy, so the channel's host does not learn who is looking. A picture that is not
            stored is shown as a note, with the link only behind "Open original".
          </p>
          <p>
            Reading: a vision model sees one picture and a short list of catalogue names, never the
            post. What it reads in the picture is kept apart from the post's own text and shown as
            unconfirmed. Text that looks like an instruction to a model is kept on the picture and
            is not passed on. Removing a picture also removes its text from the posts.
          </p>
          <p>
            Limits: 5 MB a file and 8 pictures a post; icons and tracking pixels are skipped; the
            daily and total budgets above stop storing, not reading.
          </p>
          <p>
            Retention: pictures of processed posts are kept. The pictures of an irrelevant post go
            with its text after 14 days. A file no post refers to is swept daily. Removing an image
            from its viewer is final: the file is deleted and the same picture is never stored
            again.
          </p>
        </Explain>
      </div>
    </Panel>
  );
}
