import { describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { simHash64 } from "@/entities/dispatch/simhash";
import { NO_SIGNAL_STORED } from "@/entities/source/cadence";
import {
  BLOCKED_HOSTS,
  PROBATION_MS,
  extractCitations,
  findCandidates,
  onProbation,
  probationVerdict,
} from "@/entities/source/discovery";
import { probeDue } from "@/entities/source/health";
import { SEED_SOURCES } from "@/entities/source/seed";
import type { MonitoredSource } from "@/entities/source/types";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const DAY = 86_400_000;

const src = (id: string, name: string, over: Partial<MonitoredSource> = {}): MonitoredSource => ({
  id,
  name,
  platform: "RSS",
  handle: `https://${id}.example.net/feed`,
  domain: "Multi",
  notes: "",
  autoSync: true,
  ...over,
});

const ALPHA = src("alpha", "Alpha Wire");
const BETA = src("beta", "Beta Post");
const GAMMA = src("gamma", "Gamma Daily", { platform: "Telegram", handle: "@gammadaily" });
const SOURCES = [ALPHA, BETA, GAMMA];

let n = 0;
const post = (source: MonitoredSource, text: string, over: Partial<RawDispatch> = {}) => {
  n++;
  return {
    id: `${source.id}|p${n}`,
    sourceId: source.id,
    sourceName: source.name,
    externalId: `p${n}`,
    url: `https://${source.id}.example.net/story-${n}`,
    text,
    createdAt: new Date(NOW - 3 * DAY - n * 1000).toISOString(),
    status: "processed",
    // A distinct story per post, so no two are mistaken for reposts.
    contentHash: simHash64(
      Array.from({ length: 40 }, (_, i) => `w${(n * 7919 + i * 104729) % 1000003}`).join(" "),
    ),
    ...over,
  } satisfies RawDispatch;
};

const CHAN = "Interceptor drones shown at t.me/dronewatchua today";

describe("findCandidates: the gate", () => {
  it("qualifies a channel cited three times by two monitored outlets, with the evidence", () => {
    const posts = [
      post(ALPHA, CHAN),
      post(ALPHA, "Another interceptor drone clip, see t.me/dronewatchua"),
      post(BETA, "Footage via https://t.me/s/dronewatchua of a Shahed intercept"),
    ];
    const [c, ...rest] = findCandidates(posts, SOURCES, { now: NOW });
    expect(rest).toEqual([]);
    expect(c).toMatchObject({
      key: "tg:dronewatchua",
      platform: "Telegram",
      handle: "@dronewatchua",
      citations: 3,
      outlets: 2,
      citedBy: ["Alpha Wire", "Beta Post"],
    });
    expect(c!.sample).toHaveLength(3);
  });

  it("does not qualify two citations from two outlets, or many from one outlet", () => {
    const two = [post(ALPHA, CHAN), post(BETA, CHAN + " again")];
    expect(findCandidates(two, SOURCES, { now: NOW })).toEqual([]);
    const oneOutlet = [post(ALPHA, CHAN), post(ALPHA, CHAN + " b"), post(ALPHA, CHAN + " c")];
    expect(findCandidates(oneOutlet, SOURCES, { now: NOW })).toEqual([]);
  });

  it("does not count a repost as a second citer", () => {
    const text =
      "Long report on interceptor drones, the channel t.me/dronewatchua published it first";
    const hash = simHash64(text);
    const posts = [
      post(ALPHA, text, { contentHash: hash }),
      post(BETA, text, { contentHash: hash }),
      post(ALPHA, CHAN + " and one more"),
    ];
    // Three posts, two outlets, but the two outlets carry the same text: one voice.
    expect(findCandidates(posts, SOURCES, { now: NOW })).toEqual([]);
  });

  it("counts a repost cluster as one citation", () => {
    const text = "Interceptor drone report quoting t.me/dronewatchua at length";
    const hash = simHash64(text);
    const posts = [
      post(ALPHA, text, { contentHash: hash }),
      post(ALPHA, text, { contentHash: hash }),
      post(BETA, CHAN),
    ];
    expect(findCandidates(posts, SOURCES, { now: NOW })).toEqual([]);
  });

  it("never counts duplicate stubs, irrelevant posts, old posts or unmonitored citers", () => {
    const base = [post(ALPHA, CHAN), post(BETA, CHAN + " b")];
    const bad = [
      post(ALPHA, CHAN + " dup", { status: "duplicate" }),
      post(BETA, CHAN + " noise", { status: "irrelevant" }),
      post(BETA, CHAN + " old", { createdAt: new Date(NOW - 40 * DAY).toISOString() }),
      post(src("ghost", "Ghost Feed"), CHAN + " from a source nobody follows"),
    ];
    expect(findCandidates([...base, ...bad], SOURCES, { now: NOW })).toEqual([]);
    // A queued post is relevant, as the Sources page counts it.
    const queued = post(BETA, CHAN + " queued", { status: "pending", outcome: "queued" });
    expect(findCandidates([...base, queued], SOURCES, { now: NOW })).toHaveLength(1);
  });

  it("does not let a source on probation, a withdrawn one or one that is off vouch for a candidate", () => {
    const marker = {
      at: "2026-12-01T00:00:00Z",
      citations: 3,
      citedBy: ["Alpha Wire", "Beta Post"],
      sample: [],
      probationUntil: new Date(NOW + 5 * DAY).toISOString(),
    };
    const probation = src("probe", "Probation Feed", { discovered: marker });
    const withdrawn = src("gone", "Gone Feed", {
      autoSync: false,
      discovered: { ...marker, withdrawnAt: "2026-12-05T00:00:00Z" },
    });
    const off = src("off", "Switched Off", { autoSync: false });
    const all = [ALPHA, probation, withdrawn, off];
    const posts = [
      post(ALPHA, CHAN),
      post(probation, CHAN + " b"),
      post(probation, CHAN + " c"),
      post(withdrawn, CHAN + " d"),
      post(off, CHAN + " e"),
    ];
    expect(findCandidates(posts, all, { now: NOW })).toEqual([]);
    // A confirmed discovered source has earned the vote.
    const confirmed = src("conf", "Confirmed Feed", {
      discovered: { ...marker, confirmedAt: "2026-12-08T00:00:00Z" },
    });
    const withConfirmed = [post(ALPHA, CHAN), post(confirmed, CHAN + " b"), post(confirmed, CHAN)];
    expect(findCandidates(withConfirmed, [ALPHA, confirmed], { now: NOW })).toHaveLength(1);
  });
});

describe("findCandidates: exclusions", () => {
  const three = (text: string) => [
    post(ALPHA, text),
    post(BETA, text + " b"),
    post(BETA, text + " c"),
  ];

  it("excludes a monitored Telegram channel by handle, however it is written", () => {
    expect(findCandidates(three("see t.me/gammadaily"), SOURCES, { now: NOW })).toEqual([]);
    expect(findCandidates(three("via @GammaDaily"), SOURCES, { now: NOW })).toEqual([]);
    const byUrl = [
      ...SOURCES,
      src("x", "X", { platform: "Telegram", handle: "https://t.me/s/dronewatchua" }),
    ];
    expect(findCandidates(three(CHAN), byUrl, { now: NOW })).toEqual([]);
  });

  it("excludes a monitored host, with or without www and for its subdomains", () => {
    const text = "Details at https://www.alpha.example.net/story-9 about interceptor drones";
    expect(findCandidates(three(text), SOURCES, { now: NOW })).toEqual([]);
    const sub = "Details at https://news.beta.example.net/a about interceptor drones";
    expect(findCandidates(three(sub), SOURCES, { now: NOW })).toEqual([]);
  });

  it("finds a web outlet nobody follows, by host", () => {
    const text = "Analysis at https://www.droneanalysis.example.org/report-1 on interceptor drones";
    const [c] = findCandidates(three(text), SOURCES, { now: NOW });
    expect(c).toMatchObject({ key: "droneanalysis.example.org", platform: "Web", citations: 3 });
  });

  it("excludes blocked hosts: social, video, shorteners, CDNs, stores, reference, search", () => {
    for (const host of [
      "facebook.com",
      "www.youtube.com",
      "youtu.be",
      "bit.ly",
      "t.co",
      "pbs.twimg.com",
      "d1234.cloudfront.net",
      "apps.apple.com",
      "en.wikipedia.org",
      "www.google.com",
    ])
      expect(
        findCandidates(three(`Clip at https://${host}/watch?v=1 of interceptor drones`), SOURCES, {
          now: NOW,
        }),
        host,
      ).toEqual([]);
    expect(BLOCKED_HOSTS).toContain("wikipedia.org");
  });

  it("excludes keys the loop turned down or lost to an analyst, and every seeded source", () => {
    const excluded = new Set(["tg:dronewatchua"]);
    expect(findCandidates(three(CHAN), SOURCES, { now: NOW, excludedKeys: excluded })).toEqual([]);
    const seeded = SEED_SOURCES.find((s) => s.platform === "Telegram")!;
    const handle = seeded.handle.replace(/^@/, "");
    expect(findCandidates(three(`see t.me/${handle}`), SOURCES, { now: NOW })).toHaveLength(1);
    expect(
      findCandidates(three(`see t.me/${handle}`), SOURCES, { now: NOW, seedSources: SEED_SOURCES }),
    ).toEqual([]);
  });

  it("does not count a post that cites its own outlet or a sister channel its record names", () => {
    const sister = src("net", "Network Main", {
      platform: "Telegram",
      handle: "@networkmain",
      notes: "Sister channel: @networkreserve",
    });
    const own = [
      post(GAMMA, "More at t.me/gammadaily and @gammadaily"),
      post(GAMMA, "https://gamma.example.net/x t.me/gammadaily"),
      post(ALPHA, "Our own page https://alpha.example.net/story-1 about drones", {
        url: "https://alpha.example.net/story-1",
      }),
    ];
    expect(findCandidates(own, SOURCES, { now: NOW })).toEqual([]);
    const posts = [
      post(sister, "Backup on @networkreserve for the interceptor drone clips"),
      post(sister, "Also @networkreserve, interceptor drones"),
      post(BETA, "interceptor drones, see t.me/networkreserve"),
    ];
    // Two citations from Network Main name its own sister channel: only Beta's counts.
    expect(findCandidates(posts, [...SOURCES, sister], { now: NOW })).toEqual([]);
  });

  it("ranks by independent outlets, then citations", () => {
    const delta = src("delta", "Delta Report");
    const text = (h: string) => `Interceptor drone footage on t.me/${h}`;
    const posts = [
      post(ALPHA, text("chanone")),
      post(BETA, text("chanone")),
      post(delta, text("chanone")),
      post(ALPHA, text("chantwo")),
      post(ALPHA, text("chantwo") + " b"),
      post(ALPHA, text("chantwo") + " c"),
      post(BETA, text("chantwo")),
      post(ALPHA, text("chanthree")),
      post(BETA, text("chanthree")),
      post(BETA, text("chanthree") + " b"),
    ];
    const keys = findCandidates(posts, [...SOURCES, delta], { now: NOW }).map((c) => c.key);
    expect(keys).toEqual(["tg:chanone", "tg:chantwo", "tg:chanthree"]);
  });
});

describe("extractCitations", () => {
  it("reads t.me and t.me/s links in any post, and @handles only in Telegram posts", () => {
    const text = "Via t.me/chanalpha and https://t.me/s/chanbeta/12, also @chancharlie.";
    expect(extractCitations(text, { telegram: false })).toEqual({
      channels: ["chanalpha", "chanbeta"],
      hosts: [],
    });
    expect(extractCitations(text, { telegram: true }).channels.sort()).toEqual([
      "chanalpha",
      "chanbeta",
      "chancharlie",
    ]);
  });

  it("ignores emails, bots, invite links and short or reserved handles", () => {
    const text =
      "mail me@dronewatch.org, @helperbot, t.me/joinchat, t.me/+abc123, @abcd, t.me/addstickers/x";
    expect(extractCitations(text, { telegram: true }).channels).toEqual([]);
  });

  it("refuses hosts that point at the server's own network", () => {
    const text =
      "http://localhost/admin http://192.168.1.5/x http://10.0.0.1/ http://intranet/ http://db.internal/x https://real.example.org/a";
    expect(extractCitations(text, { telegram: false }).hosts).toEqual(["real.example.org"]);
  });
});

describe("probation", () => {
  const marker = (over = {}) => ({
    at: new Date(NOW - 2 * DAY).toISOString(),
    citations: 3,
    citedBy: ["Alpha Wire", "Beta Post"],
    sample: [],
    probationUntil: new Date(NOW + (PROBATION_MS - 2 * DAY)).toISOString(),
    ...over,
  });
  const found = (over: Partial<MonitoredSource> = {}) =>
    src("found", "Found", { discovered: marker(), ...over });

  it("onProbation is true until the source is confirmed, and false for a source nobody found", () => {
    expect(onProbation(src("plain", "Plain"), NOW)).toBe(false);
    expect(onProbation(found(), NOW)).toBe(true);
    // Past probationUntil but not yet confirmed by the loop: still no vote.
    expect(
      onProbation(found({ discovered: marker({ probationUntil: "2026-01-01T00:00:00Z" }) }), NOW),
    ).toBe(true);
    expect(
      onProbation(found({ discovered: marker({ withdrawnAt: "2026-12-10T00:00:00Z" }) }), NOW),
    ).toBe(true);
    expect(
      onProbation(found({ discovered: marker({ confirmedAt: "2026-12-10T00:00:00Z" }) }), NOW),
    ).toBe(false);
  });

  it("withdraws a source with the no-signal record, or one whose probation ends empty; confirms yield", () => {
    expect(probationVerdict(found(), { stored: NO_SIGNAL_STORED, relevant: 0 }, NOW)).toMatchObject(
      {
        action: "withdraw",
      },
    );
    expect(probationVerdict(found(), { stored: NO_SIGNAL_STORED - 1, relevant: 0 }, NOW)).toEqual({
      action: "wait",
    });
    expect(probationVerdict(found(), { stored: 50, relevant: 1 }, NOW)).toEqual({ action: "wait" });
    const ended = found({
      discovered: marker({ probationUntil: new Date(NOW - 1000).toISOString() }),
    });
    expect(probationVerdict(ended, undefined, NOW)).toMatchObject({ action: "withdraw" });
    expect(probationVerdict(ended, { stored: 8, relevant: 0 }, NOW)).toMatchObject({
      action: "withdraw",
    });
    expect(probationVerdict(ended, { stored: 8, relevant: 2 }, NOW)).toEqual({ action: "confirm" });
  });

  it("leaves alone a source an analyst switched off, a withdrawn one, a confirmed one and any source without the marker", () => {
    const zero = { stored: 99, relevant: 0 };
    expect(probationVerdict(found({ autoSync: false }), zero, NOW)).toEqual({ action: "wait" });
    expect(
      probationVerdict(found({ discovered: marker({ withdrawnAt: "x" }) }), zero, NOW),
    ).toEqual({ action: "wait" });
    expect(
      probationVerdict(found({ discovered: marker({ confirmedAt: "x" }) }), zero, NOW),
    ).toEqual({ action: "wait" });
    expect(probationVerdict(src("plain", "Plain"), zero, NOW)).toEqual({ action: "wait" });
  });

  it("the weekly probe never revives a withdrawn discovered source", () => {
    // The loop's own patch: autoSync off, no disabledReason.
    const withdrawn = found({
      autoSync: false,
      discovered: marker({ withdrawnAt: "2026-12-10T00:00:00Z" }),
    });
    expect(probeDue(withdrawn, NOW)).toBe(false);
    // Even if a failure streak later wrote a reason onto it.
    expect(probeDue({ ...withdrawn, disabledReason: "Turned off: HTTP 403" }, NOW)).toBe(false);
    // An ordinary system-disabled source is still probed.
    expect(
      probeDue(src("p", "P", { autoSync: false, disabledReason: "Turned off: HTTP 403" }), NOW),
    ).toBe(true);
  });
});
