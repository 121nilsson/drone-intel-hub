import { entailmentPrompt, entailmentQuestion } from "@/entities/drone/entailment";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import type { PathHoldCost } from "@/shared/contracts/verifier-paths";

/**
 * What holding a path would cost the second reader, by the reader's own estimate. A held claim is
 * uncertain, so the second reader reads it: one call a post, its prompt built by `entailmentPrompt`
 * for every claim of the post, its tokens estimated as characters over `charsPerToken` and its
 * output budgeted at the reserve, exactly as `runEntailment` budgets a call before it makes it
 * (verification/entailment.server.ts). That is an upper estimate: a claim the reader has already
 * read under an unchanged post and figure is not read again.
 *
 * Pure: the posts, the ceiling and what was spent today come in as arguments.
 */

export interface HeldClaim {
  drone: Drone;
  spec: SpecAttribute;
  claim: SpecClaim;
}

export function holdCost(input: {
  /** The claims that turn uncertain, with their post's id on the claim. */
  claims: readonly HeldClaim[];
  /** Post text by post id; a claim whose post is not here is counted in `withoutPost`. */
  texts: ReadonlyMap<string, string>;
  ceiling: { input: number; output: number };
  usedToday: { input: number; output: number };
  charsPerToken: number;
  outputReserve: number;
}): PathHoldCost {
  const byPost = new Map<string, HeldClaim[]>();
  let withoutPost = 0;
  for (const c of input.claims) {
    const id = c.claim.sourceId;
    if (!id || !input.texts.get(id)) {
      withoutPost++;
      continue;
    }
    const list = byPost.get(id);
    if (list) list.push(c);
    else byPost.set(id, [c]);
  }
  let inputTokens = 0;
  for (const [id, claims] of byPost) {
    const questions = claims.map((c, i) =>
      entailmentQuestion(String(i + 1), c.drone, c.spec, c.claim),
    );
    const { system, prompt } = entailmentPrompt(input.texts.get(id)!, questions);
    inputTokens += Math.ceil((system.length + prompt.length) / input.charsPerToken);
  }
  const outputTokens = byPost.size * input.outputReserve;
  return {
    claims: input.claims.length,
    posts: byPost.size,
    inputTokens,
    outputTokens,
    ceiling: input.ceiling,
    usedToday: input.usedToday,
    shareOfCeiling: input.ceiling.input ? inputTokens / input.ceiling.input : 0,
    withoutPost,
  };
}

/** Whether the second reader could not read the held claims within today's ceiling. */
export const overCeiling = (c: PathHoldCost) =>
  c.usedToday.input + c.inputTokens > c.ceiling.input ||
  c.usedToday.output + c.outputTokens > c.ceiling.output;
