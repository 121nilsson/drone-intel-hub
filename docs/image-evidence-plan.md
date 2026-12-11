# Image evidence: from text only to photos as evidence

Status, 2026-12-11: a plan. Nothing here is built.

In drone OSINT the wreckage photo, the data plate and the component marking are the primary
evidence, and a Telegram post is often a photo with three words. The system reads none of it. This
plan adds images in three steps that each stand on their own: keep and show them, read the text in
them, and say what they show. Step 1 needs no model.

## What the code does today

Read from the tree on 2026-12-11:

- The collectors keep text and nothing else. `src/shared/infra/sources/fetch-posts.ts` reads a
  Telegram post from the `tgme_widget_message_text` block only, and has no handling of a photo, an
  RSS enclosure or an article image.
- A post with fewer than 20 characters of text is dropped at collection, in the Telegram parser and
  in the parser of pages read as markdown (which also removes the image links). A photo with a
  caption of three words never becomes a post, so the relevance gate never sees it.
- `RawDispatch` (`src/entities/dispatch/types.ts`) has no media field.
- The AI proxy sends a system prompt and one user prompt, both strings
  (`src/shared/infra/ai-proxy.server.ts`). It cannot carry an image.
- Storage is one Postgres volume (`docker-compose.yml`). There is no file volume and no object
  store.
- What this plan can reuse as it is: the fetch guard (`src/shared/infra/sources/safe-fetch.server.ts`),
  the prompt fence and the injection scan (`src/entities/dispatch/untrusted-text.ts`,
  `src/entities/dispatch/injection-scan.ts`), the independence rule
  (`src/entities/drone/verification-sources.ts`), usage by purpose
  (`src/shared/contracts/ai-usage-repo.ts`), the second reader's controls
  (`src/entities/drone/verifier-controls.ts`) and the supply pivot
  (`src/entities/drone/supply-pivot.ts`).

## Rules the plan keeps

- An image reading is a model's say-so. It never satisfies an identity gate, which reads reports
  and not a model (AGENTS.md, "Autonomy and identity").
- Text found in an image is third-party text: it goes through `untrusted()` and the injection scan
  like a post.
- An image URL is a URL someone else wrote: it is fetched only through the fetch guard.
- A computed result is shown with its uncertainty, not hidden: a visual identification is shown as
  `unconfirmed` with the image beside it.
- The loop gets a switch, a scheduled task, ledger events, a per-run cap and a daily token ceiling
  (skill `autonomy-change`).

## Step 1: keep and show (no model)

1. **Collect.** The Telegram preview parser keeps the photo links of a post, the RSS parser keeps
   enclosures, and the article reader keeps the lead image and the images inside the article body.
   A post with media and little text is kept instead of dropped, marked as media-led.
2. **Store.** The bytes are fetched at ingest through the fetch guard, because Telegram's image
   links expire. Limits: image types only, 5 MB a file, eight files a post. A new field on the post
   holds, per image: where it came from, a content hash, a perceptual hash, size and dimensions,
   and when it was fetched. Bytes go to a file volume or an object store behind a port with a null
   adapter; Postgres holds the metadata only. This is the owner's decision 1 below.
3. **Count once.** The perceptual hash joins the independence rule: two posts that carry the same
   photo are one witness, as two posts with near-identical text already are. The earliest
   publication of a photo is its origin, shown as "first seen".
4. **Show.** The dossier gets the images of its posts, each with first-seen date and source and
   the number of outlets that reposted it. A reported event shows its photo. The feed shows a
   thumbnail.
5. **Gate.** A media-led post passes the relevance gate when its caption does; otherwise it waits
   for step 2, and expires like a dropped post if nothing reads it.

Done when: a photo-only Telegram post about a catalogued system appears in the feed with its
image, the dossier shows it, and ten reposts of one photo count as one witness.

## Step 2: read the text in the image

1. **Transport.** The proxy learns to send an image with a prompt, for the providers that take
   one. A provider that does not is skipped, and the task run says so.
2. **Transcribe.** A vision model returns what is written in the image, region by region: data
   plates, serials, component markings, and the spec cards many channels publish as pictures. It
   returns text only, with no interpretation.
3. **Treat it as the post's text.** The transcription is stored beside the image and joins the
   post's text for the relevance gate, the injection scan and extraction. A claim's evidence quote
   is checked against the transcription the same way it is checked against the post, and the claim
   records which image it came from.
4. **Measure the reader.** Injected controls, as for the second reader: images whose text is
   known (rendered spec cards with a set figure, and the same card with the figure altered). The
   transcriber's claims count only where its controls keep errors within budget, per language.
5. **Link.** A component marking that matches a known component feeds the supply pivot.
6. **Bound.** New usage purpose for the cost report, a daily token ceiling of its own, a per-run
   cap, newest and media-led posts first. Images of posts already in the archive are read only
   where the system has open gaps.

Done when: a spec card published as an image yields the same claims as the same card as text, the
controls give the transcriber a measured error rate, and the cost report shows what it spent.

## Step 3: say what the image shows

1. A vision model answers closed questions about an image: what kind of picture it is (wreckage,
   factory floor, launch, render, infographic, screenshot), and which catalogued system or
   component it most resembles, from a short list the catalogue supplies.
2. The answer is stored as an observation on the image, shown as `unconfirmed`. It is a candidate
   for the alias, relation and merge gates to look for reports about, and never a witness in them.
3. A second model from another family reads a sample blind, as the identity jury does. Where the
   two disagree the observation is withdrawn and the ledger says so.
4. Renders and infographics are marked as such, so a manufacturer's render is never shown as a
   sighting.

Done when: the dossier marks an image as "resembles X, unconfirmed", an identity gate provably
ignores it, and the jury's disagreements withdraw observations.

## Left out

- Geolocation of a photo, and matching terrain or buildings.
- Faces, and anything that identifies a person.
- Video. A later step could read a few frames; the storage and the cost are of another size.
- EXIF. Telegram and most sites strip it, so it is not worth a code path.

## Decisions for the owner

1. **Where the bytes live.** A file volume next to Postgres is the smallest change and enough for
   one host. An object store suits a deployment that moves. Bytes in Postgres make backup simple
   and the database large. Recommended: a file volume behind a port.
2. **Which vision model.** Not checked: whether the configured providers offer one, and at what
   price. Step 1 does not depend on it.
3. **Graphic and personal content.** Stored wreckage photos will include bodies and identifiable
   soldiers. Options: store everything; blur by default in the interface; store hashes and
   thumbnails only and link out. This widens the question already open for stored post text.
4. **Retention.** Keep images of processed posts for good, and of dropped posts for the 14 days
   their text is kept.

## Risks

- **Storage growth.** A busy channel posts dozens of photos a day. The per-post and per-file
  limits bound it; the number to watch is bytes stored per day, shown beside the cost report.
- **A photo recycled from an older event.** The perceptual hash finds it when the archive holds
  the earlier post; otherwise the system dates it by the new post. "First seen" must say "first
  seen here".
- **Text in an image written for a model.** Covered by the fence and the scan, with the same limit
  as for posts: a paraphrase passes unflagged.
- **A model that reads what it expects.** A transcriber may complete a half-legible serial. The
  altered-figure controls measure this; a serial is shown with the image so a person can read it.
