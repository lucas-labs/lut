import { type PointerEvent, useEffect, useRef, useState } from 'react';

/** Which half of a drop target the pointer is over. */
export type DropEdge = 'top' | 'bottom';

/** How far in px the pointer must move before a press becomes a drag. */
const DRAG_THRESHOLD = 5;

type Options<Item, Target> = {
  /**
   * Returns what dropping `item` on `hit`, the `[data-drop]` element under the pointer, would do; null when it
   * can't be dropped there.
   */
  target: (hit: Element, edge: DropEdge, item: Item) => Target | null;
  /** Drops the dragged item on the target it was released over. */
  onDrop: (item: Item, target: Target) => void;
};

type Pressed<Item> = { pointerId: number; x: number; y: number; item: Item; active: boolean };

/**
 * Drags items with the pointer onto `[data-drop]` targets: a press becomes a drag past 5 px, and a press that never
 * moved is a click. Returns the item dragged, its target, where the pointer is, and the handlers for each item.
 */
export function usePointerDrag<Item, Target>({ target, onDrop }: Options<Item, Target>) {
  const pressed = useRef<Pressed<Item> | null>(null);
  const dropRef = useRef<Target | null>(null);
  const [dragging, setDragging] = useState<Item | null>(null);
  const [drop, setDrop] = useState<Target | null>(null);
  const [overlay, setOverlay] = useState<{ x: number; y: number } | null>(null);

  const reset = () => {
    pressed.current = null;
    dropRef.current = null;
    setDragging(null);
    setDrop(null);
    setOverlay(null);
    document.body.style.userSelect = '';
  };

  const end = (el: Element) => {
    const st = pressed.current;
    if (st) el.releasePointerCapture?.(st.pointerId);
    reset();
  };

  // A pressed item that goes away (a group switch, a re-render) loses the pointer without a release: the drag is
  // dropped, and text selection comes back.
  useEffect(() => {
    const lost = (e: globalThis.PointerEvent) => {
      if (pressed.current?.pointerId === e.pointerId) reset();
    };
    document.addEventListener('lostpointercapture', lost);
    return () => {
      document.removeEventListener('lostpointercapture', lost);
      if (pressed.current?.active) document.body.style.userSelect = '';
    };
  }, []);

  const show = (next: Target | null) => {
    dropRef.current = next;
    setDrop(next);
  };

  return {
    dragging,
    drop,
    overlay,
    onPointerDown: (e: PointerEvent, item: Item) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement).closest('[data-no-drag]')) return;
      pressed.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, item, active: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent) => {
      const st = pressed.current;
      if (!st || st.pointerId !== e.pointerId) return;
      if (!st.active) {
        if (Math.hypot(e.clientX - st.x, e.clientY - st.y) < DRAG_THRESHOLD) return;
        st.active = true;
        setDragging(st.item);
        document.body.style.userSelect = 'none';
      }
      e.preventDefault();
      setOverlay({ x: e.clientX, y: e.clientY });
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-drop]');
      if (!hit) {
        show(null);
        return;
      }
      const rect = hit.getBoundingClientRect();
      show(target(hit, e.clientY < rect.top + rect.height / 2 ? 'top' : 'bottom', st.item));
    },
    /** Drops a drag on its target; a press that never became a drag calls `onActivate`, as a click. */
    onPointerUp: (e: PointerEvent, onActivate?: () => void) => {
      const st = pressed.current;
      const dt = dropRef.current;
      if (st?.active) {
        if (dt !== null) onDrop(st.item, dt);
      } else if (st) onActivate?.();
      end(e.currentTarget);
    },
    // A cancelled pointer (the system took it) drops the drag: no drop, no click.
    onPointerCancel: (e: PointerEvent) => end(e.currentTarget),
  };
}

/** Returns `ids` with `moved` placed on the `edge` side of `over`; null when `over` isn't among them. */
export function placeBeside<Id>(ids: Id[], moved: Id, over: Id, edge: DropEdge): Id[] | null {
  const without = ids.filter((id) => id !== moved);
  const at = without.indexOf(over);
  if (at < 0) return null;
  without.splice(edge === 'bottom' ? at + 1 : at, 0, moved);
  return without;
}
