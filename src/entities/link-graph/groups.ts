/** Ids joined two at a time into groups, each group known by one of its ids. */
export function groups() {
  const up = new Map<string, string>();
  const root = (id: string): string => {
    let at = id;
    for (let next = up.get(at); next !== undefined; next = up.get(at)) at = next;
    return at;
  };
  /** The first in the alphabet stands for the group, whatever order its ids came in. */
  const join = (x: string, y: string) => {
    const [a, b] = [root(x), root(y)];
    if (a !== b) up.set(a < b ? b : a, a < b ? a : b);
  };
  /** The ids another one stands for. */
  const joined = () => [...up.keys()];
  return { root, join, joined };
}
