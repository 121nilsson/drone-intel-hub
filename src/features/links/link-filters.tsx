import { cn } from "@/lib/utils";
import { FilterChip } from "@/shared/ui/filters";
import { Btn } from "@/shared/ui/primitives";
import { plural } from "./link-text";
import type { SetLinksUrl } from "./links-page";
import {
  NODE_GROUPS,
  parseLinksSearch,
  withGroup,
  type LinksSearch,
  type NodeGroup,
} from "./links-state";
import { NodeMark } from "./node-look";

const GROUP_LABEL: Record<NodeGroup, string> = {
  system: "Systems",
  part: "Parts",
  organisation: "Organisations",
  deal: "Deals",
};

/** The legend is the filter: what each mark is, and whether it is shown. */
export function LinkFilters({
  url,
  setUrl,
  filtered,
}: {
  url: LinksSearch;
  setUrl: SetLinksUrl;
  /** Links they hide here; unset where that is not counted. */
  filtered?: number;
}) {
  const on = url.types ?? NODE_GROUPS;
  const clear = () => {
    const { types: _t, quoted: _q, ...rest } = url;
    setUrl(rest);
  };
  return (
    // Its parts are laid out with what stands beside them, or a phone gives each a row of its own.
    <div className="contents">
      <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
        {NODE_GROUPS.map((g) => (
          <Btn
            key={g}
            variant="ghost"
            size="sm"
            aria-pressed={on.includes(g)}
            onClick={() => setUrl(withGroup(url, g))}
            className={cn(!on.includes(g) && "border-dashed bg-transparent opacity-60")}
          >
            <NodeMark type={g} className="size-5" />
            {GROUP_LABEL[g]}
          </Btn>
        ))}
      </div>
      <FilterChip
        pressed={!!url.quoted}
        title="Only links where a stored quote names both ends"
        onClick={() => setUrl(parseLinksSearch({ ...url, quoted: !url.quoted }))}
      >
        Quoted only
      </FilterChip>
      <p role="status" className="text-xs text-muted-foreground empty:absolute">
        {(url.types || url.quoted) && (
          <>
            {filtered !== undefined && `${plural(filtered, "link")} hidden. `}
            <Btn variant="link" className="text-xs" onClick={clear}>
              Show everything
            </Btn>
          </>
        )}
      </p>
    </div>
  );
}
