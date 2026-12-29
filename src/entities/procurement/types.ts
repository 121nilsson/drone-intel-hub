/**
 * A procurement contract, grant, or production deal.
 * Captured from posts like "Company X has been granted Y amount to produce drones for Z".
 */
export interface Procurement {
  id: string;
  company: string;
  country: string; // ISO2 country code of the company
  /**
   * The country was read for the company itself. Absent on a record filed before 2026-12-29, where
   * the country of a system in the post may stand instead (display.ts `postsCountry`).
   */
  countryRead?: true;
  amount?: string; // e.g. "$50M", "€120M", "₽5B"
  currency?: string;
  program?: string; // e.g. "Brave1", "State Defense Order"
  product?: string; // what is being produced, e.g. "FPV drones", "interceptor UAVs"
  customer?: string; // who is buying, e.g. "Ukrainian MoD", "Russian MoD"
  announcedAt?: string; // ISO date
  source: string; // where this was reported
  sourceId?: string; // RawDispatch id when this came from ingestion
  sourceUrl?: string;
  /**
   * Catalog entries the contract names, when the extraction resolved them. Kept apart from
   * `product`, which stays the report's own wording, so the UI can link only what was matched.
   */
  systemIds?: string[];
  systemNames?: string[];
  /**
   * Set when the quote names no system and the links rest on the report's headline, which names
   * that one and no other (linking.ts). Absent: the quote names them, or an
   * analyst put them back (`linksKept`).
   */
  linkedBy?: "headline";
  /** An analyst put links back that the catalogue repair took off: the repair leaves them. */
  linksKept?: { by: "analyst"; at: string };
  notes?: string;
  /**
   * Content identity for a contract, used to ignore the same deal when a post is analysed
   * again. A random document id cannot do that.
   */
  dedupeKey?: string;
  createdAt: string;
}

/** What a record says it is about: the fields the catalogue repair may take off and put back. */
export type DealLinks = Pick<Procurement, "systemIds" | "systemNames" | "product">;
