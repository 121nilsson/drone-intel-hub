import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ chatCompletionOnce: vi.fn() }));

vi.mock("@/shared/infra/postgres/db.server", () => ({
  dbConfigured: () => false,
  db: () => {
    throw new Error("the database driver must not be touched");
  },
}));
vi.mock("@/shared/infra/autonomy/ledger.server", () => ({
  recordAutonomyEvent: vi.fn(async () => {}),
  recordVerificationRunEvent: vi.fn(async () => {}),
}));
vi.mock("@/shared/infra/ai-proxy.server", () => ({
  chatCompletionOnce: hoisted.chatCompletionOnce,
  visionReaders: () => [],
}));
vi.mock("@/shared/infra/ai-providers", () => ({
  getAvailableProviders: () => [{ name: "groq" }],
  getProviderModel: () => "reader-model",
}));

import {
  ENTAILMENT_VERSION,
  lostQuote,
  readEntailmentReply,
  readingOrder,
  textHash,
} from "@/entities/drone/entailment";
import { evidenceCheck } from "@/entities/drone/verification-evidence";
import type { ClaimEntailment, Drone, SpecClaim } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import { nullVerificationRepo } from "@/shared/infra/null-repos/verification";
import { serverServices, setServerServices } from "@/shared/infra/server-services.server";
import { claimFingerprint } from "@/shared/infra/verification/audit-freeze.server";
import { resetReaderRun, runEntailment } from "@/shared/infra/verification/entailment.server";

const NOTE = "the passage the reader quoted is not in the post";

const read = (span: string, post: string) =>
  readEntailmentReply({ answers: [{ ref: "1", verdict: "supported", span }] }, ["1"], post).get(
    "1",
  )!;

describe("a passage copied with other signs is still the post's passage", () => {
  it.each([
    ["an apostrophe", "The maker’s Lancet-3 flies 40 km.", "maker's Lancet-3 flies 40 km"],
    ["a Ukrainian apostrophe", "Радіус зв’язку — понад 100 км.", "Радіус зв'язку — понад 100 км"],
    ["an acute accent", "The maker's range is 40 km.", "maker´s range is 40 km"],
    ["quotation marks", "Range “up to” 40 km, says «ZALA».", 'Range "up to" 40 km, says "ZALA"'],
    ["an inch sign", "A 10″ propeller.", 'A 10" propeller'],
    ["a dash", "It flies 35–40 km — or more.", "It flies 35-40 km - or more"],
    ["a soft hyphen", "The war\u00ADhead weighs 3 kg.", "warhead weighs 3 kg"],
    [
      "a character reference",
      "South Korea&#8217;s gun fires 3 km.",
      "South Korea's gun fires 3 km",
    ],
    ["a hexadecimal one", "South Korea&#x2019;s gun fires 3 km.", "Korea’s gun fires 3 km"],
  ])("%s", (_, post, span) => {
    expect(read(span, post)).toEqual({ verdict: "supported", span });
  });

  it("leaves the extractor's own quote check as it was", () => {
    const claim = { evidence: "maker's range is 40 km" } as SpecClaim;
    expect(evidenceCheck(claim, "The maker’s range is 40 km.", "t").verdict).toBe("fail");
  });
});

describe("a passage that is not in the post still fails", () => {
  const post =
    "The maker’s Lancet-3 flies 35–40 km. The warhead weighs 3 kg. The Orlan’s range is 120 km.";

  it.each([
    ["another figure", "Lancet-3 flies 35-45 km"],
    ["figures run together", "Lancet-3 flies 3540 km"],
    ["a paraphrase", "The maker's Lancet-3 can fly 35-40 km"],
    ["a word left out", "The maker's flies 35-40 km"],
    ["other word order", "flies Lancet-3 35-40 km"],
    ["two passages joined by an ellipsis", "The maker's Lancet-3 ... range is 120 km"],
    ["two passages joined by …", "The maker's Lancet-3 … range is 120 km"],
    ["two sentences with one between left out", "35-40 km. The Orlan's range is 120 km."],
    ["an invention", "a range of 60 km"],
  ])("%s", (_, span) => {
    expect(read(span, post)).toEqual({ verdict: "uncertain", note: NOTE, missedSpan: span });
  });

  it("a word the reader respelled", () => {
    const uk = "Дальність до 130 км із тривалістю польоту до 2,5 годин.";
    expect(read("із тривалостю польоту до 2,5 годин", uk).verdict).toBe("uncertain");
  });

  it("a passage of characters that do not show is no passage", () => {
    expect(read("\u200B\u00AD", post)).toEqual({
      verdict: "uncertain",
      note: "the reader gave no passage",
    });
  });

  it("a character reference that is no character does not end the run", () => {
    expect(read("flies 40 km", "It &#9999999; flies 40 km. &#xFFFFFF;").verdict).toBe("supported");
  });
});

describe("the order a run reads in", () => {
  const post = (id: string, again: boolean) => ({ id, again });

  it("reads what was never read first, then a few of those read again", () => {
    const due = [post("a", true), post("new", false), post("b", true), post("c", true)];
    expect(readingOrder(due, 2, 0).map((p) => p.id)).toEqual(["new", "a", "b"]);
  });

  it("moves on each run, so posts no reader answers for do not block the rest", () => {
    const due = ["a", "b", "c"].map((id) => post(id, true));
    const seen = [0, 1, 2].flatMap((turn) => readingOrder(due, 1, turn).map((p) => p.id));
    expect(seen).toEqual(["a", "b", "c"]);
    expect(readingOrder(due, 5, 1)).toHaveLength(3);
    expect(readingOrder([], 2, 7)).toEqual([]);
  });
});

describe("a claim whose answer was lost to its quote is asked again", () => {
  const TEXT = (id: string) => `The maker’s Lancet-3 has a range of 40 km, post ${id} says.`;
  const claimOn = (id: string) =>
    ({
      id: `c-${id}`,
      value: 40,
      raw: "40 km",
      source: "Reuters",
      sourceId: id,
      date: "2026-11-01",
      evidence: "range of 40 km",
      verification: { state: "uncertain", checks: [] },
    }) as unknown as SpecClaim & { id: string };
  const ids = ["p1", "p2", "p3"];
  let stored: Drone;
  let rev = 0;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T10:55:00Z") });
    vi.stubEnv("AI_VERIFIER", "on");
    rev = 0;
    const spec = { key: "range", label: "Range", unit: "km", discoveredBy: "ai" };
    const bare = {
      id: "lancet-3",
      name: "Lancet-3",
      aliases: [],
      specs: [{ ...spec, claims: ids.map(claimOn) }],
    } as unknown as Drone;
    // Stored as the reader left them before the passage was kept: current, and without it.
    stored = {
      ...bare,
      specs: bare.specs.map((s) => ({
        ...s,
        claims: s.claims.map((c) => ({
          ...c,
          entailment: {
            verdict: "uncertain",
            note: NOTE,
            provider: "mistral",
            model: "old-reader",
            independence: "checked",
            textHash: textHash(TEXT(c.sourceId!)),
            version: ENTAILMENT_VERSION,
            at: "2026-11-14T00:00:00.000Z",
            claimFingerprint: claimFingerprint(
              bare,
              s,
              c as SpecClaim & { id: string },
              TEXT(c.sourceId!),
            ),
          } satisfies ClaimEntailment,
        })),
      })),
    };
    const backend: StorageBackend = {
      kind: "postgres",
      capabilities: { revisions: true, sql: true },
      serverStorage: true,
      documents: async () =>
        ({
          load: async (c: string) => (c === "drones" ? [{ doc: stored, rev }] : null),
          seed: async () => {},
          put: async (_c: string, doc: Drone) => {
            stored = doc;
            return ++rev;
          },
          remove: async () => {},
        }) as unknown as ServerDocumentStore,
      archiveCounts: async () => null,
    };
    setServerServices({
      backend,
      verification: {
        ...nullVerificationRepo,
        recordUsage: async () => {},
        postTexts: async (wanted) =>
          ids
            .filter((id) => wanted.includes(id))
            .map((id) => ({ id, text: TEXT(id), created_at: new Date("2026-11-01T00:00:00Z") })),
      },
      audit: {
        auditedClaimIdsExceptControls: async () => [],
        fingerprintedItems: async () => [],
        appendReaderRows: async () => {},
      } as never,
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    setServerServices(null);
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  const answer = (span: string) =>
    hoisted.chatCompletionOnce.mockResolvedValue({
      ok: true,
      content: JSON.stringify({ answers: [{ ref: "1", verdict: "supported", span }] }),
      usage: { input: 100, output: 10 },
    });
  const claims = () => stored.specs[0]!.claims;
  const nextHour = () => vi.setSystemTime(Date.now() + 3_600_000);

  it("two posts a run, and the answer that stands replaces the lost one", async () => {
    answer("The maker's Lancet-3 has a range of 40 km");
    const first = await runEntailment();
    expect(first).toMatchObject({ posts: 2, supported: 2, deferred: 1 });
    expect(first.reason).toContain("1 to read again wait for a later run");
    expect(claims().filter(lostQuote)).toHaveLength(1);
    nextHour();
    expect(await runEntailment()).toMatchObject({ posts: 1, supported: 1, deferred: 0 });
    nextHour();
    expect((await runEntailment()).reason).toBe("nothing due");
    expect(hoisted.chatCompletionOnce).toHaveBeenCalledTimes(3);
    expect(claims().map((c) => c.entailment!.verdict)).toEqual(Array(3).fill("supported"));
  });

  it("ends when its only reader is refused for the day, not at the cap of posts tried", async () => {
    hoisted.chatCompletionOnce.mockResolvedValue({
      ok: false,
      error: "deferred",
      outage: true,
      loopSpent: true,
    });
    const r = await runEntailment();
    expect(r.reason).toContain("share of the day's output tokens is used");
    expect(hoisted.chatCompletionOnce).toHaveBeenCalledTimes(1);
  });

  it("stores answers as it goes, so a run cut off keeps what it has paid for", async () => {
    // Never read, so all seven are due in one run; the restart comes during the seventh call.
    ids.push("p4", "p5", "p6", "p7");
    stored = {
      ...stored,
      specs: stored.specs.map((s) => ({ ...s, claims: ids.map(claimOn) })),
    };
    let calls = 0;
    let cut = () => {};
    const restart = new Promise<void>((resolve) => (cut = resolve));
    hoisted.chatCompletionOnce.mockImplementation(async () => {
      if (++calls === 7) {
        cut();
        return new Promise(() => {});
      }
      return {
        ok: true,
        content: JSON.stringify({
          answers: [{ ref: "1", verdict: "supported", span: "has a range of 40 km" }],
        }),
        usage: { input: 100, output: 10 },
      };
    });
    void runEntailment();
    await restart;
    resetReaderRun();
    ids.length = 3;
    expect(claims().filter((c) => c.entailment?.verdict === "supported")).toHaveLength(5);
  });

  it("keeps the vote of a claim read again while the run goes on", async () => {
    // A stratum with a clean record holds the vote; six posts changed, so all are read again.
    const { backend, verification, audit } = serverServices();
    const controlVerdicts = async () =>
      Array.from({ length: 60 }, () => ({
        verdict: "contradicted" as const,
        family: "range",
        language: "en",
        kind: "altered" as const,
      }));
    setServerServices({ backend, audit, verification: { ...verification, controlVerdicts } });
    vi.stubEnv("AI_VERIFIER_VOTE", "on");
    ids.push("p4", "p5", "p6");
    const old = stored.specs[0]!.claims[0]!.entailment!;
    const voted = {
      ...old,
      verdict: "supported" as const,
      textHash: "before the edit",
      vote: true,
    };
    const spec = {
      ...stored.specs[0]!,
      claims: ids.map((id) => ({ ...claimOn(id), model: "extractor", entailment: voted })),
    };
    stored = { ...stored, specs: [spec] };
    let held: (boolean | undefined)[] = [];
    let calls = 0;
    hoisted.chatCompletionOnce.mockImplementation(async () => {
      if (++calls === 6) held = claims().map((c) => c.entailment?.vote);
      const answers = [{ ref: "1", verdict: "supported", span: "has a range of 40 km" }];
      return { ok: true, content: JSON.stringify({ answers }), usage: { input: 100, output: 10 } };
    });
    await runEntailment();
    ids.length = 3;
    expect(claims().every((c) => c.entailment?.textHash !== "before the edit")).toBe(true);
    expect(held).toEqual(Array(6).fill(true));
  });

  it("once: a reader that misquotes again is not paid a third time", async () => {
    answer("The Lancet-3 can fly 40 km");
    await runEntailment();
    nextHour();
    await runEntailment();
    nextHour();
    expect((await runEntailment()).reason).toBe("nothing due");
    expect(hoisted.chatCompletionOnce).toHaveBeenCalledTimes(3);
    for (const c of claims())
      expect(c.entailment).toMatchObject({
        verdict: "uncertain",
        note: NOTE,
        missedSpan: "The Lancet-3 can fly 40 km",
      });
  });
});
