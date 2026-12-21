import { CloudOff, FlaskConical, GitMerge, Plus } from "lucide-react";
import { CompactGroup, CompactList, CompactRow, RowBar } from "@/shared/ui/compact-list";
import { CountryFlag } from "@/shared/ui/country-badge";
import { Panel, StandingLegend, StandingMarks } from "@/shared/ui/primitives";
import { Timeline, TimelineItem } from "@/shared/ui/timeline";
import type { Example } from "./examples";

export const lists: Example[] = [
  [
    "CompactList · CompactGroup · CompactRow · StandingMarks",
    "Dense one-line rows in a panel without padding. The group header says what its rows share; a row with a chevron opens.",
    <Panel title="Figures" right={<StandingLegend />} contentClassName="p-0">
      <CompactList>
        <CompactGroup title="Sample system" count={4} meta="Example bulletin · 7 min ago">
          <CompactRow
            toggleSlot
            title="Length"
            value="15 m"
            marks={<StandingMarks unconfirmed={false} disputed={false} />}
          />
          <CompactRow
            toggleSlot
            title="Endurance"
            value="6 h"
            marks={<StandingMarks unconfirmed disputed={false} />}
          />
          <CompactRow
            toggleSlot
            title="Top speed"
            value="180 km/h"
            marks={<StandingMarks unconfirmed={false} disputed />}
          />
          <CompactRow
            toggleSlot
            title="Range"
            value="900 km · 1,200 km"
            marks={<StandingMarks unconfirmed disputed />}
            label="Reports of range"
          >
            <ul className="pb-1.5">
              <CompactRow
                nested
                title="Daily bulletin"
                value="900 km"
                marks={<StandingMarks unconfirmed={false} disputed={false} />}
              />
              <CompactRow
                nested
                title="Weekly digest"
                value="1,200 km"
                marks={<StandingMarks unconfirmed disputed={false} />}
              />
            </ul>
          </CompactRow>
        </CompactGroup>
      </CompactList>
    </Panel>,
  ],
  [
    "CountryFlag · RowBar",
    "A flag in the lead column, a muted detail column and a bar beside its number. Hover over a flag for the country.",
    <Panel title="Entries" contentClassName="p-0">
      <CompactList>
        <CompactGroup icon={FlaskConical} title="Test" count={3}>
          {(
            [
              ["Sample one", "SE", "Karlskrona", 10],
              ["Sample two", "GB", "Bristol", 6],
              ["Sample three", "??", "", 2],
            ] as const
          ).map(([name, code, place, n]) => (
            <CompactRow
              key={name}
              lead={<CountryFlag code={code} />}
              title={name}
              detail={place}
              value={
                <>
                  <RowBar value={n} max={10} />
                  <span className="w-6">{n}</span>
                </>
              }
            />
          ))}
        </CompactGroup>
      </CompactList>
    </Panel>,
  ],
  [
    "Timeline · TimelineItem",
    "Changes along a rail that stops short of each icon. The icon says what kind of change it was; open an item for the full text.",
    <Panel title="Changes" contentClassName="p-0">
      <CompactList>
        <CompactGroup title="21 Dec">
          <li>
            <Timeline>
              <TimelineItem
                icon={GitMerge}
                kind="Report merged"
                time="15:42"
                title="Sample one"
                summary="The report names the entry and states a delivery period, without any figures."
                label="Details for Sample one"
                marks={<CloudOff aria-hidden className="size-3.5 text-muted-foreground" />}
                defaultOpen
              >
                The report names the entry and states a delivery period, without any figures.
              </TimelineItem>
              <TimelineItem
                icon={Plus}
                kind="New system"
                tone="success"
                time="15:38"
                title="Sample two"
                summary="First named in a photo caption."
                label="Details for Sample two"
              >
                First named in a photo caption.
              </TimelineItem>
              <TimelineItem
                icon={GitMerge}
                kind="Report merged"
                time="15:31"
                title="Sample three"
                summary="An item without more to say has no chevron."
              />
            </Timeline>
          </li>
        </CompactGroup>
      </CompactList>
    </Panel>,
    true,
  ],
];
