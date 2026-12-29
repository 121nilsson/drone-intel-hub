import { Boxes, Building2, Cpu, Drone, Handshake, type LucideIcon } from "lucide-react";
import type { ComponentProps, ReactNode, Ref } from "react";
import type { LinkBasis, LinkNodeType } from "@/entities/link-graph/types";
import { cn } from "@/lib/utils";
import { Btn } from "@/shared/ui/primitives";
import { LINE_LOOK, LINE_W, NODE_R } from "./look";

/** Each type by shape, colour and icon, so that none of them carries it alone. */
const LOOK: Record<LinkNodeType, { icon: LucideIcon; colour: string; shape: Shape }> = {
  system: { icon: Drone, colour: "text-primary", shape: "circle" },
  part: { icon: Cpu, colour: "text-warning", shape: "diamond" },
  family: { icon: Boxes, colour: "text-warning", shape: "diamonds" },
  organisation: { icon: Building2, colour: "text-info", shape: "square" },
  deal: { icon: Handshake, colour: "text-chart-5", shape: "hexagon" },
};
type Shape = "circle" | "square" | "diamond" | "diamonds" | "hexagon";

const diamond = (r: number) => `M0 ${-r}L${r} 0L0 ${r}L${-r} 0Z`;
const PATH: Record<Shape, string> = {
  circle: `M${-NODE_R} 0a${NODE_R} ${NODE_R} 0 1 0 ${2 * NODE_R} 0a${NODE_R} ${NODE_R} 0 1 0 ${-2 * NODE_R} 0Z`,
  square: `M-13 -13H13V13H-13Z`,
  diamond: diamond(NODE_R + 4),
  diamonds: diamond(NODE_R + 4),
  hexagon: `M-16 0L-8 -14H8L16 0L8 14H-8Z`,
};

/** A node's mark, centred on 0, 0. The colour is `currentColor`. */
export function NodeShape({ type, strong = false }: { type: LinkNodeType; strong?: boolean }) {
  const { icon: Icon, colour, shape } = LOOK[type];
  return (
    <g className={colour}>
      {shape === "diamonds" && (
        <path
          d={diamond(NODE_R + 9)}
          className="fill-background stroke-current"
          strokeWidth={1}
          strokeOpacity={0.6}
        />
      )}
      <path d={PATH[shape]} className="fill-card" />
      <path
        d={PATH[shape]}
        className="fill-current stroke-current"
        fillOpacity={strong ? 0.28 : 0.12}
        strokeWidth={strong ? 2.5 : 1.5}
        strokeLinejoin="round"
      />
      <Icon x={-7.5} y={-7.5} width={15} height={15} aria-hidden />
    </g>
  );
}

/** The same mark in running text: the legend, a list, a panel's heading. */
export function NodeMark({ type, className }: { type: LinkNodeType; className?: string }) {
  return (
    <svg aria-hidden viewBox="-25 -25 50 50" className={cn("size-6 shrink-0", className)}>
      <NodeShape type={type} />
    </svg>
  );
}

/** A row that is pressed as a whole: a node, a link, a step of a way. */
export function RowButton({
  chosen = false,
  className,
  ...rest
}: ComponentProps<typeof Btn> & { chosen?: boolean }) {
  return (
    <Btn
      variant="quiet"
      className={cn(
        "h-auto w-full items-center justify-start gap-2 px-2 py-1.5 text-sm font-normal whitespace-normal text-foreground pointer-coarse:min-h-11",
        chosen && "bg-selected",
        className,
      )}
      {...rest}
    />
  );
}

/** What a panel or a card is about: the node, what it is, and what can be done with it. */
export function NodeHeading({
  as: H = "h2",
  ref,
  type,
  label,
  note,
  children,
}: {
  as?: "h2" | "h3";
  ref?: Ref<HTMLHeadingElement>;
  type: LinkNodeType;
  label: string;
  note: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <NodeMark type={type} className="size-8" />
      <div className="min-w-0 flex-1">
        <H ref={ref} tabIndex={-1} className="font-semibold outline-none [overflow-wrap:anywhere]">
          {label}
        </H>
        <div className="text-xs text-muted-foreground">{note}</div>
      </div>
      {children}
    </div>
  );
}

/** A line as the drawing has it, for the key and the lists. */
export function LineMark({ basis, thick = false }: { basis: LinkBasis; thick?: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 28 8" className="h-2 w-7 shrink-0 text-foreground/70">
      <line
        x1={2}
        x2={26}
        y1={4}
        y2={4}
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth={thick ? LINE_W.more : LINE_W.one}
        strokeDasharray={LINE_LOOK[basis].dash}
      />
    </svg>
  );
}
