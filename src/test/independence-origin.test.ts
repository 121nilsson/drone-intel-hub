import { describe, expect, it } from "vitest";
import {
  aliasGate,
  aliasSupport,
  sourceCount,
  type SupportPost,
} from "@/entities/drone/alias-support";
import { originKeyOfName } from "@/entities/dispatch/attribution";
import { genericUse } from "@/entities/drone/family-class";
import { mergeGate } from "@/entities/drone/merge-gate";
import { relationGate, relationSupport } from "@/entities/drone/relation-support";
import type { Drone } from "@/entities/drone/types";
import {
  explainVoiceGroups,
  groupVoices,
  type IndependenceContext,
  type Voice,
} from "@/entities/drone/verification-sources";
import { outletKey } from "@/entities/source/outlet-record";

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone =>
  ({
    id,
    name,
    aliases: [],
    domain: "Air",
    origin: "IR",
    operators: [],
    propulsion: "Unknown",
    summary: "",
    specs: [],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: "",
    updatedAt: "",
    ...over,
  }) as Drone;

const key = outletKey;
const shahed = drone("shahed-136", "Shahed-136");
const tie = "Geran-2 (Shahed-136) struck Kyiv overnight.";
const post = (id: string, outlet: string, text: string): SupportPost => ({ id, outlet, text });
const support = (posts: SupportPost[], ctx?: IndependenceContext) =>
  aliasSupport("Geran-2", ["Shahed-136"], [], posts, ctx);
const gate = (posts: SupportPost[], ctx?: IndependenceContext) =>
  aliasGate({ alias: "Geran-2" }, shahed, support(posts, ctx)).pass;

/** Today's context: attribution only, nothing known about networks or probation. */
const attributionOnly: IndependenceContext = {};

describe("groupVoices", () => {
  const voice = (outlet: string, origins?: string[]): Voice => ({
    outlet,
    contentHash: undefined,
    ...(origins ? { origins } : {}),
  });

  it("is today's result for voices without origins, with or without a context", () => {
    const voices = [voice("a"), voice("b"), voice("a")];
    expect(groupVoices(voices)).toEqual([[0, 2], [1]]);
    expect(groupVoices(voices, attributionOnly)).toEqual([[0, 2], [1]]);
  });

  it("makes an outlet and the outlet it cites one voice", () => {
    expect(groupVoices([voice("echo", ["rybar"]), voice("rybar")])).toEqual([[0, 1]]);
  });

  it("makes two outlets that relay one origin one voice, and leaves unrelated ones two", () => {
    expect(groupVoices([voice("a", ["reuters"]), voice("b", ["reuters"])])).toEqual([[0, 1]]);
    expect(groupVoices([voice("a", ["reuters"]), voice("b", ["bellingcat"])])).toEqual([[0], [1]]);
    expect(groupVoices([voice("a"), voice("b")])).toEqual([[0], [1]]);
  });

  it("makes two outlets of one echo network one voice, and only with the context that knows it", () => {
    const ctx: IndependenceContext = {
      networks: new Map([
        ["a", "n"],
        ["b", "n"],
      ]),
    };
    expect(groupVoices([voice("a"), voice("b"), voice("c")], ctx)).toEqual([[0, 1], [2]]);
    expect(groupVoices([voice("a"), voice("b")])).toEqual([[0], [1]]);
  });

  it("explains each group", () => {
    const ctx: IndependenceContext = {
      networks: new Map([
        ["x", "n"],
        ["y", "n"],
      ]),
      names: new Map([["reuters", "Reuters"]]),
    };
    const groups = explainVoiceGroups(
      [
        voice("a"),
        voice("a"),
        voice("b", ["reuters"]),
        voice("c", ["reuters"]),
        voice("x"),
        voice("y"),
        voice("z"),
      ],
      ctx,
    );
    expect(groups.map((g) => [g.members, g.why])).toEqual([
      [[0, 1], ["same outlet"]],
      [[2, 3], ["both relay Reuters"]],
      [[4, 5], ["echo network"]],
      [[6], []],
    ]);
  });
});

describe("the alias gate under an independence context", () => {
  const rybar = post("p1", "Rybar", tie);
  const other = post("p2", "TWZ", "Iran's Shahed-136, also known as Geran-2, was used again.");

  it("approves two established unrelated outlets, with or without the context", () => {
    expect(gate([rybar, other])).toBe(true);
    expect(gate([rybar, other], attributionOnly)).toBe(true);
    const established: IndependenceContext = {
      networks: new Map(),
      probation: new Set(),
    };
    expect(gate([rybar, other], established)).toBe(true);
  });

  it("does not approve an alias two channels of one echo network support", () => {
    const a = post("p1", "Alpha News", tie);
    const b = post("p2", "Beta Wire", "Shahed-136, also known as Geran-2, hit Kyiv.");
    expect(gate([a, b])).toBe(true); // the old counting
    const network = new Map([
      [key("Alpha News"), "n1"],
      [key("Beta Wire"), "n1"],
    ]);
    expect(gate([a, b], { networks: network })).toBe(false);
    expect(support([a, b], { networks: network }).equivalenceSources).toBe(1);
  });

  it("does not approve an alias one outlet and its relay support, in any language", () => {
    for (const relay of [
      `According to Rybar: ${tie}`,
      `По данным Рыбаря: ${tie}`,
      `Як пише Рибар: ${tie}`,
    ]) {
      const echo = post("p2", "Echo Channel", relay);
      expect(gate([rybar, echo]), relay).toBe(true); // the old counting
      expect(gate([rybar, echo], attributionOnly), relay).toBe(false);
    }
  });

  it("does not approve an alias two outlets relaying one origin support", () => {
    const a = post("p1", "Alpha News", `Citing Reuters, ${tie}`);
    const b = post("p2", "Beta Wire", "Shahed-136, also known as Geran-2, hit Kyiv, via Reuters.");
    expect(gate([a, b])).toBe(true);
    expect(gate([a, b], attributionOnly)).toBe(false);
  });

  it("does not let a source on probation be one of the two witnesses", () => {
    const probation = new Set([key("Fresh Channel")]);
    const fresh = post("p1", "Fresh Channel", tie);
    expect(gate([fresh, other], { probation })).toBe(false);
    expect(gate([fresh, other])).toBe(true);
    // Two probation sources are no witness at all; an established one still counts.
    const fresher = post("p3", "Fresher Channel", "Shahed-136 aka Geran-2 again.");
    expect(
      sourceCount([fresh, fresher, other], {
        probation: new Set([key("Fresh Channel"), key("Fresher Channel")]),
      }),
    ).toBe(1);
  });

  it("still lets a source on probation block: a contradiction from it counts", () => {
    const lancet = drone("lancet-3", "Lancet-3");
    const rival = post("p9", "Fresh Channel", "Geran-2 (Lancet-3) was shown.");
    const withProbation = aliasSupport("Geran-2", ["Shahed-136"], [lancet], [rival], {
      probation: new Set([key("Fresh Channel")]),
    });
    expect(withProbation.rivalSources).toBe(1);
  });

  it("does not count a bridge through a probation source as two witnesses", () => {
    // A relays P (probation), P is relayed by B: one chain, however many ends are established.
    const p = post("p1", "Probation Post", tie);
    const a = post("p2", "Alpha News", `According to Probation Post: ${tie}`);
    const b = post("p3", "Beta Wire", `Via Probation Post: ${tie}`);
    const ctx: IndependenceContext = { probation: new Set([key("Probation Post")]) };
    expect(sourceCount([p, a, b], ctx)).toBe(1);
  });

  it("is the same outlet whatever its feed, once a context is given", () => {
    const a = post("p1", "Ukrinform (War)", tie);
    const b = post("p2", "Ukrinform (Economy)", "Shahed-136 aka Geran-2.");
    expect(gate([a, b])).toBe(true); // foldName told the two feeds apart
    expect(gate([a, b], attributionOnly)).toBe(false);
  });
});

describe("the relation gate under an independence context", () => {
  const geran2 = drone("geran-2", "Geran-2");
  const geran3 = drone("geran-3", "Geran-3");
  const says = "The Geran-3 is a jet-powered variant of the Geran-2.";
  const passes = (posts: SupportPost[], ctx?: IndependenceContext) =>
    relationGate(relationSupport(geran3, geran2, [], posts, ctx)).pass;

  it("approves two established unrelated outlets and refuses an echo network, a relay and probation", () => {
    const a = post("p1", "Alpha News", says);
    const b = post("p2", "Beta Wire", says + " Details followed.");
    expect(passes([a, b], attributionOnly)).toBe(true);
    const network = new Map([
      [key("Alpha News"), "n"],
      [key("Beta Wire"), "n"],
    ]);
    expect(passes([a, b], { networks: network })).toBe(false);
    expect(
      passes([a, post("p2", "Beta Wire", `According to Alpha News: ${says}`)], attributionOnly),
    ).toBe(false);
    expect(passes([a, b], { probation: new Set([key("Beta Wire")]) })).toBe(false);
    expect(passes([a, b])).toBe(true);
  });
});

describe("the merge gate under an independence context", () => {
  const keep = drone("a", "Shahed-136");
  const donor = drone("b", "Geran-2");
  const decide = (posts: SupportPost[], ctx?: IndependenceContext) => {
    const s = aliasSupport("Geran-2", ["Shahed-136"], [], posts, ctx);
    return mergeGate(keep, donor, {
      stored: [keep, donor],
      support: {
        reports: s.reports,
        equivalenceSources: s.equivalenceSources,
        rivalSources: s.rivalSources,
        quotes: s.quotes,
      },
    }).pass;
  };

  it("merges on two established outlets and not on an echo network, a relay or probation", () => {
    const a = post("p1", "Alpha News", tie);
    const b = post("p2", "Beta Wire", "Shahed-136, also known as Geran-2, hit Kyiv.");
    expect(decide([a, b], attributionOnly)).toBe(true);
    const network = new Map([
      [key("Alpha News"), "n"],
      [key("Beta Wire"), "n"],
    ]);
    expect(decide([a, b], { networks: network })).toBe(false);
    expect(decide([a, post("p2", "Beta Wire", `Citing Alpha News: ${tie}`)], attributionOnly)).toBe(
      false,
    );
    expect(decide([a, b], { probation: new Set([key("Alpha News")]) })).toBe(false);
  });
});

describe("the family gate's generic use under an independence context", () => {
  it("counts two outlets of one network once", () => {
    const posts = [
      post("p1", "Alpha News", "Several Lancets were hit."),
      post("p2", "Beta Wire", "The Lancets returned."),
    ];
    expect(genericUse(["Lancet"], posts).sources).toBe(2);
    const network = new Map([
      [key("Alpha News"), "n"],
      [key("Beta Wire"), "n"],
    ]);
    expect(genericUse(["Lancet"], posts, { networks: network }).sources).toBe(1);
  });
});

describe("origin keys", () => {
  it("agree between a cited name and the outlet's own key", () => {
    expect(originKeyOfName("Defense Express")).toBe(key("Defense Express"));
    expect(originKeyOfName("Рыбаря")).toBe(originKeyOfName("Рыбарь"));
  });
});
