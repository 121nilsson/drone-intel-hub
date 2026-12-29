import type { Drone } from "@/entities/drone/types";
import type { OrganisationIndex } from "@/entities/drone/organisation-country";
import { dealNodeId } from "@/entities/link-graph/address";
import { dealQuote } from "@/entities/procurement/deal-kind";
import { dealBuyers, type Deal } from "@/entities/procurement/deals";
import {
  isProductionFigure,
  presentAmount,
  procurementSource,
  splitBuyer,
  supplierCountry,
  type SupplierWitnesses,
} from "@/entities/procurement/display";
import { LINKED_BY_HEADLINE, procurementSystemRefs } from "@/entities/procurement/presentation";
import { isUnknown } from "@/entities/procurement/same-deal";
import type { Procurement } from "@/entities/procurement/types";
import { CountryBadge } from "@/shared/ui/country-badge";
import { monthYear } from "@/shared/ui/format";
import { ExploreLink, SourceRef, SystemChip } from "@/shared/ui/links";
import { Num, Tag } from "@/shared/ui/primitives";
import { RowToggle } from "@/shared/ui/row-toggle";
import { TimeAgo } from "@/shared/ui/time-ago";
import { isParties, type DealReading, type DealTab } from "./procurement-state";

/** A field the report did not state, shown quietly so the stated ones stand out. */
const Unstated = ({ children }: { children: string }) => (
  <span className="italic text-muted-foreground/70">{children}</span>
);

export interface DealContext {
  drones: Drone[];
  orgs: OrganisationIndex;
  witnesses: SupplierWitnesses;
  read: DealReading;
  open: ReadonlySet<string>;
  toggle: (id: string) => void;
}

/** Where the supplier is: the catalogue's reading, else the report's, never the buyer's own country. */
function SupplierCountryCell({ c, orgs, witnesses }: { c: Procurement } & DealContext) {
  const s = supplierCountry(c, orgs, witnesses);
  if (!s) return <Unstated>Country unknown</Unstated>;
  if (s.basis === "buyerOnly" || s.basis === "postOnly")
    return (
      <span
        className="italic text-muted-foreground/70"
        title={
          s.basis === "buyerOnly"
            ? `The report gives ${s.country}, which is the buyer's country and nothing else supports it as the supplier's.`
            : `${s.country} was stored before the supplier was read: it is the country of a system in the same report.`
        }
      >
        Country unconfirmed
      </span>
    );
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      <CountryBadge code={s.country} />
      <span className="text-muted-foreground/70" title={s.detail}>
        {s.basis === "organisation" ? s.detail : "from the report"}
      </span>
    </span>
  );
}

export function Supplier({ d, tab, ctx }: { d: Deal; tab: DealTab; ctx: DealContext }) {
  const c = d.contract;
  const named = !isUnknown(c.company);
  const name = named ? c.company : isParties(tab) ? "Supplier not stated" : "Not named";
  return (
    <div className="relative flex min-w-0 items-start gap-2">
      <span className="flex h-5 items-center">
        <RowToggle
          open={ctx.open.has(c.id)}
          onToggle={() => ctx.toggle(c.id)}
          controls={`deal-${c.id}`}
          label={`What the reports say about ${named ? c.company : "this deal"}, ${presentAmount(c).text}`}
        />
      </span>
      <div className="min-w-0">
        <p className="font-medium">{named ? name : <Unstated>{name}</Unstated>}</p>
        {named && isParties(tab) && (
          <p className="mt-0.5 font-mono text-xs text-muted-foreground">
            <SupplierCountryCell c={c} {...ctx} />
          </p>
        )}
        {d.stage === "open" && (
          <Tag tone="warning" className="mt-1" title="Planned, possible or up for approval">
            not signed yet
          </Tag>
        )}
        {isProductionFigure(c) && (
          <Tag className="mt-1" title="A production rate or capacity, not a contract">
            production figure
          </Tag>
        )}
      </div>
    </div>
  );
}

export function Buyer({ d, tab }: { d: Deal; tab: DealTab }) {
  const c = d.contract;
  // A supplier read as its own buyer names no buyer.
  const named = dealBuyers(c).length > 0;
  const buyer = splitBuyer(c.customer);
  return (
    <>
      <p>
        {named ? (
          buyer.name
        ) : (
          <Unstated>{isParties(tab) ? "Buyer not stated" : "Not named"}</Unstated>
        )}
      </p>
      {named && buyer.rest && <p className="mt-0.5 text-xs text-muted-foreground">{buyer.rest}</p>}
      {c.program && <p className="mt-0.5 text-xs text-muted-foreground">{c.program}</p>}
    </>
  );
}

/** What is bought: the systems the report names, and how many and when where it says so. */
export function What({ d, drones }: { d: Deal; drones: Drone[] }) {
  const systems = procurementSystemRefs(d.contract, drones);
  const facts = [
    d.quantity && `${d.quantity.toLocaleString("en-US")} units`,
    d.deliveryYear && `delivery ${d.deliveryYear}`,
  ].filter(Boolean);
  if (!systems.length && !facts.length) return <Unstated>System not named</Unstated>;
  return (
    <div className="space-y-1">
      {systems.length > 0 && (
        <div className="flex min-w-0 flex-wrap gap-1">
          {systems.map((s, i) =>
            s.id ? (
              <SystemChip key={`${s.id}-${i}`} id={s.id} name={s.name} />
            ) : (
              <Tag key={`${s.name}-${i}`} caps={false} mono={false}>
                {s.name}
              </Tag>
            ),
          )}
          {d.contract.linkedBy === "headline" && (
            <Tag title={LINKED_BY_HEADLINE}>from the headline</Tag>
          )}
        </div>
      )}
      {facts.length > 0 && <p className="font-mono text-xs">{facts.join(" · ")}</p>}
    </div>
  );
}

export const Amount = ({ d }: { d: Deal }) => <>{presentAmount(d.contract).text || "—"}</>;

/**
 * When the deal was made, which few quotes say, and always when it was reported: a report of
 * December may tell of a contract of 2018.
 */
export function Announced({ d, read }: { d: Deal; read: DealReading }) {
  const c = d.contract;
  const reported = read.reportedAt(c);
  return (
    <>
      <p>
        {d.agreedAt ? (
          d.agreedAt.length === 4 ? (
            d.agreedAt
          ) : (
            monthYear(d.agreedAt)
          )
        ) : (
          <Unstated>Not stated</Unstated>
        )}
      </p>
      <p className="mt-0.5 text-muted-foreground">
        {reported ? "reported " : "read "}
        <TimeAgo iso={reported ?? c.createdAt} />
      </p>
    </>
  );
}

export const Outlets = ({ d }: { d: Deal }) => <Num>{d.outlets}</Num>;

/** A deal where the table has no room: who and how much first, then for whom, what and when. */
export function DealCard({ d, tab, ctx }: { d: Deal; tab: DealTab; ctx: DealContext }) {
  return (
    <article
      data-testid="contract-event"
      className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 @xl/table:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_10rem]"
    >
      <Supplier d={d} tab={tab} ctx={ctx} />
      <div className="max-w-40 text-right @xl/table:col-start-3 @xl/table:max-w-none">
        <p className="font-mono text-sm text-primary">
          <Amount d={d} />
        </p>
        {d.outlets > 1 && (
          <p className="mt-0.5 font-mono text-xs text-muted-foreground">{d.outlets} outlets</p>
        )}
      </div>
      <div className="col-span-2 min-w-0 pl-6 text-sm @xl/table:col-span-1 @xl/table:col-start-2 @xl/table:row-start-1 @xl/table:pl-0">
        <Buyer d={d} tab={tab} />
      </div>
      <div className="col-span-2 flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-1.5 pl-6 @xl/table:col-span-3">
        <What d={d} drones={ctx.drones} />
        <div className="font-mono text-xs">
          <Announced d={d} read={ctx.read} />
        </div>
      </div>
    </article>
  );
}

/** Under an opened deal: what each report said, the amount as it wrote it, and where. */
export function DealReports({ d, read }: { d: Deal; read: DealReading }) {
  return (
    <div
      id={`deal-${d.contract.id}`}
      className="mt-2 space-y-3 rounded-md bg-muted/50 p-3 text-sm @5xl/table:mt-0"
    >
      <ul aria-label="What the reports say" className="space-y-3">
        {d.records.map((p) => {
          const { label, quote } = dealQuote(p);
          const source = procurementSource(p);
          const amount = presentAmount(p);
          return (
            <li key={p.id} className="min-w-0 space-y-1">
              <p className="text-foreground/90">{quote || p.notes || "No quote stored."}</p>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-muted-foreground">
                <SourceRef source={source.name} href={source.href} className="max-w-full" />
                <TimeAgo iso={read.reportedAt(p) ?? p.createdAt} />
                {p.amount && <span>as written: {amount.stored ?? amount.text}</span>}
                {label && <span>filed as: {label}</span>}
              </p>
            </li>
          );
        })}
      </ul>
      <ExploreLink focus={dealNodeId(d.contract.id)} />
    </div>
  );
}
