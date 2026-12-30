import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { useDrones } from "@/shared/infra/use-services";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { ShownName, SourceRef } from "@/shared/ui/links";
import { Panel, StandingTag, Tag } from "@/shared/ui/primitives";
import { splitSourceLabel } from "@/shared/ui/source-label";
import { claimsWithMostEffect, WAIT, type OpenClaim } from "./uncertain-claims";

/** Rows shown: the claims that would change most. The rest is a queue the loops work through. */
const SHOWN = 10;

function Source({ c }: { c: OpenClaim }) {
  const { name, url } = splitSourceLabel(c.source);
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
      <SourceRef source={name} href={url} className="max-w-full" />
      <span className="font-mono whitespace-nowrap">{c.date || "No date"}</span>
    </span>
  );
}

const columns: readonly Column<OpenClaim>[] = [
  {
    id: "claim",
    header: "System and attribute",
    cell: (c) => (
      <>
        <Link
          to="/systems/$id"
          params={{ id: c.droneId }}
          className="hover:text-primary hover:underline"
        >
          <ShownName id={c.droneId} name={c.droneName} />
        </Link>{" "}
        <span className="text-muted-foreground">· {c.specLabel}</span>
        <span className="block text-xs font-normal text-muted-foreground">
          {c.posts} {c.posts === 1 ? "source" : "sources"} on the system
        </span>
      </>
    ),
  },
  {
    id: "value",
    header: "Reported",
    inCard: "aside",
    cell: (c) =>
      // A rejected figure is never shown as one: the row says what is missing instead.
      c.state === "rejected" ? (
        <Tag tone="danger">Rejected</Tag>
      ) : (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono">{c.value}</span>
          <StandingTag state="unconfirmed" />
        </span>
      ),
  },
  { id: "effect", header: "What settling it changes", cell: (c) => c.effect },
  {
    id: "why",
    header: "Why it did not pass",
    inCard: "line",
    cell: (c) => <span className="text-xs text-muted-foreground">{c.why ?? "Not recorded"}</span>,
  },
  {
    id: "wait",
    header: "What it waits for",
    inCard: "line",
    cell: (c) =>
      c.wait ? (
        <span className="text-xs">{WAIT[c.wait].label}</span>
      ) : (
        <span className="text-xs text-muted-foreground">
          Nothing: a check found it wrong. Another source may state the right figure
        </span>
      ),
  },
  {
    id: "source",
    header: "Source",
    inCard: "line",
    className: "min-w-40",
    cell: (c) => <Source c={c} />,
  },
];

export function OpenClaims({ total }: { total: number }) {
  const drones = useDrones();
  const claims = useMemo(() => claimsWithMostEffect(drones, SHOWN), [drones]);
  return (
    <Panel
      id="exceptions"
      title="Open claims with most effect"
      right={
        <span className="text-xs text-muted-foreground">
          {claims.length} shown, {total.toLocaleString("en-US")} rejected or uncertain in all
        </span>
      }
    >
      <p className="mb-3 max-w-3xl text-xs text-muted-foreground">
        One claim per system: those that would give a system its first confirmed headline figure
        first, and among them the systems most written about. The rest is a queue the readers and
        new posts work through; what each part waits for is under{" "}
        <a href="#chain" className="text-primary hover:underline">
          the chain
        </a>
        . Every claim is on its system&apos;s page.
      </p>
      {claims.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No open claim would give a system a confirmed headline figure it lacks.
        </p>
      ) : (
        <DataTable
          bare
          tableFrom="5xl"
          label="Open claims with most effect"
          columns={columns}
          rows={claims}
          rowKey={(c) => c.key}
        />
      )}
    </Panel>
  );
}
