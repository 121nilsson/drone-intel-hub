// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  controlError,
  JURY_MIN_CONTROLS,
  juryControls,
  juryDraw,
  juryItems,
  juryPrompt,
  juryWithdraws,
  modelFamily,
  readerStanding,
  readJuryReply,
  type JuryItem,
} from "@/entities/drone/identity-jury";
import type { AliasClaim, Drone } from "@/entities/drone/types";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import { runJury } from "@/shared/infra/identity/jury.server";
import { setServerServices } from "@/shared/infra/server-services.server";
import { ask } from "@/shared/infra/verification/entailment.server";
import { identityLoopSetup } from "./fixtures/identity-loop";

vi.mock("@/shared/infra/verification/entailment.server", async (original) => ({
  ...(await original<typeof import("@/shared/infra/verification/entailment.server")>()),
  ask: vi.fn(),
}));
vi.mock("@/shared/infra/ai-providers", async (original) => ({
  ...(await original<typeof import("@/shared/infra/ai-providers")>()),
  getAvailableProviders: () => [
    { name: "deeprelay", baseUrl: "", apiKeyEnv: "", defaultModel: "" },
  ],
  getProviderModel: (_p: unknown, tier: string) =>
    tier === "tier1" ? "deeprelay/deepseek-v4.1-flash" : "deeprelay/glm-5.3-flash",
}));

const NOW = new Date("2026-12-09T05:40:00Z");
const AT = NOW.toISOString();

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "RU",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

const autoAlias = (alias: string): AliasClaim =>
  ({
    id: `alias-${alias.toLowerCase().replace(/\W+/g, "")}`,
    alias,
    status: "verified",
    firstSeen: "2026-01-01T00:00:00.000Z",
    auto: {
      at: "2026-12-01T00:00:00.000Z",
      reports: 3,
      equivalenceSources: 2,
      rivalSources: 0,
      quotes: [],
    },
  }) as unknown as AliasClaim;

const SENTENCE = "The Kub is a different loitering munition from the Lancet, built by ZALA.";
const post = (id: string, text: string): VerificationPostRow => ({
  id,
  sourceName: "Outlet",
  url: null,
  text,
  contentHash: null,
});

/** A past run in which both readers answered enough controls without an error. */
const earned = (): AutonomyEvent => ({
  id: "past",
  at: "2026-12-05T05:40:00.000Z",
  action: "identity_jury_run",
  actor: "identity:jury",
  actorKind: "system",
  targetCollection: "drones",
  targetId: "catalogue",
  reversible: false,
  after: {
    checked: [],
    controls: {
      "deeprelay:deeprelay/deepseek-v4.1-flash": { decided: 40, errors: 0 },
      "deeprelay:deeprelay/glm-5.3-flash": { decided: 40, errors: 0 },
    },
  },
});

const answering = (byModel: Record<string, { answer: string; quote: string }>) =>
  vi.mocked(ask).mockImplementation(async (reader) => ({
    ok: true,
    content: JSON.stringify(byModel[reader.model] ?? { answer: "unclear", quote: "" }),
  }));

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(ask).mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  setServerServices(null);
});

describe("the readers' question", () => {
  it("is blind: it names the two entries and the reports, never the decision", () => {
    const { prompt, system } = juryPrompt(
      { name: "Lancet", aliases: ["Kub"], figures: ["Range: 40 km"] },
      { name: "Kub", aliases: [], figures: [] },
      [{ text: SENTENCE }],
    );
    const text = `${system}\n${prompt}`.toLowerCase();
    for (const word of ["merge", "alias", "split", "withdraw", "control", "decision"])
      expect(text).not.toContain(word);
    expect(prompt).toContain("Entry A: Lancet");
    expect(prompt).toContain(SENTENCE);
  });

  it("reads a reply strictly and checks the quote against the reports", () => {
    const posts = [{ text: SENTENCE }];
    expect(readJuryReply({ answer: "different", quote: SENTENCE }, posts)).toMatchObject({
      answer: "different",
      quoted: true,
    });
    expect(
      readJuryReply({ answer: "different", quote: "A sentence nobody wrote here." }, posts),
    ).toMatchObject({ quoted: false });
    expect(readJuryReply({ answer: "maybe" }, posts).answer).toBe("unclear");
  });

  it("withdraws only when both voting readers give the answer with a real quote", () => {
    const yes = { answer: "different" as const, quoted: true };
    expect(juryWithdraws([yes, yes], "different", 2)).toBe(true);
    expect(juryWithdraws([yes, { ...yes, quoted: false }], "different", 2)).toBe(false);
    expect(juryWithdraws([yes, { answer: "variant", quoted: true }], "different", 2)).toBe(false);
    expect(juryWithdraws([yes], "different", 1)).toBe(false);
  });
});

describe("controls and standing", () => {
  it("builds hard negatives from numbered siblings and positives from an analyst's alias", () => {
    const confirmed = {
      id: "alias-geran2",
      alias: "Герань-2",
      status: "verified",
      firstSeen: AT,
      review: { verdict: "confirmed", at: AT, by: "analyst" },
    } as unknown as AliasClaim;
    const controls = juryControls(
      [
        drone("geran-2", "Geran-2", { aliasClaims: [confirmed] }),
        drone("geran-3", "Geran-3"),
        drone("shahed-136", "Shahed-136"),
      ],
      "2026-12-09",
      10,
    );
    expect(controls.map((c) => [c.expect, c.why])).toEqual([
      ["negative", "numbered siblings"],
      ["positive", "an alias an analyst confirmed"],
    ]);
    expect(controlError({ expect: "negative" }, { answer: "same", quoted: true })).toBe(true);
    expect(controlError({ expect: "positive" }, { answer: "different", quoted: true })).toBe(true);
    expect(
      controlError({ expect: "positive" }, { answer: "unclear", quoted: false }),
    ).toBeUndefined();
  });

  it("gives a reader a vote only when its control error bound is under budget", () => {
    expect(readerStanding({ decided: JURY_MIN_CONTROLS - 1, errors: 0 }).votes).toBe(false);
    expect(readerStanding({ decided: 40, errors: 0 }).votes).toBe(true);
    expect(readerStanding({ decided: 40, errors: 4 }).votes).toBe(false);
  });

  it("tells model families apart", () => {
    expect(modelFamily("deeprelay/deepseek-v4.1-flash")).toBe("deepseek");
    expect(modelFamily("deeprelay/glm-5.3-flash")).toBe("glm");
    expect(modelFamily("openai/gpt-oss-120b")).toBe("gpt");
  });

  it("reads cautioned decisions first, and none checked before", () => {
    const item = (key: string, cautioned: boolean): JuryItem =>
      ({ key, cautioned, at: AT }) as unknown as JuryItem;
    const drawn = juryDraw(
      [item("a", false), item("b", true), item("c", false)],
      new Set(["c"]),
      "2026-12-09",
      5,
    ).map((i) => i.key);
    expect(drawn).toEqual(["b", "a"]);
  });

  it("offers each automatic decision in force, and nothing an analyst ruled on", () => {
    const reviewed = {
      ...autoAlias("Kub"),
      review: { verdict: "confirmed", at: AT, by: "analyst" },
    };
    const items = juryItems([
      drone("lancet", "Lancet", { aliasClaims: [autoAlias("Kub"), reviewed as AliasClaim] }),
    ]);
    expect(items.map((i) => [i.key, i.withdrawOn])).toEqual([
      ["alias:lancet/alias-kub", "different"],
    ]);
  });
});

describe("runJury", () => {
  const lancet = () =>
    drone("lancet", "Lancet", { aliases: ["Kub"], aliasClaims: [autoAlias("Kub")] });
  const reports = { Kub: [post("p1", SENTENCE)] };
  const bothDifferent = {
    "deeprelay/deepseek-v4.1-flash": { answer: "different", quote: SENTENCE },
    "deeprelay/glm-5.3-flash": { answer: "different", quote: SENTENCE },
  };

  it("only measures while the readers have not earned a vote", async () => {
    const env = await identityLoopSetup([lancet()], { reports, at: AT });
    answering(bothDifferent);
    const r = await runJury({ now: NOW });
    expect(r).toMatchObject({ ran: true, checked: 1, withdrawn: [] });
    expect(r.reason).toMatch(/measuring only/);
    expect((await env.stored("lancet"))?.aliasClaims?.[0]?.auto?.revokedAt).toBeUndefined();
    expect(env.events.map((e) => e.action)).toEqual(["identity_jury_run"]);
  });

  it("withdraws through the loop's own withdrawal when both voting readers say so", async () => {
    const env = await identityLoopSetup([lancet()], { reports, at: AT, history: [earned()] });
    answering(bothDifferent);
    const r = await runJury({ now: NOW });
    expect(r.withdrawn).toEqual(["alias:lancet/alias-kub"]);
    expect((await env.stored("lancet"))?.aliasClaims?.[0]?.auto?.revokedAt).toBe(AT);
    expect(env.events.map((e) => [e.action, e.actor])).toEqual([
      ["alias_auto_unapplied", "identity:jury"],
      ["identity_jury_run", "identity:jury"],
    ]);
    expect(JSON.stringify(await env.all())).not.toMatch(/"by":"analyst"/);
  });

  it("changes nothing when one reader disagrees", async () => {
    const env = await identityLoopSetup([lancet()], { reports, at: AT, history: [earned()] });
    answering({
      ...bothDifferent,
      "deeprelay/glm-5.3-flash": { answer: "same", quote: SENTENCE },
    });
    expect((await runJury({ now: NOW })).withdrawn).toEqual([]);
    expect((await env.stored("lancet"))?.aliasClaims?.[0]?.auto?.revokedAt).toBeUndefined();
  });

  it("does not count a decision as checked when no reader answered", async () => {
    const env = await identityLoopSetup([lancet()], { reports, at: AT, history: [earned()] });
    vi.mocked(ask).mockResolvedValue({ ok: false, outage: true });
    expect(await runJury({ now: NOW })).toMatchObject({
      checked: 0,
      reason: "no reader answered about 1 decision(s)",
    });
    expect(env.events.at(-1)!.after).toMatchObject({ checked: [] });
  });

  it("does not count a decision as checked when the second of two calls is refused for the day", async () => {
    await identityLoopSetup([lancet()], { reports, at: AT, history: [earned()] });
    answering(bothDifferent);
    vi.mocked(ask)
      .mockResolvedValueOnce({ ok: true, content: "{}" })
      .mockResolvedValueOnce({ ok: false, outage: true, loopSpent: true });
    expect(await runJury({ now: NOW })).toMatchObject({
      checked: 0,
      reason: expect.stringContaining("share of the day"),
    });
  });

  it("reads the next decision when no reader answers about one", async () => {
    // One that never gets an answer is drawn again every day: it must not keep the brake off the rest.
    const two = drone("lancet", "Lancet", {
      aliases: ["Kub", "Buk"],
      aliasClaims: [autoAlias("Kub"), autoAlias("Buk")],
    });
    await identityLoopSetup([two], {
      reports: { ...reports, Buk: [post("p2", SENTENCE)] },
      at: AT,
      history: [earned()],
    });
    answering(bothDifferent);
    vi.mocked(ask)
      .mockResolvedValueOnce({ ok: false, outage: false })
      .mockResolvedValueOnce({ ok: false, outage: false });
    const r = await runJury({ now: NOW });
    expect(r.checked).toBe(1);
    expect(r.withdrawn).toHaveLength(1);
  });

  it("does not ask again about a decision checked in the window", async () => {
    const past = {
      ...earned(),
      after: { ...(earned().after as object), checked: ["alias:lancet/alias-kub"] },
    };
    await identityLoopSetup([lancet()], { reports, at: AT, history: [past as AutonomyEvent] });
    answering(bothDifferent);
    expect((await runJury({ now: NOW })).checked).toBe(0);
  });

  it("records each reader's control answers for its later vote", async () => {
    const env = await identityLoopSetup(
      [drone("geran-2", "Geran-2"), drone("geran-3", "Geran-3")],
      {
        reports: { "Geran-3": [post("p2", "Geran-3 is a jet-powered successor to the Geran-2.")] },
        at: AT,
      },
    );
    answering({
      "deeprelay/deepseek-v4.1-flash": { answer: "same", quote: "" },
      "deeprelay/glm-5.3-flash": { answer: "variant", quote: "" },
    });
    const r = await runJury({ now: NOW });
    expect(r.controls).toBe(1);
    expect(env.events[0]?.after).toMatchObject({
      controls: {
        "deeprelay:deeprelay/deepseek-v4.1-flash": { decided: 1, errors: 1 },
        "deeprelay:deeprelay/glm-5.3-flash": { decided: 1, errors: 0 },
      },
    });
  });

  it("does not run with two readers of one family, or switched off", async () => {
    await identityLoopSetup([lancet()], { reports, at: AT });
    vi.stubEnv("JURY_READERS", "deeprelay:deeprelay/glm-5.3-flash,deeprelay:deeprelay/glm-4");
    expect((await runJury({ now: NOW })).reason).toMatch(/different model families/);
    vi.stubEnv("IDENTITY_JURY", "off");
    expect((await runJury({ now: NOW })).reason).toBe("switched off");
    expect(ask).not.toHaveBeenCalled();
  });
});
