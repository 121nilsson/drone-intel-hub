import { Link } from "@tanstack/react-router";
import { eyesOf } from "@/entities/media/junk-filter";
import { KIND_STOP_RATE } from "@/entities/media/kind-check";
import type { KindCheckReport } from "@/shared/contracts/kind-check-report";
import { fetchKindCheck } from "@/shared/infra/media/media.functions";
import { dateTime, pct } from "@/shared/ui/format";
import { Panel } from "@/shared/ui/primitives";
import { ButtonSwitch, type SwitchSays } from "./button-switch";
import { Row } from "./filter-row";
import { count as n, share, STANDING } from "./filter-words";
import { useShared } from "./use-shared-load";

/**
 * The kind check and its button: whether it acts, how it did on pictures whose place is known, and what
 * has been proven wrong since.
 */

function saysOf(r: KindCheckReport | null): SwitchSays {
  if (!r || r.acting) return { tag: "on", tone: "success", why: "It works every third hour." };
  return {
    tag: "on, not acting",
    tone: "warning",
    why: r.last
      ? `Nothing is set aside: ${r.last.reason}`
      : "No version is trained yet. Each run tries; what it waits for is in the last run of the job Kind check, under Jobs on this page.",
  };
}

export function KindCheckPanel({ id }: { id?: string }) {
  const report = useShared("ops:kind-check", fetchKindCheck);
  const r = report.data;
  const v = r?.current;
  return (
    <Panel id={id} title="Kind check">
      <p className="text-xs text-muted-foreground">
        Lists a picture apart on the page of a system of another kind: the ship or the minister in a
        post about a drone. The tank too, where the catalogue says the system is unmanned; without a
        scope it may be fired from a vehicle. It does not say which system a picture shows.
      </p>
      <ButtonSwitch
        name="picture_kind"
        label="Set aside pictures of another kind"
        says={saysOf(r)}
        failed={report.error}
        onChanged={report.reload}
      />
      {r && (
        <dl className="mt-3 text-sm">
          <Row label="Set aside now">
            {n(r.setAside.pictures)} pictures, on the pages of {n(r.setAside.systems)} systems. Many
            were already listed apart there, for a post that only mentions the system.
          </Row>
          {v && (
            <>
              <Row label="Version">
                {v.version}, trained {dateTime(v.createdAt)} on {n(v.learned.others)} pictures of a
                known kind of system and {n(v.learned.people)} without one, through{" "}
                {eyesOf(v.model)?.length === 2 ? "two image models" : "one image model"}
              </Row>
              <Row label="Before use, on pictures it has not learned from">
                set aside {share(v.heldOut.caught, v.heldOut.people)} that analysts took off a page,
                some of them for showing another system of the same kind. Wrongly{" "}
                {share(v.heldOut.hardwareWrong, v.heldOut.hardware)} that analysts kept there, and{" "}
                {share(
                  v.heldOut.wrong - v.heldOut.hardwareWrong,
                  v.heldOut.others - v.heldOut.hardware,
                )}{" "}
                whose system a reader named
              </Row>
            </>
          )}
          {r.field && (
            <Row label="In use">
              {r.field.flagged
                ? `${share(r.field.wrong, r.field.flagged)} taken off a page belong there, by what analysts and the image reader said after the training`
                : "nobody has said anything since of a picture it takes off a page"}
              {r.field.bound !== null && `, at most ${pct(r.field.bound)} at 95 %`};{" "}
              {STANDING[r.field.standing]}. Proven over {pct(KIND_STOP_RATE)} stops it.
            </Row>
          )}
          {r.last && r.last.version !== v?.version && (
            <Row label="Last trained">
              version {r.last.version}, {r.last.state.replace("_", " ")}: {r.last.reason}
            </Row>
          )}
          <Row label="Over time">
            <Link to="/images" search={{ tab: "charts" }} className="text-primary hover:underline">
              Charts
            </Link>{" "}
            of what it set aside, its mistakes and the image model's speed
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
