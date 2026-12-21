import type { ReactNode } from "react";
import { CircleDashed, TriangleAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { buttonClass, type BtnSize, type BtnVariant } from "./button-class";
import { eyebrowClass, type EyebrowTone } from "./eyebrow-class";

export function Panel({
  id,
  title,
  icon: Icon,
  right,
  children,
  className,
  contentClassName,
}: {
  id?: string | undefined;
  title?: ReactNode;
  icon?: LucideIcon | undefined;
  right?: ReactNode;
  children: ReactNode;
  className?: string | undefined;
  contentClassName?: string | undefined;
}) {
  return (
    <section
      id={id}
      className={cn(
        "min-w-0 scroll-mt-[var(--panel-scroll-offset,5rem)] rounded-lg border border-border bg-card shadow-xs [overflow-wrap:anywhere]",
        className,
      )}
    >
      {title && (
        <header className="flex min-h-[54px] flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border px-(--panel-pad) py-2.5">
          <h2 className="flex min-w-0 items-center gap-2.5 font-sans text-base font-semibold tracking-tight text-foreground">
            {Icon && <Icon aria-hidden className="size-[18px] shrink-0 text-primary" />}
            <span className="min-w-0">{title}</span>
          </h2>
          {right}
        </header>
      )}
      <div className={cn("min-w-0 p-(--panel-pad)", contentClassName)}>{children}</div>
    </section>
  );
}

export function Tag({
  children,
  tone = "default",
  className,
  title,
  caps = false,
  mono = false,
}: {
  children: ReactNode;
  tone?: "default" | "primary" | "accent" | "danger" | "success" | "warning" | "info" | "muted";
  className?: string | undefined;
  title?: string | undefined;
  caps?: boolean;
  mono?: boolean;
}) {
  const tones = {
    default: "border-border bg-muted text-muted-foreground",
    primary: "border-primary/25 bg-selected text-primary",
    accent: "border-accent/25 bg-accent/10 text-accent",
    danger: "border-destructive/25 bg-destructive/10 text-destructive",
    success: "border-success/25 bg-success/10 text-success",
    warning: "border-warning/25 bg-warning/10 text-warning",
    info: "border-info/25 bg-info/10 text-info",
    muted: "border-border bg-card text-muted-foreground",
  };
  return (
    <span
      title={title}
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-sm border px-2 py-0.5 text-xs leading-[18px] font-medium [overflow-wrap:anywhere]",
        mono ? "font-mono" : "font-sans",
        caps && "uppercase",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

const STANDING = {
  disputed: { tone: "danger", label: "Disputed", title: "Sources disagree on this figure" },
  unconfirmed: {
    tone: "warning",
    label: "Unconfirmed",
    title: "No check has confirmed this figure",
  },
} as const;

/**
 * How firmly a figure stands, the same everywhere it is shown: "Disputed" when sources disagree,
 * "Unconfirmed" when no check could confirm it (claimGrade). One look, so the state is recognised
 * on the catalogue, the dossier and the briefing alike.
 */
export function StandingTag({
  state,
  title,
  className,
}: {
  state: keyof typeof STANDING;
  title?: string | undefined;
  className?: string | undefined;
}) {
  const s = STANDING[state];
  return (
    <Tag tone={s.tone} title={title ?? s.title} className={cn("align-middle", className)}>
      {s.label}
    </Tag>
  );
}

const STANDING_MARKS = {
  unconfirmed: { icon: CircleDashed, className: "text-warning" },
  disputed: { icon: TriangleAlert, className: "text-destructive" },
} as const;

/** One standing as an icon, named for a screen reader and explained on hover. */
function StandingMark({
  state,
  label = STANDING[state].label,
  title = `${STANDING[state].label}: ${STANDING[state].title}`,
}: {
  state: keyof typeof STANDING;
  label?: string | undefined;
  title?: string | undefined;
}) {
  const { icon: Icon, className } = STANDING_MARKS[state];
  return (
    <span
      role="img"
      aria-label={label}
      title={title}
      className={cn("relative z-10 inline-flex", className)}
    >
      <Icon aria-hidden className="size-4" />
    </span>
  );
}

/**
 * StandingTag for a dense list: each state has its own fixed column, so a figure that is both shows
 * both and the marks line up. Put a StandingLegend in the header of the list.
 */
export function StandingMarks({
  unconfirmed,
  disputed,
}: {
  /** "some" for a row of several figures of which one or more is unconfirmed. */
  unconfirmed: boolean | "some";
  disputed: boolean;
}) {
  return (
    <span className="grid shrink-0 grid-cols-[1rem_1rem] items-center gap-1.5">
      <span className="inline-flex">
        {unconfirmed === "some" ? (
          <StandingMark
            state="unconfirmed"
            label="Some figures unconfirmed"
            title="Some figures unconfirmed: open the row to see which"
          />
        ) : (
          unconfirmed && <StandingMark state="unconfirmed" />
        )}
      </span>
      <span className="inline-flex">{disputed && <StandingMark state="disputed" />}</span>
    </span>
  );
}

/** What the icons of StandingMarks mean. */
export function StandingLegend() {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {(["unconfirmed", "disputed"] as const).map((state) => {
        const { icon: Icon, className } = STANDING_MARKS[state];
        return (
          <span key={state} title={STANDING[state].title} className="flex items-center gap-1.5">
            <Icon aria-hidden className={cn("size-3.5", className)} />
            {STANDING[state].label}
          </span>
        );
      })}
    </span>
  );
}

export function ConfidenceTag({ level }: { level: "high" | "medium" | "low" }) {
  const confidence = {
    high: "text-success [&>span]:bg-current",
    medium: "text-info [&>span]:border-l-4",
    low: "text-warning",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-[13px] leading-5 font-medium capitalize",
        confidence[level],
      )}
    >
      <span aria-hidden className="size-[7px] shrink-0 rounded-full border border-current" />
      {level}
    </span>
  );
}

/**
 * One page-title treatment for the whole app: mono is reserved for chrome and numbers, so
 * page titles use the body font with consistent size and spacing.
 */
export function PageTitle({
  children,
  subtitle,
  aside,
  className,
}: {
  children: ReactNode;
  subtitle?: ReactNode;
  /** Right of the title on wide screens, under it on phones: page figures or page actions. */
  aside?: ReactNode;
  className?: string;
}) {
  const title = (
    <div className="min-w-0 space-y-1.5">
      <h1 className="font-sans text-[27px] leading-tight font-semibold tracking-[-0.043em] text-foreground sm:text-[32px]">
        {children}
      </h1>
      {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
    </div>
  );
  if (!aside) return <header className={cn("min-w-0", className)}>{title}</header>;
  return (
    <header
      className={cn("flex min-w-0 flex-wrap items-end justify-between gap-x-8 gap-y-4", className)}
    >
      {title}
      {aside}
    </header>
  );
}

/**
 * A page's few headline figures, each under its own label, for PageTitle's `aside`. One figure per
 * fact, so nothing is joined into a dotted run the reader has to take apart.
 */
export function PageFigures({
  items,
  className,
}: {
  items: readonly { label: string; value: ReactNode }[];
  className?: string;
}) {
  return (
    <dl className={cn("flex flex-wrap gap-x-8 gap-y-3", className)}>
      {items.map((it) => (
        <div key={it.label} className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">{it.label}</dt>
          <dd className="font-mono text-xl tabular-nums text-foreground">{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Numeric values: tabular, mono, so columns line up and change without layout shift. */
export function Num({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("font-mono tabular-nums", className)}>{children}</span>;
}

/** Tiny inline line chart for a short series (e.g. 7-day report counts). */
export function Sparkline({
  values,
  width = 48,
  height = 14,
  className,
  stroke = "currentColor",
}: {
  values: number[];
  width?: number;
  height?: number;
  className?: string;
  stroke?: string;
}) {
  const series = values.length ? values : [0];
  const max = Math.max(...series, 1);
  const min = Math.min(...series, 0);
  const range = max - min || 1;
  const step = series.length > 1 ? width / (series.length - 1) : 0;
  const points = series
    .map(
      (v, i) =>
        `${(i * step).toFixed(1)},${(height - ((v - min) / range) * (height - 2) - 1).toFixed(1)}`,
    )
    .join(" ");
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={cn("inline-block align-middle text-primary", className)}
      role="img"
      aria-label="sparkline"
    >
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}

/** Shared loading affordance: repositories are async after SSR (see Services.attached). */
export function Loading({ label = "Loading…" }: { label?: string }) {
  // Placeholder rows in the shape of a page, so the content arrives in place instead of
  // pushing a one-line message off the screen.
  return (
    <div role="status" className="space-y-4">
      <p className="font-mono text-xs text-muted-foreground">{label}</p>
      <div className="h-7 w-1/3 animate-pulse rounded-sm bg-foreground/8" />
      <div className="space-y-2">
        {[92, 78, 85, 64, 88, 72].map((w, i) => (
          <div
            key={i}
            className="h-10 animate-pulse rounded-md bg-foreground/5"
            style={{ width: w + "%" }}
          />
        ))}
      </div>
    </div>
  );
}

export function Btn({
  className,
  variant = "primary",
  size = "md",
  type = "button",
  ...p
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: BtnSize }) {
  return <button {...p} type={type} className={buttonClass({ variant, size, className })} />;
}

/**
 * A one-of-N switch ("Compact | Cards"): buttons share one border and the chosen one is
 * pressed, so the control reads as a single choice rather than a row of actions.
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: readonly { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div
      className="inline-flex max-w-full flex-wrap gap-0.5 rounded-[8px] border border-border bg-muted p-[3px]"
      role="group"
      aria-label={label}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "inline-flex min-h-7 cursor-pointer items-center justify-center gap-1.5 rounded-[5px] border border-transparent px-2.5 text-[13px] font-medium transition-colors pointer-coarse:min-h-11",
            value === o.value
              ? "border-border bg-card text-foreground shadow-xs [&>svg]:text-primary"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** What a list shows when it has nothing: one sentence and, usually, the way out. */
export function EmptyState({
  children,
  action,
  className,
}: {
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-start gap-3 rounded-lg border border-dashed border-border bg-card p-(--panel-pad) text-sm text-muted-foreground",
        className,
      )}
    >
      <div>{children}</div>
      {action}
    </div>
  );
}

/**
 * A small tappable chip that opens detail ("Defence Industry Europe · 10-22"). A soft fill, not
 * a border: a bordered box under a label reads as an input field.
 */
export function ChipButton({
  onClick,
  children,
  title,
  dim,
  disabled,
}: {
  onClick: () => void;
  children: ReactNode;
  title?: string;
  dim?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      disabled={disabled}
      className={cn(
        "inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-2xs text-muted-foreground transition-colors hover:bg-selected hover:text-primary disabled:cursor-default disabled:hover:bg-muted disabled:hover:text-muted-foreground pointer-coarse:min-h-10",
        dim && "opacity-60",
      )}
    >
      {children}
    </button>
  );
}

/**
 * A notice that is also the way in: "7 possible duplicate groups - Review". The whole bar is the
 * button, so it is easy to hit on a phone, and it reports whether what it opens is open.
 */
export function Callout({
  title,
  children,
  action,
  onClick,
  expanded,
  tone = "accent",
}: {
  title: ReactNode;
  children?: ReactNode;
  action: ReactNode;
  onClick: () => void;
  expanded?: boolean;
  tone?: "accent" | "danger" | "primary";
}) {
  const tones = {
    accent: "border-accent/50 bg-accent/10 hover:border-accent text-accent",
    danger: "border-destructive/50 bg-destructive/10 hover:border-destructive text-destructive",
    primary: "border-primary/50 bg-primary/10 hover:border-primary text-primary",
  };
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={expanded}
      className={cn(
        "flex w-full cursor-pointer items-center justify-between gap-3 rounded-md border px-3 py-2.5 text-left text-sm transition-colors pointer-coarse:min-h-11",
        tones[tone],
      )}
    >
      <span className="min-w-0">
        <span className="font-semibold">{title}</span>
        {children && <span className="block text-muted-foreground">{children}</span>}
      </span>
      <span className="shrink-0 text-xs font-semibold">{action}</span>
    </button>
  );
}

/**
 * "Nothing here" inside a panel: one quiet line, so an empty section reads as checked-and-empty
 * rather than broken. Page-level emptiness, with a way out, is EmptyState.
 */
export function EmptyNote({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("text-sm italic text-muted-foreground/80", className)}>{children}</p>;
}

/** Small uppercase label over a group of controls or values ("Domain", "Supplier country"). */
export function Eyebrow({
  children,
  className,
  tone = "muted",
  as: Tag = "p",
  id,
  title,
}: {
  children: ReactNode;
  className?: string | undefined;
  tone?: EyebrowTone;
  /** The element: a heading when it heads a section, dt in a description list, legend in a fieldset. */
  as?: "p" | "h2" | "h3" | "h4" | "dt" | "legend" | "span" | "div";
  id?: string | undefined;
  title?: string;
}) {
  return (
    <Tag id={id} title={title} className={eyebrowClass({ tone, className })}>
      {children}
    </Tag>
  );
}

/** Shared card surface: never wider than its column, long content wraps or truncates. */
export function Card({
  children,
  className,
  interactive = false,
  as: Tag = "div",
}: {
  children: ReactNode;
  className?: string;
  interactive?: boolean;
  as?: "div" | "li" | "article";
}) {
  return (
    <Tag
      className={cn(
        "flex min-w-0 max-w-full flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xs [overflow-wrap:anywhere]",
        interactive && "transition-colors hover:border-input focus-within:border-primary",
        className,
      )}
    >
      {children}
    </Tag>
  );
}

/** Responsive card grid: one column on phones, `cols` from md up. Columns can always shrink. */
export function CardGrid({
  children,
  cols = 2,
  className,
}: {
  children: ReactNode;
  cols?: 2 | 3;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 sm:gap-[18px]",
        cols === 2 ? "md:grid-cols-2" : "md:grid-cols-2 xl:grid-cols-3",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * Shared list row: title + optional subtitle on top, meta and actions below on phones; one line
 * on wider screens. Pages pass content, never their own row layout.
 *
 * Two opt-ins for dense content: `stack` keeps the column layout at every width (a row whose
 * tags and buttons would crowd the title off one line rather than squeeze it to characters),
 * and `below` renders an inline panel inside the same row item - which implies stacking, since
 * a panel does not share the line.
 */
export function ListRow({
  title,
  subtitle,
  meta,
  actions,
  below,
  stack,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  below?: ReactNode;
  stack?: boolean;
  className?: string;
}) {
  const stacked = Boolean(stack) || below !== undefined;
  return (
    <li
      className={cn(
        "flex min-h-(--row-height) min-w-0 flex-col gap-2 py-2",
        !stacked && "sm:flex-row sm:items-center sm:gap-3",
        className,
      )}
    >
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <div className="min-w-0">{title}</div>
        {subtitle && <div className="min-w-0 text-xs text-muted-foreground">{subtitle}</div>}
      </div>
      {(meta || actions) && (
        <div
          className={cn(
            "flex min-w-0 flex-wrap items-center gap-2",
            !stacked && "sm:shrink-0 sm:justify-end",
          )}
        >
          {meta}
          {actions}
        </div>
      )}
      {below && <div className="min-w-0">{below}</div>}
    </li>
  );
}
