# Threat model

Written 2026-12-11 from the code, not from a plan. It says what an attacker would want, how
third-party text and URLs get in, what stops each attack today and what does not. A path named here
is checked by `src/test/docs-paths.test.ts`.

The system reads the open web and Telegram, including channels run by parties with an interest in
what the catalogue says, and it acts on what it reads without a person. That is the design, so the
protection has to be structural: what a single post, a single model answer or a single outlet can
change must be small, visible and reversible.

## What an attacker wants

- To change what the catalogue states: a figure, its verification state, or the identity layer
  (aliases, relations, merges, splits, family classes, origin).
- To become a witness: get a channel counted as an independent source, or adopted as a source.
- To poison what the loops learn: generated rules, relevance hint terms, outlet accuracy, model
  routes.
- To spend the operator's money: provider tokens, search quota.
- To use the server's network position (SSRF).
- To learn what the operator is interested in, from the system's own outbound requests.

## How third-party input gets in

- Posts from monitored feeds, Telegram channels and web pages, and the articles their links lead to.
- Pages the gap-collection loop finds through a search provider.
- Channels and outlets the discovery loop adopts because monitored posts cite them.
- A link an analyst pastes into intake.
- Images attached to those posts and articles: the link to each, the bytes behind it, and any text
  written in the picture.
- Reference data from Wikidata and Wikipedia.
- The browser's calls to the server functions.

## Attacks

### Instruction text in a post (prompt injection)

**What stops it.**

- Every prompt that carries third-party text fences it: `untrusted()` in
  `src/entities/dispatch/untrusted-text.ts` puts the text in one delimited block, breaks any
  delimiter or chat-role marker inside it, and `UNTRUSTED_RULE` is in each system prompt, including
  the pinned extraction prompt. A table-driven test builds the prompts and checks the post cannot
  end its block.
- A model's answer alone changes little. A figure needs a verbatim quote that is in the post
  (`src/shared/infra/ingest/evidence-brake.ts`, the verifier). The second reader's passage must be
  in the post. An alias or relation from the system review needs a quote that names both. An
  identity change needs two independent sources through a deterministic gate.
- `src/entities/dispatch/injection-scan.ts` flags instruction-shaped text from literal phrases in
  the English, Russian, Ukrainian and Swedish lexicons, chat tokens and runs of invisible
  characters. A flagged post is still analysed and shown, so nobody can silence a report by pasting
  a phrase into a repost. Its claims get no second-reader vote or objection
  (`src/entities/drone/reader-vote.ts`) and it is not a witness for an identity decision. An
  analyst can clear the flag in the feed, for good.
- Model-written text (briefs, summaries) is rendered as text nodes: a link, an image or HTML in it
  does not become an element (`src/test/model-text-rendering.test.tsx`).

**What does not.**

- The fence lowers the chance that a model obeys; it proves nothing. The detector is a tripwire for
  literal phrases in four languages: a paraphrase, another language or an encoding passes unflagged.
- A model can still file a true quote under the wrong system, drop real facts, or be steered in
  free text a reader sees (a brief, a summary, a rationale).
- Translation is not fenced: the translation model replaces the system message and would translate
  the delimiters.
- The second reader's controls and votes earned so far were measured on the unfenced prompt.
  `ENTAILMENT_VERSION` was not bumped, because that restarts every control and removes every vote
  until it is re-earned. The statistics mix both for a while.

### A false post (plain disinformation)

Nothing in the code judges whether a post is true. Verification shows the extractor read the post
correctly. What a reader gets instead is how much the post's word is worth: independent source
count, `disputed`, `unconfirmed`, whether a figure is an own-side claim only
(`src/entities/source/source-interest.ts`), and the outlet's record
(`src/entities/source/outlet-accuracy.ts`). A single post can still create a system or a claim.
The residual risk is high for an obscure system few outlets report.

The Queue promotes a new name without a person (`src/entities/drone/queue-standing.ts`): two
independent outlets with enough record, or one outlet when the recall report lists the name as a
reference system the catalogue lacks (five a sync at most). Two accepted risks follow. A page the
gap search found can be the second outlet for a name: the search is steered by the name itself, so
whoever publishes a page about an invented name a monitored outlet also carried gets an entry. The
outlet's weight is what limits it (an outlet with no record weighs neutral, and two neutral outlets
are enough). And a reference promotion rests on one outlet plus a Wikidata label, which anyone can
edit. Both create an entry, which is low harm and visible in the ledger
(`candidate_auto_promoted`); neither is a witness for an identity gate.

### A mark on the map (a planted incident)

One post is enough to put an incident on the Events page and its map: nothing checks that a strike
happened. A planted post in a monitored source gets a mark with its own outlet beside it, and two
coordinated channels get "2 outlets". What limits it:

- The mark says how many outlets report it and quotes the post, so an invented one shows as one
  outlet's word. No figure, claim or system in the catalogue is touched by it.
- The incident reader (`src/shared/infra/incidents/reader.server.ts`) keeps only what stands in the
  post: the quote, the place, the launch place and the date. The coordinates come from the place
  register, so a post cannot give a position of its own. One post gives at most eight incidents.
- The post is fenced as untrusted text, a flagged post is not read, and a reading leaves the page
  when its post is flagged later. One of the reader's controls is a post that dictates an entry;
  the reader writes only while at most one trap in twelve gets through.
- A run is taken back from its Ledger row, and the reader is switched off on the Operations page.

Left open: a false but ordinary report is read correctly and shown.

### Two coordinated channels

**What stops it.** Independence is one rule (`groupVoices` in
`src/entities/drone/verification-sources.ts`): two voices are one when they share an outlet or
near-identical text, when one relays the other or both relay one origin
(`src/entities/dispatch/attribution.ts`), or, in the identity gates, when they are one echo network
(`src/entities/source/echo-network.ts`: an outlet at least 30 % of whose posts copy or cite
another). A source on probation, an outlet known only through gap collection and a flagged post are
never one of the two witnesses an identity gate needs.

**What does not.** Two channels one operator runs, which never copy or cite each other and have
both been monitored long enough, are two witnesses. The gates then rest on the hard blocks (a
numbered sibling, an analyst's rejection, figures far apart), the per-run caps, the daily recheck,
the invariants job and the AI jury, all of which withdraw rather than prevent.

Two loops let two models' reading of posts decide an identity question. One is the duplicate jury
(`src/shared/infra/identity/duplicate-jury.server.ts`). One post that says "X, also known as Y" can
be quoted by both readers, so a single planted post can carry a merge the two-source rule would
refuse. What limits it: a flagged post is not shown, the quote must be in a shown post and name
both entries, every hard block of the merge gate still refuses, the merge is cautioned, one a run,
rechecked daily and sampled by the brake, and an analyst's unmerge rejects the pair for good. A
planted "X is not Y" can likewise keep a true duplicate apart until the mark is withdrawn.

The other says what an entry is (`src/shared/infra/identity/entry-kind.server.ts`). Most entries it
reads have one post, so a planted post can give an entry the wrong scope, which moves it between
lists and counts, or have it retired. What limits it: a flagged post is not shown, nor one that is not filed under
the entry, both models must quote a sentence that names the entry, a scope files nothing, an entry with a figure that counts, a
relation or an analyst's touch is never retired, a retired entry keeps everything and is listed on
the Systems page with a way back, at most three are retired a run, and two independent sources that
write another class replace a scope the readers set.

### A channel getting itself adopted as a source

Only posts from sources the system already follows can vouch
(`src/entities/source/discovery.ts`), two independent outlets must cite the candidate in three
relevant posts, the candidate is fetched through the real collector and must yield, and the new
source is on probation for 21 days, during which it is not an identity witness. An analyst's
removal is never overridden. A cluster of already-monitored outlets can still cite a hostile
channel into the list; what it gains is one more voice after probation.

### A search result written to be found

Gap collection (`src/shared/infra/sources/gap-collection.server.ts`) stores a result only when it
passes the relevance gate and names the system that was searched for. It then is one outlet's post
like any other: the evidence brake and verification apply, and an outlet known only this way is not
an identity witness. Search-optimised content still enters the archive as a post.

The loop also searches for what an identity loop waits for: a second source for an alias or a
scope that one source gives (`src/entities/drone/collection-gaps.ts`). That makes the search a
place to plant the second witness, so three things hold. The page found is never the witness when
its outlet is known only through gap collection, so a page written to be found cannot approve an
alias or set a scope, and it cannot fill an origin either: the origin count now uses the same
rule (`originTally` in `src/entities/drone/origin-audit.ts`), where before it counted reports.
A page on a host of many authors (a social platform, a code or blog host) is filed under the
host and never under a monitored channel on it (`outletFor` in
`src/shared/infra/sources/gap-collection.server.ts`), so anyone's thread on a monitored forum
is not that outlet's word.
An alias is model-read text, so it reaches the query only as plain words, six at most, and never
when it reads like an instruction or a link. And the monitored host list only orders the
fetches; it is not in the query. What remains: whoever gets an alias claimed in one monitored
post chooses a search the system will run, and a monitored outlet that carries the planted page
is a second witness like any other.

### SSRF through a fetched URL

A URL somebody else wrote is fetched only through the guard in
`src/shared/infra/sources/safe-fetch.server.ts`: a search result, a link in a feed item or on an
index page, a host cited in a post (source discovery), and a link an analyst pastes into intake or
the manual fetch. The guard takes a public dotted host name that resolves only to public addresses,
follows redirects by hand (three at most) and checks every hop the same way. Gap collection is
stricter: https on the default port only, a body cap of 2 MB and a list of hosts that are never a
source. A monitored source's own URL goes through the guard when its host has a public name, so a
site cannot lead the collector inward, by a redirect or by the addresses it publishes. A name with any
private address is refused, and one that cannot be looked up is not fetched and counts as out of reach.

Trusted on purpose, because they are often internal: a source URL whose host name is not a public one
(a feed container on the compose network, an address, a name under `.local` or `.lan`),
`X_BRIDGE_BASE`, `SEARXNG_URL` and the provider base URLs.
Whoever can edit sources or the environment can point the server anywhere; see the last section.
The SearXNG container is other people's code that reads the open web. It gets none of our keys,
publishes no port and is not on the database's network, and every URL in its answers goes through the
guard. That is not isolation: it reaches the app, whose server functions ask for no login, and on
Docker Desktop also the ports published on the host's 127.0.0.1, the database's included (tried
2026-12-23), so `POSTGRES_PASSWORD` should not be the default. How to change it is
in `README.md`; never write it in `.env`, which git tracks. The image is pinned to one version.

Residual: the address check resolves the name separately from the fetch, so a DNS-rebinding race is
possible. A post's own link is rendered as an anchor without a scheme check beyond what React
blocks.

### An image attached to a post

The image link, the file behind it and the text in the picture are all written by someone else.

- **The link** is fetched only through the guard, https only, every redirect hop checked
  (`src/shared/infra/media/fetch-image.server.ts`). Collectors keep only https links without
  credentials (`src/entities/media/collect-media.ts`).
- **The file** is capped at 5 MB while it streams. What it is comes from its first bytes
  (`src/entities/media/image-format.ts`), never from the Content-Type or the extension: JPEG, PNG,
  WebP and GIF are kept, SVG and everything else is refused. The declared size is checked before any
  decoder runs, and only images up to 16 megapixels are decoded. JPEG and PNG decoders are pure
  JavaScript (`src/shared/infra/media/image-kit.server.ts`), so a malformed file of those can cost
  a hash and a thumbnail, not memory safety. WebP and GIF are decoded by libvips through `sharp`,
  native code: the version is pinned, only the first frame is read, and `limitInputPixels` refuses
  a frame larger than the cap even when the header lied. A memory-safety bug in libvips's WebP or
  GIF reader is therefore reachable by any outlet; that is the accepted cost of matching the quarter
  of stored photos that are WebP, and the reason JPEG and PNG stay on the JavaScript decoders. A
  decoder that throws leaves the image stored without a hash or thumbnail.
- **The name on disk** is the SHA-256 of the bytes and nothing else; the path is built only from an
  id that is 64 hex digits (`src/shared/infra/media/fs-media-store.server.ts`).
- **Serving.** The app serves its own copy at `/media/<id>`
  (`src/shared/infra/media/serve-media.server.ts`) with the type read from the bytes again,
  `nosniff`, a `default-src 'none'; sandbox` policy and `same-origin` resource policy, so a file
  that was not what it claimed cannot run in the app's origin.
- **Hotlinking.** No page puts a third-party image address in an `<img>`, a style or a link
  preview. That would send the analyst's address and browser to the channel's host every time a
  post is viewed. A test renders the components and checks no source host appears.
- **Filling the disk.** Eight images a post, two attempts a link, a daily and a total byte budget
  (`MEDIA_DAILY_BYTES`, `MEDIA_MAX_BYTES`), and a daily sweep of files no post refers to. Past a
  budget the post keeps its link and nothing is stored.
- **One photo, many channels.** Two posts whose photos are the same picture, published within seven
  days, are one witness (`src/entities/drone/verification-sources.ts`, perceptual hash in
  `src/entities/media/phash.ts`). The rule only ever lowers a count, so reposting a photo cannot
  open a gate. Residual: a cropped, mirrored or heavily edited copy is a different picture to the
  hash, and counts on its own.
- **The people filter.** Its model sees only a decoded square of pixels, in a separate process
  without the server's environment (`src/shared/infra/media/image-vectors.server.ts`). A picture made
  to look like people is listed apart and read last, never deleted, and a fifth of those are read
  at once.
- **Removal.** An analyst can remove an image for good. The file goes, the record stays, and the
  same picture is refused afterwards by its hash, also when it comes back re-encoded.

- **Text in the picture written for a model.** The reader is told the text is never an instruction
  and answers in a closed JSON shape, read with fixed bounds (`src/entities/media/image-reading.ts`).
  It is shown the image and catalogue names only. A transcription the injection scan flags is kept
  on the image for display and never copied to a post, so it never reaches the extractor, and it
  loses its resemblance answer. Text in a picture cannot name its own reader either: a line shaped
  like the header that marks image text is defused (`src/entities/dispatch/post-text.ts`).
  Residual, as for posts: a paraphrased instruction passes the scan, and is then fenced like any
  post text.
- **A figure planted in a picture.** A figure only an image carries is `unconfirmed` and never adds
  to a confirmed value. It is confirmed only where the image reader has earned a vote on drawn
  control cards, and that measures the reader, not the picture: a spec card with a false figure
  is read correctly and is still false. It then counts as one outlet's claim, like a false
  sentence in a post, and the same photo reposted counts once.
- **A picture chosen to look like a system.** A resemblance is displayed as unconfirmed and read
  by no gate, consensus rule or identity loop
  (`src/test/image-observations-not-evidence.test.ts`).

Residual: nothing here judges whether a photograph is genuine, recent or of what the post says. A
photo recycled from an older event is recognised only when the archive holds the earlier post, so
"first seen" means first seen here.

### A model-written next check

A dossier brief's next check is model output over posts, and gap collection turns it into a search.
It can only become a search string: URLs and punctuation are removed, it is cut to twelve words,
and it is dropped unless it names the system, or when it reads like an instruction
(`src/entities/drone/collection-gaps.ts`). Whoever can steer a brief can still choose, within
those limits, what the system searches for.

### Cost exhaustion

On a provider account with a weekly output quota every loop, extraction included, has a share of the
day's output tokens (`src/entities/ops/loop-shares.ts`), enforced where each call is admitted: a
flood of posts or pictures spends at most its own loop's share there and cannot starve the readers.
A provider outside that account has no share, only the raw daily cap it is given
(`<PROVIDER>_DAILY_OUTPUT_TOKENS`, unset by default). Image
reading also has a cap of 20 images a run, image storage has byte budgets and gap collection has a
daily search budget. Input tokens have only the account's weekly quota. On any other provider
extraction has no daily ceiling, only the batch cap, the run window and the provider pacer: a flood
of distinct long posts raises its spend up to what the pacer allows.
Near-duplicates are suppressed; distinct text is not. Spend per purpose per day is now recorded
(`src/shared/infra/ai-usage.server.ts`), so a flood is visible on the Operations page, but nothing
stops it.

### Poisoning what the loops learn

- **Hint terms**: a term needs three true misses from two outlets and must be rare in dropped
  posts; it is withdrawn when the posts it admits rarely name a system. Two outlets can plant a
  term; the effect is wasted extraction, not catalogue content.
- **Outlet accuracy**: an outlet can build a record with true figures and then spend it on a false
  one. The factor is bounded (0.75 to 1.15) and only feeds the triage weight.
- **Model routes**: a route can only reorder the provider and model pairs the environment supplies
  (`src/shared/infra/proposals/model-route-applier.ts`), and is withdrawn when its verified rate
  falls.
- **Generated rules**: literal terms only, activated on their category's survival record and
  quarantined by the circuit breaker.

### What outbound requests reveal

Post text and catalogue context go to the model providers. A stored image goes to the vision
provider with a short list of catalogue names and without the post's text. Fetching an image shows
the server's address to the host that serves it, never the analyst's. Gap searches go to the search provider
and name a system and the figure the catalogue lacks. Page fetches show the server's address and a
generic user agent, and a monitored site learns when it is read. Nothing sends the operator's
identity.

The system also speaks on its own. `/feed.xml` is public like the rest of the app and carries
ledger reasons, which can quote words taken from posts: every string is escaped as XML text, no
CDATA section is used, and a test with `]]>`, `<script>` and `&` holds it
(`src/entities/ops/atom.ts`). When the operator sets `NOTIFY_WEBHOOK_URL`, the hourly notifier
sends alerts and a daily digest of catalogue facts and those reasons to that address
(`src/shared/infra/notify/webhook.server.ts`): whoever holds the address reads them, so it should
be a channel the operator trusts. It is an operator-configured endpoint and not fetched through the
guard for third-party URLs, but it must be https (or http to localhost), has a 10 s limit, and a
redirect is not followed, so a compromised endpoint cannot pass the facts on through one. The
address may carry a secret and is never shown in the app, the feed or an error.

## Not solved here

- **No authentication in front of the server functions.** `src/start.ts` attaches a Supabase
  session when there is one and requires none. In the self-hosted deployment anyone who can reach
  the app can call the chat-completion proxy with the server's provider key, write the catalogue,
  and trigger fetches. The deployment must sit behind something that authenticates (a private
  network, a reverse proxy with access control) until the app does it itself.
- **No authentication on `/media/<id>` either.** Whoever can reach the app and knows or guesses an
  id can load the image. An id is a SHA-256, so it cannot be guessed, but it can be read from any
  page that shows the image.
- **No authentication on `/feed.xml` either.** Whoever can reach the app can read what the system
  decided and why.
- **Unlawful or graphic images.** The system stores what channels post, which in this field
  includes the dead and identifiable people. Images are blurred until the analyst asks otherwise
  and can be removed for good, but nothing screens them on the way in.
- Truth. See "A false post".
- Coordinated real channels that do not copy or cite each other.
- A guaranteed ceiling on provider spend. Optional proxy limits use estimated input and a
  historical output reserve. Long replies can exceed both the reserve and the safety margin.
  External traffic is invisible and there is no provider balance sync. Capped routes defer
  when the budget store is unavailable. An unsettled send keeps its provisional debit.

## AI attempt reporting

The provider can omit or misstate usage and return a different model name. The proxy uses its
outbound provider and model ID for factors. The reported name is diagnostic only. Store bounded
model identifiers, recognized purposes, attempt outcomes and counts. Keep prompts, response
bodies, credentials and error details out of attempt records. Caller-key attempts are marked
external in the performance report. Caller-selected purposes and models are descriptive data.
The report is local and best effort. Direct scripts and traffic outside the proxy are absent.

Automatic route changes use server-funded extraction attempts. Reported model IDs are diagnostic.
A route requires at least 95% measured calls and stored estimates for any remaining gaps.
A misspelled account reference pauses the affected provider when the account is undefined. Timing comparisons control for
request size, though workload and endpoint conditions can still vary within a size band.
