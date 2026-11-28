import { AppLogo } from '@/components/AppLogo';
import { Button } from '@/components/ui/button';
import { WindowControls } from '@/components/WindowControls';
import { TitleBarHoldProvider } from '@/lib/titleBarHold';
import { cn } from '@/lib/utils';
import { NotificationBell } from '@/modules/agents';
import type { TabNavigatorActions, TabNavigatorItem } from '@/modules/navigation';
import { dragRegion, IS_MAC, USE_CUSTOM_WINDOW_CONTROLS, useWindowFullScreen } from '@/modules/platform';
import { ShortcutKeys, useShortcutLabel } from '@/modules/shortcuts';
import { type NewTabMenuActions, TAB_AREA_MIN_WIDTH, TabNavigator, tabsMinWidth, tabsRoom } from '@/modules/tabs';
import { CenterFocusIcon, OptionsIcon, PanelArrowRightIcon } from '@lut/lut-icons';
import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { CwdBreadcrumb, type TrailLevel } from './CwdBreadcrumb';
import { FocusCrumbs } from './FocusCrumbs';
import { SearchInline, type SearchInlineHandle, type SearchTarget } from './SearchInline';
import { TitleBarMenu } from './TitleBarMenu';
import { useTitleBarReveal } from './useTitleBarReveal';

/**
 * Where the bar sits (E11-02): `inline` above the workspace, always shown, carrying the horizontal tabs; `overlay`
 * over the top of the window, hidden until the pointer rests on the top edge (vertical tabs).
 */
export type TitleBarPlacement = 'inline' | 'overlay';

/**
 * What lies between an inline bar and the window's left edge: the sidebar or the views beside the rail (`panel`), the
 * compact rail alone (`rail`), or nothing (`window`). On macOS the bar keeps clear of the traffic lights over it.
 */
export type TitleBarCorner = 'panel' | 'rail' | 'window';

/** The bar's start, past macOS's traffic lights: 80px from the window's edge. */
const TRAFFIC_LIGHTS_INSET = { panel: 'pl-1.5', rail: 'pl-12', window: 'pl-20' } as const;

type Props = {
  placement: TitleBarPlacement;
  /** Whether an inline bar carries the tab strip: false with vertical tabs (macOS's compact sidebar, E27-06). */
  tabStrip: boolean;
  /** What lies left of an inline bar. */
  corner: TitleBarCorner;
  /** The active space's tabs, for the strip (inline only). */
  tabs: TabNavigatorItem[];
  tabActions: TabNavigatorActions;
  newTabMenu: NewTabMenuActions;
  /** False while the sidebar (and the vertical tab rail) are closed. */
  sidePanelsOpen: boolean;
  /** Hides the sidebar (and the vertical tab rail) while either is open, shows them otherwise. */
  onToggleSidebar: () => void;
  /** Focus mode (E12-10): the bar, then an overlay, leads with the way out instead of the sidebar button. */
  focusMode: boolean;
  onExitFocus: () => void;
  /** The spaces, for focus mode's space menu; the active space's tabs are `tabs`. */
  spaces: readonly { id: string; name: string }[];
  activeSpaceId: string | null;
  onSwitchSpace: (id: string) => void;
  onActivateAgent: (tabId: number, leafId: number) => void;
  onOpenSettings: () => void;
  searchTarget: SearchTarget;
  searchRef: RefObject<SearchInlineHandle | null>;
  /** The active terminal's directory, for the breadcrumb. */
  cwd: string | null;
  /** The active file, which the breadcrumb shows instead of `cwd`. */
  filePath: string | null;
  home: string | null;
  /** `cd` the active terminal to a breadcrumb segment. */
  onCd: (path: string) => void;
};

/**
 * The steps the bar takes as it runs short of room, in order: the path folds to its current folder (1), the path
 * hides (2), and the sidebar button, the search and Settings go into a "⋯" menu (3). The tabs, the notifications
 * and the window's buttons always show; the tabs shrink before any step, and show arrows after the path's.
 */
const STEPS = 3;
/** The steps that make room for the tabs to all show; past them the tabs scroll with their arrows. */
const PATH_STEPS = 2;

/** The bar's drag area between the tabs and its end, at its narrowest. */
const SPACER_MIN_WIDTH = 24;

/**
 * The narrowest the inline bar can be with every step taken, on any platform: its padding (6 px), the tabs' area at
 * its narrowest (142 px), the drag area (24 px), the notifications (24 px), the "⋯" with its margin (30 px) and the
 * window's buttons (Windows': 120 px), with the gaps between them (356 px), and a few pixels for rounding.
 */
export const TITLE_BAR_MIN_WIDTH = 360;

/** The window's title bar, per the E11-02 design. */
export function TitleBar(props: Props) {
  const overlay = props.placement === 'overlay';
  const reveal = useTitleBarReveal(overlay);
  const row = <TitleBarRow {...props} />;
  if (!overlay) return row;
  return (
    <TitleBarHoldProvider value={reveal.hold}>
      <div aria-hidden className="absolute inset-x-0 top-0 z-40 h-3" {...reveal.zoneProps} />
      <div
        {...reveal.barProps}
        className={cn(
          'absolute inset-x-0 top-0 z-50 transition-[transform,opacity] duration-160 ease-out motion-reduce:transition-none',
          !reveal.visible && 'pointer-events-none -translate-y-full opacity-0',
        )}
      >
        {row}
      </div>
    </TitleBarHoldProvider>
  );
}

function TitleBarRow({
  placement,
  tabStrip,
  corner,
  tabs,
  tabActions,
  newTabMenu,
  sidePanelsOpen,
  onToggleSidebar,
  focusMode,
  onExitFocus,
  spaces,
  activeSpaceId,
  onSwitchSpace,
  onActivateAgent,
  onOpenSettings,
  searchTarget,
  searchRef,
  cwd,
  filePath,
  home,
  onCd,
}: Props) {
  const inline = placement === 'inline';
  const rootRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLSpanElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const spacerRef = useRef<HTMLSpanElement>(null);
  const drag = dragRegion(useWindowFullScreen());
  const focusShortcut = useShortcutLabel('view.focusMode');
  const strip = inline && tabStrip;

  // How far the bar has given way (`STEPS`). A step is taken when the bar overflows, or (the path's) when the tabs
  // don't all fit at their smallest; the room it freed is kept, and the bar steps back once that room is spare again.
  const [level, setLevel] = useState(0);
  const levelRef = useRef(0);
  const freed = useRef<number[]>([]);
  const stepping = useRef<{ from: number; fixed: number } | null>(null);
  const fit = useCallback(() => {
    const root = rootRef.current;
    if (!root || root.clientWidth === 0) return;
    // The width of what doesn't stretch: the sidebar button and the bar's end (the path to the window's buttons).
    const fixed = (toggleRef.current?.offsetWidth ?? 0) + (endRef.current?.offsetWidth ?? 0);
    const last = stepping.current;
    if (last) {
      freed.current[last.from] = last.fixed - fixed;
      stepping.current = null;
    }
    const area = strip ? root.querySelector<HTMLElement>('[data-tab-area]') : null;
    const room = area ? tabsRoom(area) : null;
    // How much the tabs could still give up and all show, and how much the stretching parts could still shrink.
    const spare = room === null ? Number.POSITIVE_INFINITY : room - tabsMinWidth(tabs);
    // An area whose content already spills over has nothing to give, whatever its width.
    const spill = area ? area.scrollWidth - area.clientWidth : 0;
    const areaGive = !area ? 0 : spill > 1 ? -spill : area.offsetWidth - TAB_AREA_MIN_WIDTH;
    const give = areaGive + (spacerRef.current?.offsetWidth ?? 0) - SPACER_MIN_WIDTH;
    const l = levelRef.current;
    const back = (freed.current[l - 1] ?? 0) + 1;
    const overflow = root.scrollWidth > root.clientWidth + 1;
    let next = l;
    if ((overflow || (l < PATH_STEPS && spare < 0)) && l < STEPS) next = l + 1;
    else if (!overflow && l > 0 && give >= back && (l - 1 >= PATH_STEPS || spare >= back)) next = l - 1;
    if (next === l) return;
    if (next > l) stepping.current = { from: l, fixed };
    levelRef.current = next;
    setLevel(next);
  }, [strip, tabs]);

  // After every render (the tabs, the path or a step changed what the bar holds) and whenever it or its end resize.
  useLayoutEffect(fit);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => fit());
    for (const el of [rootRef.current, endRef.current]) if (el) observer.observe(el);
    return () => observer.disconnect();
  }, [fit]);

  const menu = level >= STEPS;
  const pathLevel: TrailLevel = level === 0 ? 'full' : level === 1 ? 'folded' : 'hidden';

  // macOS draws its traffic lights over the window's top-left corner: the bar keeps clear of them where it comes
  // near it (always as an overlay, inline unless the sidebar or the views lead).
  const inset = IS_MAC ? TRAFFIC_LIGHTS_INSET[inline ? corner : 'window'] : 'pl-1.5';
  const appMark = (
    // On macOS the mark ends the bar, by the window's rounded corner: as much room after it as before it.
    <span className={cn('flex shrink-0 items-center text-muted-foreground', IS_MAC ? 'pr-3.5 pl-2' : 'px-2')}>
      <AppLogo />
    </span>
  );

  return (
    <div
      ref={rootRef}
      data-tauri-drag-region={drag}
      // Empty chrome falls through to WebKit Reload, which reloads the webview and closes every shell. Menus of
      // the tabs and the breadcrumb still open: Radix handles their triggers before this bubbles.
      onContextMenu={(e) => e.preventDefault()}
      className={cn(
        // The bottom line is drawn under the row's content so the active tab can cover it and join the area below.
        'relative flex h-7 shrink-0 items-center gap-0.5 select-none',
        'after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border',
        // Inline, the bar is chrome: `frame`, which window vibrancy (Mica) turns transparent. As an overlay it floats
        // over the terminals, so it paints the theme's rail colour, opaque, or the terminal would show through it.
        inline ? 'bg-frame' : 'bg-sidebar',
        inset,
      )}
    >
      {!inline && !IS_MAC && appMark}
      {focusMode ? (
        <>
          <Button variant="outline-subtle" size="xs" onClick={onExitFocus} className="ml-1 gap-1.5 pr-0.5">
            <CenterFocusIcon size="sm" />
            Exit focus mode
            {focusShortcut ? (
              // The bar's key chip, scaled to the 20 px button.
              <span className="rounded-[3px] bg-accent px-1 font-mono text-[10px] leading-3.5 text-muted-foreground">
                <ShortcutKeys label={focusShortcut} />
              </span>
            ) : null}
          </Button>
          {/* The sidebar and the tabs are hidden: where you are, and menus to go elsewhere. */}
          <FocusCrumbs
            spaces={spaces}
            activeSpaceId={activeSpaceId}
            onSwitchSpace={onSwitchSpace}
            tabs={tabs}
            onSelectTab={tabActions.select}
          />
        </>
      ) : menu ? null : (
        <span ref={toggleRef} className="flex shrink-0">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onToggleSidebar}
            aria-label="Toggle sidebar"
            aria-pressed={sidePanelsOpen}
            title="Toggle sidebar"
          >
            <PanelArrowRightIcon size="sm" />
          </Button>
        </span>
      )}
      {strip && (
        <TabNavigator
          orientation="horizontal"
          items={tabs}
          actions={tabActions}
          narrow={level > 0}
          dragRegion={drag}
          newTabMenu={newTabMenu}
        />
      )}
      <span
        ref={spacerRef}
        data-tauri-drag-region={drag}
        className="h-full flex-1"
        style={{ minWidth: SPACER_MIN_WIDTH }}
      />
      {/* The bar's end: the path sits by the search, so the left side is the tabs' alone. */}
      <div ref={endRef} data-tauri-drag-region={drag} className="flex h-full shrink-0 items-center gap-0.5">
        <CwdBreadcrumb cwd={cwd} filePath={filePath} home={home} onCd={onCd} level={pathLevel} />
        {pathLevel === 'hidden' ? null : <span aria-hidden className="w-1.5 shrink-0" />}
        <SearchInline ref={searchRef} target={searchTarget} inMenu={menu} />
        <NotificationBell onActivate={onActivateAgent} />
        {menu ? (
          <span className="mr-1.5 flex">
            <TitleBarMenu
              sidebarToggle={!focusMode}
              sidePanelsOpen={sidePanelsOpen}
              onToggleSidebar={onToggleSidebar}
              cwd={cwd}
              filePath={filePath}
              home={home}
              onCd={onCd}
              onSearch={() => searchRef.current?.focus()}
              onOpenSettings={onOpenSettings}
            />
          </span>
        ) : (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onOpenSettings}
            aria-label="Settings"
            title="Settings"
            className="mr-1.5"
          >
            <OptionsIcon size="sm" />
          </Button>
        )}
        {!inline && IS_MAC && appMark}
        {USE_CUSTOM_WINDOW_CONTROLS && <WindowControls />}
      </div>
    </div>
  );
}
