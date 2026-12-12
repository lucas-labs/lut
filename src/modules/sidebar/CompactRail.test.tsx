// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CompactRail } from './CompactRail';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const os = vi.hoisted(() => ({ mac: false }));
vi.mock('@/modules/platform', async () => ({
  get IS_MAC() {
    return os.mac;
  },
  useDragRegion: (await import('@/modules/platform/windowDrag')).useDragRegion,
}));

let host: HTMLDivElement;
let root: Root;

/** What each group was last asked to draw: by name or not, and how the views lay out. */
const asked = { spaces: null as boolean | null, tabs: null as boolean | null, views: null as string | null };

function renderRail(withTabs: boolean, group?: { name: string; icon?: string }) {
  act(() =>
    root.render(
      createElement(CompactRail, {
        group,
        spaces: (names) => {
          asked.spaces = names;
          return createElement('div', { 'data-testid': 'spaces' });
        },
        tabs: withTabs
          ? (names) => {
              asked.tabs = names;
              return createElement('div', { 'data-testid': 'tabs' });
            }
          : null,
        views: (layout) => {
          asked.views = layout;
          return createElement('div', { 'data-testid': 'views' });
        },
      }),
    ),
  );
}

/** The rail's width, as its ResizeObserver reports it. */
let reportWidth: (width: number) => void = () => {};

beforeEach(() => {
  os.mac = false;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly report: (entries: { contentRect: { width: number } }[]) => void) {}
      observe() {
        reportWidth = (width) => act(() => this.report([{ contentRect: { width } }]));
      }
      disconnect() {}
    },
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const slot = (name: string) => host.querySelector(`[data-slot="${name}"]`);

// The spaces and the tabs are the Spaces view's and the tab navigator's compact forms, tested with them.
describe('CompactRail', () => {
  it('leads with the logo, then the spaces, the separator and the tabs, and ends with the view buttons', () => {
    renderRail(true);
    expect(slot('rail-logo')?.textContent).toBe('lut');
    expect(slot('rail-spaces')?.querySelector('[data-testid="spaces"]')).not.toBeNull();
    expect(slot('rail-tabs')?.querySelector('[data-testid="tabs"]')).not.toBeNull();
    const order = [...host.querySelectorAll('[data-slot]')].map((el) => el.getAttribute('data-slot'));
    expect(order.filter((s) => s?.startsWith('rail-'))).toEqual([
      'rail-logo',
      'rail-groups',
      'rail-spaces',
      'rail-separator',
      'rail-tabs',
      'rail-views',
    ]);
    expect(slot('rail-views')?.querySelector('[data-testid="views"]')).not.toBeNull();
    // The groups take the room left, so the view buttons sit at the bottom.
    expect(slot('rail-groups')?.classList.contains('flex-1')).toBe(true);
  });

  it("leads with the active group's icon in place of the logo, named for screen readers", () => {
    renderRail(true, { name: 'Work' });
    expect(slot('rail-logo')?.textContent).toBe('lut');
    renderRail(true, { name: 'Work', icon: 'emoji:🚀' });
    expect(slot('rail-logo')?.textContent).toBe('🚀Work');
    expect(slot('rail-logo')?.querySelector('.sr-only')?.textContent).toBe('Work');
    renderRail(true, { name: 'Work', icon: 'rocket' });
    expect(slot('rail-logo')?.querySelector('svg')).not.toBeNull();
    expect(slot('rail-logo')?.textContent).toBe('Work');
    // The slot keeps its place and height, so the rail doesn't move.
    expect(slot('rail-logo')?.nextElementSibling).toBe(slot('rail-groups'));
    expect(slot('rail-logo')?.classList.contains('h-6')).toBe(true);
  });

  it('gives each group at most half the rail with tabs, and the spaces all of it without', () => {
    renderRail(true);
    expect(slot('rail-spaces')?.classList.contains('max-h-1/2')).toBe(true);
    expect(slot('rail-tabs')?.classList.contains('max-h-1/2')).toBe(true);
    renderRail(false);
    expect(slot('rail-spaces')?.classList.contains('max-h-1/2')).toBe(false);
    expect(slot('rail-tabs')).toBeNull();
    expect(slot('rail-separator')).toBeNull();
  });

  it("shows the Spaces and tabs as the sidebar's, without the logo, then lines up the views, as it widens", () => {
    renderRail(true);
    expect(asked).toEqual({ spaces: false, tabs: false, views: 'stacked' });
    expect(slot('rail-logo')).not.toBeNull();
    expect(slot('rail-groups')?.classList.contains('items-center')).toBe(true);
    reportWidth(89);
    expect(asked.spaces).toBe(false);
    reportWidth(90);
    expect(asked).toEqual({ spaces: true, tabs: true, views: 'stacked' });
    // The groups stretch, the logo gives way to the Spaces' header, the separator spans the rail.
    expect(slot('rail-logo')).toBeNull();
    expect(slot('rail-groups')?.classList.contains('items-stretch')).toBe(true);
    expect(slot('rail-separator')?.classList.contains('w-4')).toBe(false);
    reportWidth(120);
    expect(asked.views).toBe('icons');
    expect(slot('rail-views')?.classList.contains('self-stretch')).toBe(true);
    reportWidth(260);
    expect(asked.views).toBe('labels');
    reportWidth(40);
    expect(asked).toEqual({ spaces: false, tabs: false, views: 'stacked' });
    expect(slot('rail-logo')).not.toBeNull();
  });

  it('gives the traffic lights no row elsewhere', () => {
    renderRail(false);
    expect(slot('rail-traffic-lights')).toBeNull();
  });

  it("leaves macOS's traffic lights a row above the logo that drags the window", () => {
    os.mac = true;
    renderRail(false);
    const lights = slot('rail-traffic-lights');
    expect(lights?.hasAttribute('data-tauri-drag-region')).toBe(true);
    expect(lights?.nextElementSibling).toBe(slot('rail-logo'));
  });

  it('drags the window from its background, but not while the window is full screen', async () => {
    const { DragRegionProvider } = await import('@/modules/platform/windowDrag');
    const backgrounds = ['rail-logo', 'rail-groups', 'rail-spaces', 'rail-views'];
    renderRail(false);
    expect(host.querySelector('nav')?.getAttribute('data-tauri-drag-region')).toBe('');
    for (const name of backgrounds) expect(slot(name)?.getAttribute('data-tauri-drag-region')).toBe('');
    act(() =>
      root.render(
        createElement(DragRegionProvider, {
          value: 'false',
          children: createElement(CompactRail, { spaces: () => null, tabs: null, views: () => null }),
        }),
      ),
    );
    for (const name of backgrounds) expect(slot(name)?.getAttribute('data-tauri-drag-region')).toBe('false');
  });
});
