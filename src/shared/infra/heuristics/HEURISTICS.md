# Heuristic engine

```text
@/shared/lexicons/        en, uk, ru, sv  – vocabulary only (money, units, cues, observations)
heuristics/
  regex-cache.ts          getRe: compiled-pattern cache keyed on pattern + flags
  names.ts                detectNames, mentions, resolveSystems (catalog + variants;
                          stop-worded catalog names — e.g. calendar words — never match)
  attribution.ts          clausesOf: which clauses are about which of the systems named
  figures.ts              figuresOf: every measured figure of a text, found once (value, unit,
                          span end, number words, bracketed conversions)
  facts.ts                extractFacts: schema-checked sink + SPEC_EXTRACTORS order
  pricing.ts              unit price vs contract value (never mixed)
  extractors/
    common.ts             measureCue, extractCountedNouns (both use the cache)
    uav|ugv|usv|cuas|shorad  per system class
    structure.ts          weights, payload, warhead, fuel capacity, dimensions
    observations.ts       counted equipment, sensors, guidance, propulsion, RF bands
                          (vocabulary from lexicon `observations`)
    limits.ts             speeds that are a rule's or a radio link's: claimed first, read by none
    frames.ts             figures stated by a verb ("can carry up to 200 kg"); runs last
    dynamic.ts            RuleSnapshot cues (fixed units/guards per target) + context filters
heuristic-ai.ts           HeuristicExtractor: orchestration, domain/origin, confidence
```

## Add a language

Copy `@/shared/lexicons/en.ts`, translate entries (regex fragments, no capture groups),
register in `@/shared/lexicons/index.ts`. Native-speaker review required. No extractor edits.

## Add a system class

New file in `extractors/`, append to `SPEC_EXTRACTORS` in `facts.ts`. Use `notAfter` when a
class's envelope (engagement/detection range) could be read as a vehicle's own figure.

## measureCue contract

`figures.ts` decides what a figure is; `measureCue` only decides whose property it is.

- `order: "before"`: cue, then the figure. Up to 24 characters of anything but a digit or a line
  break may stand between, or 64 when a linking verb (lexicon `links`) does.
- `order: "after"`: figure, then the cue ("a 750 km range"). The gap also stops at `.` and `;`.
- `taken`: the figures of one text that a cue has claimed. An after-cue, a verb (`frames.ts`) and a
  cue marked `yields` only take what is left, so the order in `SPEC_EXTRACTORS` matters: the more
  exact reader first.
- `notWithin`, `notBetween`, `notBefore`, `notAfter`, `notInSentence`: reject by what stands in
  that place. Test every guard both ways: what it must stop, and the nearest reading it must not.

## Whose name, whose figure

- One mention names one system (`oneSystemPerMention` in `names.ts`): the longest name, then the
  entry it names most surely. A name written as an ordinary word is one, unless it is in lexicon
  `nicknames`. The verifier's matcher (`name-key.ts`) is not changed by this.
- A clause belongs to the systems it names. One that names none belongs to the last clear subject,
  for two sentences of prose or all lines of a spec sheet (`clausesOf`).

## Ownership

- `range`/`altitude`/`speed`: uav (guarded by `notAfter` against C-UAS/SHORAD cues).
- `link_range` (how far the data link reaches) and `combat_radius` are their own keys, never
  `range`. A figure in a sentence about striking something in the air is `engagement_range` or
  `target_altitude_max`.
- `weight` is a mass the post does not say which kind of; it is read last.
- `engagement_range`, `detection_range`, `target_*`: shorad / cuas.
- Altitude discipline: engagement/interception altitude cues (lexicon `targetAltitude`) route to
  shorad `target_altitude_max` and feed the uav `notAfter` envelope, so one figure never lands in
  both keys.
- `rfBands`: `observations.ts` `extractRfBands(raw)` — one shared rule for the whole text and
  per-system clause contexts.
- usv reads a plain `speed` in `kn` and hull `draft`. uav reads stated top and cruise speeds in
  any unit (km/h, kn, mph, Mach), a plain `speed` in km/h, and `range` in km, `nmi` or miles, so a
  sea range is uav's too. `draft` maps to the pre-seeded `dimension.depth` semantic. `endurance`
  stays with uav/ugv (class-agnostic vocabulary, now including days).
- Counted equipment (`jammers`, `cameras`, …) is keyed by the canonical English noun in every
  language, so "5 ракет" and "5 missiles" are one claim key. A count after an attack or
  procurement word (lexicon `tallyCues`) is a tally, not a spec.
- `guidance`: one claim naming the modes; its evidence is the verbatim sentence span that names
  them. When that span is over 300 characters, the claim keeps the first such sentence and the
  modes in it; the `guidance` observation still lists every mode. A GPS or GNSS mention next to an absence or threat word ("without GPS", "GPS jamming") is
  not a mode; this is judged per mention.
- `unit_cost` only with a per-unit cue and no total cue; otherwise `contract_value`.

## Money vocabulary

Lexicon `money.magnitudes` (by scale), `money.currencies` (by ISO code) and `money.compounds`
("mkr" = million SEK) feed both `pricing.ts` and normalization (`parseMagnitude`, `parseMoney`).
`extractPriceNumeric()` returns `{ amount, currency }` (or a range) for the found figure; the
verbatim string stays the stored claim value.
