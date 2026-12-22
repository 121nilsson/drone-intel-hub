# Plan: incidents and a situation map

Status: proposed 2026-12-22, revised the same day after an independent review. Nothing built. New
files are named without backticks because `src/test/docs-paths.test.ts` fails on a backticked path
that does not exist.

## Goal

An analyst can see what happened, where and when, and who reported it, next to what each system can
do. The catalogue says what a Geran-2 is; this says where it was reported this week.

In the code it is called an **incident**: `events` already means three things here
(`Drone.reportedEvents`, `RawDispatch.eventId`, `autonomy_events`). In the UI the page is "Events".

## Where we stand (measured 2026-12-22, local database)

We already extract events. They are stored inside each system and shown as text lists.

|                                                       |                                                                              |
| ----------------------------------------------------- | ---------------------------------------------------------------------------- |
| Stored events                                         | 1,490 on 455 systems; 642 with a place, 215 with an exact day, 123 with both |
| Strikes, shootdowns, sightings, captures with a place | 195                                                                          |
| Strikes and shootdowns with no date                   | 179 of 276                                                                   |
| Same quote stored under several systems               | 108 of 1,479 quotes                                                          |

**The gap: an event is stored only when the post names a system.** "Drone attack on the Ilsky
refinery" and "two drones hit the Crimean Bridge" are read today and then dropped. Three groups of
posts with attack wording lose incidents (last 14 days, by collection date):

| Group                            | Posts        |                                                                                 |
| -------------------------------- | ------------ | ------------------------------------------------------------------------------- |
| A. No system (`droneIds` empty)  | 577          | About 40 a day. In a sample of 74, about 28 held an incident with place and day |
| B. System named                  | 567          | Only 67 gave a strike or shootdown with a place                                 |
| C. Dropped by the relevance gate | not measured | 19 of 74 posts on the Crimean Bridge are here                                   |

## Decisions in this plan

1. **An incident stands on its own**, with zero or more systems.
2. **Incidents are computed when read, not stored.** They follow merges, re-analysis and retraction by
   themselves, because they are derived from what those already change.
3. **A separate, small AI call, not a longer extraction prompt.** A prompt bump re-analyses the whole
   archive (13,394 posts, about 23 M output tokens for tier 1 alone, 37 % of a week) and can disturb
   how figures are read.
4. **The AI never gives coordinates.** It copies the place name; a local gazetteer places it.
5. **No outside map or geocoding service at run time.** It would tell a third party what we look at,
   which `docs/threat-model.md` lists as something to protect.
6. **No front line.** That is somebody else's assessment, with its own licence.

## Step 1: Events page from what we have (no AI, no new table)

A page /events in the Intel group: a list and a simple map of strikes, shootdowns, sightings and
captures from `Drone.reportedEvents`, with filters for kind, system, country and period (7, 30, 90
days). Clicking an incident opens its quotes, posts and systems. The number "not placed" is always
visible. A server function computes the incidents and returns the chosen period.

**Place lookup (deterministic).**

- Match the name, including Russian and Ukrainian case endings ("Києва"), within the stated country.
  One clear match is placed. Anything else is "not placed", never guessed.
- Precision is kept: facility, town, district, region, country. A region is an area on the map, never
  a pin in its middle. Country-only stays in the list.
- **Launch sites are not targets.** 13 to 15 of the 195 name where drones were launched ("Orel,
  Millerovo ... Hvardiyske"). A string with several places is listed, not drawn, and a quote with
  launch wording is not drawn as a strike.
- **Crimea has its own rule**: reports give it RU, UA or, mostly, no country, so its places are
  matched without the country. A short hand-written list covers bridges, plants and airfields.

**Date.** An event without a date shows "reported 21 Dec", not "21 Dec".

**Same incident.** Same kind, place, precision and day. An undated report joins a dated incident of
the same kind and place at most one day away, only if exactly one fits. Two undated reports from
different days are never joined: Kyiv is attacked on consecutive days. Text similarity is not used
(`src/entities/dispatch/events.ts` records why).

**Support shown: "3 outlets"**, nothing stronger. Three outlets quoting one general staff are still
one origin, and today's count for events (`independentOutlets`) compares outlets only.
"Corroborated", "disputed" and "own side only" wait until they can be computed honestly:
`src/entities/source/source-interest.ts` is about a system's origin, not the parties to an attack.

**Map**: SVG with country and region outlines from Natural Earth (public domain), pan and zoom, no
new library. MapLibre is considered only if SVG proves too slow or too coarse. The list is the
map's text equivalent. Crimea is drawn as disputed whatever the source file says.

**Gazetteer**: GeoNames (CC BY 4.0, so the map carries a credit line), filtered by a script to one
data file that is imported by server code and so ends up in the build. The Dockerfile does not
change.

**Gate**: constructed place strings with known answers pass in a test: case endings, missing
country, same-name towns, Crimea, launch lists, several places. The page shows how many real
incidents were placed.

## Step 2: The AI reader

- **Reads** group A: relevant posts with `droneIds` empty and attack wording. The word list is new, in
  English, Russian and Ukrainian; the `strike` verbs in the lexicons describe reach, not events.
- **Returns** a list of: kind, weapon (drone, missile, artillery, other, not stated), target place,
  launch place, country, date wording, verbatim quote.
- **Guards**: post text through `untrusted()`. The quote must be in the post
  (`src/shared/infra/ingest/evidence-brake.ts` does this for events today) and the place must be in
  it too, which is a new check. An item that fails is dropped.
- **Stores** one row per post read in one new table (migration 051): post id, prompt version, model,
  items, withdrawn_at. "No incident" is a row too, so no post is read twice.
- **Model**: tier 1, locked to the one that passed the gate, as the image reader is.

**Acting on its own, all in this step** (AGENTS.md, "How the system may act"): the switch; one
ledger row per run that added incidents, with undo from the Ledger page; a cap per run and per
post; nightly checks for future dates, a place outside the stated country and one post giving many
incidents; and an update of `docs/threat-model.md`.

**Gate**: constructed posts with known answers, including traps (a threat, a plan, an anniversary, a
denial, a launch site), pass before the job writes anything, and are asked again regularly.

### On and off

- **Switch** incident_reading in `src/shared/infra/autonomy/switches.server.ts`. It starts off. Off
  stops the AI call only; the page and the map keep working.
- **A button on Operations.** Today every switch is an environment variable that needs a restart. Add
  a stored setting, read at call time, with a ledger row. The environment's "off" always wins.
  Server functions have no login, so anyone who reaches the app could press it, as with the rest.
- **Own daily ceiling** for input and output, shown on Operations. Output default 150,000. Posts over
  it wait until the next day.

### Tokens

Output is the tight side: in the last 7 days we used 18.0 M of 62.5 M output (29 %) and 26.7 M of
625 M input (4 %), weighted. The estimate uses the tier 1 mean, 1,700 output tokens a call.

|                       | Posts          | Output tokens      | Share                       |
| --------------------- | -------------- | ------------------ | --------------------------- |
| Group A, ongoing      | about 45 a day | about 77,000 a day | 0.75 % of a day's allowance |
| Group B as well       | about 40 a day | about 68,000 a day | 0.7 % more                  |
| Group A, 30 days back | about 1,350    | about 2.3 M once   | 4 % of a week               |

The backfill has its own ceiling, 500,000 a day, so it takes about 5 days. Under the ordinary ceiling
it would take a month. It runs only when the queue is empty.

## Step 3: Widen, when step 2 has shown it is worth it

- Groups B and C: read 50 posts of each, count the incidents gained, then decide.
- A small map in the briefing and the dossier, a tag on posts in the feed, a time slider.
- The whole archive, about 3,700 posts and 6.4 M output tokens.
- Placement checked against Wikidata coordinates; support by origin instead of outlet.

## Risks

- **The map looks more certain than it is.** Areas instead of pins, outlet count, "not placed" shown.
- **False or planted reports.** One post can put a mark on the map, shown as "1 outlet". Coordinated
  channels remain a known weakness (`docs/threat-model.md`).
- **Source bias.** The map shows where our sources report, not where most happens. The page says so.

## For the owner

1. **Open:** should attacks show when the weapon is not a drone, or not stated? About half of the
   incidents in the sample. Proposed: yes, marked with the weapon and possible to filter out. It
   costs nothing extra, because the same posts are read either way.
2. Assumed: 30 days of backfill first, no front line, and the button is built for this switch first.
