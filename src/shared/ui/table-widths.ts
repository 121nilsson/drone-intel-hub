/**
 * The narrowest a fixed table may be: every column its width, and the columns without one (the
 * name, as a rule) at least 12rem. Without it the name gets what the others leave, down to nothing.
 */
export function fixedMinWidth(columns: readonly { width?: string }[]): string | undefined {
  if (!columns.some((c) => c.width)) return undefined;
  const lengths: string[] = [];
  let share = 0;
  for (const c of columns) {
    if (c.width?.endsWith("%")) share += Number.parseFloat(c.width);
    else lengths.push(c.width ?? "12rem");
  }
  if (!lengths.length || share >= 100) return undefined;
  return `calc((${lengths.join(" + ")}) / ${(1 - share / 100).toFixed(4)})`;
}

export interface Hidden {
  start: boolean;
  end: boolean;
}

/** Which sides of a scroller hold content outside it. A pixel of slack absorbs fractional widths. */
export function hiddenSides(el: {
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}): Hidden {
  return {
    start: el.scrollLeft > 1,
    end: el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
  };
}
