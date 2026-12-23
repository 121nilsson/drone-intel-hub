import { UNTRUSTED_RULE, untrusted } from "@/entities/dispatch/untrusted-text";
import { catalogNames } from "./catalog-names";
import { sentencesOf, fold } from "./verification-evidence";
import type { Drone, IdentityReview } from "./types";

/**
 * A periodic read of one system through every report that mentions it. A model proposes the names
 * the reports give it and how it relates to other systems; it cites a verbatim quote for each, and
 * this module checks the quote against the post. A proposal is only ever a candidate: aliases go
 * through the same evidence gate as any other (alias-support.ts, which needs several independent
 * sources), so the model decides nothing and a name it makes up is dropped for want of a quote.
 *
 * Pure. Reading the archive, calling the model and writing are the loop's.
 */

/**
 * Characters of report text one review reads, about 4,000 tokens. 36,000 characters timed out at
 * the provider's 90 s limit on the first real run; the controls, at about 3,000 tokens, finish.
 */
export const REVIEW_BUDGET_CHARS = 14_000;
/** How long a review stands before the system is read again, unless it gained reports. */
export const REVIEW_AGAIN_MS = 14 * 86_400_000;
/** How long a system waits after no reader could answer about it, so the others get their turn. */
export const REVIEW_RETRY_MS = 86_400_000;

export type ReviewRelation = IdentityReview["relations"][number];

export interface ReviewPost {
  id: string;
  outlet: string;
  text: string;
}

/** The claims an entry holds, which is what a review is waiting to see grow. */
export const claimCount = (d: Drone) => d.specs.reduce((n, s) => n + s.claims.length, 0);

/**
 * The next system to read. Due means never read, or read and since gained claims, or read longer
 * ago than `REVIEW_AGAIN_MS`; an entry that is not due is never picked, however much tension it has,
 * so the budget does not go to the same entry each run. An entry no reader could answer about is
 * not due for `REVIEW_RETRY_MS`: one prompt failed 22 times in a day before that. Among the due,
 * the one with the most tension (tension.ts: `scores` by entry id) goes first. When no due entry
 * has any, the old order: one never read first (the best-documented, so the first reads are the
 * most useful), then the one read longest ago.
 */
export function nextReviewTarget(
  drones: readonly Drone[],
  now: number,
  scores: ReadonlyMap<string, number> = new Map(),
): Drone | undefined {
  const size = claimCount;
  // A merged-away entry keeps its own mark, so one from before the last review is passed over.
  const waits = (d: Drone) => {
    const failed = Date.parse(d.identityReviewFailedAt ?? "");
    return now - failed < REVIEW_RETRY_MS && !(Date.parse(d.identityReview?.at ?? "") >= failed);
  };
  const eligible = drones.filter((d) => size(d) > 0 && !waits(d));
  const never = eligible.filter((d) => !d.identityReview).sort((a, b) => size(b) - size(a));
  const again = eligible
    .filter((d) => {
      if (!d.identityReview) return false;
      const at = Date.parse(d.identityReview.at);
      return size(d) > d.identityReview.claims || now - at >= REVIEW_AGAIN_MS;
    })
    .sort((a, b) => Date.parse(a.identityReview!.at) - Date.parse(b.identityReview!.at));
  const due = [...never, ...again];
  const tension = (d: Drone) => scores.get(d.id) ?? 0;
  const top = due.reduce<Drone | undefined>(
    (best, d) => (tension(d) > (best ? tension(best) : 0) ? d : best),
    undefined,
  );
  return top ?? never[0] ?? again[0];
}

/**
 * The sentences of each post that name the system, one line each, until the budget is spent. A
 * post that repeats another's text adds nothing and is skipped.
 */
export function excerptsFor(
  posts: readonly ReviewPost[],
  names: readonly string[],
  budget = REVIEW_BUDGET_CHARS,
): { post: ReviewPost; passage: string }[] {
  const needles = names.map(fold).filter((n) => n.length >= 2);
  const out: { post: ReviewPost; passage: string }[] = [];
  const seen = new Set<string>();
  let used = 0;
  for (const post of posts) {
    const parts = sentencesOf(post.text);
    const hits = parts.flatMap((s, i) => (needles.some((n) => fold(s).includes(n)) ? [i] : []));
    if (!hits.length) continue;
    const keep = new Set(
      hits.flatMap((i) => [i - 1, i, i + 1]).filter((i) => i >= 0 && i < parts.length),
    );
    const passage = [...keep]
      .sort((a, b) => a - b)
      .map((i) => parts[i]!)
      .join(" ")
      .slice(0, 1_500);
    const key = fold(passage).slice(0, 120);
    if (seen.has(key)) continue;
    if (used + passage.length > budget) break;
    seen.add(key);
    used += passage.length;
    out.push({ post, passage });
  }
  return out;
}

export function reviewPrompt(
  drone: Drone,
  neighbours: readonly Drone[],
  excerpts: readonly { post: ReviewPost; passage: string }[],
): { system: string; prompt: string } {
  const system = [
    "You read defence reports about one weapon or drone system and say which names the reports give it and how it relates to other systems.",
    'Answer with JSON only: {"aliases":[{"alias":string,"quote":string,"postId":string}],"relations":[{"kind":"variant_of"|"family_of"|"same_as","other":string,"quote":string,"postId":string}]}.',
    "An alias is another name for exactly this system (a designation, an export name, a transliteration), not a class phrase, not a family name, not a different system.",
    "Every item needs a quote copied exactly from the cited report that states it. Leave out anything a report does not state. Empty lists are a fine answer.",
    'kind: "variant_of" = this system is a variant of "other"; "family_of" = this system is the family "other" belongs to; "same_as" = a catalogue entry that is this same system.',
    UNTRUSTED_RULE,
  ].join("\n");
  const names = catalogNames(drone).join(" | ");
  const near = neighbours.length
    ? `Other systems in the catalogue with similar names: ${neighbours.map((d) => d.name).join(" | ")}\n`
    : "";
  const reports = excerpts.map((e) => `[${e.post.id}] ${e.post.outlet}: ${e.passage}`).join("\n\n");
  return {
    system,
    prompt: `System: ${drone.name}\nKnown names: ${names}\n${near}\nReports:\n${untrusted(reports, "reports")}`,
  };
}

export interface ReviewReply {
  aliases: { alias: string; quote: string; postId: string }[];
  relations: { kind: string; other: string; quote: string; postId: string }[];
}

/** The reply's JSON, or empty when it is not usable. Never throws. */
export function readReviewReply(raw: unknown): ReviewReply {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return {
    aliases: list(obj["aliases"]).flatMap((a) => {
      const o = a as Record<string, unknown>;
      const alias = text(o?.["alias"]);
      const quote = text(o?.["quote"]);
      const postId = text(o?.["postId"]);
      return alias && quote && postId ? [{ alias, quote, postId }] : [];
    }),
    relations: list(obj["relations"]).flatMap((r) => {
      const o = r as Record<string, unknown>;
      const kind = text(o?.["kind"]);
      const other = text(o?.["other"]);
      const quote = text(o?.["quote"]);
      const postId = text(o?.["postId"]);
      return kind && other && quote && postId ? [{ kind, other, quote, postId }] : [];
    }),
  };
}

const quoted = (post: ReviewPost | undefined, quote: string) =>
  !!post && fold(post.text).includes(fold(quote));

/** A name occurs in the quote as a whole word. */
const mentions = (quote: string, name: string) => {
  const q = fold(quote);
  const n = fold(name);
  if (!n) return false;
  for (let at = q.indexOf(n); at >= 0; at = q.indexOf(n, at + 1)) {
    const before = q[at - 1];
    const after = q[at + n.length];
    if (!/[\p{L}\p{N}]/u.test(before ?? "") && !/[\p{L}\p{N}]/u.test(after ?? "")) return true;
  }
  return false;
};

/**
 * What survives the check: the quote is in the cited post, and it names both the alias and the
 * system (so it is about this system, not another one in the same post). Relations must also name
 * the other system.
 */
export function checkedProposals(
  reply: ReviewReply,
  posts: readonly ReviewPost[],
  drone: Drone,
  catalog: readonly Drone[],
): { aliases: { alias: string; quote: string; postId: string }[]; relations: ReviewRelation[] } {
  const byId = new Map(posts.map((p) => [p.id, p]));
  const own = catalogNames(drone);
  const aliases = reply.aliases.filter(
    (a) =>
      quoted(byId.get(a.postId), a.quote) &&
      mentions(a.quote, a.alias) &&
      own.some((n) => mentions(a.quote, n)),
  );
  const KINDS = new Set(["variant_of", "family_of", "same_as"]);
  const relations = reply.relations.flatMap((r): ReviewRelation[] => {
    if (!KINDS.has(r.kind)) return [];
    if (!quoted(byId.get(r.postId), r.quote) || !mentions(r.quote, r.other)) return [];
    if (!own.some((n) => mentions(r.quote, n))) return [];
    const other = catalog.find(
      (d) => d.id !== drone.id && catalogNames(d).some((n) => fold(n) === fold(r.other)),
    );
    return [
      {
        kind: r.kind as ReviewRelation["kind"],
        other: r.other,
        ...(other ? { otherId: other.id } : {}),
        quote: r.quote,
        postId: r.postId,
      },
    ];
  });
  return { aliases, relations };
}

/** Catalogue entries whose names share a word with this system's, for the model's context. */
export function similarlyNamed(drone: Drone, catalog: readonly Drone[], max = 25): Drone[] {
  const words = (d: Drone) =>
    new Set(
      catalogNames(d)
        .flatMap((n) => fold(n).split(/[^\p{L}\p{N}]+/u))
        .filter((w) => w.length >= 3 && !/^\d+$/.test(w)),
    );
  const mine = words(drone);
  return catalog
    .filter((d) => d.id !== drone.id && [...words(d)].some((w) => mine.has(w)))
    .slice(0, max);
}
