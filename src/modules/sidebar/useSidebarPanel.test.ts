// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  shouldPersistSidebarWidth,
  sidebarStartsCollapsed,
  useSidebarPanel,
} from './useSidebarPanel';

describe('shouldPersistSidebarWidth', () => {
  it('only persists a positive width from direct user interaction', () => {
    expect(shouldPersistSidebarWidth(320, true)).toBe(true);
    expect(shouldPersistSidebarWidth(320, false)).toBe(false);
    expect(shouldPersistSidebarWidth(0, true)).toBe(false);
  });
});

describe('sidebarStartsCollapsed', () => {
  it('starts collapsed unless the user left the sidebar open', () => {
    expect(sidebarStartsCollapsed(null)).toBe(true);
    expect(sidebarStartsCollapsed('1')).toBe(true);
    expect(sidebarStartsCollapsed('0')).toBe(false);
  });
});

type Controls = ReturnType<typeof useSidebarPanel>;

describe('useSidebarPanel in compact mode', () => {
  let host: HTMLDivElement;
  let root: Root;
  let controls: Controls;

  const explorer = { focus: vi.fn(), isFocused: () => false, focusSearch: vi.fn() };
  const explorerRef = { current: null as typeof explorer | null };

  function Harness({ compact }: { compact: boolean }) {
    controls = useSidebarPanel(explorerRef, compact);
    return null;
  }

  const render = (compact = true) => act(() => root.render(createElement(Harness, { compact })));
  const run = (f: () => void) => act(f);

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    // The rail was left shown.
    window.localStorage.clear();
    window.localStorage.setItem('lut.sidebar.collapsed', '0');
    explorer.focusSearch.mockReset();
    explorerRef.current = null;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    render();
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('starts the rail at its narrowest, and saves a width kept to the sidebar widest', () => {
    vi.useFakeTimers();
    try {
      expect(controls.railWidth).toBe(32);
      run(() => controls.persistRailWidth(140));
      expect(controls.railWidth).toBe(140);
      run(() => controls.persistRailWidth(900));
      expect(controls.railWidth).toBe(480);
      // Written once the width settles.
      expect(window.localStorage.getItem('lut.rail.width')).toBeNull();
      run(() => vi.advanceTimersByTime(200));
      expect(window.localStorage.getItem('lut.rail.width')).toBe('480');
    } finally {
      vi.useRealTimers();
    }
  });

  it('restores the saved rail width, kept between the narrowest and the widest', () => {
    act(() => root.unmount());
    for (const [stored, width] of [
      ['150', 150],
      ['10', 32],
      ['2000', 480],
      ['junk', 32],
    ] as const) {
      window.localStorage.setItem('lut.rail.width', stored);
      root = createRoot(host);
      render();
      expect(controls.railWidth).toBe(width);
      act(() => root.unmount());
    }
    root = createRoot(host);
  });

  it('hides and shows the rail, not the views, from the sidebar command, and stores it', () => {
    run(() => controls.toggleSidebar());
    expect(controls.sidebarHidden).toBe(true);
    expect(window.localStorage.getItem('lut.sidebar.collapsed')).toBe('1');
    run(() => controls.toggleSidebar());
    expect(controls.sidebarHidden).toBe(false);
    expect(controls.compactPanelOpen).toBe(false);
    expect(window.localStorage.getItem('lut.sidebar.collapsed')).toBe('0');
  });

  it('opens a view beside the rail, switches to the other and closes on its own', () => {
    run(() => controls.cycleSidebarView('source-control'));
    expect(controls.compactPanelOpen).toBe(true);
    expect(controls.sidebarView).toBe('source-control');
    run(() => controls.cycleSidebarView('explorer'));
    expect(controls.compactPanelOpen).toBe(true);
    expect(controls.sidebarView).toBe('explorer');
    run(() => controls.cycleSidebarView('explorer'));
    expect(controls.compactPanelOpen).toBe(false);
  });

  it('shows the rail with a view asked for while it is hidden', () => {
    run(() => controls.persistSidebarHidden(true));
    run(() => controls.openSidebarView('explorer'));
    expect(controls.sidebarHidden).toBe(false);
    expect(controls.compactPanelOpen).toBe(true);
  });

  it('shows the rail and closes the views when the spaces are asked for', () => {
    run(() => controls.cycleSidebarView('explorer'));
    run(() => controls.openSidebarView('spaces'));
    expect(controls.sidebarHidden).toBe(false);
    expect(controls.compactPanelOpen).toBe(false);
    expect(controls.sidebarView).toBe('explorer');
  });

  it('hides the views with the rail, and closes them when the rail is hidden by its command', () => {
    run(() => controls.cycleSidebarView('explorer'));
    // A drag on the rail's edge hides it, and may bring it back before its release: the views come back with it.
    run(() => controls.persistSidebarHidden(true));
    expect(controls.compactPanelOpen).toBe(false);
    expect(controls.sidebarCollapsed).toBe(true);
    run(() => controls.persistSidebarHidden(false));
    expect(controls.compactPanelOpen).toBe(true);
    run(() => controls.toggleSidebar());
    run(() => controls.toggleSidebar());
    expect(controls.compactPanelOpen).toBe(false);
  });

  it('opens Files to focus its search when they are closed, and focuses it at once when it is on screen', () => {
    vi.useFakeTimers();
    try {
      run(() => controls.cycleSidebarView('source-control'));
      run(() => controls.cycleSidebarView('source-control'));
      run(() => controls.focusExplorerSearch());
      expect(controls.compactPanelOpen).toBe(true);
      expect(controls.sidebarView).toBe('explorer');
      // The explorer mounts with the views; the search is focused on the next frame.
      explorerRef.current = explorer;
      vi.runAllTimers();
      expect(explorer.focusSearch).toHaveBeenCalledTimes(1);
      run(() => controls.focusExplorerSearch());
      expect(explorer.focusSearch).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the views off screen until they open, and starts them closed each time compact mode starts', () => {
    expect(controls.sidebarCollapsed).toBe(true);
    run(() => controls.cycleSidebarView('explorer'));
    expect(controls.sidebarCollapsed).toBe(false);
    // Full mode: the views are off screen only when the sidebar is hidden.
    render(false);
    expect(controls.sidebarCollapsed).toBe(false);
    render(true);
    expect(controls.sidebarCollapsed).toBe(true);
  });
});

describe('the sidebar width per view', () => {
  let host: HTMLDivElement;
  let root: Root;
  let controls: Controls;
  const explorerRef = { current: null };
  const panel = {
    width: 0,
    resize: vi.fn((size: string) => void (panel.width = Number.parseInt(size, 10))),
  };

  function Harness() {
    controls = useSidebarPanel(explorerRef, false);
    controls.sidebarRef.current = {
      getSize: () => ({ inPixels: panel.width, asPercentage: panel.width > 0 ? 10 : 0 }),
      resize: panel.resize,
    } as unknown as Controls['sidebarRef']['current'];
    return null;
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    panel.resize.mockClear();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('widens a narrow Spaces sidebar to Files and Git minimum when they are chosen', () => {
    window.localStorage.setItem('lut.sidebar.view', 'spaces');
    window.localStorage.setItem('lut.sidebar.width', '48');
    act(() => root.render(createElement(Harness)));
    expect(controls.sidebarWidthRef.current).toBe(48);
    panel.width = 48;
    act(() => controls.persistSidebarView('explorer'));
    expect(panel.resize).toHaveBeenCalledWith('200px');
    expect(controls.sidebarWidthRef.current).toBe(200);
    expect(window.localStorage.getItem('lut.sidebar.width')).toBe('200');
    // Back on Spaces nothing changes: the user narrows it again.
    act(() => controls.persistSidebarView('spaces'));
    expect(panel.resize).toHaveBeenCalledTimes(1);
  });

  it('keeps the minimum saved when Files is chosen right after narrowing Spaces', () => {
    vi.useFakeTimers();
    try {
      window.localStorage.setItem('lut.sidebar.view', 'spaces');
      act(() => root.render(createElement(Harness)));
      panel.width = 48;
      // The narrowing is written a moment later; Files is chosen before that.
      act(() => controls.persistSidebarWidth(48, true));
      act(() => controls.persistSidebarView('explorer'));
      act(() => vi.runAllTimers());
      expect(window.localStorage.getItem('lut.sidebar.width')).toBe('200');
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts Files or Git at least at their minimum, whatever width was saved on Spaces', () => {
    window.localStorage.setItem('lut.sidebar.view', 'source-control');
    window.localStorage.setItem('lut.sidebar.width', '48');
    act(() => root.render(createElement(Harness)));
    expect(controls.sidebarWidthRef.current).toBe(200);
  });
});
