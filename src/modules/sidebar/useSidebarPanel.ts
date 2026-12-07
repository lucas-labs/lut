import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import type { PanelImperativeHandle } from 'react-resizable-panels';
import {
  RAIL_MIN_WIDTH,
  SIDEBAR_FLOOR_WIDTH,
  SIDEBAR_MAX_WIDTH,
  sidebarMinWidth,
} from './sidebarWidth';
import type { SidebarViewId } from './types';

const SIDEBAR_DEFAULT_WIDTH = 260;
const SIDEBAR_WIDTH_STORAGE_KEY = 'lut.sidebar.width';
const SIDEBAR_VIEW_STORAGE_KEY = 'lut.sidebar.view';
const SIDEBAR_COLLAPSED_STORAGE_KEY = 'lut.sidebar.collapsed';
const RAIL_WIDTH_STORAGE_KEY = 'lut.rail.width';

export function shouldPersistSidebarWidth(width: number, isUserInteraction: boolean): boolean {
  return isUserInteraction && width > 0;
}

function clampSidebarWidth(width: number): number {
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_FLOOR_WIDTH, Math.round(width)));
}

function readSidebarWidth(): number {
  try {
    const stored = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    const parsed = stored ? Number.parseInt(stored, 10) : NaN;
    return Number.isFinite(parsed) ? clampSidebarWidth(parsed) : SIDEBAR_DEFAULT_WIDTH;
  } catch {
    return SIDEBAR_DEFAULT_WIDTH;
  }
}

function clampRailWidth(width: number): number {
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(RAIL_MIN_WIDTH, Math.round(width)));
}

function readRailWidth(): number {
  try {
    const stored = window.localStorage.getItem(RAIL_WIDTH_STORAGE_KEY);
    const parsed = stored ? Number.parseInt(stored, 10) : NaN;
    return Number.isFinite(parsed) ? clampRailWidth(parsed) : RAIL_MIN_WIDTH;
  } catch {
    return RAIL_MIN_WIDTH;
  }
}

function readSidebarView(): SidebarViewId {
  try {
    const stored = window.localStorage.getItem(SIDEBAR_VIEW_STORAGE_KEY);
    if (stored === 'spaces' || stored === 'explorer' || stored === 'source-control') return stored;
  } catch {
    // ignore
  }
  return 'explorer';
}

/** Returns true unless the stored value says the user left the sidebar open. */
export function sidebarStartsCollapsed(stored: string | null): boolean {
  return stored !== '0';
}

/** Saves a sidebar setting; storage may be unavailable (private mode), and the setting then lasts this session. */
function storeSidebarItem(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // keep the in-memory value
  }
}

function readSidebarHidden(): boolean {
  try {
    return sidebarStartsCollapsed(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY));
  } catch {
    return true;
  }
}

type FocusableExplorer = {
  focus: () => void;
  isFocused: () => boolean;
  focusSearch: () => void;
};

const isOpen = (panel: PanelImperativeHandle | null) =>
  panel ? panel.getSize().asPercentage > 0 : false;

/**
 * The sidebar's panel and its views, and in compact mode the rail that stands in for it.
 *
 * Two states: whether the sidebar is hidden, or in compact mode the rail (stored, shared by both modes), and whether
 * the views are closed. They are one in full mode. In compact mode the rail comes first and the views open on demand
 * beside it, from its buttons or the sidebar's commands: their panel exists only while they are open, it
 * starts closed, and it never stays open without the rail.
 */
export function useSidebarPanel(explorerRef: RefObject<FocusableExplorer | null>, compact = false) {
  const sidebarRef = useRef<PanelImperativeHandle | null>(null);
  const [sidebarView, setSidebarViewState] = useState<SidebarViewId>(readSidebarView);
  // A width saved on the Spaces view can be narrower than the view lut starts on allows.
  const [initialWidth] = useState(() =>
    Math.max(readSidebarWidth(), sidebarMinWidth(readSidebarView())),
  );
  const sidebarWidthRef = useRef(initialWidth);
  const sidebarWidthWriteTimerRef = useRef(0);
  const explorerReturnFocusRef = useRef<HTMLElement | null>(null);
  const [initialSidebarHidden] = useState(readSidebarHidden);
  const hiddenRef = useRef(initialSidebarHidden);
  const [sidebarHidden, setSidebarHidden] = useState(initialSidebarHidden);
  // The views beside the rail in compact mode; each time compact mode starts, they start closed.
  const [compactPanelOpen, setCompactPanelOpen] = useState(false);
  const [railWidth, setRailWidth] = useState(readRailWidth);
  const railWidthWriteTimerRef = useRef(0);
  const [panelMode, setPanelMode] = useState(compact);
  if (panelMode !== compact) {
    setPanelMode(compact);
    setCompactPanelOpen(false);
  }
  // The views beside the rail show only with it: a drag on the rail's edge can hide it and bring it back before its
  // release, and only a rail that stays hidden closes them.
  const compactViewsShown = compactPanelOpen && !sidebarHidden;
  // Whether the views are off screen: what is hidden can stop doing background work (fs watchers, git status
  // refreshes).
  const sidebarCollapsed = compact ? !compactViewsShown : sidebarHidden;

  /**
   * Switches the view. A view that needs more room than the sidebar has (Files or Git after a narrow Spaces view)
   * widens it to its minimum first; the user narrows only the Spaces view below that.
   */
  const persistSidebarView = useCallback((view: SidebarViewId) => {
    const min = sidebarMinWidth(view);
    const panel = sidebarRef.current;
    const width = panel ? panel.getSize().inPixels : 0;
    if (width > 0 && width < min) panel?.resize(`${min}px`);
    if (sidebarWidthRef.current < min) {
      sidebarWidthRef.current = min;
      // A narrower width still waiting to be written would land after this one.
      window.clearTimeout(sidebarWidthWriteTimerRef.current);
      sidebarWidthWriteTimerRef.current = 0;
      storeSidebarItem(SIDEBAR_WIDTH_STORAGE_KEY, String(min));
    }
    setSidebarViewState(view);
    storeSidebarItem(SIDEBAR_VIEW_STORAGE_KEY, view);
  }, []);

  /** The sidebar, or the rail, hiding or showing; the views beside the rail hide with it. */
  const persistSidebarHidden = useCallback((hidden: boolean) => {
    if (hiddenRef.current === hidden) return;
    hiddenRef.current = hidden;
    setSidebarHidden(hidden);
    storeSidebarItem(SIDEBAR_COLLAPSED_STORAGE_KEY, hidden ? '1' : '0');
  }, []);

  /** Whether the sidebar, or in compact mode the rail, is shown. */
  const isSidebarOpen = useCallback(
    () => (compact ? !hiddenRef.current : isOpen(sidebarRef.current)),
    [compact],
  );

  /** Shows the sidebar at its last width, or the rail; or hides it. */
  const setSidebarOpen = useCallback(
    (open: boolean) => {
      if (compact) {
        persistSidebarHidden(!open);
        // Hiding the rail closes the views beside it.
        if (!open) setCompactPanelOpen(false);
        return;
      }
      const p = sidebarRef.current;
      if (!p || open === isOpen(p)) return;
      if (open) p.resize(`${sidebarWidthRef.current}px`);
      else p.collapse();
    },
    [compact, persistSidebarHidden],
  );

  const toggleSidebar = useCallback(
    () => setSidebarOpen(!isSidebarOpen()),
    [isSidebarOpen, setSidebarOpen],
  );

  const viewsOpen = useCallback(
    () => (compact ? compactViewsShown : isOpen(sidebarRef.current)),
    [compact, compactViewsShown],
  );

  /** Opens the views at their last width; in compact mode beside the rail, which shows with them. */
  const openViews = useCallback(() => {
    if (compact) {
      persistSidebarHidden(false);
      setCompactPanelOpen(true);
      return;
    }
    const panel = sidebarRef.current;
    if (panel && !isOpen(panel)) panel.resize(`${sidebarWidthRef.current}px`);
  }, [compact, persistSidebarHidden]);

  const closeViews = useCallback(() => {
    if (compact) setCompactPanelOpen(false);
    else sidebarRef.current?.collapse();
  }, [compact]);

  /** In compact mode the spaces live on the rail: asking for them shows the rail, and the views close. */
  const showSpacesOnRail = useCallback(() => {
    persistSidebarHidden(false);
    setCompactPanelOpen(false);
  }, [persistSidebarHidden]);

  const cycleSidebarView = useCallback(
    (view: SidebarViewId) => {
      if (compact && view === 'spaces') {
        showSpacesOnRail();
        return;
      }
      if (!viewsOpen()) {
        openViews();
        if (view !== sidebarView) persistSidebarView(view);
        return;
      }
      if (view === sidebarView) {
        closeViews();
        return;
      }
      persistSidebarView(view);
    },
    [compact, closeViews, openViews, persistSidebarView, showSpacesOnRail, sidebarView, viewsOpen],
  );

  const openSidebarView = useCallback(
    (view: SidebarViewId) => {
      if (compact && view === 'spaces') {
        showSpacesOnRail();
        return;
      }
      openViews();
      if (view !== sidebarView) persistSidebarView(view);
    },
    [compact, openViews, persistSidebarView, showSpacesOnRail, sidebarView],
  );

  const persistSidebarWidth = useCallback((next: number, isUserInteraction: boolean) => {
    if (!shouldPersistSidebarWidth(next, isUserInteraction)) return;
    sidebarWidthRef.current = next;
    if (sidebarWidthWriteTimerRef.current) {
      window.clearTimeout(sidebarWidthWriteTimerRef.current);
    }
    sidebarWidthWriteTimerRef.current = window.setTimeout(() => {
      sidebarWidthWriteTimerRef.current = 0;
      storeSidebarItem(SIDEBAR_WIDTH_STORAGE_KEY, String(next));
    }, 200);
  }, []);

  /** Sets the compact rail's width, kept between its narrowest and the sidebar's widest, and saves it. */
  const persistRailWidth = useCallback((next: number) => {
    const width = clampRailWidth(next);
    setRailWidth(width);
    window.clearTimeout(railWidthWriteTimerRef.current);
    railWidthWriteTimerRef.current = window.setTimeout(() => {
      railWidthWriteTimerRef.current = 0;
      storeSidebarItem(RAIL_WIDTH_STORAGE_KEY, String(width));
    }, 200);
  }, []);

  useEffect(() => {
    return () => {
      if (sidebarWidthWriteTimerRef.current) {
        window.clearTimeout(sidebarWidthWriteTimerRef.current);
      }
      window.clearTimeout(railWidthWriteTimerRef.current);
    };
  }, []);

  /**
   * Focuses the explorer's search, opening the explorer first when it is not on screen (another view, the sidebar
   * hidden, or in compact mode the views closed, when it is not even mounted): the search is focused once it is.
   */
  const focusExplorerSearch = useCallback(() => {
    const explorer = explorerRef.current;
    if (explorer && sidebarView === 'explorer' && viewsOpen()) {
      explorer.focusSearch();
      return;
    }
    openViews();
    if (sidebarView !== 'explorer') persistSidebarView('explorer');
    requestAnimationFrame(() => explorerRef.current?.focusSearch());
  }, [explorerRef, openViews, persistSidebarView, sidebarView, viewsOpen]);

  const toggleExplorerFocus = useCallback(() => {
    const explorer = explorerRef.current;
    const collapsed = !viewsOpen();
    if (sidebarView !== 'explorer' || collapsed) {
      if (collapsed) openViews();
      if (sidebarView !== 'explorer') persistSidebarView('explorer');
      const active = document.activeElement;
      explorerReturnFocusRef.current =
        active instanceof HTMLElement && active !== document.body ? active : null;
      requestAnimationFrame(() => explorerRef.current?.focus());
      return;
    }
    if (!explorer) return;
    if (explorer.isFocused()) {
      const target = explorerReturnFocusRef.current;
      explorerReturnFocusRef.current = null;
      if (target && document.body.contains(target)) {
        target.focus();
      } else {
        (document.activeElement as HTMLElement | null)?.blur?.();
      }
      return;
    }
    const active = document.activeElement;
    explorerReturnFocusRef.current =
      active instanceof HTMLElement && active !== document.body ? active : null;
    explorer.focus();
  }, [explorerRef, openViews, persistSidebarView, sidebarView, viewsOpen]);

  return {
    sidebarRef,
    sidebarWidthRef,
    sidebarView,
    sidebarHidden,
    sidebarCollapsed,
    /** In compact mode, whether the views are open beside the rail (and the rail shown). */
    compactPanelOpen: compactViewsShown,
    /** The compact rail's width in px, shown or hidden. */
    railWidth,
    persistRailWidth,
    initialSidebarHidden,
    persistSidebarView,
    persistSidebarHidden,
    setCompactPanelOpen,
    toggleSidebar,
    isSidebarOpen,
    setSidebarOpen,
    cycleSidebarView,
    openSidebarView,
    persistSidebarWidth,
    toggleExplorerFocus,
    focusExplorerSearch,
  };
}
