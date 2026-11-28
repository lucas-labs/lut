import { type RefObject, useLayoutEffect, useRef, useState } from 'react';

/** A strip tab's smallest width: its icon; the active tab keeps some of its title. */
export const tabMinWidth = (active: boolean) => (active ? 64 : 44);

/** The room between two tabs of the strip. */
export const TAB_GAP = 2;

/** The two arrows beside the strip: 20 px each and the 4 px gap beside each. */
const ARROWS_WIDTH = 48;

/** The + after the strip (22 px) and the gaps on its two sides (4 px each). */
const NEW_TAB_WIDTH = 30;

/** The tabs' area at its narrowest: the active tab whole between the arrows, and the +, with their gaps. */
export const TAB_AREA_MIN_WIDTH = tabMinWidth(true) + ARROWS_WIDTH + NEW_TAB_WIDTH;

/** Wheel travel that moves the strip by one tab. */
const WHEEL_STEP = 40;

/** The tabs the strip shows, `start` to `end` (excluded). */
export type TabRange = { start: number; end: number };

/** The width of the tabs `from` to `to` (excluded), side by side. */
function span(widths: number[], from: number, to: number) {
  let sum = 0;
  for (let i = from; i < to; i++) sum += widths[i];
  return to > from ? sum + TAB_GAP * (to - from - 1) : 0;
}

/** The room the tabs take side by side at their smallest. */
export function tabsMinWidth(items: readonly { active?: boolean }[]) {
  return span(
    items.map((t) => tabMinWidth(!!t.active)),
    0,
    items.length,
  );
}

/**
 * The tabs' room in their area (`data-tab-area`): the area less the + (`data-new-tab`) and the gaps beside it; null
 * while the area isn't laid out (hidden).
 */
export function tabsRoom(area: HTMLElement): number | null {
  const width = area.getBoundingClientRect().width;
  const gap = Number.parseFloat(getComputedStyle(area).columnGap) || 0;
  const plus = area.querySelector('[data-new-tab]')?.getBoundingClientRect().width ?? 0;
  return width > 0 ? width - plus - 2 * gap : null;
}

/**
 * Which tabs the strip shows, from their smallest widths and its room. All of them when they fit (null: no arrows);
 * else the arrows take their room and the strip shows the tabs that fit whole from `first`, moved as little as needed
 * to show `ensure`, and never leaving empty room after the last tab. At least one tab shows.
 */
export function visibleTabs(
  widths: number[],
  room: number,
  first: number,
  ensure: number | null,
): TabRange | null {
  const n = widths.length;
  if (span(widths, 0, n) <= room) return null;
  const inRoom = room - ARROWS_WIDTH;
  let start = Math.min(Math.max(first, 0), n - 1);
  if (ensure !== null && ensure >= 0 && ensure < n) {
    if (ensure < start) start = ensure;
    while (start < ensure && span(widths, start, ensure + 1) > inRoom) start++;
  }
  while (start > 0 && span(widths, start - 1, n) <= inRoom) start--;
  let end = start + 1;
  while (end < n && span(widths, start, end + 1) <= inRoom) end++;
  return { start, end };
}

/**
 * The horizontal strip's tabs that show whole, with arrows (and the wheel) to move by one tab when they don't all fit.
 * It measures only `areaRef`, the tabs' area, whose width never depends on its content: what shows is derived from that
 * width, so showing the arrows or other tabs can't change it. The active tab comes into sight when it changes.
 */
export function useVisibleTabs(
  areaRef: RefObject<HTMLElement | null>,
  items: readonly { id: number; active?: boolean }[],
  activeId: number | undefined,
  enabled: boolean,
) {
  const [room, setRoom] = useState<number | null>(null);
  const [first, setFirst] = useState(0);
  const [ensureId, setEnsureId] = useState<number | null>(activeId ?? null);
  const [seenActive, setSeenActive] = useState(activeId);
  if (activeId !== seenActive) {
    setSeenActive(activeId);
    setEnsureId(activeId ?? null);
  }
  const travel = useRef(0);

  useLayoutEffect(() => {
    const area = areaRef.current;
    if (!area || !enabled) return;
    const measure = () => setRoom(tabsRoom(area));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [areaRef, enabled]);

  const ensure = items.findIndex((t) => t.id === ensureId);
  const widths = items.map((t) => tabMinWidth(!!t.active));
  const range =
    enabled && room !== null
      ? visibleTabs(widths, room, first, ensure === -1 ? null : ensure)
      : null;

  const step = (delta: 1 | -1) => {
    if (!range) return;
    setFirst(range.start + delta);
    setEnsureId(null);
  };

  return {
    range,
    canBack: !!range && range.start > 0,
    canForward: !!range && range.end < items.length,
    back: () => step(-1),
    forward: () => step(1),
    /** Brings a tab into sight (the arrow keys moving past the shown ones). */
    reveal: (id: number) => setEnsureId(id),
    onWheel: (e: { deltaX: number; deltaY: number }) => {
      if (!range) return;
      travel.current += Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (Math.abs(travel.current) < WHEEL_STEP) return;
      step(travel.current > 0 ? 1 : -1);
      travel.current = 0;
    },
  };
}
