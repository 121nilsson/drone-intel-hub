import { attributedOrigins } from "@/entities/dispatch/attribution";
import { groupVoices } from "@/entities/drone/verification-sources";
import type { DrawnEdge } from "@/entities/link-graph/neighbourhood";
import { quoteIn } from "@/entities/link-graph/quote";
import {
  wasEarlier,
  type LinkEdge,
  type LinkGraph,
  type LinkReport,
} from "@/entities/link-graph/types";
import { KINDS } from "@/entities/link-graph/kinds";
import { outletKey } from "@/entities/source/outlet-record";
import { cn } from "@/lib/utils";
import { SourceRef } from "@/shared/ui/links";
import { Btn } from "@/shared/ui/primitives";
import { Prose } from "@/shared/ui/prose";
import { useStoredPosts, type StoredPost } from "@/shared/infra/use-stored-posts";
import { splitSourceLabel } from "@/shared/ui/source-label";
import { TimeAgo } from "@/shared/ui/time-ago";
import type { LinkPost } from "@/shared/infra/storage/store.functions";
import {
  EARLIER_USE,
  basisText,
  kindFrom,
  plural,
  quotedIn,
  reliability,
  whyNotQuoted,
  withoutReport,
} from "./link-text";
import { LineMark } from "./node-look";

/** Links a folded line shows with their reports: the rest it only names. */
const LINKS_SHOWN = 12;

/** What a line rests on: each link behind it, and for each its reports in their own words. */
export function LinkEvidence({
  graph,
  edge,
  above = [],
}: {
  graph: LinkGraph;
  edge: DrawnEdge;
  /** Lines shown before this one: a quote they have is not repeated. */
  above?: readonly DrawnEdge[];
}) {
  const read = new Set(
    above.flatMap((e) =>
      e.links
        .slice(0, LINKS_SHOWN)
        .flatMap((l) => l.reports.flatMap((r) => (r.text ? [saying(r)] : []))),
    ),
  );
  const name = (id: string) => graph.nodes.get(id)?.label ?? id;
  const links = edge.links.slice(0, LINKS_SHOWN);
  const withPosts = links.filter((l) => l.reports.length);
  const bare = links.filter((l) => !l.reports.length);
  /** What tells it from the others behind the line: the end the line's own sentence does not name. */
  const heading = (l: LinkEdge) =>
    ([l.from === edge.from ? "" : name(l.from), l.to === edge.to ? "" : name(l.to)]
      .filter(Boolean)
      .join(", ") || KINDS[l.kind].label) + (wasEarlier([l]) ? ", earlier use" : "");
  const folded = !(edge.links.length === 1 && edge.links[0]!.id === edge.id);
  const posts = useStoredPosts(links.flatMap((l) => l.reports.flatMap((r) => r.sourceId ?? [])));
  const right = reliability(edge);
  return (
    <div className="space-y-4" data-testid="link-evidence">
      <div className="space-y-1.5">
        <p className="text-sm font-medium [overflow-wrap:anywhere]">
          {name(edge.from)}{" "}
          <span className="text-muted-foreground">{kindFrom(edge, edge.from)}</span> {name(edge.to)}
        </p>
        <p className="flex items-center gap-2 text-xs">
          <LineMark basis={edge.basis} thick={quotedIn(edge) > 1} />
          {basisText(edge)}
        </p>
        {wasEarlier(edge.links) && <p className="text-xs">{EARLIER_USE}</p>}
        {right && (
          <p className={cn("text-xs text-muted-foreground", right.weak && "text-warning")}>
            {right.text}
          </p>
        )}
      </div>
      {folded && edge.links.length > 1 && (
        <p className="text-xs text-muted-foreground">
          Stands for {plural(edge.links.length, "link")}:
        </p>
      )}
      {withPosts.map((link) => (
        <Reports
          key={link.id}
          graph={graph}
          link={link}
          heading={folded ? heading(link) : undefined}
          read={read}
          postOf={posts.of}
          retry={posts.retry}
        />
      ))}
      {bare.length > 0 && (
        <div className="space-y-1.5 border-t border-border pt-3 text-xs text-muted-foreground">
          {folded ? (
            <>
              <p>No post is stored for:</p>
              <ul className="list-disc space-y-0.5 pl-4 [overflow-wrap:anywhere]">
                {bare.map((l) => (
                  <li key={l.id}>{heading(l)}</li>
                ))}
              </ul>
            </>
          ) : (
            <p>{withoutReport(bare[0]!)}</p>
          )}
        </div>
      )}
      {edge.links.length > links.length && (
        <p className="text-xs text-muted-foreground">
          And {plural(edge.links.length - links.length, "more", "more")}:{" "}
          {edge.links.slice(LINKS_SHOWN).map(heading).join("; ")}.
        </p>
      )}
    </div>
  );
}

function Reports({
  graph,
  link,
  heading,
  read,
  postOf,
  retry,
}: {
  graph: LinkGraph;
  link: LinkEdge;
  heading: string | undefined;
  read: ReadonlySet<string>;
  /** Undefined: the post was not asked for. */
  postOf: (id: string) => StoredPost | undefined;
  retry: () => void;
}) {
  const [from, to] = [link.from, link.to].map((id) => graph.nodes.get(id)?.label ?? id);
  const states = link.reports.map((r) => (r.sourceId ? postOf(r.sourceId) : undefined));
  return (
    <section className="space-y-2.5 border-t border-border pt-3">
      {heading && <h4 className="text-sm font-medium [overflow-wrap:anywhere]">{heading}</h4>}
      {link.reports.length > 1 && (
        <p className="text-xs text-muted-foreground">
          {plural(link.reports.length, "report")}, {independent(states)}
        </p>
      )}
      <ul className="space-y-3">
        {link.reports.map((r, i) => (
          <li key={r.sourceId ?? i}>
            <Report
              r={r}
              why={whyNotQuoted(r, from!, to!)}
              again={read.has(saying(r))}
              post={states[i]}
              retry={retry}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A report and what it says. */
const saying = (r: LinkReport) => `${r.sourceId} ${r.text}`;

/** Reports are not sources: four reprints of one text are one. Known only from the posts. */
function independent(states: readonly (StoredPost | undefined)[]): string {
  if (states.some((s) => s?.state === "loading")) return "independent sources: looking…";
  const posts = states.flatMap((s) => (s?.state === "present" ? [s.post] : []));
  if (posts.length < states.length) return "independent sources not known";
  const n = groupVoices(posts.map(voiceOf)).length;
  return plural(n, "independent source");
}

const voiceOf = (p: LinkPost) => ({
  outlet: outletKey(p.source) || p.source.trim().toLowerCase() || p.id,
  contentHash: p.contentHash,
  origins: attributedOrigins(p.text, p.source),
  publishedAt: p.publishedAt,
});

function Report({
  r,
  why,
  again,
  post,
  retry,
}: {
  r: LinkReport;
  why: string | undefined;
  again: boolean;
  post: StoredPost | undefined;
  retry: () => void;
}) {
  const found = post?.state === "present" ? post.post : undefined;
  const label = splitSourceLabel(r.source ?? found?.source ?? "");
  const url = r.sourceUrl ?? found?.url ?? label.url;
  if (again)
    return (
      <p className="text-xs text-muted-foreground">
        {why && `${why}. `}Same quote as above{label.name && `, from ${label.name}`}.
      </p>
    );
  return (
    <div className="min-w-0 space-y-1.5">
      {why && <p className="text-xs font-medium text-muted-foreground">{why}</p>}
      {r.text &&
        (r.textKind === "quote" ? (
          <blockquote className="border-l-2 border-primary/40 pl-3">
            <Prose>“{r.text}”</Prose>
          </blockquote>
        ) : (
          <Prose className="text-muted-foreground">{r.text}</Prose>
        ))}
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {(label.name || url) && <SourceRef source={label.name} href={url} className="max-w-full" />}
        {found?.publishedAt && <TimeAgo iso={found.publishedAt} />}
        {r.filedUnder && <span>filed under an entry merged since</span>}
        {r.found && <span>found by a rule in the stored posts</span>}
      </p>
      <PostNote r={r} post={post} retry={retry} />
    </div>
  );
}

/** Whether the post is still there and says what the link has stored. */
function PostNote({
  r,
  post,
  retry,
}: {
  r: LinkReport;
  post: StoredPost | undefined;
  retry: () => void;
}) {
  const note = "text-xs text-muted-foreground";
  if (!r.sourceId)
    // A model's reason never came from a post, and is said to be one.
    return r.textKind === "reasoning" ? null : <p className={note}>No post is stored.</p>;
  if (!post) return <p className={note}>The post was not looked up.</p>;
  if (post.state === "loading") return <p className={note}>Looking up the post…</p>;
  if (post.state === "missing") return <p className={note}>The post is no longer stored.</p>;
  if (post.state === "error")
    return (
      <p className={note}>
        The post could not be looked up.{" "}
        <Btn variant="link" className="text-xs" onClick={retry}>
          Try again
        </Btn>
      </p>
    );
  const { text, imageText = "" } = post.post;
  if (!text && !imageText) return <p className={note}>The post is stored without its text.</p>;
  const quoted = r.textKind === "quote" && r.text;
  const where = quoted ? quoteIn(text, r.text!) : undefined;
  const inImage = where === "missing" && imageText && quoteIn(imageText, r.text!) !== "missing";
  return (
    <>
      {inImage && <p className={note}>The quote is from an image in the post.</p>}
      {where === "pieces" && (
        <p className={note}>The quote joins pieces from different places in the post.</p>
      )}
      {where === "missing" && !inImage && (
        <p className="text-xs text-warning">The post is stored, but this quote is not in it.</p>
      )}
      <details>
        <summary className="cursor-pointer text-xs text-primary">Read the post</summary>
        <Prose className="mt-2 max-h-80 overflow-y-auto rounded-md bg-muted/50 p-3 whitespace-pre-line">
          {text || imageText}
        </Prose>
      </details>
    </>
  );
}
