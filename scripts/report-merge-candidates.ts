/**
 * Dry run: what the merge loop would do to a catalogue, without a model and without writing.
 *
 * Reads the drones from PostgreSQL (DATABASE_URL) or from a JSON file, lists the candidate pairs
 * (entities/drone/merge-gate.ts), and for each prints whether it would pass, the reasons, the hard
 * blocks and the cautions. With a database it also reads the archive (a read-only query) to count
 * the sources that state two names equivalent; from a file there are no reports, so a pair that
 * needs them is listed as "needs reports" and the reason that rests on them is absent.
 *
 *   npx tsx --env-file=.env.local scripts/report-merge-candidates.ts
 *   npx tsx scripts/report-merge-candidates.ts --file dump.json
 *
 * The file is a JSON array of drones, or of rows with the drone under `doc` or `data`.
 */
import { readFileSync } from "node:fs";
import { aliasView } from "@/entities/drone/alias-claims";
import { aliasSupport, type SupportPost } from "@/entities/drone/alias-support";
import { catalogNames } from "@/entities/drone/catalog-names";
import { catalogueView } from "@/entities/drone/identity-group";
import {
  chooseKeeper,
  mergeCandidates,
  mergeGate,
  needsSupport,
  type MergeSupport,
} from "@/entities/drone/merge-gate";
import type { Drone } from "@/entities/drone/types";

type PostReader = (name: string) => Promise<SupportPost[]>;

async function load(): Promise<{ drones: Drone[]; posts?: PostReader }> {
  const at = process.argv.indexOf("--file");
  if (at >= 0) {
    const rows = JSON.parse(readFileSync(process.argv[at + 1]!, "utf8")) as Record<
      string,
      unknown
    >[];
    return { drones: rows.map((r) => (r["doc"] ?? r["data"] ?? r) as Drone) };
  }
  // Imported here, not at the top: a *.server.ts module may only be loaded by a server entry.
  const { serverServices } = await import("@/shared/infra/server-services.server");
  const services = serverServices();
  if (!services.backend.capabilities.sql)
    throw new Error("DATABASE_URL not set (or pass --file dump.json)");
  const store = await services.backend.documents();
  const drones = ((await store.load("drones")) ?? []).map((d) => d.doc as Drone);
  const posts: PostReader = async (name) =>
    (await services.verification.postsMentioning(name, 300)).map((r) => ({
      id: r.id,
      outlet: r.sourceName ?? "",
      text: r.text,
      ...(r.contentHash ? { contentHash: r.contentHash } : {}),
    }));
  return { drones, posts };
}

async function main() {
  const { drones, posts } = await load();
  const view = catalogueView(drones);
  const pairs = mergeCandidates(view);
  console.log(`entries: ${drones.length} stored, ${view.length} as readers see them`);
  console.log(`candidate pairs: ${pairs.length}${posts ? "" : " (no archive: reports not read)"}`);

  const rows: string[] = [];
  let passing = 0;
  let cautioned = 0;
  let blocked = 0;
  let waiting = 0;
  for (const pair of pairs) {
    const { keep, donor } = chooseKeeper(pair.a, pair.b);
    const ctx = { stored: drones };
    let support: MergeSupport | undefined;
    const wants = needsSupport(keep, donor, ctx);
    if (wants && posts) {
      const own = [...new Set([...catalogNames(keep), ...aliasView(keep)])].filter(
        (n) => n.toLowerCase() !== donor.name.toLowerCase(),
      );
      const others = view.filter((d) => d.id !== keep.id && d.id !== donor.id);
      const s = aliasSupport(donor.name, own, others, await posts(donor.name));
      support = {
        reports: s.reports,
        equivalenceSources: s.equivalenceSources,
        rivalSources: s.rivalSources,
        quotes: s.quotes,
      };
    }
    const d = mergeGate(keep, donor, { ...ctx, ...(support ? { support } : {}) });
    const state = d.pass
      ? d.cautions.length
        ? "PASS (cautioned)"
        : "PASS"
      : d.blocks.length
        ? "BLOCKED"
        : wants && !posts
          ? "needs reports"
          : "no reason";
    if (d.pass) passing++;
    if (d.pass && d.cautions.length) cautioned++;
    if (d.blocks.length) blocked++;
    if (state === "needs reports") waiting++;
    rows.push(
      [
        `${state}: ${donor.name} (${donor.id}) -> ${keep.name} (${keep.id})`,
        `    from: ${pair.sources.join(" | ")}`,
        ...(d.reasons.length ? [`    reasons: ${d.reasons.join("; ")}`] : []),
        ...(d.blocks.length ? [`    blocks: ${d.blocks.join("; ")}`] : []),
        ...(d.cautions.length ? [`    cautions: ${d.cautions.join("; ")}`] : []),
      ].join("\n"),
    );
  }
  console.log(
    `would pass: ${passing} (${cautioned} cautioned; the loop applies one of those per run); blocked: ${blocked}` +
      `${waiting ? `; needs the archive to decide: ${waiting}` : ""}\n`,
  );
  console.log(rows.join("\n"));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
