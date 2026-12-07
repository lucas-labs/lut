import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { cn } from '@/lib/utils';
import { TITLE_BAR_MIN_WIDTH, type TitleBarPlacement } from '@/modules/header';
import { IS_MAC } from '@/modules/platform';
import {
  RAIL_MIN_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SidebarHeaderRow,
  type SidebarTrafficLights,
  useRailEdge,
} from '@/modules/sidebar';
import { TABS_COLUMN_MAX_WIDTH, TABS_COLUMN_MIN_WIDTH } from '@/modules/tabs';
import { type ComponentProps, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react';
import type { GroupImperativeHandle, Layout, PanelImperativeHandle } from 'react-resizable-panels';
import {
  foldSideLayoutChange,
  restoreWidth,
  settledLayout,
  sidebarHandle,
  sideLayoutChange,
} from './lib/sidePanelRestore';

/** Where macOS's traffic lights sit beside the sidebar's view headers (see `SidebarHeaderRow`). */
function sidebarTrafficLights(compact: boolean, placement: TitleBarPlacement): SidebarTrafficLights {
  if (!IS_MAC) return null;
  if (compact) return 'rail';
  return placement === 'inline' ? 'corner' : null;
}

/**
 * A side panel's resize handle is the 1px line between it and what follows. Its negative margin lets it overlap the
 * next panel instead of taking room, so a closed panel leaves no strip behind; a closed panel's handle is transparent.
 * The handle never measures 0px: the panel library loops on a zero-width separator.
 */
function handleClass(open: boolean) {
  return cn('-mr-px transition-colors duration-[var(--dur-fast)]', open ? 'bg-border' : 'bg-transparent');
}

/**
 * A side panel: it keeps its width in pixels when the window resizes, and the workspace takes the difference.
 *
 * Its `defaultSize` is the one it mounted with. The panel library re-registers a panel and lays its group out again
 * whenever `defaultSize` changes, so a size that follows the panel's own state (collapsed or not) feeds back into
 * itself.
 */
function SidePanel({ defaultSize, ...props }: ComponentProps<typeof ResizablePanel>) {
  const [mountedSize] = useState(defaultSize);
  return <ResizablePanel groupResizeBehavior="preserve-pixel-size" defaultSize={mountedSize} {...props} />;
}

const SIDE_PANELS = ['sidebar', 'tabs-column'] as const;

/** The room in px a widened rail always leaves the rest of the window: the title bar's narrowest. */
const RAIL_LEAVES = TITLE_BAR_MIN_WIDTH;

/**
 * Sets a layout the app makes itself, flagged so the group's report of it is not taken for one to correct. Outside the
 * component: the React Compiler does not compile a `try` without a `catch`.
 */
function applyOwnLayout(group: GroupImperativeHandle | null, layout: Layout, restoring: { current: boolean }) {
  restoring.current = true;
  try {
    group?.setLayout(layout);
  } finally {
    restoring.current = false;
  }
}

/**
 * Closes the compact views once the drag that collapsed them ends, if they are still collapsed then: taking a panel
 * out of its group in the middle of a drag would leave the drag on a layout that no longer exists, and the drag may
 * still open them again.
 */
function closeAfterDrag(panel: RefObject<PanelImperativeHandle | null>, close: () => void) {
  const closeIfCollapsed = () => {
    if ((panel.current?.getSize().inPixels ?? 0) <= 0) close();
  };
  if (document.querySelector('[data-separator="active"]')) {
    window.addEventListener('pointerup', closeIfCollapsed, { once: true });
  } else closeIfCollapsed();
}

type Props = {
  /** Shows only the workspace, with the title bar as an overlay; the side panels keep their state. */
  focusMode: boolean;
  /** The window is in OS full screen: nothing drags it. */
  fullScreen: boolean;
  /** Shows `rail` instead of the sidebar and the tab column; the views open beside it. */
  compact: boolean;
  rail: ReactNode;
  /** The rail's saved width in px; a narrow window draws it narrower. */
  railWidth: number;
  /** The rail's edge setting a width, by a drag or a key. */
  onRailWidthChange: (width: number) => void;
  /** In compact mode, whether the sidebar's views are open beside the rail. */
  compactPanelOpen: boolean;
  /** In compact mode, the views closing from their edge; in full mode that is `onSidebarHiddenChange`. */
  onCompactPanelChange: (open: boolean) => void;
  titleBar: ReactNode;
  titleBarPlacement: TitleBarPlacement;
  /** Vertical tab column right of the sidebar; null when the tabs are in the title bar. */
  tabsColumn: ReactNode;
  tabsColumnRef: RefObject<PanelImperativeHandle | null>;
  /** The tab column's width in px as the app keeps it; 0 is collapsed. */
  tabsColumnInitialWidth: number;
  onTabsColumnLayout: (width: number, isUserInteraction: boolean) => void;
  /** Whether the sidebar, or in compact mode the rail, is open (its handle then draws the line beside it). */
  sidebarOpen: boolean;
  /** Whether the vertical tab column is open. */
  tabsColumnOpen: boolean;
  /** Explorer / Source Control panel content. */
  sidebar: ReactNode;
  sidebarRef: RefObject<PanelImperativeHandle | null>;
  /** The sidebar's width in px as the app keeps it; 0 is hidden. */
  sidebarInitialWidth: number;
  /** The sidebar's stored width in px, hidden or not: the views open at it beside the rail. */
  sidebarWidth: number;
  /** How narrow the sidebar can be on its current view (`sidebarMinWidth`). */
  sidebarMinWidth: number;
  onSidebarLayout: (width: number, isUserInteraction: boolean) => void;
  /** The sidebar, or in compact mode the rail, hiding or showing. */
  onSidebarHiddenChange: (hidden: boolean) => void;
  /** The tab surfaces, with the single TerminalStack. */
  workspace: ReactNode;
  /** Bridges, dialogs and other overlays. */
  children?: ReactNode;
};

/**
 * Lays out the chrome around the workspace. Every region keeps its slot even when empty, so the
 * workspace never moves in the tree and the terminals never remount.
 */
export function AppShell({
  focusMode,
  fullScreen,
  compact,
  rail,
  railWidth,
  onRailWidthChange,
  compactPanelOpen,
  onCompactPanelChange,
  titleBar,
  titleBarPlacement,
  tabsColumn: tabsColumnProp,
  tabsColumnRef,
  tabsColumnInitialWidth,
  onTabsColumnLayout,
  sidebar,
  sidebarOpen,
  tabsColumnOpen,
  sidebarRef,
  sidebarInitialWidth,
  sidebarWidth,
  sidebarMinWidth,
  onSidebarLayout,
  onSidebarHiddenChange,
  workspace,
  children,
}: Props) {
  // Focus mode takes the side panels out, compact mode the tab column; their stored layout stays as it was.
  const tabsColumn = focusMode || compact ? null : tabsColumnProp;

  // The side panels' own widths as of the last layout the app accepted, and the group's last layout: when the group
  // lays itself out (a panel set change, a panel opening or closing), the side panels that should not have moved go
  // back to their width.
  const showRail = compact && !focusMode;
  // In compact mode the sidebar's panel is there only while its views are open, and it opens at the stored width.
  const showSidebar = !focusMode && (!compact || compactPanelOpen);
  const sidebarMountWidth = compact ? sidebarWidth : sidebarInitialWidth;
  const viewsOpen = compact ? compactPanelOpen : sidebarOpen;
  // The rail's edge resizes it, and hides or shows it (`useRailEdge`); a rail that ends hidden closes the views beside
  // it. Arrow keys step 5 % of the window's width, as a side panel's handle does.
  const main = useRef<HTMLElement | null>(null);
  const railId = useId();
  const railEdge = useRailEdge({
    shown: sidebarOpen,
    width: railWidth,
    room: () => (main.current?.offsetWidth ?? 0) - RAIL_LEAVES,
    step: () => (main.current?.offsetWidth ?? 0) * 0.05,
    onHiddenChange: onSidebarHiddenChange,
    onHidden: () => onCompactPanelChange(false),
    onWidthChange: onRailWidthChange,
  });
  // A narrow window draws the rail narrower than its width, down to its narrowest; its edge follows.
  const railRoom = `calc(100% - ${RAIL_LEAVES}px)`;
  const railBox = { width: railEdge.width, minWidth: RAIL_MIN_WIDTH, maxWidth: railRoom };
  const railEdgeAt = `max(${RAIL_MIN_WIDTH}px, min(${railEdge.width}px, ${railRoom}))`;
  const sizes = useRef<Record<string, number>>({
    sidebar: sidebarMountWidth,
    'tabs-column': tabsColumnInitialWidth,
  });
  const lastLayout = useRef<Layout | null>(null);
  // The widths the side panels should end at once the current batch of layout changes settles; null when none is
  // pending.
  const pending = useRef<Record<string, number> | null>(null);
  const restoring = useRef(false);
  const group = useRef<HTMLDivElement | null>(null);
  const groupHandle = useRef<GroupImperativeHandle | null>(null);
  // From the layout, not the panels' elements: a layout set from code is reported before it renders.
  const widthIn = (layout: Layout) => (id: string) =>
    Math.round(((layout[id] ?? 0) / 100) * (group.current?.offsetWidth ?? 0));

  const accept = (layout: Layout, isUserInteraction: boolean) => {
    // The side panels are gone in focus mode; their stored layout stays as it was.
    if (focusMode) return;
    const width = widthIn(layout);
    for (const id of SIDE_PANELS) if (id in layout) sizes.current[id] = width(id);
    if ('sidebar' in layout) onSidebarLayout(width('sidebar'), isUserInteraction);
    if (tabsColumn) onTabsColumnLayout(width('tabs-column'), isUserInteraction);
  };

  // The inline title bar always fits whole beside the open sidebar: dragging the sidebar stops at the bar's narrowest,
  // and a window too narrow for both closes the views (their button opens them again once there is room).
  const barInline = titleBarPlacement === 'inline';
  useEffect(() => {
    const el = group.current;
    if (!el || !barInline || !showSidebar || !viewsOpen) return;
    const check = () => {
      if (el.offsetWidth === 0 || el.offsetWidth >= sidebarMinWidth + TITLE_BAR_MIN_WIDTH) return;
      if (compact) onCompactPanelChange(false);
      else sidebarRef.current?.collapse();
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [barInline, showSidebar, viewsOpen, sidebarMinWidth, compact, onCompactPanelChange, sidebarRef]);

  /** Sets the sidebar to `px` with the workspace taking the difference; false when the group has no layout yet. */
  const resizeSidebar = (px: number) => {
    const handle = groupHandle.current;
    const layout = handle?.getLayout();
    if (!handle || !layout || !('sidebar' in layout)) return false;
    const settled = settledLayout({ sidebar: px }, layout, group.current?.offsetWidth ?? 0, 'workspace');
    if (settled) applyOwnLayout(handle, settled, restoring);
    return true;
  };

  // While the sidebar's edge has the focus (the panel library focuses it when its drag starts, and the arrow keys
  // move it then), the tab column keeps its width: the library would take the room from it first, and close it.
  const sidebarEdge = useRef<HTMLDivElement | null>(null);
  const [sidebarEdgeFocused, setSidebarEdgeFocused] = useState(false);

  // After the group's own layout pass, not inside it; every change one command made has been reported by then.
  const settle = () => {
    const targets = pending.current;
    pending.current = null;
    const layout = lastLayout.current;
    if (!targets || !layout) return;
    const settled = settledLayout(targets, layout, group.current?.offsetWidth ?? 0, 'workspace');
    if (settled) applyOwnLayout(groupHandle.current, settled, restoring);
    // The settled layout, also when it needed no correction and the group reported nothing more.
    if (lastLayout.current) accept(lastLayout.current, false);
  };
  return (
    <div className="relative flex h-screen flex-col overflow-hidden bg-frame text-foreground">
      <main ref={main} className="zoom-content relative flex min-h-0 flex-1">
        {/* The rail is no resizable panel: its edge resizes, hides and shows it on its own. It keeps its slot when
            absent, so the panel group never moves in the tree. */}
        {showRail ? (
          <div
            id={railId}
            data-chrome-rail
            className={cn('h-full min-h-0 shrink-0', !sidebarOpen && 'hidden')}
            style={railBox}
          >
            {rail}
          </div>
        ) : null}
        {/* The rail's edge, a line like a side panel's handle; with the rail hidden, an 8 px strip at the window's
            left edge. It follows the rail in the tree, so Tab reaches it right after the rail's buttons, before the
            views and the workspace (a terminal keeps Tab). */}
        {showRail ? (
          // A focusable separator is a control, as the side panels' handles are: <hr> takes no focus.
          // eslint-disable-next-line jsx-a11y/prefer-tag-over-role
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Compact sidebar width"
            aria-controls={railId}
            aria-valuemin={0}
            aria-valuemax={SIDEBAR_MAX_WIDTH}
            aria-valuenow={sidebarOpen ? railEdge.width : 0}
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            data-rail-edge
            {...railEdge.handlers}
            className={cn(
              'absolute inset-y-0 z-20 w-px cursor-col-resize select-none outline-none after:absolute after:inset-y-0 hover:bg-ring/40 focus-visible:ring-1 focus-visible:ring-ring',
              handleClass(sidebarOpen),
              sidebarOpen ? 'after:left-1/2 after:w-3 after:-translate-x-1/2' : 'after:left-0 after:w-2',
            )}
            style={{ left: sidebarOpen ? railEdgeAt : 0 }}
          />
        ) : null}
        <ResizablePanelGroup
          orientation="horizontal"
          className="min-h-0 flex-1"
          elementRef={group}
          groupRef={groupHandle}
          onFocus={(e) => setSidebarEdgeFocused(e.target === sidebarEdge.current)}
          onBlur={(e) => {
            if (e.target === sidebarEdge.current) setSidebarEdgeFocused(false);
          }}
          onLayoutChanged={(layout, { isUserInteraction }) => {
            const prev = lastLayout.current;
            lastLayout.current = layout;
            // A layout the settling itself causes is the intended one; it starts nothing new.
            if (!restoring.current) {
              const change = sideLayoutChange(prev, layout, isUserInteraction, SIDE_PANELS);
              if (pending.current || change.restore.length > 0) {
                const first = pending.current === null;
                pending.current = foldSideLayoutChange(pending.current ?? {}, change, widthIn(layout), (id) =>
                  restoreWidth(id, sizes.current[id], { viewsOpen, sidebarWidth }),
                );
                if (first) queueMicrotask(settle);
                // This layout is about to be corrected: the app records the settled one, not this.
                return;
              }
            }
            accept(layout, isUserInteraction);
          }}
        >
          {/* In focus mode the side panels leave their slots empty; they come back at their widths. In compact mode the
              sidebar's panel is there only while its views are open beside the rail, and its edge only resizes or
              closes them: closed, they open again from the rail's buttons. */}
          {showSidebar ? (
            <SidePanel
              id="sidebar"
              panelRef={(panel) => {
                sidebarRef.current = panel && sidebarHandle(panel, resizeSidebar);
              }}
              defaultSize={`${sidebarMountWidth}px`}
              minSize={`${sidebarMinWidth}px`}
              maxSize={`${SIDEBAR_MAX_WIDTH}px`}
              collapsible
              collapsedSize={0}
              onResize={(size) => {
                if (!compact) onSidebarHiddenChange(size.inPixels <= 0);
                else if (size.inPixels <= 0) closeAfterDrag(sidebarRef, () => onCompactPanelChange(false));
              }}
            >
              <div className="flex h-full min-h-0 flex-col">
                {/* macOS draws its traffic lights over the window's top-left corner, the sidebar's: with horizontal
                    tabs they share the views' header row, with vertical tabs they get a row of their own. In
                    compact mode they reach past the rail into the views' header row. */}
                {IS_MAC && !compact && titleBarPlacement === 'overlay' ? (
                  <div data-tauri-drag-region className="h-7 shrink-0" />
                ) : null}
                <div className="min-h-0 flex-1">
                  {/* Beside the inline title bar, the views' headers drag the window as the bar does. */}
                  <SidebarHeaderRow
                    lights={sidebarTrafficLights(compact, titleBarPlacement)}
                    railWidth={railEdge.width}
                    drag={titleBarPlacement === 'inline' && !fullScreen}
                  >
                    {sidebar}
                  </SidebarHeaderRow>
                </div>
              </div>
            </SidePanel>
          ) : null}
          {showSidebar ? <ResizableHandle elementRef={sidebarEdge} className={handleClass(viewsOpen)} /> : null}
          {/* The column and its handle keep their slots when absent, so the workspace never moves in the tree. */}
          {tabsColumn ? (
            <SidePanel
              id="tabs-column"
              panelRef={tabsColumnRef}
              defaultSize={`${tabsColumnInitialWidth}px`}
              minSize={`${TABS_COLUMN_MIN_WIDTH}px`}
              maxSize={`${TABS_COLUMN_MAX_WIDTH}px`}
              collapsible
              collapsedSize={0}
              disabled={sidebarEdgeFocused}
            >
              {tabsColumn}
            </SidePanel>
          ) : null}
          {tabsColumn ? <ResizableHandle className={handleClass(tabsColumnOpen)} /> : null}
          <ResizablePanel id="workspace" defaultSize="78%" minSize={barInline ? `${TITLE_BAR_MIN_WIDTH}px` : '30%'}>
            <div className="flex h-full min-h-0 flex-col">
              {/* Both bar slots always exist (null when unused), so the workspace keeps its place in the tree. */}
              {titleBarPlacement === 'inline' ? titleBar : null}
              <div className="lut-pane flex min-h-0 flex-1 flex-col">
                <div className="relative min-h-0 flex-1">{workspace}</div>
              </div>
            </div>
          </ResizablePanel>
        </ResizablePanelGroup>
      </main>

      {titleBarPlacement === 'overlay' ? titleBar : null}
      {children}
    </div>
  );
}
