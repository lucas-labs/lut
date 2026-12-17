import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { LazyTerminalLinksOptions } from './LazyTerminalLinks';
import { createTerminalLinks } from './terminalLinksRuntime';
import type { ViewportLinkSource } from './ViewportLinkResolver';

class FakeNode {}
const scrollbarNode = new FakeNode();

beforeAll(() => {
  vi.stubGlobal('Node', FakeNode);
});

const TEXT = 'see https://example.com/a here';

/** `TEXT` on row 0, where columns 25-28 ("here") are an OSC 8 link when `osc8` is set. */
function source(osc8 = false, readLines = vi.fn()): ViewportLinkSource {
  const cells = [...TEXT.padEnd(40, ' ')];
  const linkIds = new Uint32Array(160);
  if (osc8) linkIds.fill(1, 25, 29);
  readLines.mockImplementation(() => new Map([[0, { cells }]]));
  return {
    cols: 40,
    rows: 4,
    revision: 1,
    origin: 0,
    cellCount: 160,
    linkIds,
    rowWrapped: new Uint8Array(4),
    hyperlinkAt: (index) => (linkIds[index] ? 'https://docs.example' : null),
    readLines,
  };
}

function setup(mouseTracking = false, osc8 = false) {
  const readLines = vi.fn();
  const createElement = vi.fn(() => ({
    style: {},
    setAttribute() {},
    replaceChildren() {},
    append() {},
    remove() {},
  }));
  const target = Object.assign(new EventTarget(), {
    style: { cursor: '' },
    getBoundingClientRect: () => ({ left: 100, top: 50 }),
    clientHeight: 64,
    ownerDocument: { createElement },
    append() {},
  }) as unknown as HTMLElement;
  const scrollbar = { contains: (node: unknown) => node === scrollbarNode } as unknown as Node;
  const onActivate = vi.fn();
  const options: LazyTerminalLinksOptions = {
    target,
    keyTarget: new EventTarget() as unknown as Window,
    isModifier: (event) => event.metaKey || event.ctrlKey,
    model: {
      linkSource: () => source(osc8, readLines),
      revision: () => 1,
      viewportOriginLine: () => 0,
      cols: 40,
      rows: 4,
      modes: () => ({ mouseTracking }) as never,
    },
    scrollbar,
    geometry: () => ({
      cellWidth: 8,
      cellHeight: 16,
      shiftY: 0,
      underlineTop: 14,
      underlineHeight: 1,
      color: 'red',
    }),
    onActivate,
  };
  const links = createTerminalLinks(options);
  const fire = (type: string, x: number, y: number, extra = {}) => {
    const { target: eventTarget, ...rest } = extra as { target?: unknown };
    const event = Object.assign(new Event(type, { cancelable: true }), {
      clientX: 100 + x,
      clientY: 50 + y,
      button: 0,
      pointerType: 'mouse',
      metaKey: true,
      ctrlKey: false,
      shiftKey: false,
      ...rest,
    });
    if (eventTarget) Object.defineProperty(event, 'target', { value: eventTarget });
    target.dispatchEvent(event);
    return event;
  };
  return { links, target, fire, onActivate, createElement, readLines };
}

describe('createTerminalLinks', () => {
  it('maps the pointer to a cell and activates a detected URL on a modified click', () => {
    const { fire, onActivate, links, target } = setup();
    // Column 8 of row 0 sits inside "https://example.com/a".
    fire('pointermove', 8 * 8 + 2, 5);
    expect(target.style.cursor).toBe('pointer');
    fire('pointerdown', 8 * 8 + 2, 5);
    fire('pointerup', 8 * 8 + 2, 5);
    expect(onActivate).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'url', uri: 'https://example.com/a' }),
    );
    links.dispose();
  });

  it('leaves text that is not a link, and cells outside the grid, alone', () => {
    const { fire, onActivate, links, target } = setup();
    fire('pointermove', 1, 5);
    fire('pointermove', 500, 5);
    fire('pointermove', 20, 16 * 9);
    fire('pointerdown', 1, 5);
    fire('pointerup', 1, 5);
    expect(onActivate).not.toHaveBeenCalled();
    expect(target.style.cursor).not.toBe('pointer');
    links.dispose();
  });

  it('stands aside for an application tracking the mouse unless Shift is held', () => {
    const tracked = setup(true);
    tracked.fire('pointermove', 8 * 8 + 2, 5);
    expect(tracked.target.style.cursor).not.toBe('pointer');
    tracked.fire('pointermove', 8 * 8 + 3, 5, { shiftKey: true });
    expect(tracked.target.style.cursor).toBe('pointer');
    tracked.links.dispose();
  });

  it('underlines an OSC 8 link on a plain hover, without its destination or the hand', () => {
    const { fire, onActivate, links, target, createElement, readLines } = setup(false, true);
    // The detected URL is not shown without the modifier, and no text is scanned for it.
    fire('pointermove', 8 * 8 + 2, 5, { metaKey: false });
    expect(createElement).not.toHaveBeenCalled();
    expect(readLines).not.toHaveBeenCalled();
    // Column 26 sits inside the OSC 8 link: the layer and one bar, no chip. The bar lies over
    // the renderer's underline, so it covers the dotted one.
    fire('pointermove', 26 * 8 + 2, 5, { metaKey: false });
    expect(createElement).toHaveBeenCalledTimes(2);
    const bar = createElement.mock.results[1].value as { style: { cssText: string } };
    expect(bar.style.cssText).toContain('height:1px;');
    expect(bar.style.cssText).toContain('top:14px;');
    expect(bar.style.cssText).toContain('left:200px;');
    expect(target.style.cursor).not.toBe('pointer');
    fire('pointerdown', 26 * 8 + 2, 5, { metaKey: false });
    fire('pointerup', 26 * 8 + 2, 5, { metaKey: false });
    expect(onActivate).not.toHaveBeenCalled();
    // The modifier arms it: the bar again, the chip, and the hand.
    fire('pointermove', 27 * 8 + 2, 5);
    expect(createElement).toHaveBeenCalledTimes(4);
    expect(target.style.cursor).toBe('pointer');
    links.dispose();
  });

  it('stands aside over the scrollbar', () => {
    const { fire, target, links } = setup();
    fire('pointermove', 8 * 8 + 2, 5, { target: scrollbarNode });
    expect(target.style.cursor).not.toBe('pointer');
    links.dispose();
  });
});
