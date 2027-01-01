import { Link } from "@tanstack/react-router";
import { eyesOf, JUNK_STOP_RATE } from "@/entities/media/junk-filter";
import type { JunkFilterReport } from "@/shared/contracts/junk-filter-report";
import { fetchJunkFilter } from "@/shared/infra/media/media.functions";
import { dateTime, pct, pctPrecise } from "@/shared/ui/format";
import { Panel } from "@/shared/ui/primitives";
import { ButtonSwitch, type SwitchSays } from "./button-switch";
import { useShared } from "./use-shared-load";

/**
 * The junk filter and its button: whether it acts, how it did on marked pictures it had not learned
 * from, what the reader has proven wrong since, and what it waits for.
 */

const n = (v: number) => v.toLocaleString("en-US");
const share = (part: number, all: number) =>
  `${n(part)} of ${n(all)}${all ? ` (${pctPrecise(part / all)})` : ""}`;

function saysOf(r: JunkFilterReport | null): SwitchSays {
  if (!r || r.acting)
    return { tag: "on", tone: "success", why: "It works once an hour and learns from your marks." };
  return {
    tag: "on, not acting",
    tone: "warning",
    why: r.last
      ? `Nothing is set aside: ${r.last.reason}`
      : "No version is trained yet. The first runs give the pictures their numbers.",
  };
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-x-4 border-t border-border py-2 sm:grid-cols-[14rem_1fr]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 tabular-nums">{children}</dd>
    </div>
  );
}

const STANDING = {
  "too few to tell": "too few to tell yet",
  "not decided": "not proven either way yet",
  "within budget": "proven under what stops it",
  "over budget": "proven over: it stops at its next run",
} as const;

export function JunkFilterPanel({ id }: { id?: string }) {
  const report = useShared("ops:junk-filter", fetchJunkFilter);
  const r = report.data;
  const v = r?.current;
  return (
    <Panel id={id} title="Junk filter">
      <p className="text-xs text-muted-foreground">
        Learns from your marks on the Images page which pictures are of no use, and lists new ones
        like them apart on the systems' pages.
      </p>
      <ButtonSwitch
        name="junk_filter"
        label="Set aside pictures of no use"
        says={saysOf(r)}
        failed={report.error}
        onChanged={report.reload}
      />
      {r && (
        <dl className="mt-3 text-sm">
          <Row label="Set aside now">
            <Link to="/images" search={{ view: "junk" }} className="text-primary hover:underline">
              {n(r.setAside)} pictures
            </Link>
          </Row>
          {v && (
            <>
              <Row label="Version">
                {v.version}, trained {dateTime(v.createdAt)} on {n(v.learned.people)} pictures of no
                use and {n(v.learned.others)} of a system, through{" "}
                {eyesOf(v.model)?.length === 2 ? "two image models" : "one image model"}
              </Row>
              <Row label="Before use, on marked pictures no version learns from">
                found {share(v.heldOut.caught, v.heldOut.people)} of no use, and wrongly took{" "}
                {share(v.heldOut.wrong, v.heldOut.others)} of a system
              </Row>
            </>
          )}
          {r.field && (
            <Row label="In use, one in five">
              {r.field.flagged
                ? `${share(r.field.wrong, r.field.flagged)} of those read since show a system`
                : "none of them has been read since"}
              {r.field.bound !== null && `, at most ${pct(r.field.bound)} at 95 %`};{" "}
              {STANDING[r.field.standing]}. Proven over {pct(JUNK_STOP_RATE)} stops it: one in ten,
              and what the reader itself gets wrong.
            </Row>
          )}
          {r.last && r.last.version !== v?.version && (
            <Row label="Last trained">
              version {r.last.version}, {r.last.state.replace("_", " ")}: {r.last.reason}
            </Row>
          )}
          <Row label="Your marks">
            {n(r.marks.all)} in all, {n(r.marks.fresh)} since the last training; {n(r.marks.needed)}{" "}
            start another
          </Row>
          <Row label="Second image model">
            {r.service
              ? `set; ${n(r.service.waiting)} pictures wait for it`
              : "not set (IMAGE_FEATURES_URL); it works without one and finds less"}
          </Row>
        </dl>
      )}
    </Panel>
  );
}
