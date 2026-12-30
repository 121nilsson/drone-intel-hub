/**
 * Step 0 of the Radar plan (docs/plans/radar.md): what the archive can carry before any page is
 * built. Read-only; it writes nothing to the database and nothing to disk.
 *
 *   npx tsx --env-file=.env.local scripts/radar-probe.ts
 *
 * What it prints, and what each number decides:
 *   1. The archive's span and its weeks: how many weeks a rule can be compared over at all.
 *   2. Publication times per platform: which posts can be placed in a week.
 *   3. Sources per week: the size of a steady panel, and sources that started giving posts.
 *   4. The dropped share per week: whether a gate change shows in the data.
 *   5. Outlets per system and week: how small the counts are.
 *   6. Rows a "more than usual" rule would have shown each past week, at three thresholds.
 *   7. New names and new entries per week.
 *   8. The share of claims whose source has a known kind and alignment.
 *   9. Figure changes in the last 30 days.
 *
 * It approximates where the plan is stricter: a voice is an outlet key here (the plan groups
 * voices with `groupVoices`), and a system's mentions are today's `droneIds` (the plan records
 * them once). So its counts say what order of size to expect, not what the page will show.
 */
// A one-off measurement that reads four tables whole on its own connection; it is not application
// code, and no port gives posts with their timestamp semantics or candidates with their names.
// eslint-disable-next-line @repo/no-raw-db-import
import postgres from "postgres";
import { readTime } from "@/entities/dispatch/post-time";
import { isImported, isReferenceClaim } from "@/entities/briefing/reference";
import { HEADLINE_MEASURES } from "@/entities/drone/headline-count";
import { canonicalId, catalogueView } from "@/entities/drone/identity-group";
import { phoneticKey } from "@/entities/drone/name-key";
import { pictureChanges } from "@/entities/drone/picture-changes";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import type { Drone } from "@/entities/drone/types";
import { outletKey } from "@/entities/source/outlet-record";

const DAY = 86_400_000;
const WEEK = 7 * DAY;
/** A post collected this long after it was published was not followed live. */
const LIVE_MS = 2 * DAY;
/** The weeks before a week that it is compared with. */
const BASELINE_WEEKS = 4;

interface Post {
  id: string;
  sourceId: string;
  status: string;
  outlet: string;
  collected: number;
  published: number | undefined;
  semantics: string | null;
  droneIds: string[];
  ownSearch: boolean;
}

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL not set: run with --env-file=.env.local");
const sql = postgres(url, { max: 1 });

const median = (a: readonly number[]) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};
const quantile = (a: readonly number[], q: number) =>
  a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))]! : 0;
const pct = (n: number, of: number) => (of ? `${Math.round((100 * n) / of)} %` : "-");
const day = (t: number) => new Date(t).toISOString().slice(0, 10);
const head = (s: string) => console.log(`\n## ${s}`);

async function main() {
  const postRows = await sql<
    {
      id: string;
      source_id: string;
      status: string;
      created_at: Date;
      outlet: string | null;
      published: string | null;
      semantics: string | null;
      drone_ids: unknown;
      own: boolean;
    }[]
  >`
    select id, source_id, status, created_at, data->>'sourceName' as outlet,
           data->>'publishedAt' as published,
           data->'provenance'->'sourceTimestamp'->>'semantics' as semantics,
           data->'droneIds' as drone_ids, (data ? 'collectedBy') as own
      from dispatches`;
  const posts: Post[] = postRows.map((r) => ({
    id: r.id,
    sourceId: r.source_id,
    status: r.status,
    outlet: outletKey(r.outlet ?? r.source_id),
    collected: r.created_at.getTime(),
    published: readTime(r.published),
    semantics: r.semantics,
    droneIds: Array.isArray(r.drone_ids)
      ? r.drone_ids.filter((x): x is string => typeof x === "string")
      : [],
    ownSearch: r.own,
  }));
  const sources = await sql<
    { id: string; platform: string; kind: string | null; alignment: string | null }[]
  >`select id, platform, data->>'kind' as kind, data->>'alignment' as alignment from sources`;
  const sourceOf = new Map(sources.map((s) => [s.id, s]));
  const stored = (await sql<{ data: Drone }[]>`select data from drones`).map((r) => r.data);
  const byId = new Map(stored.map((d) => [d.id, d]));
  const shown = catalogueView(stored);
  const shownById = new Map(shown.map((d) => [d.id, d]));
  const names = await sql<
    { name: string | null; status: string; reason: string | null; post: string | null }[]
  >`
    select data->'extraction'->>'name' as name, status, data->'agedOut'->>'reason' as reason,
           data->>'dispatchId' as post
      from candidates
     where status = 'pending' or data->'agedOut'->>'reason' = 'uncorroborated'`;
  await sql.end();

  // Weeks end two days ago, as the plan's "week" does, and are counted back from there.
  const now = Date.now();
  const end = Math.floor(now / DAY) * DAY - 2 * DAY;
  const first = Math.min(...posts.map((p) => p.collected));
  const weeks = Math.floor((end - first) / WEEK);
  const weekOf = (t: number) => Math.floor((end - 1 - t) / WEEK); // 0 is the newest
  const weekLabel = (w: number) => `${day(end - (w + 1) * WEEK)}..${day(end - w * WEEK - DAY)}`;
  const weekList = Array.from({ length: weeks }, (_, i) => weeks - 1 - i); // oldest first

  head("1. The archive");
  console.log(
    `${posts.length} posts, first collected ${day(first)}, weeks ending ${day(end)}: ${weeks} whole weeks`,
  );
  console.log("week                    all  processed  dropped  copies  dropped share");
  for (const w of weekList) {
    const of = posts.filter((p) => weekOf(p.collected) === w);
    const n = (s: string) => of.filter((p) => p.status === s).length;
    const judged = n("processed") + n("irrelevant");
    console.log(
      `${weekLabel(w)}  ${String(of.length).padStart(5)}  ${String(n("processed")).padStart(9)}  ${String(n("irrelevant")).padStart(7)}  ${String(n("duplicate")).padStart(6)}  ${pct(n("irrelevant"), judged)}`,
    );
  }

  const processed = posts.filter((p) => p.status === "processed");
  const live = (p: Post) =>
    p.published !== undefined &&
    p.semantics !== "collection_time" &&
    Math.abs(p.collected - p.published) <= LIVE_MS;

  head("2. Publication time of analysed posts, per platform");
  console.log("platform   posts  dated  followed live  stamp says published  no stamp");
  for (const platform of [...new Set(sources.map((s) => s.platform)), "(own search)"]) {
    const of = processed.filter(
      (p) => (sourceOf.get(p.sourceId)?.platform ?? "(own search)") === platform,
    );
    if (!of.length) continue;
    console.log(
      `${platform.padEnd(9)}  ${String(of.length).padStart(5)}  ${pct(of.filter((p) => p.published !== undefined).length, of.length).padStart(5)}  ${pct(of.filter(live).length, of.length).padStart(13)}  ${pct(of.filter((p) => p.semantics === "source_published").length, of.length).padStart(20)}  ${pct(of.filter((p) => !p.semantics).length, of.length).padStart(8)}`,
    );
  }
  const own = processed.filter((p) => p.ownSearch).length;
  console.log(`fetched by our own search: ${own} of ${processed.length} analysed posts`);

  head("3. Sources per week (analysed posts followed live)");
  const liveBySourceWeek = new Map<string, number>();
  for (const p of processed.filter(live)) {
    const k = `${p.sourceId}|${weekOf(p.collected)}`;
    liveBySourceWeek.set(k, (liveBySourceWeek.get(k) ?? 0) + 1);
  }
  const at = (id: string, w: number) => liveBySourceWeek.get(`${id}|${w}`) ?? 0;
  const ids = [...new Set(processed.map((p) => p.sourceId))];
  console.log("week                    sources  steady  their posts  woke  went quiet");
  for (const w of weekList.filter((x) => x + BASELINE_WEEKS < weeks)) {
    const before = (id: string) =>
      Array.from({ length: BASELINE_WEEKS }, (_, i) => at(id, w + 1 + i)).filter((n) => n > 0)
        .length;
    const steady = ids.filter((id) => before(id) >= 3);
    console.log(
      `${weekLabel(w)}  ${String(ids.filter((id) => at(id, w) > 0).length).padStart(7)}  ${String(steady.length).padStart(6)}  ${String(steady.reduce((s, id) => s + at(id, w), 0)).padStart(11)}  ${String(ids.filter((id) => before(id) === 0 && at(id, w) > 0).length).padStart(4)}  ${String(steady.filter((id) => at(id, w) === 0).length).padStart(10)}`,
    );
  }

  // Outlets per system and week, on today's links and today's identity.
  const outletsOf = new Map<string, Map<number, Set<string>>>();
  for (const p of processed.filter(live)) {
    if (p.ownSearch) continue;
    const w = weekOf(p.collected);
    for (const id of new Set(p.droneIds.map((x) => canonicalId(x, byId)))) {
      if (!shownById.has(id)) continue;
      const perWeek = outletsOf.get(id) ?? new Map<number, Set<string>>();
      perWeek.set(w, (perWeek.get(w) ?? new Set()).add(p.outlet));
      outletsOf.set(id, perWeek);
    }
  }
  const count = (id: string, w: number) => outletsOf.get(id)?.get(w)?.size ?? 0;
  // The same on the outlets of the sources that were steady before the week, so a source that
  // started giving posts cannot make a rise.
  const outletOfSource = new Map(processed.map((p) => [p.sourceId, p.outlet]));
  const steadyOutlets = (w: number) =>
    new Set(
      ids
        .filter(
          (id) =>
            Array.from({ length: BASELINE_WEEKS }, (_, i) => at(id, w + 1 + i)).filter((n) => n > 0)
              .length >= 3,
        )
        .map((id) => outletOfSource.get(id)!),
    );
  const countIn = (id: string, w: number, among: ReadonlySet<string>) =>
    [...(outletsOf.get(id)?.get(w) ?? [])].filter((o) => among.has(o)).length;

  head("5. Outlets per system and week");
  console.log("week                    systems named  median  9 in 10 under  most");
  for (const w of weekList) {
    const c = [...outletsOf.keys()].map((id) => count(id, w)).filter((n) => n > 0);
    console.log(
      `${weekLabel(w)}  ${String(c.length).padStart(13)}  ${String(median(c)).padStart(6)}  ${String(quantile(c, 0.9)).padStart(13)}  ${String(Math.max(0, ...c)).padStart(4)}`,
    );
  }

  head('6. Rows of "more than in any of the four weeks before, and twice their median"');
  console.log("only entries older than the four weeks; rows at 2, 3 and 4 outlets,");
  console.log("on every outlet followed live, then on the steady sources only");
  for (const w of weekList.filter((x) => x + BASELINE_WEEKS < weeks)) {
    const baselineStart = end - (w + 1 + BASELINE_WEEKS) * WEEK;
    const steady = steadyOutlets(w);
    const rowsBy = (n: (id: string, week: number) => number) =>
      [2, 3, 4].map(
        (min) =>
          [...outletsOf.keys()].filter((id) => {
            const d = shownById.get(id)!;
            if (!(Date.parse(d.createdAt) < baselineStart)) return false;
            const before = Array.from({ length: BASELINE_WEEKS }, (_, i) => n(id, w + 1 + i));
            const here = n(id, w);
            return here >= min && here > Math.max(...before) && here >= 2 * median(before);
          }).length,
      );
    const cells = (rows: number[]) => rows.map((x) => String(x).padStart(4)).join("");
    console.log(
      `${weekLabel(w)}  ${cells(rowsBy(count))}   |${cells(rowsBy((id, x) => countIn(id, x, steady)))}`,
    );
  }

  head("7. New names and new entries");
  const postById = new Map(posts.map((p) => [p.id, p]));
  // Every name an entry is known by or has been tied to, so a spelling of a known system is not new.
  const known = new Set(
    stored.flatMap((d) =>
      [
        d.name,
        d.cyrillic ?? "",
        ...(d.aliases ?? []),
        ...(d.aliasClaims ?? []).filter((c) => c.status !== "rejected").map((c) => c.alias),
      ]
        .filter(Boolean)
        .map((n) => phoneticKey(n)),
    ),
  );
  const seen = new Map<string, { at: number; outlet: string }[]>();
  for (const c of names) {
    const post = c.post ? postById.get(c.post) : undefined;
    const key = c.name ? phoneticKey(c.name) : "";
    if (!post || !key || known.has(key) || !live(post)) continue;
    seen.set(key, [...(seen.get(key) ?? []), { at: post.collected, outlet: post.outlet }]);
  }
  const spread = [...seen.values()].map((v) => new Set(v.map((x) => x.outlet)).size);
  console.log(
    `${names.length} waiting or uncorroborated readings; ${seen.size} names no entry has, on a post followed live: ${spread.filter((n) => n === 1).length} from one outlet, ${spread.filter((n) => n === 2).length} from two, ${spread.filter((n) => n >= 3).length} from three or more`,
  );
  console.log(
    "entries first reported in the week itself, by the outlets that named them that week:",
  );
  console.log("week                    entries  2 outlets  3  4  5 or more");
  for (const w of weekList) {
    const to = end - w * WEEK;
    const fresh = shown.filter((d) => {
      const t = Date.parse(d.createdAt);
      return t >= to - WEEK && t < to && !isImported(d);
    });
    const n = (min: number, max = Infinity) =>
      fresh.filter((d) => count(d.id, w) >= min && count(d.id, w) <= max).length;
    console.log(
      `${weekLabel(w)}  ${String(fresh.length).padStart(7)}  ${String(n(2, 2)).padStart(9)}  ${n(3, 3)}  ${n(4, 4)}  ${n(5)}`,
    );
  }
  console.log(
    "week                    names at 2 outlets  at 3 on 2 days  new entries  of them at 3",
  );
  for (const w of weekList) {
    const to = end - w * WEEK;
    const from = to - 30 * DAY;
    let two = 0;
    let three = 0;
    for (const sightings of seen.values()) {
      const firstAt = Math.min(...sightings.map((s) => s.at));
      if (firstAt < from || firstAt >= to) continue;
      const inWindow = sightings.filter((s) => s.at < to);
      const outlets = new Set(inWindow.map((s) => s.outlet)).size;
      const days = new Set(inWindow.map((s) => day(s.at))).size;
      if (outlets >= 2) two++;
      if (outlets >= 3 && days >= 2) three++;
    }
    const fresh = shown.filter((d) => {
      const t = Date.parse(d.createdAt);
      return t >= from && t < to && !isImported(d);
    });
    const loud = fresh.filter((d) => {
      const all = new Set<string>();
      for (let x = w; x < w + 5; x++) for (const o of outletsOf.get(d.id)?.get(x) ?? []) all.add(o);
      return all.size >= 3;
    });
    console.log(
      `${weekLabel(w)}  ${String(two).padStart(18)}  ${String(three).padStart(14)}  ${String(fresh.length).padStart(11)}  ${String(loud.length).padStart(12)}`,
    );
  }

  head("8. Whose word a claim is");
  let claims = 0;
  let withPost = 0;
  let kind = 0;
  let both = 0;
  for (const d of shown)
    for (const s of d.specs)
      for (const c of s.claims) {
        if (isReferenceClaim(c)) continue;
        claims++;
        const src = sourceOf.get(postById.get(c.sourceId ?? "")?.sourceId ?? "");
        if (c.sourceId && postById.has(c.sourceId)) withPost++;
        if (src?.kind) kind++;
        if (src?.kind && src.alignment) both++;
      }
  console.log(
    `${claims} claims from reports: ${pct(withPost, claims)} point at a stored post, ${pct(kind, claims)} at a source with a kind, ${pct(both, claims)} with a kind and an alignment`,
  );
  console.log(
    `sources: ${sources.length}, ${sources.filter((s) => s.kind).length} with a kind, ${sources.filter((s) => s.alignment).length} with an alignment`,
  );

  head("9. Figure changes published in the last 30 days");
  const publishedAt = new Map(
    posts.flatMap((p) => (p.published ? [[p.id, new Date(p.published).toISOString()]] : [])),
  );
  const today = day(now);
  const since = day(now - 30 * DAY);
  for (const headlineOnly of [false, true]) {
    let lines = 0;
    let changed = 0;
    let disputed = 0;
    const systems = new Set<string>();
    for (const d of shown) {
      const specs = headlineOnly
        ? d.specs.filter((s) => HEADLINE_MEASURES.has(attributeSemantic(s)))
        : d.specs;
      for (const c of pictureChanges({ ...d, specs }, { publishedAt }, today)) {
        if (c.date < since || (c.kind !== "figure" && c.kind !== "standing")) continue;
        lines++;
        systems.add(d.id);
        if (c.kind === "figure" && c.previous) changed++;
        if (c.kind === "standing" && c.change === "disputed") disputed++;
      }
    }
    console.log(
      `${headlineOnly ? "headline measures only" : "every attribute"}: ${lines} lines on ${systems.size} systems: ${changed} a figure that replaced an earlier one, ${disputed} a figure that became disputed`,
    );
  }
}

main().catch(async (e) => {
  console.error(e);
  await sql.end();
  process.exit(1);
});
