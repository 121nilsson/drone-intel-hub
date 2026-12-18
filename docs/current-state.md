# Current state

Last reviewed: 2026-12-13. This document describes what is **built and wired** in the repository
today. For planned work see [roadmap.md](./roadmap.md). For operator setup see [../README.md](../README.md).

---

## App surface

| Page           | Route           | Feature slice                 |
| -------------- | --------------- | ----------------------------- |
| Briefing       | `/`             | `src/features/briefing/`      |
| Catalog        | `/catalog`      | `src/features/catalog/`       |
| System dossier | `/systems/$id`  | `src/features/dossier/`       |
| Counterparts   | `/counterparts` | `src/features/counterparts/`  |
| Spectrum       | `/spectrum`     | `src/features/spectrum/`      |
| Supply chain   | `/supply`       | `src/features/supply-chain/`  |
| Procurement    | `/procurement`  | `src/features/procurement/`   |
| Evaluation     | `/evaluation`   | `src/features/evaluation/`    |
| Autonomy       | `/autonomy`     | `src/features/autonomy/`      |
| Ledger         | `/ledger`       | `src/features/autonomy/`      |
| Operations     | `/operations`   | `src/features/autonomy/`      |
| Audit          | `/audit`        | `src/features/autonomy/`      |
| Queue          | `/intake`       | `src/features/intake/`        |
| Feed           | `/dispatches`   | `src/features/dispatches/`    |
| Sources        | `/sources`      | `src/features/sources/`       |
| Spec Engine    | `/specs`        | `src/features/dynamic-specs/` |
| Taxonomy       | `/taxonomy`     | `src/features/taxonomy/`      |
| Settings       | `/settings`     | `src/features/settings/`      |

Shell navigation and ⌘K search live in `src/shared/ui/app-shell.tsx`. `/feed.xml` is an Atom feed
of alerts and decisions (see Observability).

What the pages lead with since 2026-12-12:

- **Briefing:** the tiles open what they count (new systems and spec changes scroll to their lists,
  reported systems opens the Catalog sorted by last report, reports opens the Feed). The executive
  summary says what it was written from (`src/features/briefing/summary-basis.ts`). "What the
  system did on its own" counts the week's applied and taken-back decisions by plain category from
  the ledger, each linked to `/ledger?kind=` (`src/features/briefing/autonomy-row.ts`). "New spec
  claims" shows the unit, collapses a figure reported several times into one line with a count, and
  leaves out rejected claims, event counts and money, saying how many
  (`src/features/briefing/new-claims.ts`).
- **Catalog:** the raw propulsion filter is gone; "Propulsion family" reads `propulsionId` and has
  a "Not stated" choice. RF bands are shown readable and folded
  (`src/entities/normalization/rf-band.ts`), with antennas, networks and tethers in their own
  group. The headline figure is chosen by kind of system and shown with its state
  (`src/entities/drone/headline-figure.ts`), and there is a Scope column. Nothing is hidden by
  default.
- **Queue:** leads with the standings, ordered by when they next resolve, each with its count,
  sentence and date (`src/features/intake/queue-plan.ts`). A candidate is a compact row that opens
  to its card; the manual actions sit behind one "Decide yourself" disclosure.
- **Dossier:** sensors and payloads are grouped by a derived kind across English, Ukrainian and
  Russian, with the observations and their quotes folded under each
  (`src/entities/drone/sensor-kind.ts`, `src/entities/drone/payload-kind.ts`); nothing is merged in
  storage. A family shows its variants' figures as a range plus one consensus line per variant
  (`src/entities/drone/family-figures.ts`), and figures filed on the family itself are listed apart
  without a consensus headline. Waiting alias candidates are folded into one line per standing
  (`src/entities/drone/alias-groups.ts`).
- **Supply chain:** an organisation shows a derived country with its basis ("from 27 of 30
  systems", `src/entities/drone/organisation-country.ts`: stated on a link, else shared at 80 % by
  at least three systems it makes). "Shared across sides" means a part or maker is used by a system
  only Russia operates and one only Ukraine operates (`Drone.operators`); several origins alone are
  a quiet "origins: ..." tag. The flag is only as good as `operators`: nine organisations carried
  it on 2026-12-12 because a Western system lists RU as an operator.
- **Procurement:** a production rate or capacity is not a deal and sits behind a counted
  "Production figures" chip (`src/entities/procurement/display.ts`). The supplier's country is the
  organisation's, else the report's and labelled so; one equal to the buyer's that nothing else
  supports reads "Country unconfirmed".
- **Spectrum:** an anti-jam row (role `antijam`) counts as GNSS protection with or without a
  frequency; only rows with a frequency are drawn, and "Not on the chart" has one chip per system
  (`src/features/spectrum/unplotted.ts`). On 2026-12-12 65 of the 98 stored RF rows had no
  frequency, and the RF detectors lane is empty because no stored row says it is a detector.

---

## Data and storage

- **Contract:** `DocumentStore` in `src/shared/contracts/store.ts`.
- **Collections:** `drones`, `candidates`, `sources`, `dispatches`, `procurements`, `taxonomies`,
  `taxonomy_candidates`.
- **Selection** (`src/shared/infra/storage/store.functions.ts`): `DATABASE_URL` → PostgreSQL
  (`src/shared/infra/postgres/postgres-store.server.ts`); else Lovable Cloud service role when
  configured; browser uses `LocalStorageStore` or `RemoteStore` (server functions) when Postgres is
  available.
- **Repositories:** write-through caches in `src/shared/infra/storage/local-repository.ts` — synchronous
  reads for the UI, async `put`/`remove` to the backing store.
- **Revisions:** a write carries the revision the cache last read. A stale whole-document write is
  refused, the cache reloads and the caller's replay is reapplied; a cache that cannot reapply keeps
  the stored copy rather than the unsaved edit. The revision lives in the store, never in
  `updatedAt` (`migrations/016_document_rev.sql`).
- **Failures are visible:** a rejected put/remove, a dropped conflict and a failed attach are reported
  to the shell (a banner, and a blocking storage error offering browser storage as an explicit
  choice). The composition root never falls back from server storage to localStorage on its own.

`procurements` is persisted and financial specs are split out of the drone specs at the pipeline
boundary and written to the collection (`src/shared/infra/ingest/pipeline-run.ts`). The LLM extractor
(`src/shared/infra/procurement-extractor.ts`, behind the `ProcurementExtractor` contract) runs in the
pipeline when a provider is configured, the server-side sync supplies the `procurements` repository
(`fetch-posts.server.ts`), and the Procurement page (`src/features/procurement`) shows the records.

---

## Ingest — stage 1 (collection)

Implemented in `src/shared/infra/sources/fetch-posts.server.ts`, `fetch-posts.ts`, and
`src/shared/infra/ingest/collect.ts` (`collectSource`; `auto-ingest.ts` is a barrel over the stage modules).

- Bounded parallel fetches with per-host pooling and `FETCH_TIMEOUT_MS`. A fetch that times out,
  hits a network error, or gets a 429 or 5xx is retried once after 500 ms; another 4xx is not.
- **Fetch history:** every fetch of a source writes a row to `source_fetch_log`
  (`migrations/024_source_fetch_log.sql`, `src/shared/infra/sources/fetch-log.server.ts`), kept 90
  days and pruned once per sync. `yieldDrift` (`src/entities/source/health.ts`) reads a source's own
  history: `failing` after five failed fetches in a row, `quiet` when ten successful fetches
  returned nothing from a source that used to yield. The row's relevant count is always 0, because
  relevance is counted per batch in stage 2, not per source.
- **Web / RSS bodies:** Mozilla Readability via `src/shared/infra/article.server.ts` (server-only;
  `linkedom` + `@mozilla/readability`). Index pages follow top links; RSS teasers can be expanded.
  Disable with `FETCH_ARTICLE_BODIES=0`.
- **Telegram:** public `t.me/s/<handle>` preview (~20 latest posts).
- **X:** optional `X_BRIDGE_BASE` RSS bridge; otherwise sources error with a clear message.
- **Near-duplicate suppression:** 64-bit SimHash (`src/entities/dispatch/simhash.ts`); duplicates
  stored as `duplicate` stubs pointing at the canonical dispatch.
- **Event clustering:** URL-based grouping after processing (`src/entities/dispatch/events.ts`).
- **Relevance (before AI):** `DRONE_HINT` regex or dynamic catalog name/alias pattern
  (`buildCatalogPattern`); non-matching posts → `irrelevant`.

---

## Ingest — stage 2 (processing)

Same pipeline as manual Queue paste: `runTwoTier` in `src/shared/infra/ingest/pipeline-run.ts`.

1. Heuristic extractor (`src/shared/infra/heuristic-ai.ts`) when `heuristicFirst` is on.
2. Tier 1 / tier 2 OpenAI-compatible models when configured (`openai-compatible-ai.ts`), with
   escalation gates (`src/entities/drone/extraction-gates.ts`).
3. Provider outage → heuristic fallback for interactive paste; queue processor can defer
   (`deferOnOutage`) so posts stay `pending`.
4. Outcomes: auto-merge, auto-promote, auto-discard, or queue candidate for analyst review.
5. **Evidence brake** (`src/shared/infra/ingest/evidence-brake.ts`): a spec whose quoted evidence
   is not in the post is dropped before the merge and promote gates; the identity decision is
   untouched. The text is folded the way the verifier folds it (NFKC), so the two agree. A figure
   an AI tier produced gets one repair call per post, at most twelve items (`requote` on the
   extractor): the reply is kept only when the passage is in the post and carries the figure's
   digits, and any failure of the call drops the figure as before. Drops and repairs are counted on
   the dispatch's `analysis` (`droppedForEvidence`, `requoted`).
6. **Activity split:** figures that count events (launched, intercepted, delivered, produced,
   kills, ordered) leave the specs in `mergeSpecs` and become `Drone.activity` records with
   quantity, bound, counted unit and period (`src/entities/drone/activity.ts`). The catalogue
   repair moves the ones stored as specs before this existed. Shown in the dossier's Activity
   panel; never in consensus.

**Possible duplicates** (`src/entities/drone/duplicate-standing.ts`): every suggested pair is
merge-ready, kept apart or undecided. Merge-ready pairs go to the merge loop; undecided ones are
read by the duplicate jury (`src/shared/infra/identity/duplicate-jury.server.ts`, daily, switch
`identity_duplicate_jury`).

**Alias candidates** (`src/entities/drone/alias-standing.ts`, switch `alias_drain`): no candidate
waits for a person. `identity:aliases` sets aside the ones that cannot resolve: a description
("Shahed-type", "older Shaheds") or another system's name after 7 days, a candidate with too few
independent sources or with sources tying it to another system as well after 30, once the loop
has read the archive for it. Measured on 2026-12-11: 1,151 candidates, 855 waiting for a second
source, 230 descriptions, 66 another system's name; the first run sets aside about 238. A
set-aside claim stays a candidate, is no rejection, and returns on new support, when its reason
stops holding, or from the dossier, which shows each candidate's standing and a collapsed "Set
aside by the system" list. Not rendered in a browser and not run against a database when written.

**Stored aliases that are another entry's name** (`identity:aliases`, switch
`identity_autoapply`, `src/entities/drone/alias-demotion.ts`, built 2026-12-17): a verified
alias that no analyst and no loop approved, and that another catalogued entry has as its own name,
is the merge gate's question first. Where the gate holds the two entries apart on the catalogue's
own word (a family, a relation, a "different systems" mark; not figures or numbered names, which
reports lift) and fewer than two independent sources state the names equivalent, the alias goes back to being a candidate, and the posts that
reached the entry through that name are read again, 25 a run. At most three a run, cap from its
own events (starting at one), in the nightly breaker; a demotion taken back is not repeated; the dossier shows "returned by
the system" with the reason. Not measured on the live catalogue, not run against a database and
not rendered in a browser when written; the AI brake does not sample it.

**The Families page** (`src/features/families/families-page.tsx`, `FAMILY_WORK` in
`src/entities/drone/family-audit.ts`): every group says which loop works it and what that loop
waits for; the buttons are the override. No proposal kind is left without a loop.

**Entries that are not systems** (`identity:retire`, daily 02:58, switch `identity_retire`,
`src/entities/drone/entry-retirement.ts`): an entry whose name is an organisation or a class
phrase of at most two words is retired reversibly: a marker that leaves it out of the reader's
view, with its claims in place, its name suppressed for promotion, and a Restore action on the
Catalog page and on its own dossier. On the catalogue of 2026-12-11 it retires one entry,
"Droni". The learned-negative rule was measured and left out (about 270 hits, nearly all real
systems), and the class-phrase rule stops at two words because "Naval Strike Missile" is a real
system. Names such as "POWER" or "Contra" are not caught: no deterministic rule tells them from
a system's name.

**Scope** (`identity:scope`, hourly at :27, switch `identity_scope`,
`src/entities/drone/scope-class.ts`): an entry is unmanned, counter-UAS or other, set by the
system from descriptors the reports bind to its name, with a marker, a weekly recheck and a
withdrawal. Measured read-only on 2026-12-11 with outlet-based independence: 125 unmanned, 62
counter-UAS, 75 other, 1,038 of 1,300 not classed, because the gate wants two independent sources
and a tightly bound phrase (Patriot: counter-UAS on 14 sources; F-16: other on 15; Orlan-10: none,
one source). Forty random decisions per scope were read by eye: at most one wrong in 40. A wrong
stored alias can still carry a wrong scope. The cap starts at one class a run and grows with the
classes that survive, up to 40. The dossier shows the scope with who set it and from how many
sources, and the Catalog page has a Scope filter; nothing is hidden by default. Not run against
a database or rendered in a browser when written.

**Flight profile** (`identity:flight-profile`, daily 02:12, switch `identity_flight_profile`,
`src/entities/drone/flight-profile-class.ts`, built 2026-12-17): an entry scoped as other gets the
ballistic profile when two independent sources bind a ballistic descriptor to its name and none
binds another kind of missile or an unmanned descriptor. It reads its own missile phrases
(`missileUse` in `src/entities/drone/scope-class.ts`), wider than the scope's, which are unchanged;
"hypersonic missile" alone counts for neither side, "Iskander-K" is not a mention of "Iskander",
and a family or an entry with variants gets no profile. The ballistic bounds have higher floors as
well as higher ceilings, so a subsonic figure on such an entry is rejected. Setting and
withdrawing both redo the bounds check. Rechecked weekly, at
most 30 entries looked at a run, the ones not looked at longest first, cap from its own events
starting at one. It depends on the scope
loop having settled the entry as other first. Not measured on the live catalogue and not run
against a database when written.

**Post-sync automation** (`src/shared/infra/sources/fetch-posts.server.ts`):

- Auto-triage (`auto-triage.ts`, rules in `src/entities/drone/queue-standing.ts`, switch
  `queue_drain`): every pending candidate has a standing that says what resolves it. Corroboration,
  adjudication by the deep model and once more by a model of another family, promotion on a
  reference the catalogue lacks, hand-back of posts no model read, learned negatives, and age-out
  with a reason. The Queue page shows the breakdown and what the system set aside.
- Contradiction checks on disputed specs (`contradictions.ts`): the model's pick sets a report aside only on a machine ground of its own (`entities/drone/contradiction-grounds.ts`); without one the dispute stays open. No analyst verdict moves its bar.
- Re-analysis of stale / failed posts when `PIPELINE_VERSION` or prompt version changes
  (`requeue.ts` and `retraction.ts`, re-exported by `auto-ingest.ts`). The sync's re-read of
  stale posts waits for the known-answer probes and is held while they read worse under the new
  version (see "Known-answer probes"). A re-analysis is published
  one entry at a time, whatever number of entries the post touches: new entries first, then the
  entries that gain the new reading, the pure retractions last, so a failure midway leaves a
  duplicate and never a gap. A failed write leaves the post queued, and the retry stages from
  scratch and retracts by `sourceId` again, so it converges. No store writes several documents
  in one transaction, so between a failure and its retry the entries can disagree. An analyst's
  verdict on a claim the new reading does not reproduce on the same entry goes with the claim,
  also when the claim moves to another entry. A post that failed for good records the version it
  failed under (`failedUnder`, `failedAt`): the stale sweep leaves it for a week, then tries it
  once more, and takes it at once when the pipeline version changes.
- Re-analysis after a rule is quarantined: the posts behind the claims the rule shaped are set
  back to pending, so they are read again without it (see Claim lineage and self-repair).

**Concurrency:** `sync_state` throttle; dispatch rows claimed with `FOR UPDATE SKIP LOCKED` when
Postgres leases are available (`004_dispatch_lease.sql`).

---

## Images

Built on 2026-12-11; the unit tests and both builds pass, and nothing has run against a real
database or a vision model. `docs/image-evidence-plan.md` has the detail and the list of what was
never run; `docs/architecture.md` ("Images") has the rules.

- **Kept:** collectors keep the image links of Telegram posts, RSS items and articles; the sync
  fetches the bytes through the fetch guard and stores each distinct picture once, under the
  SHA-256 of its bytes, in the folder `MEDIA_DIR` (Docker: the `media` volume) with a row in
  `media_assets` (`src/shared/infra/media/store-media.server.ts`). Switch `media_collection`.
  Budgets: `MEDIA_DAILY_BYTES`, `MEDIA_MAX_BYTES`.
- **Shown:** thumbnails in the feed, an Images panel in the dossier, a photo on a reported event,
  an Images panel on the Operations page. Served only from `/media/<id>`; blurred by default.
- **Counted once:** two posts with the same photo within seven days are one witness
  (`src/entities/media/phash.ts`, `src/entities/drone/verification-sources.ts`).
- **Read:** with `<PROVIDER>_VISION_MODEL` set, `media:read` has a vision model read stored images
  hourly (`src/shared/infra/media/image-reading.server.ts`, switch `image_reading`). The text goes
  on the post as `imageText`, apart from `text`. A figure only an image carries is `unconfirmed`
  until the reader has earned a vote on its control cards (switch `image_reader_vote`).
- **Described:** the reading's kind and resemblance are shown as unconfirmed and read by no gate;
  `media:review` has a second provider check resemblances (switch `image_review`).
- **Removed:** dropped posts' images after 14 days, unreferenced files nightly (`media:sweep`),
  and any image an analyst removes, for good. A removal is of the picture: every stored size of it
  goes (same bytes, or the same photo by its hash), and every post that carried one says "removed"
  in its place. A picture too large to decode has no hash, so only the same bytes are that picture.
- **One size:** links that differ only in the size they ask for are one item at collection
  (`src/entities/media/same-picture.ts`), a post that holds one picture twice keeps the largest,
  and `media:sweep` puts stored posts right the same way before it deletes.

## Normalization

Runs on the extraction write path (`normalizeExtraction` in `src/entities/normalization/apply.ts`,
spec semantics in `src/entities/drone/spec-engine.ts`).

- Numeric units, currency strings, RF frequencies → IEEE/NATO bands (recomputed from MHz where
  possible).
- Propulsion and installation → taxonomy ids (`taxonomy.ts`); unknown strings →
  `taxonomy_candidates` for the Taxonomy page. Ingest and the catalogue repair read the stored
  taxonomy (`PipelineDeps.taxonomies`, `repairCatalog`'s `terms`), so an alias mapped or a term
  promoted there files the next report and fills a missing `propulsionId` on stored entries. A
  string that states no power plant ("not specified", "невідомо") is never a candidate.
- The taxonomy loop (`taxonomy:review`, hourly; `src/entities/drone/taxonomy-healing.ts`,
  `src/shared/infra/taxonomy/taxonomy-healing.server.ts`) maps a propulsion candidate onto an
  existing term when two independent sources write a word of that term within 40 characters of
  the string and no source writes another there, with no model involved. The string becomes an
  alias the loop owns (`StoredTaxonomyTerm.autoAliases`), entries carrying it get the missing
  `propulsionId`, and the candidate keeps what the mapping rested on (`TaxonomyCandidate.auto`).
  Rechecked weekly and withdrawn when the reports stop saying so (the alias out, the filled ids
  cleared). Switch `taxonomy_healing`; ledger `taxonomy_alias_applied` / `_withdrawn`; cap from the
  loop's own ledger, and in the nightly breaker (`identity:invariants`, category `taxonomy`): when
  its reversals pause it, the mappings it made in the last day are withdrawn the same way
  (`withdrawTaxonomyMapping`). An analyst's Undo on the Taxonomy page vetoes that term for the
  string, and the next run writes the withdrawal. With `taxonomy_drain` it also settles candidates the
  lexicon now resolves and sets aside ones that state no power plant, are only a generic word, or
  that one outlet used for 30 days (`taxonomy_candidates_settled`); a second outlet brings one
  back, and the page can return any. The loop never makes a new term, and installation
  candidates are left to an analyst.
- Catalog facets use normalized ids (`local-repository.ts` search).
- The catalogue repair brings stored categorical values to one form without rewriting what a report
  wrote (`src/entities/drone/category-repair.ts`): it fills a missing `propulsionId` from the raw
  string through a closed English, Ukrainian and Russian lexicon (a set id is never changed, since
  nothing records who set it), files a sensor stored as "other" under the category its name gives,
  and drops a payload observation that is a count of weapons fired or delivered (quantity above 10
  and a bare "600 Missiles" quote, or a quote that says fired or launched and nothing about
  carrying). On 2026-12-12 972 of 1,301 entries had the propulsion string "Unknown".
- A counterpart is a system reports name together with this one; the entry's own variant, parent or
  sibling is never one. `counterpartIdsFor` (`src/entities/drone/relations.ts`) leaves them out and
  the catalogue repair removes stored ones on both ends, keeping a link an analyst confirmed.
- A sync whose catalogue repair wrote anything leaves one `catalog_repaired` ledger event
  (`recordCatalogRepair`, `src/shared/infra/autonomy/catalog-decisions.server.ts`): the counts per
  kind of change, the entries touched, and in `before` the counterpart links and payload
  observations it took out, whole. A preview writes none, and origin fills keep their own event
  each. The Briefing counts it under Corrections and the feed lists it as "Catalogue repaired".
- The repair writes unless `CATALOG_REPAIR` says `preview` or `off` (since 2026-12-17; before
  that an unset variable meant preview), at most 100 entries a sync
  (`CATALOG_REPAIR_MAX_ENTRIES`, `src/shared/infra/autonomy/switches.server.ts`): a run that is
  full leaves the rest for the next sync and says how many. The Ledger row of a
  `catalog_repaired` event lists what the run took out, each with "Put it back"
  (`src/features/autonomy/repair-removed.tsx`): a counterpart link goes back as the analyst's
  relation (`svc.catalog.restoreCounterpart`), a payload observation goes back marked `kept`
  (`svc.catalog.restorePayload`, `src/shared/infra/catalog/repair-restore.ts`), and the repair
  leaves both from then on. The other repair kinds re-read or move a figure and keep no copy. The
  same mode governs `pruneRepeatedCandidates` (`src/shared/infra/ingest/prune-candidates.ts`),
  which removes the candidates an earlier reading of the same post left behind: that removal is
  not bounded, writes no ledger event and has no way back.
- A trailing Roman numeral (II to IX and XI to XX, never I, V or X alone) is its number when a name
  is matched to the catalogue's own names: the Queue's name match, the intake collision check and
  name resolution (`numeralKey` in `src/entities/drone/name-key.ts`). `phoneticKey` is unchanged,
  so the merge gate and the duplicate suggestions do not see it.
- An unknown origin no report gives a country for is read from the manufacturer when at least three
  of its other systems share one country (`manufacturerOrigin` in
  `src/entities/drone/origin-audit.ts`), with the same marker, cap, ledger event and withdrawal as
  the report-based fill. On 2026-12-12 140 entries had origin "??": 82 with no origin report, 46
  with one (the fill needs two) and 12 with reports that disagree; the manufacturer reason fills 9.

Design background: [normalization.md](./normalization.md).

---

## AI and providers

- Browser never holds server env keys; chat goes through server functions / `chatCompletionOnce`
  (`ai-proxy.server.ts`).
- Multi-provider fallback: NVIDIA, Groq, OpenRouter, Mistral (`ai-providers.ts`) with cooldowns,
  pacing (`PROVIDER_RPM`), and per-tier model ids.
- Extraction prompt version: **`drone-osint-v8`** in `src/shared/contracts/extraction-prompt.json`,
  which also carries a hash of the prompt text; `src/test/prompt-guard.test.ts` pins the pair, so
  the text cannot change without both being bumped. Replies are validated with
  `AIExtractionSchema` (tolerant Zod).
- Briefing executive summary: tier-2 summarizer + shared row in `sync_state` (see README).
- Queue **Translate** uses `translateText` server function; extraction does not auto-translate
  non-Latin text before the model (see roadmap).

Settings page is read-only: it shows the resolved providers, models, the translation route and
fallback order, and the built-in thresholds. Nothing is typed in the browser, and a key never
lives there (an old browser copy is removed on load). Translation runs on its own server-side
route (`translateCompletion`: `TRANSLATE_PROVIDER`, `TRANSLATE_MODEL`, then each provider's
translation model), so the browser's model setting is never sent. English text is not sent at
all (`detectLanguage`, entities/normalization/language.ts): NVIDIA's Riva-Translate reads its
system message as a language pair (`ru-en`, `uk-en`) and, given English and an instruction, answers
in a language of its own choosing. The route sends the pair for Russian and Ukrainian and the plain
instruction for other languages, which Riva follows. The dossier summary shows one thing at a time
(`summaryView`): the brief when there is one; before that the stored English translation, with the
original behind a disclosure, and the scraped text only when the entry has no translation. A claim's value is shown as its reading
(`cleanReading`: "up to 500 km", "approx. 46 km/h") with the stated phrase beside it, on the audit
page, the provenance sheet and the claim timeline; the qualifier is read beside the figure
(`qualifierBeforeFigure`). This is display only: what is stored, and what consensus and the
verifier read, is unchanged.

---

## Observability

- **`PIPELINE_TRACE`:** per-item lines to server console (`src/shared/infra/pipeline-trace.ts`).
- **Log lines are timestamped:** every line the app writes carries an ISO-8601 UTC time
  (`src/lib/log-timestamp.ts`, installed by the `plugins/log-timestamp.ts` nitro plugin before the
  first line is written).
- **Missed jobs are caught up:** Nitro fires a scheduled job only on its tick, so a job due while
  the server was down or the machine asleep used to be lost. `plugins/catch-up.ts` runs, about
  90 s after start and then every 30 minutes, each job whose latest tick (at least 30 minutes
  old) is later than its last start in `task_runs`, or that never ran: one at a time, oldest
  missed tick first. Only jobs that run every six hours or less often are caught up
  (`src/shared/contracts/catch-up.ts`). It decides nothing and each job still reads its own
  switch; the `[catch-up]` log line is the record, and the run itself is stored as an ordinary
  scheduled run.
- **Outbound channel:** `/feed.xml` is an Atom feed of the newest 100 alerts (a job whose last two
  runs failed or that is overdue by more than two periods, a loop paused by its reversal rate, a
  token ceiling reached, a provider outage) and decisions (new systems, merges, splits, families,
  scope, retirements, aliases, relations, every withdrawal), each with its ledger reason
  (`src/entities/ops/notable.ts`, `src/entities/ops/atom.ts`). `ops:notify` (hourly at :02, switch
  `notify`) sends the alerts, a resolved message and one digest a day after 06:00 UTC to
  `NOTIFY_WEBHOOK_URL` when it is set (`src/shared/infra/notify/notifier.server.ts`); each send is
  a `notification_sent` ledger event. `PUBLIC_BASE_URL` sets the origin of the links. Backup
  alerts come from `backup_runs` (`src/entities/ops/backup.ts`): a failed or interrupted run, a
  newest dump that did not restore, no dump for 36 hours; none while no run was ever recorded.
- **Backups (since 2026-12-13):** the `backup` service in `docker-compose.yml` runs
  `scripts/backup/backup.sh` on the postgres image: a nightly `pg_dump` at `BACKUP_AT` (UTC,
  default 03:40, caught up at start when missed) into `./backups` on the host (`BACKUP_HOST_DIR`
  moves it to another disk or a synced folder), a restore of each dump into a scratch database
  compared table by table (`ok` only when every table is there and every table that held rows
  still does), the newest `BACKUP_KEEP` dumps kept plus the newest that restored, and a mirror of
  the stored images in `./backups/media`. Each run is a `backup_runs` row
  (`migrations/038_backup_runs.sql`) written by the script with psql; the app only reads it
  (`OpsRepo`, `src/shared/contracts/ops-repo.ts`). Restore and one-off commands are in the script's
  header. Tested against PostgreSQL 16 outside Docker when written; not yet run in Docker.
- **Health:** `/health` answers 200, or 503 when the database does not answer `select 1` within
  3 s (`src/shared/infra/ops/health.server.ts`). Docker's healthcheck (`scripts/healthcheck.mjs`,
  `init: true`) kills a server that gives no answer three checks in a row and has run for over five
  minutes, so the restart policy brings it back; a 503 only marks the container unhealthy.
  `ops:heartbeat` (every 10 min, no switch, changes nothing) pings `HEARTBEAT_URL` while healthy, so
  an outside watcher alerts when the machine or the app is down; unset, it records no run.
- **Feed:** dispatch `analysis` metadata (engine, model, prompt version, escalation reasons) on
  `dispatches-page.tsx`.
- **Sources:** live sync progress via polling `getSyncState`.
- **Autonomy (`/autonomy`):** how claims are checked and how well: deterministic verification
  coverage (verified / uncertain / rejected / not yet checked), the second reader, its injected
  controls, the verified share per prompt version and the claims worth a look (ten shown, the rest
  on request), and "Who found the errors" (`src/features/autonomy/finder-panel.tsx`,
  `src/shared/infra/autonomy/finders.ts`): every decision kind a withdrawal can take back, made in
  the last 30 days, and of those the ones taken back by who found the error - read from the
  withdrawal's actor and reason (`finderOf`), so it covers the whole ledger: the loop's own
  recheck, the invariants, the breaker, the AI brake, another check, an analyst, a known-answer
  probe or an outside reference. Only the last three count as independent, with a one-sided bound
  on that rate. The probes take back one kind of decision, a model route (below); no outside
  reference takes anything back yet. The
  deterministic verdict acts in consensus (see below); the second reader votes
  where its injected controls earn it. The controls and the prompt-version panel read through the
  `AutonomyInsights` contract (`src/shared/contracts/autonomy-insights.ts`). Each panel's long
  explanation is closed until asked for (`src/features/autonomy/explain.tsx`).
- **Ledger (`/ledger`):** every row of `autonomy_events` (migration 018), newest first, read a page
  at a time from the server and filtered there by kind or by target, so a rare decision is never
  pushed out by frequent ones. Kinds are grouped by category and carry a readable label
  (`src/features/autonomy/event-labels.ts`). Rule decisions are listed below it.
- **Operations (`/operations`):** whether the engine is running. Which loop switches are on and
  whether the environment set them (`src/shared/infra/autonomy/switches.functions.ts`), every
  scheduled job with its last run and its switch, tokens per day and purpose with the model that did
  the work and every daily ceiling with what is used (`src/features/autonomy/cost-panel.tsx`), and
  the sources whose fetches are failing, quiet or unsteady, and "Backups and health": the server
  and database state, the newest dump and the newest that restored, the image mirror and the last
  20 backup runs (`src/features/autonomy/backup-panel.tsx`). Read-only: a switch is changed in the
  environment.
- **Audit (`/audit`):** an optional human spot check of `verified` claims (migrations 019/020/026); since 2026-12-10 no loop waits for it — the formal
  evaluation (200 claims drawn once in proportion to language strata, one exact analysis against
  the 5 % budget, `incomplete` is never a pass), earlier draws kept as information, hidden
  controls, and the second reader's agreement with the person's answers as it stood at the draw. The frozen seed set lives only in
  `verification_audit`; nothing that learns may read it.
  Every batch of 25 or more carries two kinds of hidden control (`controlMix`): altered figures,
  which test whether the figure is read, and a rejected claim whose sentence names another system
  (`misread`), which tests whether a parent or sibling variant is accepted as this system. A
  panel lists the answers the second reader contradicted (`readerDisagrees`) for a second look,
  kept beside the answer (`second_look`, migration 023) and never replacing it.

---

## System relations and families

- **Typed relations** (`Drone.relations`, `src/entities/drone/system-hierarchy.ts`): `variant_of`,
  `derived_from`, `subsystem_of`, `effector_for`, `carried_by` (stored on the dependent entry)
  and `counterpart_to` (stored once). The inverse (`has_variant`, `parent_of`, `has_subsystem`,
  `operates_effector`, `carries`) is generated when read, never stored.
- **System class** (`Drone.systemClass`): platform, family, complex, subsystem, effector,
  payload_ew. A family is the umbrella a generic mention ("Gerans") belongs to.
- **Flight profile** (`Drone.flightProfile`, set from the dossier's Relations panel through
  `setFlightProfile`): `ballistic` swaps the general plausibility bounds for ballistic ones
  (`plausibleBounds` in `src/entities/drone/auto-correction.ts`) - Mach 1-25 speed, an apogee of
  up to 2 000 km, a launch mass up to 250 t - for both the verifier's bounds check and the unit-slip
  and implausible-figure detection. The flight-profile loop sets it from the reports (above), and an analyst who sets or clears it
  owns it (`flightProfileReview`); setting it
  redoes the bounds check of the entry's verified claims at once (`recheckDroneBounds`) and keeps
  every other check as it was. A merge keeps either entry's profile.
- **One reader:** `resolveRelations`, `lineage`, `familyRoot` read typed relations and the legacy
  `variantOfId`/`variantIds`/`counterpartIds` together while the repair copies the legacy links
  over. Catalogue operations `linkSystems`, `unlinkSystems`, `reviewRelation`, `setSystemClass`
  write both, and unlink on both sides.
- **Family review** (`/families`, `src/entities/drone/family-audit.ts`): proposals derived from the
  catalogue's names - families, unlinked variants, misfiled aliases, one family under two entries.
  Each is applied by an analyst through an existing operation; a declined one is remembered.
- **Migration:** the catalogue repair copies `variantOfId`/`variantIds`/`counterpartIds` into typed
  relations (`legacyRelationsToMigrate`); the legacy fields stay until every reader is moved.
- **Dossier:** a Relations panel (`src/features/dossier/system-relations-panel.tsx`) lists every
  relation from the entry's side, with Unlink, the reports' suggested relations with Confirm /
  Reject, a form to link another system by a stored kind, and the kind of system; a breadcrumb
  under the title shows the family chain. The counterparts page, catalogue cards, related-intel
  graph and briefing digest read relations through `resolveRelations` too. Labels live in
  `src/shared/ui/relation-labels.ts`.
- **Related intel** (`src/shared/ui/intel-graph/`): computed edges are labelled as computed. A
  kinetic-envelope edge needs the defender's speed limit, ceiling and floor all known and all
  passed (`engageable`, `src/entities/normalization/ew-matrix.ts`); reach is never judged, because
  the catalogue holds no positions. Only a band overlap shows a percentage (`edgeFigure`); every
  other edge strength is a rule weight used for ranking.
- **Inherited specs** are a comparison view only (`compileEffectiveSpecs`), labelled with the parent.
- **Not built yet:** relation suggestions at ingest (lexicon lineage cues writing candidate
  relations - the Relations panel already reviews candidates), and the family comparison view
  that shows inherited specs (`compileEffectiveSpecs` exists, nothing renders it).

## Analyst review

- A verdict lives on the claim (`SpecClaim.review`, `src/entities/drone/claim-review.ts`): confirmed,
  or rejected for a reason — wrong figure, wrong unit or parse, about another system, or about
  another attribute. It outranks the contradiction check and the auto-corrector.
- **Moving a claim** to the attribute it describes (`moveClaim`) keeps it on the record where the
  post put it, stops it counting there, and files it under the attribute the analyst names.
- A rejected claim stays on the record but no longer counts towards the consensus value.

---

## Claim lineage and self-repair

First slices of ten improvements to `get_human_out_of_the_loop_plan.md` (its §17). Everything here
is either bookkeeping, measurement, or a loop with its own switch. `AUTO_APPLY_TIERS` is `["low"]`
since 2026-12-10 (see Consensus and verification).

- **Lineage** (`SpecClaim.lineage`, `src/entities/drone/claim-lineage.ts`): a new claim records the
  prompt version and hash, the pipeline version, the rule-set version, the ids of generated cue and
  context-filter rules that shaped its spec, the name or alias that resolved the post to the system
  (`name`, `alias` or `rule_alias`), and the post's content hash on auto-merged claims. A claim
  without lineage means unknown; only the content hash is backfilled. Unit-scale rules do not
  record their id yet.
- **Replay after quarantine** (`src/shared/infra/evaluation/rule-sandbox-replay.server.ts`,
  `RULE_REPLAY`): when an active rule is quarantined, by the circuit breaker or an analyst, the
  posts behind the claims it shaped are set to pending with `reanalyze`, at most 200 per
  quarantine, and the ledger gets `rule_replay_requested`. Stopword and unit-scale rules leave no
  lineage and replay nothing.
- **Probation** (`src/shared/infra/evaluation/rule-sandbox-probation.server.ts`, `RULE_PROBATION`):
  a generated rule the circuit breaker quarantined at least seven days ago returns to shadow once
  (`rule_probation_started`) and must pass the unchanged promotion policy again. Aliases and
  stopwords never return, an analyst's quarantine is never undone, and a second quarantine is
  final.
- **Source probe** (`runSourceProbes` in `src/shared/infra/sources/fetch-posts.server.ts`,
  `SOURCE_PROBE`): a source the health check turned off gets one probe fetch a week, at most two
  probes per sync and eight per source. A probe that returns posts re-enables it
  (`source_reenabled`). A source an analyst turned off is never probed.
- **Identity follows "It …"** (`src/entities/drone/verification-identity.ts`): an evidence sentence
  that names no system and opens with a continuation word passes at 0.6 when the sentence before
  names this system and no other, and every passage carrying the quote is such a sentence.
- **Identity from a one-system post** (`src/entities/drone/verification-identity.ts`,
  `deterministic-24`): an evidence sentence that names no system passes at 0.5 when the post names
  this system and no other catalogued one, before the quote with no subject shift between, and the
  attribute is not a price. A dry run moved 226 claims from uncertain to verified; 78 of 80 sampled
  were filed under the right system, and 25 of 25 audited claims of this kind were right. Prices
  were left out after that sample, so the figures are not a measurement of the rule as it stands.
- **No identity across a subject the catalogue cannot see** (`src/entities/drone/verification-subject.ts`,
  `deterministic-25`): the one-system post, the context anchor and the "It ..." chain do not pass a
  figure when the stretch from the system's name to it brings in another subject: unnamed ("A new
  missile was shown", "Air defence also shot down three missiles", "a jet-powered version"), named
  by a designation the catalogue does not hold ("Shahed-238"), or in the sentence that names the
  system itself. A phrase it cannot place counts as another subject. Each occurrence of a repeated
  quote is read at its own place. Not yet measured on the archive: the dry run
  (`scripts/verify-anaphora-dryrun.ts`) now also writes a frozen sample of the claims the post path
  still verifies, one claim per source post.
- **Reposts are one source** (`src/entities/drone/verification-sources.ts`): two outlets whose
  posts have near-identical content hashes count as one independent source for a claim.
- **Injected controls** (`src/shared/infra/verification/controls.server.ts`, `verification:controls`
  hourly, `migrations/025_verifier_controls.sql`): the second reader is shown verified claims whose
  figure was changed to one the post does not contain. A "supported" is a false support, reported
  overall and per attribute family and language against the 5 % budget
  (`src/entities/drone/verifier-controls.ts`). It shares the second reader's token ceiling and
  switch, never reads `verification_audit`, and writes nothing to the catalogue. A verified claim
  may be asked once per kind per entailment version (altered, true, wrong system;
  `migrations/037_verifier_control_per_kind.sql`), up to 20 an hour, strata furthest from a
  decision first and, among those equally able to reach one, the stratum with the most
  uncertain claims waiting (`planControls`). Before that a claim was used up by the first kind it was drawn
  for, and the job found no claim to control on 310 of 581 runs. The vote is limited by supply and
  not by the loop: on 2026-12-12 only range, speed and dimension in English held it, and every
  other stratum had fewer verified, unit-passing claims than the 59 clean answers a vote needs.
- **A name inside the system's own longer name is not a second system** (verifier
  `deterministic-20`, `src/entities/drone/verification-identity.ts`): "Viper" inside "Viper
  Shield" or "Geran" inside "Geran-5" no longer makes the identity check uncertain. A simulated
  run on 2026-12-12 moved about 110 claims from uncertain to verified.
- **Verified share per prompt version** (`verificationByPromptVersion`,
  `src/entities/drone/verification-coverage.ts`).

---

## Verified reference and evaluation

The heuristic is scored against what the catalogue has judged, not just what the AI stored
(`src/shared/infra/evaluation/reference.ts`, re-exported by `evaluation.ts`; plan §4.4):

- `verifiedReference(c, verifiedVerdicts(catalog))` maps each stored spec to its claim's verdict:
  machine-verified claims count as expected positives (even when the AI dropped them), rejected
  ones as expected negatives, and claims the verifier could not decide are **excluded** from every
  score — not counted as misses. An analyst's `review` still overrides the verifier in both
  directions. A claim nobody has judged falls back to the stored reading, so an unverified
  catalogue behaves exactly as before.
- `ReferenceCoverage` (overall and per spec key) travels with every `EvalReport`, and is shown
  beside the F1 numbers on the Evaluation page, in the sandbox verdict and in the shadow line:
  `ref 62% of 140` — the share of scored claims resting on a verified or analyst verdict.
- Regression fixtures come from `verifiedFixtures` (verified → expect, rejected → forbid,
  uncertain → neither); analyst-decided candidates keep their `review-` fixture ids, machine-only
  ones get `verified-`. Mining keeps its analyst-reviewed sample but scores against the verified
  reference; `shadowStep` and contradiction adjudication do the same.
- **Seed-set agreement** (`seed-agreement.server.ts`, shown on the Evaluation page): the frozen
  seed set — the claims a person answered in the audit — is read once more by today's heuristic.
  A "yes" answer must be found, a "no" must not be produced, "cannot tell" is excluded, and the
  disagreement bound is the audit's own Clopper-Pearson bound. Reporting only, read-only on
  `verification_audit`: nothing that learns imports it (plan §3, principle 7).
- The second reader (`SpecClaim.entailment`) votes on "supported" where its injected controls earn
  it (see Consensus and verification). The challenger (`verification:challenge`, hourly at :40,
  switch `ai_challenger`; `src/entities/drone/challenger.ts`,
  `src/shared/infra/verification/challenger.server.ts`) settles the reader's contradictions its own
  controls do not back: a model of another family than the reader and every extractor reads the
  same question blind (up to 15 posts an hour), and answers up to 10 true controls of its own an
  hour (`verifier_controls.kind = challenger_true`, migration 040). Its "contradicted" with a
  passage in the post takes the uncertain claim out of the count only where its own true
  controls keep false objections within 5 % in the stratum (`stampReaderVotes`,
  `objectionBy: "challenger"`); anything else changes nothing, and it never confirms a claim. Shown
  on the Autonomy page ("Challenger").
- **The search looks for what the loops wait for (since 2026-12-17):** `sources:gaps` has seven
  kinds of target (`src/entities/drone/collection-gaps.ts`). New: a second source for an alias
  one independent source ties to an entry (the alias standing `awaiting_second_source` with a
  count of one from the loop's last look), a second source for a scope one source gives an entry
  (the scope loop now leaves what an unsettled look found on the entry, `Drone.scopeSeen`), and
  a propulsion that is still "Unknown" on an entry reported in the last 30 days. Each is judged
  by its own rule on the Sources page: the alias loop approved the alias, the scope loop set a
  scope that stands (an analyst's decision is not credited to the search), the propulsion is
  known and a post the search stored was filed under the entry. A page on a host of many
  authors (a social platform, a code or blog host) is filed under the host, never under a
  monitored channel there, so it cannot be the second witness. For the alias and
  the scope the results from a monitored outlet's own host are fetched first; a page from any
  other outlet is stored and read like any post, and is still never a witness. A run takes at
  most 10 targets (was 5, which used half the daily budget of 40): every kind with a target
  keeps one when the run has that many, and the rest follow each kind's share of filled
  searches over 30 days. The origin
  fill counts independent sources with the run's independence context (`originTally`,
  `src/shared/infra/identity/origin-evidence.ts`) where it counted reports: two reports from one
  outlet, one text or one echo network are one source, and an outlet on probation or known only
  through gap collection is none, though its report still stands against a fill. The nightly
  invariants withdraw a report-based fill of an unknown origin that no longer has two
  (`reportFillHolds`), after every other invariant and within their 20 withdrawals a night. A
  fill made while reports were counted is taken back as `origin_fill_recounted`, which leaves
  its `origin_auto_applied` event unreversed: the rule changed, so the loop's cap does not fall.
  The dossier counts outlets (it has no independence context) and says so. The second reader's controls are drawn, among strata equally
  able to reach a decision, where the most uncertain claims wait (`waitingByStratum`); the vote
  rule is unchanged. Not measured: how many existing fills the stricter count withdraws, and
  what the new kinds yield; both show on the Ledger and the Sources page once the jobs have run.
  Not built: a search kind for origin (one planted page could then fill one), and a preference
  for monitored outlets in the other kinds.
- **Extraction hints (since 2026-12-17):** `evaluation:hints` (daily 05:10, switch
  `EXTRACTION_HINTS`; `src/shared/infra/autonomy/extraction-hint-loop.server.ts`, rules in
  `src/entities/drone/extraction-hints.ts`) lets extraction learn from the system's own checks. A
  hint is one sentence of a closed set in code (six unit hints, one per attribute family, and one
  for verbatim quotes), sent in the user part of the prompt beside the spec-key hint, so the
  versioned system prompt and its hash are untouched; no model writes a hint and no post text
  enters one. The server's extractors get them from `extractionHintProvider`
  (`src/shared/infra/ingest/extraction-hints.server.ts`), which reads the ledger once a sync; the
  browser's extractor never sends one. Every post a server extractor reads in English, Ukrainian
  or Russian is stamped with its language and its arm per hint (`analysis.hints` on the post),
  the arm being a hash of the post's text salted with the hint's instance id. A post whose
  tier-1 call threw, so that the heuristic's answer was kept, is stamped too, as `failed`, and
  counts as showing the fault in its arm. The fault a hint is
  for is read per post from the checks: a figure of the family whose `unit_dimension` check was
  applicable and did not pass, or `droppedForEvidence` on the post. One trial a language at a
  time, for the fault the largest share of its posts of 30 days show (100 posts, a tenth
  failing): half the posts get the hint. It is applied, as a `prompt` Proposal (its first
  applier, `src/shared/infra/proposals/prompt-hint-applier.ts`, low risk only for a template of
  the closed set), when its arm shows the fault less by Fisher's exact test, one-sided, keeps
  nine tenths of the control's verified figures per post and does not show another fault of the
  set more. The trial is judged four times only, when its smaller arm reaches 100, 200, 400 and
  800 posts, on the posts read up to then, and the 1 % is split over the four looks, so the
  daily run does not test daily. With no verdict at 800 posts an arm, or in 60 days, it is set
  aside with an event. An applied hint goes to nine posts in ten and is withdrawn when the tenth
  held out shows the fault less over the last 60 days, when fewer of the posts with the hint
  keep a verified figure (both Fisher's exact at 1 % a look), or when the known-answer probes in
  its language read worse since it was applied, up to the next hint in the language or model
  route (actor `evaluation:probes`; the probes get applied hints on every post and never one
  on trial). A hint that ended is not tried again under the same pipeline version. At most 3
  applied a language, a per-run cap from the loop's own ledger, and an entry in the nightly
  breaker. The ledger is the only state: `extraction_hint_trial_started`,
  `extraction_hint_applied`, `extraction_hint_unapplied`, `extraction_hint_set_aside`. Known
  limits: a unit fault is seen only on figures filed in the catalogue, so a post that went to
  the queue counts as not showing it; a hint applied under an earlier pipeline version is not
  judged by the probes; the applied recheck is a daily test, so over months it withdraws a
  working hint now and then. Not built: the arm on each claim's lineage (the post's stamp is
  what the comparison reads), a panel for the trials (the Ledger shows them), and hints a model
  writes.
- **Known-answer probes (since 2026-12-13):** `evaluation:probes` (daily 02:50, changes
  no catalogue data) runs up to `PROBES_PER_RUN` (30) posts of the git corpus
  (`src/test/fixtures/eval-corpus.json` positive, `eval-mismatches.json` negative; harvested
  fixtures are left out) through the production chain: `runTwoTier` with the sync's own
  extractors, thresholds and model route (`serverExtraction`,
  `src/shared/infra/ingest/server-extraction.server.ts`, which `fetchAllSources` now uses too),
  the stored taxonomy, the evidence brake and matching against a snapshot of the catalogue. The
  pipeline writes into a per-probe overlay that is thrown away
  (`src/shared/infra/evaluation/probe-snapshot.ts`); no taxonomy-candidate or procurement
  repository is passed, so only `probe_results` (migration 039) and the token count are written.
  `gradeProbe` (`probe-grade.ts`) decides each check ok, missed or wrong: the system the post
  names (wrong when filed under an entry that does not answer to it), each stated figure (wrong
  when it lands on another system) and each figure that must not be produced. `summarizeProbes`
  (`probe-strata.ts`) counts each check once, at its latest reading in 30 days, per attribute
  family × language × model route, with the audit's one-sided bound on the wrong rate against
  the 5 % budget; misses are shown, not bounded. Calls go out with purpose `probe` against their
  own daily ceiling (`PROBE_DAILY_INPUT_TOKENS` 150k, `PROBE_DAILY_OUTPUT_TOKENS` 80k), apart from
  the readers'. Shown on the Autonomy page ("Known answers through the chain") and as one line on
  the Briefing. A probe's extraction call is recorded and metered as `probe` and ordered as the
  extraction call it stands in for (`ChatInput.routeAs`, `routedChain` in
  `src/shared/infra/model-route.server.ts`), so it is read by the stored model route and never
  explores. **The probes act in two places (since 2026-12-17, switch `PROBE_BRAKE`).** One reader
  serves both (`src/shared/infra/evaluation/probe-standing.server.ts`, over `ProbeRepo.graded`,
  which never returns a seed-set row): the same posts read on two sides, the unit being the post
  (a post and its variants count once, and one bad reading fails several checks at once), a
  fixture compared only when both sides graded the same checks, a probe the chain threw on
  counted as not right, with a one-sided sign test at 1 % over at least 20 posts (`pairedShift`
  in `src/shared/infra/evaluation/probe-standing.ts`). A probe run reads first the posts a
  comparison is waiting for (`awaitingPair`, `pickProbes`), since the posts probed longest ago
  are the ones least likely to have a reading on the other side; one run at a time in a process. (1) `evaluation:routes` withdraws a model
  route when the posts probed before and after its `appliedAt`, under one pipeline version, read
  worse (every post probed since counts, also one the routed model could not read, except a post
  the replaced pair answered because the chain fell through); the `model_route_unapplied` event carries the actor `evaluation:probes` and the counts,
  which makes it the first independent finding in "Who found the errors", and the pair is not
  chosen again until `PIPELINE_VERSION` changes (`probeBarred`). (2) After a new
  `PIPELINE_VERSION` the sync's re-read of the archive (`requeueStale`) asks `rereadStanding`
  (`src/shared/infra/evaluation/reread-hold.server.ts`, rule in `reread-hold.ts`). The comparison
  is with the version the archive is in (`archiveVersions` in
  `src/shared/infra/ingest/requeue.ts`: the most common version among the stale posts that the
  probes ever read), not with the one
  deployed last, so a version held as worse is never what its successor is measured against. It
  waits until the probes have read 20 posts under both versions, starting a probe run itself, at
  most 36 hours; it is held while they read worse, at most 7 days, then runs anyway; once let through
  it stays let through for that version. Events `pipeline_reread_held` and
  `pipeline_reread_released` (passed, unprobed, max age, or no baseline when the comparison went
  away); the ledger is the only state, and a
  hold for a regression is an alert in the feed and the webhook that clears by itself. New posts
  are never held, and the Collection panel's manual re-read is not either. A failed read of the
  probes or the ledger lets the work run, and so does a hold that could not be recorded. Known
  limits: a route applied before a version change has no earlier reading under the new version,
  so the probes cannot judge it until it is applied again; the comparison is with an earlier
  reading and not a concurrent control, so a change to the catalogue between the two readings is
  read as the route's or the version's. Variants of the positive posts
  (`probe-mutations.ts`, fixture id `<id>~unit|removal|distractor`, `fixture_kind = mutation`) are
  made without a model: one figure rewritten in another unit (English posts; the answer in
  canonical units is unchanged), the sentence carrying one figure cut (that figure becomes a
  forbid), and a sentence with another system's figure for the same attribute appended in the
  post's language (a `distractor` check: wrong when that figure lands on the post's own system).
  A figure qualifies only when the post states it once with its unit. `scripts/eval-export.mjs`
  exports only fixtures read from git or decided by a person, never ones the system approved
  itself. The audit seed set's answered claims are probes too (`seedProbeFixtures` in
  `seed-agreement.server.ts`, still the only reader of the seed rows; `fixture_kind = seed`, one
  probe per post, a "yes" figure expected, a "no" figure forbidden, "cannot tell" left out, no
  system check); `src/test/seed-audit-isolation.test.ts` pins that only the probes take them,
  that only the probes, their report and the loops' reader read `probe_results`, and that the
  loops' reader gets graded rows only. Not built: alias variants, and tying the results to
  decision categories other than the model route.

---

## Reference import

On-demand Wikipedia/Wikidata catalog import from the Catalog page (`src/shared/infra/wikipedia/`,
`src/features/catalog/reference-import.ts`). Not part of scheduled ingest or briefing panels.

---

## Testing

- Runner: `vitest` — suites under `src/test/` (normalization, pipeline, ingest, providers, etc.).
- Quality gate script: `npm run green` / `green:save`.
- Fixture corpus `src/test/fixtures/extraction-corpus.ts` is replayed by
  `src/test/extraction-corpus.test.ts`.

---

## Schema

Authoritative SQL: `migrations/001_init.sql`–`039_probe_results.sql` (see README PostgreSQL table). `drizzle/` is not used at
application runtime.

## Consensus and verification

`claimCounts` and `claimGrade` (`entities/drone/claim-review.ts`) decide which claims feed a spec's
figure, after the analyst's verdict and an applied unit correction. A claim the deterministic checks
rejected is not counted. A claim they left uncertain never adds to a confirmed value or to its source
count: while anything in the spec is confirmed (verified, analyst-confirmed, an applied unit
correction, or found in the post by the second reader where it holds a vote) the uncertain ones are left out and counted in `Consensus.unconfirmedClaims`. A spec with
nothing confirmed keeps its figure, labelled `unconfirmed`. A claim nobody has checked yet counts as
before and is never confirmed. Nothing is rewritten: the claims stay on the record.

**What acts without a person (2026-12-10).** No loop waits for an analyst or the audit:

- The second reader's "supported" confirms an uncertain claim where its injected controls keep
  false supports within 5 % for that attribute family and language (`entities/drone/reader-vote.ts`,
  re-stamped every `verification:ai` run, switch `AI_VERIFIER_VOTE`, ledger
  `entailment_vote_applied`/`_unapplied`). Its objections are only measured.
- Every deterministic correction is applied (`shared/infra/ingest/auto-correct.ts`); analysts stop
  a kind only by distrusting it.
- A generated rule is auto-activated on its category's survival record: a rule live seven days
  without quarantine counts for it, one unproven rule per category at a time
  (`promotionVerdict`, `shared/infra/evaluation/autonomy.ts`).
- `AUTO_APPLY_TIERS` is `["low"]` (`shared/contracts/proposals.ts`).
- Identity loops (aliases, relations, merges, splits, family classes, origin) apply on their own;
  see [self-healing-identity-plan.md](./self-healing-identity-plan.md).
