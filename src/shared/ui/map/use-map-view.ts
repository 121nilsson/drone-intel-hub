import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import {
  centreOn,
  fitView,
  panBy,
  readableView,
  WORLD_EXTENT,
  zoomAt,
  type Box,
  type Extent,
  type MapSize,
  type MapView,
  type Point,
  type Readable,
} from "./projection";

/** A press that moves less than this is a click. */
const CLICK_PX = 4;
/** One finger moved this far sideways was meant to move the map. */
const HINT_PX = 16;
const STEP = 1.6;
const ARROW_PX = 60;

/** Before the frame has been measured, and where nothing measures it (a test). */
const UNMEASURED: MapSize = { w: 640, h: 400 };

/** What the view follows until the reader moves the map: the opening part, or everything. */
type Mode = "opening" | "all" | MapView;

/** What to tell a reader whose gesture the page keeps. */
export type MapHint = "wheel" | "touch";

export interface MapViewOptions {
  /** What there is to see, and how near. Unset: the world. */
  extent?: Extent;
  /** The nearest a fit goes. */
  fitK?: number;
  /** Opens around this spot where the opening box would be too small to read. */
  readable?: Readable;
  /** A fit is made once and does not follow what is added later. */
  still?: boolean;
}

/**
 * Pan and zoom of one map. The page keeps its scrolling: the wheel zooms only with Ctrl or Cmd, or
 * once the map has focus, and one finger never moves the map, two do.
 */
export function useMapView(
  frame: RefObject<HTMLElement | null>,
  opening: Box,
  all: Box,
  { extent = WORLD_EXTENT, fitK, readable, still = false }: MapViewOptions = {},
) {
  const [size, setSize] = useState<MapSize>(UNMEASURED);
  const measured = size !== UNMEASURED;
  const [mode, setMode] = useState<Mode>("opening");
  const [hint, setHint] = useState<MapHint>();
  const hintEnds = useRef<ReturnType<typeof setTimeout>>(undefined);
  const showHint = useCallback((h: MapHint) => {
    setHint(h);
    clearTimeout(hintEnds.current);
    hintEnds.current = setTimeout(() => setHint(undefined), 1200);
  }, []);
  useEffect(() => () => clearTimeout(hintEnds.current), []);

  const fit = useCallback(
    (box: Box, s: MapSize, x: Extent) => fitView(box, s, fitK ? { maxK: fitK } : {}, x),
    [fitK],
  );
  // A view that stays still opens on what there was to see then: more of it, or less, moves nothing.
  const [first] = useState(extent);
  const within = still ? first : extent;
  const view = useMemo(() => {
    if (mode === "all") return fit(all, size, extent);
    if (mode !== "opening") return mode;
    const fitted = fit(opening, size, within);
    return readable ? readableView(fitted, readable, size, within) : fitted;
  }, [mode, opening, all, size, extent, within, fit, readable]);
  // Gestures arrive faster than renders; each builds on the last one's view.
  const now = useRef({ view, size, extent });
  now.current = { view, size, extent };
  const move = useCallback((next: (v: MapView, size: MapSize, extent: Extent) => MapView) => {
    const moved = next(now.current.view, now.current.size, now.current.extent);
    now.current.view = moved;
    setMode(moved);
  }, []);

  useEffect(() => {
    const el = frame.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      if (!width || !height) return;
      const next = { w: width, h: height };
      const { view: v, size: old, extent: limits } = now.current;
      setSize(next);
      // What was in the middle stays there when a phone is turned.
      setMode((m) =>
        typeof m === "string"
          ? m
          : centreOn([(old.w / 2 - v.x) / v.k, (old.h / 2 - v.y) / v.k], v.k, next, limits),
      );
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [frame]);

  const zoomBy = useCallback(
    (factor: number, at?: Point) =>
      move((v, s, x) => zoomAt(v, at ?? [s.w / 2, s.h / 2], factor, s, x)),
    [move],
  );

  // React listens to these passively, and a passive listener cannot stop the page scrolling.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey || el.contains(document.activeElement))) {
        showHint("wheel");
        return;
      }
      e.preventDefault();
      setHint(undefined);
      const box = el.getBoundingClientRect();
      const dy = Math.max(-50, Math.min(50, e.deltaY * (e.deltaMode ? 16 : 1)));
      zoomBy(Math.exp(-dy * 0.008), [e.clientX - box.left, e.clientY - box.top]);
    };
    // One finger scrolls the page (touch-action); with two the browser would do so as well.
    const onTouch = (e: TouchEvent) => {
      if (e.touches.length > 1 && e.cancelable) e.preventDefault();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("touchstart", onTouch, { passive: false });
    el.addEventListener("touchmove", onTouch, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouch);
      el.removeEventListener("touchmove", onTouch);
    };
  }, [frame, zoomBy, showHint]);

  const pointers = useRef(new Map<number, Point>());
  const dragged = useRef(false);
  /** Where the first finger went down. */
  const startX = useRef(0);

  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    // The first finger down: one whose end was missed must not count as a second.
    if (e.isPrimary) {
      pointers.current.clear();
      startX.current = e.clientX;
    }
    if (!pointers.current.size) dragged.current = false;
    pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
  };
  const onPointerMove = (e: PointerEvent) => {
    const from = pointers.current.get(e.pointerId);
    if (!from) return;
    const to: Point = [e.clientX, e.clientY];
    const others = [...pointers.current].filter(([id]) => id !== e.pointerId);
    if (!others.length && e.pointerType === "touch") {
      // Up and down the browser has taken over as scrolling. Sideways the page does nothing.
      if (Math.abs(to[0] - startX.current) > HINT_PX) showHint("touch");
      pointers.current.set(e.pointerId, to);
      return;
    }
    if (!others.length) {
      if (!dragged.current && Math.hypot(to[0] - from[0], to[1] - from[1]) < CLICK_PX) return;
      dragged.current = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      move((v, s, x) => panBy(v, to[0] - from[0], to[1] - from[1], s, x));
    } else {
      dragged.current = true;
      const other = others[0]![1];
      const box = e.currentTarget.getBoundingClientRect();
      const mid = (p: Point): Point => [
        (p[0] + other[0]) / 2 - box.left,
        (p[1] + other[1]) / 2 - box.top,
      ];
      const apart = (p: Point) => Math.max(Math.hypot(p[0] - other[0], p[1] - other[1]), 1);
      const [m0, m1] = [mid(from), mid(to)];
      move((v, s, x) =>
        zoomAt(panBy(v, m1[0] - m0[0], m1[1] - m0[1], s, x), m1, apart(to) / apart(from), s, x),
      );
    }
    pointers.current.set(e.pointerId, to);
  };
  const onPointerEnd = (e: PointerEvent) => void pointers.current.delete(e.pointerId);
  /** The click that ends a drag selects nothing. */
  const onClickCapture = (e: MouseEvent) => {
    if (!dragged.current) return;
    dragged.current = false;
    e.stopPropagation();
  };

  const showAll = useCallback(
    () => (still ? move((_, s, x) => fit(all, s, x)) : setMode("all")),
    [still, move, fit, all],
  );
  /** For the frame itself; a mark that has the focus uses the arrows to step between marks. */
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const pan = {
      ArrowLeft: [ARROW_PX, 0],
      ArrowRight: [-ARROW_PX, 0],
      ArrowUp: [0, ARROW_PX],
      ArrowDown: [0, -ARROW_PX],
    }[e.key];
    if (pan && e.target === e.currentTarget) move((v, s, x) => panBy(v, pan[0]!, pan[1]!, s, x));
    else if (e.key === "+" || e.key === "=") zoomBy(STEP);
    else if (e.key === "-") zoomBy(1 / STEP);
    else if (e.key === "0") showAll();
    else return;
    e.preventDefault();
  };

  const centre = useCallback((p: Point) => move((v, s, x) => centreOn(p, v.k, s, x)), [move]);

  return {
    view,
    size,
    /** False until the frame's own size is known. */
    measured,
    hint,
    /** The view before this render's paint, for an effect that asks what is on screen. */
    now,
    zoomIn: useCallback(() => zoomBy(STEP), [zoomBy]),
    zoomOut: useCallback(() => zoomBy(1 / STEP), [zoomBy]),
    showAll,
    centre,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
      onPointerLeave: (e: PointerEvent) => {
        if (!dragged.current) onPointerEnd(e);
      },
      onClickCapture,
      onKeyDown,
    },
  };
}
