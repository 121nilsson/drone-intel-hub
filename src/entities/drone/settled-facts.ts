import {
  isRevivable,
  learnedNegativeKeys,
  setAsideByTheSystem,
  type QueuedCandidate,
} from "./queue-standing";

/**
 * What the Queue page needs to know of the candidates that are no longer waiting. They are nineteen
 * in twenty of the stored ones (27,000 of 28,000 on 2027-01-01, 150 MB), so a store that can work
 * this out where they are stored saves the page from fetching them.
 */
export interface SettledFacts {
  /** Name keys discards have taught the system not to promote (`learnedNegativeKeys`). */
  learned: string[];
  /** Discarded ones that count again when another outlet reports the name (`isRevivable`). */
  revivable: QueuedCandidate[];
  setAside: SetAside;
}

/** What the system discarded by age. */
export interface SetAside {
  total: number;
  byReason: ReturnType<typeof setAsideByTheSystem>["byReason"];
  /** How many of them have a name, and the newest of those. */
  named: number;
  items: QueuedCandidate[];
}

export function setAsideOf(all: readonly QueuedCandidate[]): SetAside {
  const { total, byReason } = setAsideByTheSystem(all);
  const named = setAsideByTheSystem(all.filter((c) => c.extraction.name));
  return { total, byReason, named: named.total, items: named.items };
}

export function settledFacts(all: readonly QueuedCandidate[]): SettledFacts {
  return {
    learned: [...learnedNegativeKeys(all)].sort(),
    revivable: all.filter(isRevivable),
    setAside: setAsideOf(all),
  };
}

/** Less the ones given back to the queue since the facts were read. */
export function stillSetAside(set: SetAside, candidates: readonly QueuedCandidate[]): SetAside {
  const status = new Map(candidates.map((c) => [c.id, c.status]));
  const back = set.items.filter((c) => (status.get(c.id) ?? "discarded") !== "discarded");
  if (!back.length) return set;
  const left = (reason: string) => back.filter((c) => c.agedOut?.reason === reason).length;
  return {
    total: set.total - back.length,
    byReason: set.byReason
      .map((r) => ({ ...r, count: r.count - left(r.reason) }))
      .filter((r) => r.count > 0),
    named: set.named - back.length,
    items: set.items.filter((c) => !back.includes(c)),
  };
}
