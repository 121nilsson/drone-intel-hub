/** The same sections back incoming links, the mobile menu and the seven views. */
export const DOSSIER_TABS = [
  { id: "overview", label: "Overview" },
  { id: "specifications", label: "Specifications" },
  { id: "media", label: "Media" },
  { id: "identity", label: "Identity" },
  { id: "intelligence", label: "Intelligence" },
  { id: "procurement", label: "Supply & procurement" },
  { id: "history", label: "Timeline" },
] as const;

export type DossierTab = (typeof DOSSIER_TABS)[number]["id"];

export const DOSSIER_SECTIONS = [
  { id: "overview", label: "Overview", tab: "overview" },
  { id: "specs", label: "Specifications", tab: "specifications" },
  { id: "payloads", label: "Payloads", tab: "specifications" },
  { id: "sensors", label: "Sensors", tab: "specifications" },
  { id: "rf", label: "RF spectrum", tab: "specifications" },
  { id: "images", label: "Images", tab: "media" },
  { id: "aliases", label: "Aliases", tab: "identity" },
  { id: "variants", label: "Relations", tab: "identity" },
  { id: "related", label: "Related intel", tab: "intelligence" },
  { id: "counterparts", label: "Counterparts", tab: "intelligence" },
  { id: "activity", label: "Activity", tab: "intelligence" },
  { id: "supply", label: "Supply chain", tab: "procurement" },
  { id: "contracts", label: "Procurement", tab: "procurement" },
  { id: "events", label: "Events", tab: "history" },
  { id: "timeline", label: "Spec evolution", tab: "history" },
  { id: "claims", label: "Claim timeline", tab: "history" },
] as const satisfies readonly { id: string; label: string; tab: DossierTab }[];

export function dossierTab(hash: string): DossierTab {
  const id = hash.replace(/^#+/, "");
  return (
    DOSSIER_TABS.find((tab) => tab.id === id)?.id ??
    DOSSIER_SECTIONS.find((section) => section.id === id)?.tab ??
    "overview"
  );
}
