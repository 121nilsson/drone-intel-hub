# Spectrum page: from a card list to a coverage map

Status, 2026-12-09: Phases 1-3 are built. Phase 4 is partly built: the engine keeps anti-jam
entries (`antijam` kind, `protection` per segment) and computes union coverage and stacking per
segment, but the cards do not show them yet, and the not-plottable footer and fiber rail are not
built. Phase 5 is not started. The "What the code does today" section below describes the code
before Phase 1.

The Spectrum page (`src/features/spectrum/spectrum-page.tsx`) exists to show where drones
transmit, where jammers blanket and where C-UAS radars watch. Today it is one select box over a
grid of eight band cards. This plan makes it precise, linkable and honest about what the
catalogue does not know, in small steps that each stand on their own.

## What the code does today

Read from the tree, not from memory:

- The engine is `src/entities/normalization/spectrum-bands.ts`. `spectrumEntries` turns each
  entry's `rf` links into `SpectrumEntry` records. It **skips `role === "antijam"`**
  (`if (r.role === "antijam") continue;`), so a system carrying a CRPA/anti-jam link
  contributes nothing for that link.
- Fiber links are kept but relabelled: `kind` stays `"link"`, `role` becomes `"tether"`, and
  `fiber: true` is set.
- `SPECTRUM_SEGMENTS` is eight hand-written ranges (300-500 MHz through 12-18 GHz). They are
  not derived from the IEEE/NATO tables in `src/entities/normalization/bands.ts`, so the two
  can drift apart.
- `segmentStatus` counts an entry in a segment only when it has `freqMHz` and the range
  intersects. A link with no recorded frequency is invisible there.
- `evasionGap` is segment-wide: `links.length > 0 && jammers.length === 0`. One jammer
  anywhere in a segment marks the whole segment covered, even for a link elsewhere in it that
  does not overlap.
- `linkExposure` is already precise: per link, it intersects the link range with every other
  system's jammer range and returns `jammed`, `evades`, `fiber` or `unknown`.
- The page keeps the inspected system in `useState` only. `src/routes/spectrum.tsx` has no
  `validateSearch`, so `buildSpectrumLink` in `src/shared/ui/intel-graph/DeepLinkBuilder.ts`,
  which emits `/spectrum?focus=<id>`, lands on the page with nothing focused.
- Recharts is installed (`src/components/ui/chart.tsx` wraps it), so a chart needs no new
  dependency. A lane chart on a log axis is simpler to control as plain SVG; that is a
  decision below, not a fact.

## Goal

At a glance, the page should answer four questions per band: who talks here, who can jam it,
who can see it on radar, and where is the catalogue blind? For one selected system it should
answer: on which of my links am I exposed, protected or unknown?

## Phases

### Phase 1: correct the engine (no UI change)

Pure functions in `src/entities/normalization/spectrum-bands.ts`, covered by
`src/test/spectrum.test.ts`.

- De-duplicate entries by system, kind, role and range, so one system with two identical links
  is not counted twice in a band.
- Make the gap per link. A link is a gap when no jammer range intersects that link range
  (the same test `linkExposure` uses). `evasionGap` becomes "some link in this segment is
  uncovered", not "no jammer in this segment".
- Add a union-coverage helper: given entries and a segment, merge the clipped intervals and
  return the covered fraction. Separate fractions for jammers and radars.
- Add a stacking count per segment (how many jammer spans overlap at the busiest point), so
  redundant cover can be told apart from thick cover.
- Keep the public surface small: the page should not need to re-implement interval maths.

Acceptance: the existing tests still pass; new tests show a link flagged as a gap while a
jammer with a different range sits in the same segment, and show union coverage below 100 %
when two jammers overlap.

### Phase 2: make `/spectrum?focus=<id>` real

- `src/routes/spectrum.tsx`: add `validateSearch` for an optional `focus`, following
  `src/routes/counterparts.tsx` (`a`/`b`), and pass it to the page.
- `src/features/spectrum/spectrum-page.tsx`: take `focus` as a prop, and write the selection
  back to the URL on change (replace, not push, so the back button is not flooded).
- Let the select list every system that appears in the entries, not only systems with a link,
  so a deep link to a radar or jammer focuses something. The exposure panel already handles a
  system with no links ("No radio links recorded").

Acceptance: a link built by `buildSpectrumLink` opens the page with that system focused, and
the URL can be copied and reopened.

### Phase 3: draw the band chart

New concern file `src/features/spectrum/spectrum-chart.tsx`, kept behind the page.

- A log-scale x axis whose domain comes from the data, padded and clamped to 30 MHz-40 GHz
  (the span of `IEEE_BANDS`), so nothing is silently cut off. Ticks at the segment edges and at
  GNSS. Log, because 300 MHz to 18 GHz on a linear axis crushes everything below 2 GHz.
- One lane per kind: drone links, jammers, radars, RF detectors. Entries are spans from
  `freqMHz`, packed into sub-rows where they overlap.
- A shaded GNSS column (about 1.5-1.6 GHz), because it is the band every airframe depends on
  and the one jammers most often target.
- Focus dims everything else. Hover or click names the system and its range; click sets focus.
- Fiber entries have no frequency and are not drawn. They go on their own "RF-immune" rail in
  Phase 4.
- The card grid stays below the chart as the text fallback; the chart is an addition, not a
  replacement.
- Small screens: a log chart of spans cannot shrink to 375 px and stay readable. On narrow
  widths the chart lives in a horizontal scroll container (the pattern
  `scripts/check-mobile-width.mjs` treats as intended) with a usable minimum width and sticky
  lane labels, and tap-to-focus replaces hover. The select and the card grid remain the primary
  mobile controls, so the chart is an enhancement, never the only way to reach a system.

Acceptance: every plottable entry gets one accessible span with a name; a component test in
`src/test/spectrum-chart.test.tsx` (new) checks that and checks fiber is excluded;
`npm run check:mobile` passes on `/spectrum` at 375 px with the chart in place.

### Phase 4: turn the cards into an assessment

- Each segment card shows the jammer and radar union coverage, the busiest-point stacking
  count, and a per-link gap badge instead of the current segment-wide one.
- GNSS gets its own treatment: which systems rely on GNSS, and which carry an anti-jam link.
  Anti-jam entries are no longer dropped: `SpectrumKind` gains `antijam`, `SegmentStatus` gains
  a `protection` list, and they are drawn as a shield on the GNSS column rather than as a
  transmitter.
- A radar-coverage row: which segments a radar actually watches, so "detectable even when
  radio-silent" is visible per band rather than a footnote.
- A "not plottable" footer: how many links have no `freqMHz`, each linking to its dossier RF
  panel so the catalogue can be filled in. This is the self-healing angle: show the gap with
  its state instead of hiding it.
- The fiber rail: tethered systems with a note that RF jamming does not apply.

Acceptance: the numbers on the cards come only from the Phase 1 helpers, and the page shows
the unplottable count for the seed (zero is a valid result).

### Phase 5: polish

- Filters (kind, domain or origin) only if the chart gets crowded in practice.
- A legend, and a "copy link to this view" action.
- A last `npm run check:mobile` run as the sign-off gate on every route, not as the place mobile
  is first considered.

## Files

Touched:

- `src/entities/normalization/spectrum-bands.ts` (engine)
- `src/features/spectrum/spectrum-page.tsx` (page)
- `src/routes/spectrum.tsx` (search param)
- `src/test/spectrum.test.ts` (engine tests)

New:

- `src/features/spectrum/spectrum-chart.tsx` (Phase 3)
- `src/features/spectrum/spectrum-scale.ts` (Phase 3, the axis domain)
- `src/test/spectrum-chart.test.tsx` (Phase 3 component test)

## Decisions

- **Log axis, plain SVG.** Recharts is available, but a lane chart with a log scale and
  arbitrary spans is easier to keep accessible and dim-able as SVG. Revisit if the chart grows
  interactive tooltips that would be cheaper in Recharts.
- **Segments stay a data table.** They are operational lanes, not IEEE bands, so I keep them
  hand-written but add a test that each segment edge is a plausible frequency and that the table
  is sorted. Deriving them from `bands.ts` would change what the page means.
- **The chart is additive.** The cards remain the accessible, mobile-friendly fallback.
- **Mobile is part of the build, not the polish.** Desktop gets the full lane chart; phone gets
  the scrollable chart plus tap-to-focus, and the select and cards stay fully usable. The
  puppeteer check, not a jsdom test, is the width gate, because jsdom does no layout.

## Non-goals

- No live RF, IQ captures or time dimension: the catalogue has none.
- No new persistence, ledger event or autonomy loop. This is a read surface.
- No changes to the provenance tooling or the semantic registry.
