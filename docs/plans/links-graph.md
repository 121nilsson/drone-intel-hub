# Links: the catalogue as a graph

Approved by the owner on 2026-12-28. Four steps, each its own branch and merge. This file is deleted
when the last one is done.

## Goal

The catalogue knows how things hang together and shows it as separate lists. "What do Geran and
Kinzhal have in common?" cannot be asked. `/links` lets a reader go from thing to thing, compare
two, and always see what a line rests on. Everything is computed in the browser from what the store
holds: no loop, no write, no model call, so no switch and no ledger event.

## What a line means

| Line         | `basis`    | Shown as                | When                                                |
| ------------ | ---------- | ----------------------- | --------------------------------------------------- |
| Solid        | `quoted`   | Both named in the quote | A stored quote names both ends                      |
| Solid, thick | `quoted`   | Both named in 2 reports | At least two such reports, from different posts     |
| Dashed       | `recorded` | In the catalogue        | The quote does not name both ends, or there is none |
| Dotted       | `grouped`  | Grouped by name         | Our reading of a part's name, no report's           |

- The class says what is checked and no more. "Atlas M2 does not use Iris V3" names both ends and is
  `quoted`; the quote is always shown.
- How often a kind of link is right is one row per kind in `src/entities/link-graph/kinds.ts`. It is
  shown in the panel and makes a path take that kind last under 90 %. It never changes a line.
- Reports are not sources: four reprints are four reports and one independent source.
- A deal whose quote does not name the system it is filed under gets no link to it. The page says how
  many were left out.
- Not knowing never links: "Unknown", a bare country, several companies in one string and "an
  international customer" are nobody. A maker is never carried from one system to another.

- Makers and relations are `quoted` by the posts stored with them since 2026-12-29
  (`src/entities/drone/link-citations.ts`). Older text stored with them is the model's reason. No
  entry held such a post when step 1 was built, so those kinds are not measured: read 40 of each
  when there are as many.
- With only quoted links shown, or families filtered away, parts are drawn one by one: folded into a
  family their own quoted links would go with it.

## Steps

1. **Graph model** in `src/entities/link-graph`: nodes, links, part families and the part of the
   graph that is drawn. No UI.
2. **Explore** (done 2026-12-29): the page `/links`, as a network with lanes as an alternative, a list view, and ways
   in from the dossier, Families, Supply chain and Procurement. Nodes already drawn never move by
   themselves; posts are fetched when a line is opened and never change the graph.
3. **Compare**: what two things share, rarest first, and the best paths between them. It searches the
   whole graph, never the drawn part.
4. **Worth a look**: systems of known, different makers that share an uncommon part. Every finding is
   read by hand; under 90 % right, or fewer than half of those interesting, and the tab is dropped.

## Measured

Links whose quote names both ends, read by hand against the quote. "Name" is whether the named thing
is the node; "says so" is whether the quote states the link.

| Kind           | Name     | Says so    | 95 % interval |
| -------------- | -------- | ---------- | ------------- |
| system, part   | not kept | 146 of 150 | 93 to 99 %    |
| deal, system   | 38 of 40 | 31 of 40   | 62 to 88 %    |
| deal, supplier | 39 of 40 | 34 of 40   | 71 to 93 %    |
| deal, buyer    | 40 of 48 | 36 of 41   | 74 to 94 %    |

The deals' systems were read again on 2026-12-29, on the links that are left when only a quote or a
headline ties a deal to a system (35 of 40 before that, on other links). Three of the nine wrong ones
are no deal about a system (a payload weight, a currency read as the system Krona, a budget request).

Eight buyers were descriptions ("European country"), which broke the stop rule of 2 in 40. They are
nobody since. The 36 of 41 is every buyer quoted after that, so it is read on the cases the rule was
fitted to. What is wrong otherwise: a system only mentioned beside the deal, a company that is bought
or raises money read as the supplier, a fund read as the buyer.

Building the graph takes 230 to 620 ms on the owner's computer and up to 870 ms the first time (it
was 4.7 s before name matching stopped compiling a pattern per name). The goal was 200 ms. So the page
builds it in slices of 25 ms and answers a click between them, and skips the build when a reload
brought nothing new.
