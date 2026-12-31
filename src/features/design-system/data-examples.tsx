import { ContextChart } from "@/shared/ui/charts/context-chart";
import { ConfidenceMeter, ThresholdScale } from "@/shared/ui/confidence";
import { BoundMeter } from "@/shared/ui/bound-meter";
import { ShareBar } from "@/shared/ui/share-bar";
import { ContractRow, SupplierCountryLabel } from "@/shared/ui/contracts";
import { JobStatusView } from "@/shared/ui/job-status-panel";
import { Sparkline } from "@/shared/ui/primitives";
import {
  ExploreLink,
  ExternalSourceLink,
  ShownName,
  SystemChip,
  SourceRef,
} from "@/shared/ui/links";
import { AboveChips } from "@/shared/ui/radar-chips";
import { ReviewSource } from "@/shared/ui/review-source";
import { TranslateButton } from "@/shared/ui/translate-button";
import type { Drone } from "@/entities/drone/types";
import { Explain, PageLinks } from "@/shared/ui/explain";
import { ImageBlurToggle, MediaThumbs, RemoveImage } from "@/shared/ui/media";
import { Figures, Stat } from "@/shared/ui/stat";
import { SystemPicker } from "@/shared/ui/system-picker";
import { TakeBack } from "@/shared/ui/take-back";
import { RelatedRail, RelatedDisclosure, type GraphEdge } from "@/shared/ui/intel-graph";
import type { Example } from "./examples";
import { Charts, Correction, ImagePreview } from "./data-controls";
const day = "2025-03-01";
const system = (id: string, name: string): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "SE",
  operators: [],
  propulsion: "",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: day,
  updatedAt: day,
});
const edges: GraphEdge[] = [
  {
    type: "lineage",
    targetId: "example",
    targetLabel: "Catalog",
    strength: 0.8,
    evidence: ["Shared family name"],
    deepLink: { route: "/catalog" },
  },
];

export const data: Example[] = [
  [
    "ConfidenceMeter · ThresholdScale",
    "Example thresholds for discarding and merging.",
    <>
      <div className="flex flex-wrap gap-4">
        {[0.12, 0.65, 0.96].map((value) => (
          <ConfidenceMeter key={value} value={value} discardBelow={0.25} mergeFrom={0.9} />
        ))}
      </div>
      <ThresholdScale
        label="Example thresholds"
        stops={[
          { at: 0.25, label: "Discard" },
          { at: 0.9, label: "Merge" },
        ]}
        marker={{ at: 0.65, label: "Review" }}
      />
    </>,
  ],
  [
    "BoundMeter",
    "Autonomy compares a measured rate and its upper bound with a budget.",
    <>
      {[false, true].map((over) => (
        <BoundMeter
          key={String(over)}
          rate={over ? 0.12 : 0.03}
          bound={over ? 0.17 : 0.06}
          budget={0.1}
          max={0.2}
          over={over}
          label={over ? "Above budget" : "Within budget"}
        />
      ))}
    </>,
  ],
  [
    "Sparkline · ShareBar",
    "A compact trend and a distribution across three sources.",
    <>
      <Sparkline width={180} height={40} values={[5, 12, 9, 8, 18, 14, 19, 24]} />
      <ShareBar
        label="Reports by source"
        parts={[
          { key: "Web", value: 12 },
          { key: "RSS", value: 7 },
          { key: "Other", value: 4 },
        ]}
      />
    </>,
  ],
  [
    "AboveChips",
    "Systems above all four weeks before, on the Radar page and the Briefing.",
    <AboveChips
      rows={[
        {
          id: "example",
          name: "Example system",
          steady: 8,
          before: { weeks: 4, min: 2, max: 4 },
        },
      ]}
      note={() => "round-ups 2 of 3"}
    />,
  ],
  [
    "ContextChart",
    "The catalog’s field coverage panel reads live analytics when expanded.",
    <ContextChart id={23} label="Field coverage" />,
  ],
  [
    "ChartPanel · Plot",
    "Switch between TimePlot, RowPlot, Heat, Radial, Tree, Network and Flow examples.",
    <Charts />,
    true,
  ],
  [
    "JobStatusView",
    "Operations when the latest status read failed.",
    <JobStatusView status={{ jobs: null, unavailable: true }} />,
  ],
  [
    "SupplierCountryLabel",
    "A supplier's country with what it rests on, and one that may not be the supplier's.",
    <>
      <SupplierCountryLabel from={{ country: "GB", basis: "report" }} />
      <SupplierCountryLabel from={{ country: "GB", basis: "buyerOnly" }} />
    </>,
  ],
  [
    "ContractRow",
    "A procurement record with amount and source.",
    <ContractRow
      contract={{
        id: "preview",
        company: "Example Industries",
        country: "GB",
        amount: "£12,000",
        product: "Test equipment",
        createdAt: day,
        announcedAt: day,
        source: "Sample bulletin",
      }}
    />,
  ],
  [
    "ReviewSource · SourceRef · ExternalSourceLink · ExploreLink",
    "A quoted passage, a plain reference and an external link.",
    <>
      <ReviewSource source="Sample bulletin" text="The first delivery is expected in March." />
      <SourceRef source="Weekly report" />
      <ExploreLink focus="system:geran-2" />
      <ExternalSourceLink href="https://example.org">Example source</ExternalSourceLink>
    </>,
  ],
  ["CorrectionActions", "Try a decision locally. No record is written.", <Correction />],
  ["RelatedRail", "Links to related entries from a dossier.", <RelatedRail edges={edges} />],
  [
    "RelatedDisclosure",
    "Other posts about the same event, under a post in the feed.",
    <RelatedDisclosure edges={edges} />,
  ],
  [
    "SystemChip · ShownName · TranslateButton",
    "Static previews. No navigation or model request.",
    <div inert className="flex flex-wrap items-center gap-3">
      <SystemChip id="example" name="Example system" />
      <ShownName id="example" name="Example system" />
      <TranslateButton text="Example report" />
    </div>,
  ],
  [
    "ImageBlurToggle · MediaThumbs · Thumb · MediaLightbox",
    "Open the local illustration to preview the lightbox. The blur preference is read-only here.",
    <>
      <div inert>
        <ImageBlurToggle />
      </div>
      <ImagePreview />
      <MediaThumbs
        media={[{ kind: "photo", url: "https://example.org/sample.png" }]}
        blur
        onOpen={() => {}}
      />
    </>,
  ],
  [
    "Stat · Figures",
    "One figure with what it is measured against, alone or side by side in a band.",
    <div className="space-y-4 [--panel-pad:0px]">
      <Stat label="Read correctly" value="48 of 50" hint="At most 12 % wrong at 95 %." />
      <Figures cols={2}>
        <Stat flat label="Acting" value="3" />
        <Stat flat label="Held" value="1" hint="By its own mistakes." />
      </Figures>
    </div>,
  ],
  [
    "Explain · PageLinks",
    "The long explanation of a panel, closed until asked for, and links to a page's sections.",
    <>
      <PageLinks>
        <a href="#sample-start">Overview</a>
      </PageLinks>
      <Explain>
        <p>What the numbers above are measured on.</p>
      </Explain>
    </>,
  ],
  [
    "SystemPicker",
    "Finds a system by name. Type “sample”.",
    <SystemPicker
      label="Sample system"
      placeholder="Name of the system…"
      options={[system("a", "Sample One"), system("b", "Sample Two")]}
      onPick={() => {}}
    />,
  ],
  [
    "TakeBack · RemoveImage",
    "Two steps: the first says what happens, the second does it.",
    <>
      <TakeBack
        question="Take the sample back?"
        taken="Taken back."
        run={async () => ({ withdrawn: true, reason: "" })}
      />
      <div inert>
        <RemoveImage asset="" onRemoved={() => {}} onCancel={() => {}} />
      </div>
    </>,
  ],
];
