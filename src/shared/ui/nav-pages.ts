export interface NavPage {
  to: string;
  label: string;
  hint: string;
}

/**
 * The pages in three groups by the job they serve: reading the intel, the catalogue built from it,
 * and the engine that reads it. A flat row of every page wrapped at laptop widths and gave the
 * daily pages and the maintenance pages the same weight.
 */
export const NAV_GROUPS: readonly {
  label: string;
  pages: readonly NavPage[];
  also?: readonly string[];
}[] = [
  {
    label: "Intel",
    pages: [
      { to: "/", label: "Briefing", hint: "What changed, summarised" },
      { to: "/radar", label: "Radar", hint: "What stood out, and what else explains it" },
      { to: "/events", label: "Events", hint: "What happened where, on a map" },
      { to: "/dispatches", label: "Feed", hint: "Every collected post" },
      { to: "/intake", label: "Queue", hint: "Candidates waiting for a decision" },
      { to: "/sources", label: "Sources", hint: "Monitored channels and sites" },
    ],
  },
  {
    label: "Catalog",
    // A dossier is a catalog page reached by its own route.
    also: ["/systems"],
    pages: [
      { to: "/catalog", label: "Systems", hint: "Search and filter the catalog" },
      { to: "/families", label: "Families", hint: "Variants under their base system" },
      { to: "/counterparts", label: "Counterparts", hint: "Compare the figures of two systems" },
      { to: "/links", label: "Links", hint: "How systems, parts, makers and deals connect" },
      { to: "/supply", label: "Supply chain", hint: "Which systems use a part or a company" },
      { to: "/procurement", label: "Procurement", hint: "Contracts and production deals" },
      { to: "/spectrum", label: "Spectrum", hint: "RF links, jammers and radars" },
      { to: "/images", label: "Images", hint: "Sort the stored pictures" },
    ],
  },
  {
    label: "Engine",
    pages: [
      {
        to: "/engine",
        label: "Engine health",
        hint: "Is it right, running, improving, and the cost",
      },
      { to: "/analytics", label: "Analytics", hint: "Trends, evidence, models and operations" },
      { to: "/specs", label: "Spec engine", hint: "Attributes across the catalog" },
      { to: "/taxonomy", label: "Taxonomy", hint: "Map unknown terms" },
      { to: "/evaluation", label: "Evaluation", hint: "Measure and teach the heuristic" },
      { to: "/autonomy", label: "Autonomy", hint: "How claims are checked, and how well" },
      { to: "/ledger", label: "Ledger", hint: "Every decision the system made on its own" },
      {
        to: "/ai-performance",
        label: "AI performance",
        hint: "Budgets, token usage, latency and model quality",
      },
      { to: "/operations", label: "Operations", hint: "Switches, jobs, tokens and cost" },
      { to: "/audit", label: "Audit", hint: "Measure how often verified is right" },
    ],
  },
];

export const SETTINGS: NavPage = {
  to: "/settings",
  label: "Settings",
  hint: "Models, thresholds, display",
};

/** Every page once, for search. */
export const NAV_PAGES: readonly NavPage[] = [...NAV_GROUPS.flatMap((g) => g.pages), SETTINGS];
