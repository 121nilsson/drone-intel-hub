import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { postedAt } from "@/entities/dispatch/post-time";
import { shownReading } from "@/entities/drone/claim-reading";
import { independenceContext } from "@/entities/drone/independence-context";
import { explainFigureSources } from "@/entities/drone/verification-sources";
import { claimSourceUnit } from "@/entities/normalization/claim-source-unit";
import { displayUnit } from "@/entities/normalization/units";
import { ExternalSourceLink, SourceRef } from "@/shared/ui/links";
import type { SpecAttribute, SpecClaim } from "@/entities/drone/types";
import {
  useDispatches,
  useServices,
  useSources,
  useSystemNames,
} from "@/shared/infra/use-services";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Tag, Eyebrow } from "@/shared/ui/primitives";
import { TranslateButton } from "@/shared/ui/translate-button";
import { claimDayText } from "@/entities/drone/claim-day";
import { claimKey } from "@/entities/drone/claim-review";
import { noPostOrigin } from "./provenance-labels";
import type { ClaimSelection } from "./provenance-types";
import { ClaimReviewPanel } from "./claim-review-panel";
import { VerificationPanel } from "./verification-panel";

export function ProvenanceSheet({
  selection,
  droneId,
  droneName,
  specs,
  onClose,
}: {
  selection: ClaimSelection | null;
  droneId: string;
  droneName: string;
  /** The entry's attributes, so a claim can be moved to the one it belongs to. */
  specs: readonly SpecAttribute[];
  onClose: () => void;
}) {
  const dispatches = useDispatches();
  const sources = useSources();
  const svc = useServices();
  const names = useSystemNames();
  const claim = selection?.claim;
  const dispatch = claim?.sourceId
    ? dispatches.find((d) => d.id === claim.sourceId || d.externalId === claim.sourceId)
    : undefined;
  const srcName = (claim?.source ?? "").trim().toLowerCase();
  const monitored = srcName
    ? sources.find((s) => s.name.trim().toLowerCase() === srcName)
    : undefined;
  const sourceHref =
    monitored && /^https?:\/\//i.test(monitored.handle) ? monitored.handle : undefined;
  const n = claim?.normalized;
  const day = claim ? claimDayText(claim, dispatch?.publishedAt) : "";
  return (
    <Sheet open={!!selection} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        {selection && claim && (
          <>
            <SheetHeader>
              <SheetTitle className="font-mono text-sm uppercase tracking-wider">
                {selection.spec.label} · provenance
              </SheetTitle>
              <SheetDescription className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <SourceRef
                  source={claim.source}
                  href={dispatch?.url ?? sourceHref}
                  className="max-w-full"
                />
                {day && <span className="shrink-0">· {day}</span>}
                {/* A claim that came from no post has nothing to look for in the feed. */}
                {claim.sourceId && (
                  <Link
                    to="/dispatches"
                    search={{
                      q: dispatch
                        ? (dispatch.url ?? dispatch.externalId ?? dispatch.id)
                        : claim.source,
                    }}
                    className="shrink-0 font-mono text-xs text-primary hover:underline"
                  >
                    {dispatch ? "View post →" : "Search in feed →"}
                  </Link>
                )}
              </SheetDescription>
            </SheetHeader>
            <div className="mt-4 space-y-4 text-sm">
              <div className="border-l-2 border-primary/50 pl-3">
                <Eyebrow>Claimed value</Eyebrow>
                <p className="mt-1 font-mono text-primary">
                  {shownReading(selection.spec, claim)}
                  {n?.canonicalValue !== undefined && claim.raw
                    ? ` → ${n.canonicalValue} ${displayUnit(n.canonicalUnit ?? "")}`
                    : ""}
                </p>
                <SourceUnitLine claim={claim} />
                {claim.raw && claim.raw.trim() !== shownReading(selection.spec, claim) && (
                  <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                    as stated: {claim.raw}
                  </p>
                )}
              </div>
              {claim.evidence && (
                <blockquote className="inset-panel p-3 italic">“{claim.evidence}”</blockquote>
              )}
              <div className="flex flex-wrap gap-1.5">
                {claim.model && <Tag>{claim.model}</Tag>}
                {claim.extractionEngine && <Tag>{claim.extractionEngine}</Tag>}
                {claim.extractionConfidence !== undefined && (
                  <Tag>conf {Math.round(claim.extractionConfidence * 100)}%</Tag>
                )}
                {claim.adjudication && (
                  <Tag tone={claim.adjudication.verdict === "outlier" ? "danger" : "primary"}>
                    {claim.adjudication.verdict === "outlier"
                      ? "Contradiction check: outlier"
                      : "Contradiction check: best-supported"}
                    {claim.adjudication.reason ? ` — ${claim.adjudication.reason}` : ""}
                  </Tag>
                )}
              </div>
              <VerificationPanel verification={claim.verification} claim={claim} />
              <IndependenceLine spec={selection.spec} claim={claim} />
              <ClaimReviewPanel
                key={`${selection.spec.key}|${claimKey(claim)}`}
                droneId={droneId}
                selection={selection}
                specs={specs}
              />
              {dispatch ? (
                <div className="space-y-2 border-t border-border pt-4">
                  <Eyebrow>
                    Source post · {dispatch.sourceName} · {postedAt(dispatch).slice(0, 10)}
                  </Eyebrow>
                  {dispatch.text ? (
                    <p className="whitespace-pre-wrap break-words leading-relaxed">
                      {dispatch.text}
                    </p>
                  ) : (
                    <p className="text-muted-foreground">Post text not kept.</p>
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {dispatch.text && <TranslateButton text={dispatch.text} />}
                    {dispatch.url && (
                      <ExternalSourceLink href={dispatch.url} className="font-mono text-xs">
                        Open original
                      </ExternalSourceLink>
                    )}
                  </div>
                </div>
              ) : (
                <NoPostNote claim={claim} />
              )}
              <Link
                to="/dispatches"
                search={{ q: droneName }}
                className="block font-mono text-xs text-primary hover:underline"
              >
                All posts mentioning {names.of({ id: droneId, name: droneName })} →
              </Link>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** What a claim without a saved post is, with the page it was read from when it names one. */
function NoPostNote({ claim }: { claim: SpecClaim }) {
  const { text, href } = noPostOrigin(claim);
  return (
    <div className="space-y-2 border-t border-border pt-4 text-muted-foreground">
      <p>{text}</p>
      {href && (
        <ExternalSourceLink href={href} className="font-mono text-xs">
          Open original
        </ExternalSourceLink>
      )}
    </div>
  );
}

const outletName = (c: SpecClaim) => c.source.split(" · ")[0]?.trim() || "unknown source";

/**
 * How many independent sources state this figure, and which of them count once and why: the same
 * outlet, the same text, both relaying one origin. The echo networks are counted on the server and
 * are not known here, so a group the identity gates would fold by network shows as two.
 */
function IndependenceLine({ spec, claim }: { spec: SpecAttribute; claim: SpecClaim }) {
  const sources = useSources();
  const ctx = useMemo(() => independenceContext(sources, undefined), [sources]);
  const groups = explainFigureSources(spec, claim, ctx);
  const merged = groups.filter((g) => g.claims.length > 1);
  return (
    <div className="space-y-1 text-xs">
      <p className="font-mono text-muted-foreground">
        {groups.length} independent source{groups.length === 1 ? " gives" : "s give"} this
        claim&apos;s value, within 5 %
      </p>
      {merged.map((g) => (
        <p key={g.claims.map(outletName).join("|")} className="text-muted-foreground">
          Counted once: {[...new Set(g.claims.map(outletName))].join(" + ")} ({g.why.join("; ")})
        </p>
      ))}
    </div>
  );
}

/**
 * The unit this claim's source wrote, and what shows it. The attribute's own unit is the
 * catalogue's canonical one and is never offered as the source's.
 */
const BASIS_WORDS = {
  value_text: "in the stated value",
  quote: "in the quote",
  extractor_unverified: "given by the extractor, not found in the text",
  conflict: "the extractor and the text disagree",
  unknown: "not evidenced",
} as const;

function SourceUnitLine({ claim }: { claim: SpecClaim }) {
  const u = claimSourceUnit(claim);
  return (
    <p className="mt-0.5 font-mono text-xs text-muted-foreground">
      source unit: {u.unit ? displayUnit(u.unit) : "unknown"} ({BASIS_WORDS[u.basis]})
    </p>
  );
}
