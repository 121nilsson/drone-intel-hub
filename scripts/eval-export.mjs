import fs from "fs";
import postgres from "postgres";
const sql = postgres(
  process.env.DATABASE_URL || "postgres://droneint:droneint@127.0.0.1:5435/droneint",
);

// Only fixtures whose answer did not come from the system itself: the ones read from git and the
// ones a person decided. A fixture harvested from two readers agreeing, or approved by the
// autonomous adjudicator, is the system's own answer; in the git corpus it would make the
// known-answer probes (evaluation:probes) grade the system against itself.
const rows = await sql`
  select id, kind, fixture from eval_corpus
   where status = 'approved'
     and (origin in ('git_import', 'analyst') or decided_by = 'analyst')
   order by id`;
const skipped = await sql`
  select count(*)::int as n from eval_corpus
   where status = 'approved'
     and not (origin in ('git_import', 'analyst') or decided_by = 'analyst')`;
const positives = [];
const negatives = [];
for (const r of rows) {
  const fx = r.fixture;
  if (r.kind === "positive") positives.push(fx);
  else negatives.push(fx);
}
fs.writeFileSync("src/test/fixtures/eval-corpus.json", JSON.stringify(positives, null, 2) + "\n");
fs.writeFileSync(
  "src/test/fixtures/eval-mismatches.json",
  JSON.stringify(negatives, null, 2) + "\n",
);
console.log(
  `exported ${positives.length} positives, ${negatives.length} negatives; left out ${skipped[0].n} the system approved itself`,
);
await sql.end();
