// @vitest-environment happy-dom
import { act, createElement, type PointerEvent as ReactPointerEvent } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { placeBeside, usePointerDrag } from './usePointerDrag';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
HTMLElement.prototype.setPointerCapture ??= () => {};

describe('placing a dragged id beside another', () => {
  it('puts it above or below the one it was dropped on', () => {
    expect(placeBeside(['a', 'b', 'c'], 'c', 'a', 'top')).toEqual(['c', 'a', 'b']);
    expect(placeBeside(['a', 'b', 'c'], 'a', 'b', 'bottom')).toEqual(['b', 'a', 'c']);
  });

  it('returns null when the target is not among the ids', () => {
    expect(placeBeside(['a', 'b'], 'a', 'z', 'top')).toBeNull();
  });
});

describe('dragging with the pointer', () => {
  const onDrop = vi.fn();
  const onActivate = vi.fn();
  let host: HTMLDivElement;
  let root: Root;

  function Harness() {
    const drag = usePointerDrag<string, { over: string; edge: string }>({
      target: (hit, edge, item) => {
        const over = hit.getAttribute('data-id') as string;
        return over === item ? null : { over, edge };
      },
      onDrop,
    });
    return createElement(
      'div',
      null,
      ['a', 'b'].map((id) =>
        createElement(
          'div',
          {
            key: id,
            'data-drop': '',
            'data-id': id,
            onPointerDown: (e: ReactPointerEvent) => drag.onPointerDown(e, id),
            onPointerMove: drag.onPointerMove,
            onPointerUp: (e: ReactPointerEvent) => drag.onPointerUp(e, onActivate),
          },
          drag.drop?.over === id ? `${id} ${drag.drop.edge}` : id,
        ),
      ),
    );
  }

  const item = (id: string) => host.querySelector(`[data-id="${id}"]`) as HTMLElement;
  const pointer = (el: HTMLElement, type: string, clientY: number) =>
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientY }));

  beforeEach(async () => {
    onDrop.mockClear();
    onActivate.mockClear();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(createElement(Harness)));
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('treats a press that moved less than 5 px as a click', async () => {
    await act(async () => {
      pointer(item('a'), 'pointerdown', 0);
      pointer(item('a'), 'pointermove', 4);
      pointer(item('a'), 'pointerup', 4);
    });
    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('shows the target while dragging and drops on it, with no click', async () => {
    const elementFromPoint = vi.spyOn(document, 'elementFromPoint').mockReturnValue(item('b'));
    await act(async () => {
      pointer(item('a'), 'pointerdown', 0);
      pointer(item('a'), 'pointermove', 20);
    });
    expect(item('b').textContent).toBe('b bottom');
    await act(async () => pointer(item('a'), 'pointerup', 20));
    elementFromPoint.mockRestore();
    expect(onDrop).toHaveBeenCalledWith('a', { over: 'b', edge: 'bottom' });
    expect(onActivate).not.toHaveBeenCalled();
    expect(item('b').textContent).toBe('b');
  });

  it('drops nothing on a target that refuses the item', async () => {
    const elementFromPoint = vi.spyOn(document, 'elementFromPoint').mockReturnValue(item('a'));
    await act(async () => {
      pointer(item('a'), 'pointerdown', 0);
      pointer(item('a'), 'pointermove', 20);
      pointer(item('a'), 'pointerup', 20);
    });
    elementFromPoint.mockRestore();
    expect(onDrop).not.toHaveBeenCalled();
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('drops a drag whose item lost the pointer without a release, and lets text be selected again', async () => {
    const elementFromPoint = vi.spyOn(document, 'elementFromPoint').mockReturnValue(item('b'));
    await act(async () => {
      pointer(item('a'), 'pointerdown', 0);
      pointer(item('a'), 'pointermove', 20);
    });
    expect(document.body.style.userSelect).toBe('none');
    // The item went away: the capture is lost at the document.
    await act(async () => {
      document.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 1 }));
    });
    elementFromPoint.mockRestore();
    expect(document.body.style.userSelect).toBe('');
    expect(item('b').textContent).toBe('b');
    await act(async () => pointer(item('a'), 'pointerup', 20));
    expect(onDrop).not.toHaveBeenCalled();
    expect(onActivate).not.toHaveBeenCalled();
  });
});
