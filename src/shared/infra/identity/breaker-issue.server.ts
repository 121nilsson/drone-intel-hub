/**
 * The issue the breaker opens when it pauses a category of autonomous decisions
 * (docs/self-healing-identity-plan.md, section 10), so the pause is seen where the code is
 * worked on. Optional: without BREAKER_ISSUE_REPO ("owner/name") and BREAKER_ISSUE_TOKEN nothing is
 * sent, and a failure to send never fails the run.
 *
 * The issue carries structured data only: the category, the decision keys taken back, invariant
 * names and counts, and the cap's own reason, which this code writes. No text taken from a post
 * reaches it, so an agent that reads the issue is handed no free text from the archive. One open
 * issue per category: a category already open is not reported again.
 */

const LABEL = "identity-breaker";
const TIMEOUT_MS = 10_000;

export interface BreakerIssue {
  category: string;
  capReason: string;
  withdrawn: string[];
  violations: Record<string, number>;
  at: string;
}

export function breakerIssueConfigured(): boolean {
  return (
    !!process.env["BREAKER_ISSUE_REPO"]?.trim() && !!process.env["BREAKER_ISSUE_TOKEN"]?.trim()
  );
}

export function breakerIssueBody(i: BreakerIssue): { title: string; body: string } {
  const data = {
    category: i.category,
    capReason: i.capReason,
    withdrawn: i.withdrawn.slice(0, 100),
    violations: i.violations,
    at: i.at,
  };
  return {
    title: `Identity breaker paused: ${i.category}`,
    body: [
      `The breaker paused the \`${i.category}\` category: its cap is 0, and what it applied in the last day was taken back.`,
      "",
      "Structured data from the ledger (no post text):",
      "",
      "```json",
      JSON.stringify(data, null, 2),
      "```",
    ].join("\n"),
  };
}

/** Open the issue unless one is open for the category. True when an issue was opened. */
export async function openBreakerIssue(
  issue: BreakerIssue,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (!breakerIssueConfigured()) return false;
  const repo = process.env["BREAKER_ISSUE_REPO"]!.trim();
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${process.env["BREAKER_ISSUE_TOKEN"]!.trim()}`,
    "User-Agent": "drone-intel-hub-breaker",
  };
  const { title, body } = breakerIssueBody(issue);
  try {
    const open = await fetchImpl(
      `https://api.github.com/repos/${repo}/issues?state=open&labels=${LABEL}&per_page=100`,
      { headers, signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    if (!open.ok) return false;
    const existing = (await open.json()) as { title?: string }[];
    if (existing.some((e) => e.title === title)) return false;
    const res = await fetchImpl(`https://api.github.com/repos/${repo}/issues`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ title, body, labels: [LABEL] }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res.ok;
  } catch (e) {
    console.warn(`[identity:invariants] breaker issue not opened: ${String(e)}`);
    return false;
  }
}
