import { type KeyboardEvent, type PointerEvent, useRef, useState } from 'react';
import { RAIL_MIN_WIDTH, SIDEBAR_MAX_WIDTH } from './sidebarWidth';

/** How far in px a drag must go past the rail's narrowest, or in from the window's edge, to hide or show the rail. */
const EDGE_DRAG_THRESHOLD = 24;

type Options = {
  /** Whether the rail is shown. */
  shown: boolean;
  /** The rail's saved width in px. */
  width: number;
  /** The room in px the rail may take now: in a narrow window it stays under the sidebar's widest. */
  room: () => number;
  /** How far in px an arrow key moves the edge. */
  step: () => number;
  /** The rail hiding or showing, at each crossing: a drag can still take it back before its release. */
  onHiddenChange: (hidden: boolean) => void;
  /** The rail ended hidden, by a drag released hidden or by Enter. */
  onHidden: () => void;
  /** A width to save: where a drag was released, or where a key moved the edge. */
  onWidthChange: (width: number) => void;
};

type Drag = {
  x: number;
  /** The rail's width when the drag started. */
  from: number;
  /** Whether the drag started on the shown rail's edge, not on the hidden rail's strip. */
  resizing: boolean;
  hidden: boolean;
  /** The width the drag has reached; null until it moves. */
  to: number | null;
};

/**
 * Resizes the compact rail from its edge, by drag or keys; past its narrowest by 24 px it hides it. Returns the width
 * to draw and the edge's handlers.
 */
export function useRailEdge({
  shown,
  width,
  room,
  step,
  onHiddenChange,
  onHidden,
  onWidthChange,
}: Options) {
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const drag = useRef<Drag | null>(null);
  const fit = (w: number) =>
    Math.round(Math.max(RAIL_MIN_WIDTH, Math.min(w, SIDEBAR_MAX_WIDTH, room())));
  const cross = (d: Drag, hidden: boolean) => {
    if (hidden === d.hidden) return;
    d.hidden = hidden;
    onHiddenChange(hidden);
  };
  const end = () => {
    const d = drag.current;
    drag.current = null;
    setDragWidth(null);
    if (!d) return;
    if (d.hidden) onHidden();
    else if (d.to !== null && d.to !== d.from) onWidthChange(d.to);
  };

  return {
    width: dragWidth ?? width,
    handlers: {
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        drag.current = { x: e.clientX, from: width, resizing: shown, hidden: !shown, to: null };
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        if (!d.resizing) {
          cross(d, dx <= EDGE_DRAG_THRESHOLD);
          return;
        }
        const reached = d.from + dx;
        const hidden = reached < RAIL_MIN_WIDTH - EDGE_DRAG_THRESHOLD;
        if (!hidden) {
          d.to = fit(reached);
          setDragWidth(d.to);
        }
        cross(d, hidden);
      },
      onPointerUp: end,
      onPointerCancel: end,
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          onHiddenChange(shown);
          if (shown) onHidden();
          return;
        }
        if (!shown) return;
        const to = {
          ArrowLeft: width - step(),
          ArrowRight: width + step(),
          Home: 0,
          End: SIDEBAR_MAX_WIDTH,
        }[e.key];
        if (to === undefined) return;
        e.preventDefault();
        const next = fit(to);
        if (next !== width) onWidthChange(next);
      },
    },
  };
}
