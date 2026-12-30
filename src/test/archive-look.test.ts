import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone } from "@/entities/drone/types";
import type { DispatchRepository } from "@/shared/contracts/repository";
import type { AutonomyEventInput } from "@/shared/infra/autonomy/ledger.server";
import {
  betterText,
  LOOKS_PER_RUN,
  lookAtArchive,
  resetArchiveLook,
  restoredText,
  sameArticle,
  statesMissingFigure,
} from "@/shared/infra/ingest/archive-look.server";
import { isStale, requeueStale } from "@/shared/infra/ingest/requeue";
import { PIPELINE_VERSION } from "@/shared/infra/ingest/pipeline-version";

const drone = (over: Partial<Drone> = {}): Drone =>
  ({
    id: "bober",
    name: "Bober",
    aliases: [],
    manufacturer: "",
    origin: "Ukraine",
    category: "UAV",
    status: "active",
    specs: [],
    ...over,
  }) as unknown as Drone;

const PROSE =
  "The company showed its new drone to officers at the fair and answered their questions for an hour.\n" +
  "It was built by a team of twelve engineers who had worked together on two earlier aircraft before.\n";
const ARTICLE = PROSE.repeat(6);

const post = (over: Partial<RawDispatch> = {}): RawDispatch => ({
  id: "p1",
  sourceId: "s",
  sourceName: "Source",
  externalId: "p1",
  url: "https://example.com/p1",
  text: ARTICLE,
  createdAt: "2026-11-19T05:00:00Z",
  status: "processed",
  pipelineVersion: PIPELINE_VERSION,
  ...over,
});

function setUp(posts: RawDispatch[], pages: Record<string, string> = {}, drones = [drone()]) {
  const held: RawDispatch[] = [];
  const events: AutonomyEventInput[] = [];
  const article = vi.fn(
    async (url: string): Promise<string | null | undefined> => pages[url] ?? null,
  );
  const dispatches = {
    list: () => held,
    preload: async (ids: string[]) =>
      void held.push(...posts.filter((p) => ids.includes(p.id) && !held.includes(p))),
    update: (id: string, patch: Partial<RawDispatch>) =>
      void Object.assign(
        held.find((p) => p.id === id)!,
        patch,
      ),
  } as unknown as DispatchRepository;
  const postsNeverLookedAt = vi.fn(async (limit: number) =>
    posts
      .filter((p) => p.status === "processed" && !p.textReader && !p.archiveLook)
      .slice(0, limit)
      .map((p) => p.id),
  );
  const look = (limit = 25, mayReread = true) =>
    lookAtArchive(
      {
        dispatches,
        verification: { postsNeverLookedAt },
        drones,
        mayRereadStale: async () => mayReread,
        article,
        record: async (e) => void events.push(e),
        now: "2026-12-31T00:00:00Z",
      },
      limit,
    );
  return { look, events, article, postsNeverLookedAt, dispatches };
}

beforeEach(resetArchiveLook);
afterEach(() => vi.unstubAllEnvs());

describe("the second look at the archive", () => {
  it("hands back a post whose article states a figure the stored text lost", async () => {
    const p = post();
    const now = `${ARTICLE}\n- Range: 150 km`;
    const { look, events } = setUp([p], { [p.url]: now });
    expect(await look()).toBe(1);
    expect(p).toMatchObject({
      status: "pending",
      reanalyze: true,
      text: now,
      archiveLook: { found: "article", before: ARTICLE },
    });
    expect(restoredText(p, p.archiveLook!.before!)).toMatchObject({
      text: ARTICLE,
      status: "pending",
      archiveLook: { found: "restored" },
    });
    expect(p.contentHash).toBeTruthy();
    expect(events).toMatchObject([
      {
        action: "archive_posts_requeued",
        reversible: true,
        targetId: "archive:2026-12-31T00:00:00Z",
      },
    ]);
  });

  it("asks again for a page it could not reach, three times in all", async () => {
    const p = post();
    const { look, article } = setUp([p]);
    article.mockResolvedValue(undefined);
    await look();
    await look();
    expect(p.archiveLook).toBeUndefined();
    await look();
    expect(p.archiveLook?.found).toBe("nothing");
    expect(article).toHaveBeenCalledTimes(3);
  });

  it("lets a new text be scanned again for instructions to a model", async () => {
    const p = post({ injectionReview: { verdict: "cleared", at: "2026-12-01T00:00:00Z" } });
    const { look } = setUp([p], { [p.url]: `${ARTICLE}\n- Range: 150 km` });
    await look();
    expect(p.injectionReview).toBeUndefined();
  });

  it("keeps the sweep from reading again what it judged not worth it", async () => {
    const p = post({ url: "https://t.me/x/1", text: "Nothing to see.", pipelineVersion: "old" });
    const { look, dispatches } = setUp([p]);
    expect(await look()).toBe(0);
    expect(requeueStale(dispatches, 25)).toBe(0);
    expect(p.status).toBe("processed");
    // One it handed back that then failed for good is the sweep's again.
    p.archiveLook = { ...p.archiveLook!, found: "figure" };
    expect(requeueStale(dispatches, 0) + Number(isStale(p))).toBe(1);
    p.archiveLook = { ...p.archiveLook, found: "nothing" };
    // The next pipeline version is another matter.
    p.archiveLook = { ...p.archiveLook!, version: "older" };
    expect(requeueStale(dispatches, 25)).toBe(1);
  });

  it("marks a post with nothing to gain, and never looks at it again", async () => {
    const p = post();
    const { look, events, article } = setUp([p], { [p.url]: `${ARTICLE}\nNo figures here.` });
    expect(await look()).toBe(0);
    expect(p).toMatchObject({
      status: "processed",
      text: ARTICLE,
      archiveLook: { found: "nothing" },
    });
    expect(await look()).toBe(0);
    expect(article).toHaveBeenCalledTimes(1);
    expect(events).toEqual([]);
  });

  it("hands back a chat post with a headline figure for a system that has none, unfetched", async () => {
    const text = "The Bober drone has a range of 1000 km.";
    const p = post({ url: "https://t.me/x/1", text, pipelineVersion: "old" });
    const { look, article } = setUp([p]);
    expect(await look()).toBe(1);
    expect(p).toMatchObject({ status: "pending", text, archiveLook: { found: "figure" } });
    expect(article).not.toHaveBeenCalled();
  });

  it("does not read a post again that the present version read", async () => {
    const text = "The Bober drone has a range of 1000 km.";
    const p = post({ url: "https://t.me/x/1", text });
    const { look } = setUp([p]);
    expect(await look()).toBe(0);
    expect(p.archiveLook?.found).toBe("nothing");
  });

  it("stops at the limit and takes the rest the next time", async () => {
    const text = "The Bober drone has a range of 1000 km.";
    const posts = ["a", "b", "c"].map((id) =>
      post({ id, url: `https://t.me/x/${id}`, text, pipelineVersion: "old" }),
    );
    const { look } = setUp(posts);
    expect(await look(2)).toBe(2);
    expect(posts.map((p) => p.status)).toEqual(["pending", "pending", "processed"]);
    expect(posts[2]!.archiveLook).toBeUndefined();
    expect(await look(2)).toBe(1);
  });

  it("leaves posts of an older version alone while their re-reading is held", async () => {
    const p = post({
      pipelineVersion: "old",
      url: "https://t.me/x/1",
      text: "The Bober drone has a range of 1000 km.",
    });
    const { look } = setUp([p]);
    expect(await look(25, false)).toBe(0);
    expect(p.archiveLook).toBeUndefined();
    expect(await look(25, true)).toBe(1);
  });

  it("does nothing when switched off, or when the run has no room", async () => {
    const { look, postsNeverLookedAt } = setUp([post()]);
    expect(await look(0)).toBe(0);
    vi.stubEnv("ARCHIVE_LOOK", "off");
    expect(await look()).toBe(0);
    expect(postsNeverLookedAt).not.toHaveBeenCalled();
  });

  it("stops asking when the archive is done", async () => {
    const { look, postsNeverLookedAt } = setUp([]);
    await look();
    await look();
    expect(postsNeverLookedAt).toHaveBeenCalledTimes(1);
    expect(postsNeverLookedAt).toHaveBeenCalledWith(LOOKS_PER_RUN);
  });
});

describe("what makes a post worth reading again", () => {
  it("takes the page's text only for the same article", () => {
    const other =
      "Another story about a ship that sailed 900 km along the coast in a storm. ".repeat(9);
    expect(sameArticle(ARTICLE, ARTICLE + "more")).toBe(true);
    expect(sameArticle(ARTICLE, other)).toBe(false);
    expect(betterText(ARTICLE, other)).toBeUndefined();
    expect(betterText(ARTICLE, null)).toBeUndefined();
  });

  it("does not count a figure the stored text already states", () => {
    expect(betterText(`${ARTICLE}It flies 40 km.`, `${ARTICLE}It flies 40 km. Really.`)).toBe(
      undefined,
    );
  });

  it("takes the page's text when a stored line with a figure lost its middle, and not for a caption", () => {
    const joined =
      "The numbers explain it. Each rocket costs about and few cost more than $20,000.";
    const whole =
      "The numbers explain it. Each rocket costs about $35,000 today, older ones $20,000, and few cost more than $20,000.";
    // The stored text has both figures already, so only the garbled line can be the reason.
    const told = `${ARTICLE}\nThe price was $35,000.`;
    expect(betterText(`${told}\n${joined}`, `${told}\n${whole}`)).toBe(`${told}\n${whole}`);
    const caption =
      "Launch of a rocket with a range of 40 km during the trials in August. Photo: army.";
    expect(betterText(`${told}\n${caption}`, told)).toBeUndefined();
  });

  it("never takes a page that lost a figure, or gained only a reading time", () => {
    const full = `${ARTICLE}\nIt has a range of 700 km and carries 30 kg.`;
    expect(betterText(full, `${ARTICLE}\nIts speed is 200 km/h.`)).toBeUndefined();
    expect(betterText(full, `${full}\n5 min read. Published 3 hours ago.`)).toBeUndefined();
    expect(betterText(full, `${full}\nIts speed is 200 km/h.`)).toBeTruthy();
    expect(betterText(full, `${full}\n- Endurance: 24 hours`)).toBeTruthy();
    const priced = `${ARTICLE}\nIt stays up for 24 hours and costs $20,000.`;
    expect(
      betterText(priced, `${ARTICLE}\nIt stays up for 24 hours.\nWingspan 3 m.`),
    ).toBeUndefined();
    expect(betterText(priced, `${ARTICLE}\nIt costs $20,000.\nWingspan 3 m.`)).toBeUndefined();
  });

  it("wants a measure the system lacks, and a system in scope", async () => {
    const text = "The Bober drone has a range of 1000 km.";
    const range = {
      key: "range",
      label: "Range",
      unit: "km",
      claims: [
        {
          id: "c",
          value: 1000,
          source: "x",
          at: "",
          verification: { state: "uncertain", checks: [] },
        },
      ],
    };
    expect(await statesMissingFigure(text, [drone()])).toBe(true);
    expect(await statesMissingFigure(text, [drone({ specs: [range] } as never)])).toBe(false);
    expect(await statesMissingFigure(text, [drone({ scope: "other" } as never)])).toBe(false);
  });
});
