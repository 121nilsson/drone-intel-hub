# Image evidence: photos as evidence

Status, 2026-12-11: built, on branch `image-evidence`. The unit tests, type check, lint and both
builds pass, and the built server served a stored image from a local folder. Nothing has been run
against a real database, a real Telegram channel inside the sync, a vision model, a browser or
Docker. "What has not been run" below lists each part.

In drone OSINT the wreckage photo, the data plate and the component marking are the primary
evidence, and a Telegram post is often a photo with three words. The system used to read none of
it. It now does three things, each of which stands on its own: it keeps and shows the images of
posts, it reads the text in them, and it says what they show. The first needs no model.

## Rules it keeps

- An image reading is a model's say-so. It never satisfies an identity gate, which reads reports
  and not a model (AGENTS.md, "Autonomy and identity"). `src/test/image-observations-not-evidence.test.ts`
  fails if an identity loop, a gate or the consensus code starts reading one.
- Text found in an image is third-party text. The reader is told it is never an instruction, its
  reply is a closed JSON shape, and a transcription that reads like an instruction is not passed on
  to the analysis at all.
- An image link is a URL someone else wrote: it is fetched only through the fetch guard.
- The interface never loads an image from the source's host. It shows the app's own copy or says
  the image is not stored.
- A computed result is shown with its uncertainty, not hidden: a figure read in an image is
  `unconfirmed` with the image beside it, and a resemblance is "resembles X · unconfirmed".
- Every loop has a switch, a scheduled task or a place in the sync, ledger events, a per-run cap
  and, where it calls a model, a daily token ceiling.

## Step 1: keep and show (no model)

1. **Collect.** The Telegram parser keeps a post's photos, video stills and link-preview picture;
   the RSS parser keeps enclosures, `media:` elements and images in the item's markup; the article
   reader keeps the lead image and the images in the body (`src/shared/infra/sources/fetch-posts.ts`,
   `src/shared/infra/article.server.ts`, `src/entities/media/collect-media.ts`). A Telegram post with
   a photo and little or no text is now kept, marked `mediaLed`. Bluesky and X are not read for
   images.
2. **Store.** The sync fetches the bytes through the fetch guard, around the analysis: before it
   for media-led posts, after it for posts that passed the relevance gate
   (`src/shared/infra/media/store-media.server.ts`, rules in `src/entities/media/media-step.ts`).
   Limits: JPEG, PNG, WebP and GIF only, decided by the bytes; 5 MB a file; eight a post; two
   attempts a link; `MEDIA_DAILY_BYTES` (500 MB) a day and `MEDIA_MAX_BYTES` (20 GB) in all. The
   file is named by the SHA-256 of its bytes, so a picture many posts carry is stored once. Bytes
   live in the folder `MEDIA_DIR` (in Docker `/app/media`, the named volume `media`) behind a port
   (`src/shared/contracts/media-store.ts`); what is known about each file is in the table
   `media_assets` (`migrations/036_media_assets.sql`). Without the folder or without a database
   nothing is stored and the Operations page says why.
3. **Count once.** Each stored JPEG or PNG gets a perceptual hash (`src/entities/media/phash.ts`).
   Two posts whose photos are the same picture, published within seven days, are one witness in
   the independence rule (`src/entities/drone/verification-sources.ts`), in the identity gates and
   in the Queue's corroboration. A media-led repost that adds no caption of its own becomes a
   duplicate of the first post. A repost that says something new is kept and read.
4. **Show.** The feed row has thumbnails; the dossier has an Images panel that groups reposts of
   one photo under the post that had it first ("first seen here"); a reported event shows its
   report's photo; the Operations page has an Images panel with what is stored, per day, against
   the budgets (`src/shared/ui/media/`, `src/features/dossier/images-panel.tsx`,
   `src/features/autonomy/media-panel.tsx`). Images are blurred until the analyst turns that off
   in the browser.
5. **Clean up.** An irrelevant post loses its images when it loses its text, after 14 days. A file
   no post refers to is deleted by `media:sweep` every night
   (`src/shared/infra/media/sweep.server.ts`). An analyst can remove an image for good from the
   image viewer: every stored size of the picture goes, every post that carried one says
   "removed" in its place, the record stays, and the same picture is refused afterwards, also
   re-encoded. A site that offers one picture in several sizes gets one of them fetched
   (`src/entities/media/same-picture.ts`), and the sweep leaves a stored post one size too.

## Step 2: read the text in the image

1. **Transport.** The proxy can send images with a prompt (`visionCompletion` in
   `src/shared/infra/ai-proxy.server.ts`). A provider reads images only when
   `<PROVIDER>_VISION_MODEL` is set for it. There is no default: with none set, the reading task
   says so and reads nothing.
2. **Read.** `media:read` runs every hour (`src/shared/infra/media/image-reading.server.ts`). It
   reads up to 20 stored images a run: those of analysed posts first, then of posts that are only a
   picture. The model sees the image and a short list of catalogue names, never the post's text.
   One call returns the text in the picture region by region, what kind of picture it is, and which
   listed system it resembles (`src/entities/media/image-reading.ts`).
3. **Keep it apart.** The text is stored on the post as `imageText`, never mixed into `text`. The
   relevance gate, the extractor and the evidence check read both; the text fingerprint, the second
   reader, the identity gates and the report searches read `text` only
   (`src/entities/dispatch/post-text.ts`). A post that gains image text with a figure in it is
   analysed once more. A picture-only post the gate had dropped comes back when the text in its
   picture passes the gate.
4. **Grade it.** A figure whose quote is only in image text gets a check of its own, `image_text`,
   which is always uncertain (`src/entities/drone/verification-claim.ts`). The claim is shown as
   `unconfirmed`, says "read in an image", and never adds to a confirmed value. The second reader
   cannot confirm it.
5. **Measure the reader.** Each hour the same model is shown six drawn cards whose text the system
   knows (`src/entities/media/reader-controls.ts`, `src/entities/media/control-card.ts`,
   `src/shared/infra/media/reader-controls.server.ts`), through the same prompt as a real image and
   without being told. Every third card names a well-known system and gives it a figure that is
   not the well-known one, so a reader that writes what it expects fails. Tallies are kept per
   script (Latin, Cyrillic) for the provider, model and prompt version.
6. **Let it count.** Where the reader has at least 20 decided cards in a script and the upper
   bound of its error rate is within 5 %, a figure it read in that script is confirmed
   (`src/entities/drone/image-vote.ts`, switch `image_reader_vote`). The vote is stamped on the
   claim, written to the ledger (`image_vote_applied`), and taken back on the next run when the
   standing is lost, the model changes or the switch goes off (`image_vote_unapplied`). It covers
   only text that reader itself read, and only a claim whose other checks all passed. An analyst's
   verdict outranks it.
7. **Bound.** `IMAGE_READ_DAILY_INPUT_TOKENS` (2,000,000) and `IMAGE_READ_DAILY_OUTPUT_TOKENS`
   (200,000) cover reading, controls and the second opinion together, and appear in the cost
   report.

## Step 3: say what the image shows

1. The reading names the kind of picture and, from the list it was given, the system it resembles
   by shape. Both are stored on the image and shown in the image viewer and in the dossier under
   "A model says these resemble this system · unconfirmed".
2. Renders, infographics, screenshots, maps and documents are marked as not a sighting.
3. `media:review` runs daily (`src/shared/infra/media/image-review.server.ts`, switch
   `image_review`): a vision model from another provider is asked the same question blind. If it
   does not name the same entry, the resemblance is struck ("a second reader did not agree") with
   an `image_resemblance_withdrawn` event. It needs two providers with a vision model; with one,
   the task says so.

## Decisions taken, for the owner to change

The plan left four questions open. These are the defaults that were built; each is one setting.

1. **Where the bytes live.** A folder in the container, on its own named volume (`media`), as
   asked. `MEDIA_DIR` moves it. Back it up with the database: a record without its file shows as a
   missing image.
2. **Which vision model.** None is assumed. Set `<PROVIDER>_VISION_MODEL` for a provider that has
   a key. Which model is good enough, and what it costs, has not been measured.
3. **Graphic and personal content.** Everything a post carries is stored. Images are blurred by
   default; a reading that says an image shows the dead stays blurred until clicked. An analyst can
   remove an image for good. Nothing screens images on the way in.
4. **Retention.** Images of analysed posts are kept; images of dropped posts go with their text
   after 14 days.
5. **The image reader's vote** is on by default, like every switch, and acts only once the
   controls have earned it. `IMAGE_READER_VOTE=off` keeps every figure read in an image
   unconfirmed.

## What has not been run

- The sync against a live channel with image collection on. The Telegram markup was checked
  against a live page and one image was fetched and decoded by hand; the step inside the sync has
  only run in tests with fakes.
- Migration 036 and every SQL statement in `src/shared/infra/postgres/media-repo.server.ts`.
- The folder store on the Docker volume. `/media/<id>` was requested once on the built Node
  server with a local folder and no database: a stored JPEG came back byte for byte with its
  headers, and a malformed id, an unknown id and an SVG saved under a valid id each got 404.
- Any vision model: the prompt, the reply shape, the token counts and the control cards have only
  met mocks. The cards were rendered and looked at by a person once.
- The pages in a browser.

## Not built

- A component marking read in an image does not feed the supply pivot.
- A resemblance is not used to look for reports. It is displayed and nothing else.
- Video, EXIF, geolocation, faces. WebP and GIF are stored and shown but get no perceptual hash
  and no thumbnail, so they are not matched as the same photo.
- Images from Bluesky and X.
- A Telegram image link that has expired by the time the sync fetches it is not looked up again.

## Risks

- **Storage growth.** The budgets bound it; bytes stored per day are on the Operations page.
- **A photo recycled from an older event.** The hash finds it only when the archive holds the
  earlier post. "First seen" means first seen here.
- **A cropped or mirrored copy** is a different picture to the hash and counts on its own.
- **A model that reads what it expects.** The trap cards measure it on clean drawn text. A real
  data plate is harder to read than a card, so the controls bound invention and substitution, not
  legibility. A figure read in an image always says so and links to the image.
- **Decoding blocks the server** for the time one image takes (measured: 44 ms for an 800 px JPEG).
  Images over 16 megapixels are stored without being decoded.
