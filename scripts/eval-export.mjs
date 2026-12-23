import fs from "fs";
import postgres from "postgres";
// node --env-file=.env.local scripts/eval-export.mjs
const sql = postgres(
  process.env.DATABASE_URL || "postgres://droneint:droneint@127.0.0.1:5435/droneint",
);

// The files stay as they are; only what a person decided is added or replaces an entry. A
// git_import row holds nothing git does not, and one imported before a correction would write the
// wrong answer back. A fixture harvested from two readers agreeing, or approved by the autonomous
// adjudicator, is the system's own answer; in the git corpus it would make the known-answer probes
// (evaluation:probes) grade the system against itself.
const rows = await sql`
  select kind, fixture from (
    select distinct on (id) id, kind, fixture, status, origin, decided_by
    from eval_corpus order by id, version desc
  ) latest
   where status = 'approved' and origin <> 'git_import'
     and (origin = 'analyst' or decided_by = 'analyst')
   order by id`;
const skipped = await sql`
  select count(*)::int as n from (
    select distinct on (id) status, origin, decided_by from eval_corpus order by id, version desc
  ) latest
   where status = 'approved' and origin not in ('git_import', 'analyst')
     and decided_by is distinct from 'analyst'`;
const files = {
  positive: "src/test/fixtures/eval-corpus.json",
  negative: "src/test/fixtures/eval-mismatches.json",
};
const corpus = {};
for (const [kind, file] of Object.entries(files))
  corpus[kind] = new Map(JSON.parse(fs.readFileSync(file, "utf8")).map((fx) => [fx.id, fx]));
for (const r of rows) {
  corpus[r.kind === "positive" ? "negative" : "positive"].delete(r.fixture.id);
  corpus[r.kind].set(r.fixture.id, r.fixture);
}
for (const [kind, file] of Object.entries(files))
  fs.writeFileSync(file, JSON.stringify([...corpus[kind].values()], null, 2) + "\n");
console.log(
  `exported ${corpus.positive.size} positives, ${corpus.negative.size} negatives; left out ${skipped[0].n} the system approved itself`,
);
await sql.end();
