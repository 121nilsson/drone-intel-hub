# Drone Intel Hub

Collects drone and counter-drone reporting from the web, Telegram, RSS and social sources,
extracts the systems and specifications it mentions, and keeps a sourced catalog of them: every
figure on a dossier is a claim that cites the report it came from.

The project is connected to [Lovable](https://lovable.dev): commits pushed to the connected
branch sync back to the Lovable editor, so keep that branch working and never rewrite pushed
history (see `AGENTS.md`).

## Pages

| Page             | Route           | What it does                                                                                                                          |
| ---------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Briefing**     | `/`             | 7-day summary: new systems, spec changes, merges, and an executive summary from the tier-2 model                                      |
| **Catalog**      | `/catalog`      | Every known system; imports the Wikipedia/Wikidata reference catalog                                                                  |
| System dossier   | `/systems/$id`  | One system's specs with their claims and sources, RF links, components, history; delete a wrong entry (it is not auto-promoted again) |
| **Counterparts** | `/counterparts` | Systems linked as variants or adversary counterparts; EW and kinetic envelope comparison                                              |
| **Spectrum**     | `/spectrum`     | RF band map: which catalog systems operate or jam in each segment, and fiber-immune links                                             |
| **Queue**        | `/intake`       | Paste a link or text to analyse; triage candidates the pipeline could not auto-resolve                                                |
| **Feed**         | `/dispatches`   | Archive of collected posts, with outcome, provenance, and event grouping across outlets                                               |
| **Sources**      | `/sources`      | Monitored sources, sync status, and "Analyse queue" for pending posts                                                                 |
| **Spec Engine**  | `/specs`        | Spec attributes across the catalog and the consensus behind them                                                                      |
| **Taxonomy**     | `/taxonomy`     | Canonical propulsion/installation terms and unknown terms waiting for an analyst                                                      |
| **Settings**     | `/settings`     | Thresholds, models, and which AI providers the server resolved                                                                        |

## Quick start

```bash
cp .env.example .env                 # then edit
cp .env.local.example .env.local     # AI provider keys go here
docker compose up --build            # PostgreSQL + the app on http://localhost:3010
```

Without any provider key the app runs on its built-in heuristic engine; without
`DATABASE_URL` it stores everything in the browser.

## Development

You need Node.js and npm ([install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating)).

```bash
npm i
docker compose up -d db   # Postgres on 127.0.0.1:5435
npm run dev               # Vite dev server; reads .env and .env.local
npm test                  # vitest
npm run green             # typecheck, lint, format check, and tests (see scripts/green-check.mjs)
npm run green:save        # save a baseline before a large change; green then diffs against it
npm run lint              # eslint (prettier runs as a lint rule)
npm run check:mobile      # open every page at 375 px in Chrome/Edge against the running app; fails on a page wider than the screen
```

More detail on what is shipped vs planned: [docs/current-state.md](docs/current-state.md),
[docs/roadmap.md](docs/roadmap.md), and [docs/ideas.md](docs/ideas.md) (index:
[docs/README.md](docs/README.md)).

Scheduled auto-ingest only runs in the built app (see [Scheduled auto-ingest](#scheduled-auto-ingest));
in `npm run dev` use "Sync all now" on the Sources page.

Built with TanStack Start, React, TypeScript, Tailwind CSS, Nitro, and PostgreSQL.

### Architecture

- **Feature slices.** Features live in `src/features/<slice>`, shared contracts in
  `src/shared/contracts`, entities in `src/entities`. Features depend only on contracts
  (`DroneRepository`, `IntelExtractor`, `BriefingSummarizer`); concrete implementations are chosen
  in one place, `src/shared/infra/services.tsx`.
- **Server-only code** lives in `*.server.ts` files and is imported dynamically inside server
  functions, so database drivers and provider keys never reach the browser bundle.
- **Storage** goes through the async `DocumentStore` contract. `store.functions.ts` picks
  PostgreSQL when the server has `DATABASE_URL`, Lovable Cloud when its service role is
  configured, and browser storage otherwise. Repositories are write-through caches over it.
- **Normalization.** After extraction, `normalizeExtraction()` in `src/entities/normalization/`
  turns free-text specs, RF links, propulsion and installation into comparable units and taxonomy
  ids. Unknown terms queue on the Taxonomy page; the Spec Engine shows consensus across claims.

## AI pipeline

### How a post is analysed

Ingestion has two stages. **Collection** stores raw posts as `pending` dispatches with no AI
involved, so it is fast and never blocked by a provider. **Processing** drains that queue in
bounded batches, through the same pipeline the Queue page uses (`runTwoTier` in
`src/shared/infra/ingest/pipeline-run.ts`):

1. **Relevance filter.** A post must match `DRONE_HINT` or a catalog name/alias pattern built from
   the current drones (`buildCatalogPattern` in `ingest/ingest-relevance.ts`). Otherwise it is stored as
   `irrelevant` and never reaches a model.
2. **Heuristics.** A deterministic extractor proposes systems, specs and RF bands at no cost. A
   complete, confident match to a known catalog entry needs no AI at all.
3. **Tier 1 (fast model).** Runs when the heuristics are unsure. The model decides identity: a
   heuristic guess survives only if the model confirms it or it is a catalog match. Facts from
   the heuristics are never dropped.
4. **Tier 2 (deep model).** Runs only when confidence is still low, several systems need
   attributing, or identities conflict. It is skipped when tier 1 found no named system at all,
   so a generic "drones attacked overnight" post costs one call. The Queue page can force it per
   paste ("deep analysis").
5. **Resolution.** A confident catalog match is merged as new claims on the dossier, a confident
   new system is promoted into the catalog, and a low-confidence result is discarded. Everything
   else waits in the Queue for an analyst. The thresholds are built in and shown on the Settings page.

**Auto-triage** (`src/shared/infra/ingest/auto-triage.ts`) then works the Queue after every
auto-sync, so it does not need a person on it daily. Everything it resolves is marked "auto",
which never blocks a name the way an analyst's discard does:

- **Corroboration.** A new name the AI reported from **two or more independent outlets** (each
  report at least 50% confident, passing the auto-promotion guards) is promoted, or merged if the
  catalog has it by then. Outlets are weighed by what their past reporting actually produced
  (`src/entities/source/outlet-record.ts`): a pair of outlets with a real track record carries the
  decision, while two feeds that only ever repost fall below the evidence bar.
- **Learned negatives.** A name the pipeline itself discards from **three different outlets** is
  remembered as a repeating false-positive pattern and no longer auto-promoted, the way an
  analyst's discard always has. Only the automatic paths are gated by it; the Queue can still
  promote any name by hand.
- **Contradictions.** When a spec's sources materially disagree — consensus already flags it as
  disputed — the deep model is asked once which report behind the disagreement is best supported.
  The verdict rides on the claims (the supported one marked, the others as outliers) so a disputed
  figure reads as adjudicated instead of unresolved. No claim is ever removed or rewritten, and a
  check the model cannot decide leaves every claim untouched
  (`src/shared/infra/ingest/contradictions.ts`).
- **Adjudication.** A candidate matched to a catalog entry with middling confidence is put to the
  tier-2 model once, as "is this report about _that_ entry?". A confident yes merges it; a
  confident no releases it as a new name, which corroboration can then pick up. At most 10 per
  run, and none during a provider outage.
- **Age-out.** A candidate below 50% that nothing corroborated within 7 days is discarded.

**Briefing.** The briefing is built from the week's _reporting_
(`src/features/briefing/briefing-data.ts`): the most reported systems by outlets and reports,
systems seen for the first time, new spec figures (flagged when disputed), the latest reports, and
catalog changes. The Wikipedia import is left out everywhere, so a reference import no longer
dominates the week. The executive summary is generated from the same data by the tier-2 model and
shared through `sync_state`; it refreshes at most about twice a day, while the panels are live.

The extraction prompt (`src/shared/contracts/extraction-prompt.json`, currently
**`drone-osint-v5`**) defines what counts as a system and tells the model to return nothing rather
than invent one. Model output is validated by a deliberately tolerant schema
(`extraction.schema.ts`): a malformed field or list item is dropped, not the whole reply. Processed
posts record `PIPELINE_VERSION` (`${promptVersion}/2` in `ingest/pipeline-version.ts`) for re-analysis.

**Matching across scripts.** Catalog names are matched by a spelling-insensitive key
(`src/entities/drone/name-key.ts`): Cyrillic is transliterated and romanisation differences are
folded, so "Ланцет-3", "Lantset-3" and "Lancet-3" are one system, and Russian/Ukrainian case
endings ("Шахеды", "Ланцетом") still match. The same key decides auto-promotion collisions and
the Catalog page's duplicate suggestions, which also group a name that is another entry's alias,
and entries sharing a Wikidata item.

**Guards on auto-promotion.** Confidence alone never creates a catalog entry from a name that
reads as an organisation or unit, matches the outlet the post came from, or that an analyst has
already discarded or deleted. Those go to the Queue instead.

### Re-analysis

Every processed post records the pipeline version that analysed it (`PIPELINE_VERSION` in
`src/shared/infra/ingest/pipeline-version.ts`, which includes the prompt version). Posts from an older
version, and posts that failed for good, are re-analysed in the background: when an auto-sync run
has emptied the live queue without a provider outage, it hands the 25 newest stale posts back to
the queue for the next run. Sources → **Re-analyse older** queues the next batch at once.

A re-run replaces the post's earlier contribution rather than adding to it: its spec claims are
removed from the catalog and its still-pending candidates are superseded, but only once the new
run succeeds. A failed re-run restores them. Bump the `/N` suffix of `PIPELINE_VERSION` when a
pipeline change is worth re-running old posts for; a prompt version change does it on its own.

### Providers and fallback

Any OpenAI-compatible provider with a key in the environment takes part. Built in, in priority
order: **NVIDIA NIM, Groq, OpenRouter, Mistral** (`src/shared/infra/ai-providers.ts`). Each call
goes to the first provider that is available and falls through to the next one on failure:

- The first provider gets the model configured for the tier; every fallback is asked for **its
  own** model for that tier. A model id only exists in one provider's catalogue.
- A reply that is not usable JSON counts as a failure, so the next provider answers instead.
- Availability failures put a **cooldown** on what failed, and the chain skips it until then
  instead of paying for the same refusal on every post:
  - a **429** parks that model on that provider (the provider's `Retry-After`, at least 1 min,
    at most 1 h). Groq's limits are per model, so its other models keep working;
  - **two timeouts in a row** park that model for 5 min, so an overloaded model stops costing
    a full timeout on every post;
  - a rejected key or exhausted credits (401/402/403) park the whole provider for 15 min, a 5xx
    for 30 s.
- When another provider is waiting, a 429 or a timeout falls through after one attempt; the last
  provider in line retries with exponential backoff and jitter, honouring `Retry-After`.
- Requests are paced **per provider** (`PROVIDER_RPM`, or `${NAME}_RPM`), across every caller:
  a cron tick, a manual sync and a browser tab share one budget per key.
- The server's key is never sent to a base URL chosen by the browser.

When **every** provider is unavailable, queue processing does not record a heuristic-only result
as final. The post stays `pending` without spending one of its attempts, the batch stops, and
auto-sync backs off (5 min, doubling, at most 60 min) before analysing again. An interactive
paste on the Queue page still gets the heuristic result, with a note saying the AI tier was
unavailable. A post that fails for its own reasons (a timeout, a reply no provider could parse)
is retried on later runs and marked `failed` after 3 attempts.

### Configuration

Put provider settings in `.env.local` (template: `.env.local.example`). Docker Compose loads it
into the app container too. The Settings page does not edit anything: it shows what is set here.

| Variable                                                                                       | Purpose                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DEEPRELAY_API_KEY`, `NVIDIA_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `MISTRAL_API_KEY` | Provider keys. Any one enables AI; stays on the server. Tried in that order.                                                                                                                                                                                                |
| `${NAME}_TIER1_MODEL`, `${NAME}_TIER2_MODEL`                                                   | Per-provider model for each tier (`NAME` = `DEEPRELAY`, `NVIDIA`, `GROQ`, `OPENROUTER`, `MISTRAL`). Defaults to the provider's built-in model.                                                                                                                              |
| `${NAME}_TRANSLATE_MODEL`                                                                      | Translation model for the Translate buttons. NVIDIA defaults to `riva-translate`; others translate with their tier-1 model.                                                                                                                                                 |
| `TRANSLATE_PROVIDER`, `TRANSLATE_MODEL`                                                        | Translation has its own route. `TRANSLATE_PROVIDER` is the provider that translates first (it needs a key; an unknown name is ignored), the others follow in priority order with their own `${NAME}_TRANSLATE_MODEL`. `TRANSLATE_MODEL` is the first provider's model only. |
| `AI_SKIP_PROVIDERS`                                                                            | Comma-separated providers left out of extraction, briefing and verification. Their key still serves translation. Use it for a provider whose model the account can no longer call (`node scripts/probe-availability.mjs`).                                                  |
| `${NAME}_BASE_URL`                                                                             | Override a provider's base URL (https only).                                                                                                                                                                                                                                |
| `PROVIDER_RPM`, `${NAME}_RPM`                                                                  | Requests per minute per provider. Defaults to 35, under NVIDIA's 40 RPM free tier. `0` disables pacing (self-hosted endpoint).                                                                                                                                              |
| `PROVIDER_TIMEOUT_MS`                                                                          | Per-request timeout. Defaults to 90 s so a hung connection cannot stall a sync pass. `0` disables it.                                                                                                                                                                       |
| `FETCH_TIMEOUT_MS`                                                                             | Per-request timeout when polling a source or fetching an article. Defaults to 15 s. `0` disables it.                                                                                                                                                                        |
| `FETCH_ARTICLE_BODIES`                                                                         | Set to `0` to stop extracting article bodies from web pages and RSS teasers, falling back to headlines and feed text.                                                                                                                                                       |
| `PIPELINE_TRACE`                                                                               | Per-item ingestion tracing to the server console (`[pipeline] …`). Unset = one line per item; `verbose` adds excerpts; `0` = off. See `.env.example`.                                                                                                                       |
| `X_BRIDGE_BASE`                                                                                | Optional https base URL of an RSS bridge serving X/Twitter timelines. Without it, X sources report that they need a paid API. Env only, never a source field.                                                                                                               |

Settings → **Inference** shows which providers the server resolved, which model each one serves
per tier, and the fallback order.

Free tiers differ in what binds. NVIDIA's limit is requests per minute. Groq's free limits are
**per model** and in tokens (8K tokens/min, 200K tokens/day): an extraction uses about 2–2.5K
tokens, so one Groq model covers roughly 80–100 posts a day. Giving Groq different tier-1 and
tier-2 models gives each its own budget.

Never prefix a secret with `VITE_`: Vite exposes `VITE_*` variables to the browser bundle.

## Reference catalog (Wikipedia and Wikidata)

Catalog → **Import reference catalog** loads unmanned aerial, surface and ground vehicles and
loitering munitions linked to Ukraine or Russia from Wikidata, with their English, Ukrainian or
Russian Wikipedia article (`src/shared/infra/wikipedia/server.ts`). It runs on demand, not on a
schedule. For each system it fills in:

- **Identity:** name, Cyrillic name, aliases, domain, origin, manufacturer, operators, and a
  summary from the article lead. Existing values are kept; the import fills gaps.
- **Specifications:** weights (MTOW, empty, launch), payload and warhead, speeds, range, combat
  radius, endurance, ceiling and altitude, dimensions, engine, guidance and unit cost. They are
  read deterministically, with no AI calls (`src/shared/infra/wikipedia/specs.ts`), from:
  - the article's infobox or spec template: `Infobox weapon`, `{{Aircraft specs}}`, Ukrainian
    `Картка:БПЛА`, Russian `Карточка ЛА`;
  - a bulleted "Specifications" section, the form many English aviation articles use;
  - Wikidata quantity statements, for figures the article does not give.

Each figure is added as a **claim** sourced to the article, with the template line as evidence.
It never replaces a figure from reporting: consensus weighs Wikipedia as one source among
others. Imperial values are converted to metric, and only the first infobox in an article is
read, since later ones usually describe variants. Re-running the import adds nothing new unless
the article changed. Articles that describe specs only in prose (common on Russian Wikipedia)
yield identity but no figures.

Content is CC BY-SA 4.0; each imported system records the article, revision and licence.

## Scheduled auto-ingest

A Nitro task polls the monitored sources every 15 minutes (`sources:sync` in `src/shared/contracts/scheduled-tasks.ts`) and runs relevant posts through the
pipeline above. Which sources a tick polls follows their own yield (`src/entities/source/cadence.ts`):
a source with any drone-related post keeps the fast lane, a source whose records show only noise
drops to hourly, and the manual **Sync all now** polls every source regardless. It runs **only in
the built app**: Nitro is a build-time plugin here, so `npm run dev` schedules nothing.

| Where                                                      | What                                                                                       |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `vite.config.ts`                                           | Cron expression and the `sources:sync` task name                                           |
| `tasks/sources/sync.ts`                                    | Scheduled entry point for source sync                                                      |
| `src/shared/infra/sources/source-sync.server.ts`           | Throttle, cooldown and stored run state                                                    |
| `src/shared/infra/sources/fetch-posts.server.ts`           | Server-side ingest body                                                                    |
| `src/shared/infra/sources/fetch-posts.ts`                  | Transport parsing, shared with the browser                                                 |
| `src/shared/infra/ingest/collect.ts`, `process-pending.ts` | Collection and the bounded queue processor (`auto-ingest.ts` re-exports the stage modules) |

**Collection.** Stage 1 fetches every monitored source in parallel: six lanes, with at most one
in-flight request per host, so sources sharing a host do not trip its rate limit together. Each
request has a deadline, so one dead endpoint cannot hold the pass open.

A web page is either an article or an index of links. Article pages are read with Readability
(Firefox Reader View's algorithm, on linkedom, server-side only): navigation, related-story
blocks and boilerplate are dropped and the body is stored. Index pages keep every headline, and
the top three are replaced with the bodies behind them. RSS items that carry only a teaser are
followed the same way, up to eight per feed; a feed that already publishes full text is stored
whole, up to 8,000 characters per item. Any single failure falls back to the headline.

**One story, once.** The same story often arrives from a Telegram channel, an RSS feed and a news
site within minutes. Each post is fingerprinted with a 64-bit SimHash
(`src/entities/dispatch/simhash.ts`), and a copy of a story already stored is written as a
`duplicate` stub: its text is stripped so it is never analysed, its external id is kept so it is
never collected again, and it points at the original so the archive still shows which sources
carried it. Without this, three copies became three claims citing different sources, and
`consensus()` counted one fact three times. The tolerance (10 of 64 bits) was measured: reworded
copies land 7–8 bits apart, unrelated reports 23–36.

**Event correlation.** After a batch is analysed, processed dispatches that carry the same article
are linked into one event (`src/entities/dispatch/events.ts`), so the Feed reads as one story
covered by several outlets instead of a row of unrelated posts. The link is URL identity only, and
that is measured: an outlet's rewrite of one story sits 19 bits from the original on the SimHash,
while a _different_ event in the same vocabulary sits at 20, so text proximity cannot separate
same-event coverage from a real second event. Stamps are idempotent — a re-run changes nothing, and
a post that stops being part of a cluster loses its stamp.

**Processing.** Stage 2 drains the queue for up to 8 minutes per run, so a run never overlaps the
next tick; whatever is left waits for the next one. The batch size follows the pacing budget.

**Throttle.** Each run claims a slot in `sync_state` with a compare-and-swap upsert, so
overlapping ticks cannot both proceed, and the 9-minute floor holds across restarts. The manual
"Sync all now" button forces past the floor; the cron does not. Auto-sync needs `DATABASE_URL`.

**Per-dispatch lease.** The throttle guards the job; the lease guards each dispatch.
`processPending` claims dispatches with `for update skip locked`, so a manual "Analyse queue"
overlapping a cron tick cannot process the same post twice. Leases are released when the batch
ends, and expire on their own (5 min to 1 h, scaled to the batch) so a crashed worker never pins
a post.

**Source health** (`src/entities/source/health.ts`). A source that fails **3 fetches in a
row** is paused for **7 days** and then tried again automatically. If it fails 3 times again
without a success in between, it is turned off (its Auto box unticked) and the reason is shown on
the Sources page. Any successful fetch clears the record, and ticking Auto again starts the source
clean. Paused and turned-off sources are skipped by auto-sync and "Fetch all"; each keeps its own
Sync button, and a manual sync that works resumes it.

**Silence is tracked, not punished.** A fetch that answers 200 with no posts is not a failure — a
weekly feed is legally empty on most ticks — but it is counted: a source silent for about six
hours of runs is marked on the Sources page, and when most of one platform's proven sources fall
silent in the same run, the sync log names it as likely parser drift rather than a quiet day.

**Unattended running.** Both containers use `restart: unless-stopped`, so the stack comes back
after a crash or a host reboot.

## Reproducible image identity

Use `npm run build:image -- <image-tag>` instead of a bare `docker build`. The script computes the
full Git SHA and tree of the checkout, derives a deterministic build id from both, passes them as
build args, and copies them into the image environment and OCI labels
(`org.opencontainers.image.revision`, `org.opencontainers.image.version`). The same checkout always
yields the same image identity. With plain `docker build`, the args default to `unknown`, which the
server records as an unavailable — never verified — build identity.

## Release image and rollback

Build from a clean detached worktree with `npm run release:image -- <tag>`. The printed
`source_commit`, `git_tree`, `build_id`, `image_id` and digest are the declared identity of that
image; they are not proof of bitwise reproducibility. The six untracked Phase 3.2 files stay in the
main checkout and are deliberately absent from the release build.

For an operator-side `BuildObservationV1`, use `npm run release:image -- <tag> --evidence-dir <absolute-directory>`.
Provision that directory outside the checkout and Git metadata, on a filesystem supporting hard
links. Restrict write access to the release operator and keep a separately controlled copy of the
record or its SHA-256. The app and its database credentials should have no write access. The command
prints the path of the completed record. Its filename contains the SHA-256 of the exact record
bytes. `readBuildObservation` in `scripts/lib/release-evidence.mjs` checks those bytes against an
expected digest from a trusted copy. A digest stored alongside editable evidence provides no
authentication against someone who can replace both.

Evidence mode reads the committed tree and hashes the binary Git tar passed directly to Docker
stdin. Dirty and untracked files stay outside the tar. It applies the root `.dockerignore` before
archiving because a tar build can expose ignored files to `COPY`. It supports root literals, the
`.env.*` pattern, and ordered `!` exceptions for those rules. It independently excludes dotenv paths
except the root `.env.example` and `.env.local.example` samples, which remain subject to the ignore
rules. Other pattern syntax, Dockerfile-specific ignore files, symlinks, submodules, and tracked or
repository-local Git attributes are rejected. Global and system Git attributes are disabled for the
archive. Checkout materialization such as line-ending conversion and filter hydration is outside the
archive contract. The output records the original `.dockerignore` digest separately when present.

The build uses the current local Docker engine and its single-node Docker driver. It reads an IID
from that invocation and inspects the exact engine-local image ID. The tag is a label for the
operator, and registry manifest evidence is reported as unavailable. An evidence failure after a
successful build exits nonzero and identifies both outcomes. The resulting image can still exist.

The record represents observations by a trusted operator tool, Git, Docker client, builder, and
engine. The archive digest identifies the submitted bytes. Base images, external fetches, caches,
and build instructions can affect the result. The record gives neither a cryptographic attestation
nor evidence about a running deployment. Use the existing release workflow without the flag for
the legacy build path.

Deploy only with the override, which removes `build: .` and pins an explicit image:

```
D5_RELEASE_IMAGE=<tag-or-digest> docker compose -f docker-compose.yml -f docker-compose.release.yml up -d --no-deps app
```

Roll back by setting `D5_RELEASE_IMAGE` to the previous **immutable** tag and repeating the same
command — never by moving a floating `latest` tag. The PostgreSQL service and `pgdata` volume are
not touched by either command.

`npm run db:preflight` is read-only: it reports migration files, the current `schema_migrations`
state and pending files without creating tables or applying SQL. Recreating the app container,
connecting to PostgreSQL, scheduled jobs and an actual schema migration are four different events;
a deployment with pending migrations requires its own decision.

### Independent deployment and execution observations

Run the observer with Node.js, Git, and Docker CLI access from an operator account. It uses the
current Docker context for a local Linux engine over a Unix socket or Windows named pipe. It
needs no running application, database credentials, or Docker socket mounted into the app.
Provision an existing absolute evidence directory outside the checkout and Git metadata, with
hard-link support and write access restricted to the operator.

```sh
node scripts/observe-deployment.mjs --project <compose-project> --service app \
  --evidence-dir <absolute-directory> --intended-image-id <sha256-image-id> \
  --build-evidence <retained-build-file> --build-digest <independently-retained-sha256> \
  --runtime-profile drone-intel-hub
```

Both the intended image ID and the retained build evidence pair are optional. Supply the intended
ID from the release decision. A tag is mutable and the observer never resolves it. Supply the
digest as `sha256:<64 lowercase hex characters>` from a separately trusted channel. An editable
filename or sibling digest cannot authenticate the build record. The observer checks exact build
evidence bytes, the V1 contract, and the build IID and artifact relationship. It compares retained
and actual image IDs only within the same engine ID. The build context name is recorded and can
be a different alias for that engine. The evidence contains engine-local Docker image IDs. It
establishes no registry manifest, OCI index, or separately observed OCI config digest.

`DeploymentObservationV1` is one content-addressed JSON envelope per invocation. It records
operator intent, build evidence admission, engine scope, the discovery outcome, and per-container
artifact comparisons. The observer checks both Compose labels against the requested scope and
inspects every discovered full container ID, including stopped containers. It supports up to 64
candidates. A changed candidate set, inspection failure, or engine/context drift produces explicit
partial or unavailable evidence. A successful individual inspection remains a point-in-time fact
when later inspection or discovery fails. A missing image is unavailable evidence. A known image
that differs from a bound image ID is a conflict.

Each running sample embeds an `ExecutionObservationV1` with its own observation ID, the full
container ID, creation time when available, the Docker start time, image ID, scope, and evidence
references. The generation ID hashes the engine ID, container ID, and start time at nanosecond
precision. Repeated samples get new observation IDs and retain the same generation. A restart
changes the start time, and replacement changes the container ID. A rollback is observed when a
new execution actually uses the previous image. Replicas are reported individually. Docker
inspections and listings are separate samples and establish neither continuous runtime nor an
atomic view of all instances.

The optional runtime profile checks the expected startup executable, arguments, working directory,
and selected runtime options. It counts mount destinations that overlap known code and runtime
paths, as well as recognized configuration or data destinations and unclassified mounts. The
record contains these assessments and counts, with limited evidence for unsupported or incomplete
checks. It excludes environment variables, argument values, mount paths, other labels, and raw
Docker output. Matching checks leave environment-driven behavior, writable-layer changes, and
process integrity outside their scope.

The CLI prints the envelope path and its SHA-256. It exits `0` for complete discovery with at
least one running execution, no candidate field failures, and a match for each requested artifact
comparison. It exits `2` when it publishes an incomplete or conflicting observation, and `1`
when publication fails or the invocation is invalid. Runtime assessments are reported separately
from the exit status. Published files are linked into place without replacing an earlier record.
An interrupted process may leave a hidden staging file. Only the content-addressed JSON files
are published evidence. Retain the printed digest independently to detect later byte changes.
The operator, local Docker client and engine, and evidence store are trusted. These records
provide local observations without cryptographic attestation or dispatch-level attribution.

Run the fake-Docker tests with `npm test -- src/test/deployment-observation.test.ts`. On an isolated
local Linux x86-64 Docker engine, run `node scripts/test-deployment-observation-docker.mjs` to
exercise two scratch builds, concurrent containers, restart, replacement, and rollback. The
fixture disables container networking and cleans up resources carrying its unique ownership label.

### Forward dispatch capture receipts

The [operator procedure](docs/dispatch-capture-receipts.md) covers scheduled capture, independent
receipt retention, read-only PostgreSQL observation, and offline assessment.

### Offline verification of retained release evidence

Run the Phase 2B verifier with Node.js 24 and the repository dependencies installed. It takes
retained files and a separate operator policy. The command reads local files and writes the report
to standard output. Docker, application processes, database credentials, and network access are
unnecessary.

```sh
node scripts/verify-release-evidence.ts --policy <operator-policy.json> \
  --build-evidence <retained-build.json> --build-digest <expected-build-sha256> \
  --deployment-evidence <retained-deployment.json> --deployment-digest <expected-deployment-sha256> \
  --json
```

Omit `--json` for text. Repeat either evidence option to audit more records. Each optional
`--*-digest` belongs immediately after its file and checks the exact bytes for transfer errors.
Only a matching entry in the policy's `pins` admits evidence. Use the SHA-256 retained through a
trusted operator channel when populating the policy. An example policy shape follows. Replace the
empty pin list with entries for each retained file, using kind `build` or `deployment` and
`digest` in the form `sha256:<64 lowercase hex characters>`.

```json
{
  "schemaVersion": "provenance-policy-1.0.0",
  "id": "local-release-audit",
  "revision": 1,
  "authority": "operator_observation",
  "repositories": ["https://github.com/121nilsson/drone-intel-hub"],
  "engineIds": ["fixture-engine-identity"],
  "evidenceSchemas": [
    "build-observation-1.0.0",
    "deployment-observation-1.0.0",
    "execution-observation-1.0.0"
  ],
  "deploymentObservers": ["observe-deployment@1.0.0"],
  "artifactKinds": ["docker_engine_image_id"],
  "pins": [],
  "revoked": { "digests": [], "observations": [], "executionObservationIds": [] }
}
```

Use the exact credential-free repository URL recorded by the build and the allowed Docker engine
IDs. Build V1 has no separate observer identifier. Policy V1 admits the build producer format by
its schema, authority, repository, engine, and pin. Deployment V1 adds the observer name and
version. An execution is scoped to its pinned deployment envelope. The optional `revoked` object
accepts whole-file digests, `{ "kind": "build" | "deployment", "id": "<uuid>" }` entries for
attempt or observation IDs, and nested execution UUIDs. A newer policy revision can change
allowlists, pins, or revocations. Unsupported policy schemas and configurations fail closed.

A build subject is one attempt UUID. A deployment subject is one envelope UUID and full container
ID. The verifier checks build record integrity and build artifact identity, observed deployment
image, declared intent versus observed image, execution generation, build versus execution image,
and runtime profile conformance as separate predicates. The join requires the deployment's typed
build reference, exact pinned build bytes and attempt, the same engine ID, and equal local image
IDs. A context alias may differ between the build and deployment. The execution generation is
recomputed from the engine ID, full container ID, and canonical Docker start at nanosecond
precision. Time comparisons use the recorded timestamps and inspection window. Contradictions
about the same generation are surfaced across separately retained samples. A partial discovery can
still support an individual, successful inspection. The report marks its scope incomplete.

Pinned copies of one deployment UUID must agree on their build reference and declared intent.
Different well-formed build references cause `deployment_build_reference_conflict` even if one
target is unavailable or both builds produced the same image. A malformed or unavailable
reference also blocks a positive build match when another pinned copy supplies a reference.
Declaring an intended image and explicitly declaring no intent in copies of the same UUID cause
`deployment_intent_conflict`. These checks apply to their respective predicates. Distinct
deployment UUIDs can independently reference different build attempts.

Each assessment reports its state, reason codes, policy identity and fingerprint, admitted
digests, conflicts, and limitations. `declared` means a relevant record lacks a policy pin.
`unavailable` covers missing, unsupported, or revoked evidence. `invalid` covers malformed evidence
or a failed integrity or identity check. `conflicting` reports incompatible admissible evidence or
a known deviation from a requested runtime profile. `corroborated` applies to the named predicate
under the selected policy. The audit includes excluded files and scoped problems even when other
subjects are corroborated. The JSON report also includes the exact policy file digest.

The policy assumes its source was independently controlled. The verifier cannot establish this
separation from the supplied files. It relies on the operator, host, and Docker observations.
For runtime, the verifier checks the completeness and agreement of the retained startup,
configuration, and mount summaries. Phase 2A2 retains redacted checks, so the verifier cannot
replay those checks from raw Docker state. The strongest result is a historical, engine-local link
between a pinned build attempt's image and a container execution generation. Reproducibility,
registry identity, continuous or current execution, process integrity, dispatch attribution, and
cryptographic attestation are outside this evidence scope.

- Exit `0` means help was shown or every reported predicate was corroborated, discovery was
  complete with a container sample, and the evidence audit had no exclusions or issues.
- Exit `1` means invalid arguments or unreadable, malformed, or unsupported policy.
- Exit `2` means a report was produced with uncorroborated predicates or incomplete evidence. Read
  the reason codes for missing observations, contradictions, invalid inputs, or runtime limits.

The verifier leaves retained evidence and earlier reports in place. If retaining a report, save
each run as a separate artifact and retain the policy and evidence it references. Reassess
historical evidence under a new policy without replacing earlier reports.

## PostgreSQL

`docker compose up` starts PostgreSQL 18 with the schema in `migrations/` (plain, portable SQL),
mounted into the container's init directory. The app container gets its own `DATABASE_URL`
pointing at the `db` service. For `npm run dev`, `DATABASE_URL` must use the published host port
`5435`, not the container port `5432`.

The authoritative schema is the SQL files under `migrations/` (not `drizzle/`, which is not used
at runtime). Applied in order on a fresh volume:

| File                                      | Purpose                                      |
| ----------------------------------------- | -------------------------------------------- |
| `001_init.sql`                            | Core collections as JSONB documents          |
| `002_sync_state.sql`                      | Auto-sync throttle and briefing summary slot |
| `003_dispatches.sql`                      | Dispatch archive fields                      |
| `004_dispatch_lease.sql`                  | Per-dispatch claim leases                    |
| `004_procurements.sql`                    | Procurement collection                       |
| `005_normalization.sql`                   | Taxonomy collections                         |
| `006_dispatch_content_hash.sql`           | Content fingerprint for dedupe               |
| `007_source_endpoints.sql`                | Per-source fetch endpoints                   |
| `008_evaluation.sql`                      | Evaluation reports and corpus                |
| `009_lexicon_overrides.sql`               | Per-language lexicon overrides               |
| `010_dynamic_rules.sql`                   | Dynamic heuristic rules                      |
| `011_rule_sandbox.sql`                    | Rule sandbox and rule evaluations            |
| `012_rule_decisions.sql`                  | Analyst decisions on rules                   |
| `013_shadow_metrics.sql`                  | Shadow scoring metrics                       |
| `014_rule_status_check.sql`               | Rule status constraints                      |
| `015_supersede_queue_fixtures.sql`        | Retired queue fixtures                       |
| `016_document_rev.sql`                    | Per-document revision for conditional writes |
| `017_task_runs.sql`                       | Background job run log                       |
| `018_autonomy_events.sql`                 | Autonomy decision ledger                     |
| `019_verification_audit.sql`              | Human audit of verified claims               |
| `020_ai_token_usage.sql`                  | Daily token counter for the second reader    |
| `021_audit_controls.sql`                  | Audit control kinds and disputes             |
| `022_repair_double_encoded_documents.sql` | Repairs documents stored as a JSON string    |
| `023_audit_second_look.sql`               | Second look at answers the reader disputed   |
| `024_source_fetch_log.sql`                | Per-fetch history of each monitored source   |
| `025_verifier_controls.sql`               | Injected wrong claims for the second reader  |
| `026_claim_governance_and_audit.sql`      | Audit design, sample units, reader history   |
| `027_audit_integrity.sql`                 | Sample-unit keys, retry rule, answer log     |
| `028_audit_not_null.sql`                  | Audit classification mandatory               |

To start from an empty database, drop the volume: `docker compose down -v`.

### Running a migration manually

Migrations only run automatically on a fresh volume. To apply a new one to an existing database,
pipe the file into `psql`:

```bash
# bash / zsh
docker compose exec -T db psql -U droneint -d droneint -v ON_ERROR_STOP=1 \
  < migrations/007_source_endpoints.sql
```

```powershell
# Windows PowerShell (the `<` redirect isn't supported there)
Get-Content migrations/007_source_endpoints.sql -Raw |
  docker compose exec -T db psql -U droneint -d droneint -v ON_ERROR_STOP=1
```

- `ON_ERROR_STOP=1` makes `psql` stop at the first failing statement instead of reporting success.
- The scripts use `create table/index if not exists`, so re-running one is safe.
- `-T` disables TTY allocation, which piping stdin through `docker compose exec` requires.

A database created before a migration existed needs it applied by hand. Posts stored before
`006_dispatch_content_hash.sql` have no fingerprint; they are fingerprinted when first read, so no
backfill is needed. Without the lease columns from `004_dispatch_lease.sql`, claiming silently
falls back to plain reads, which allows double processing.
