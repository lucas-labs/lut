import { Button, buttonVariants } from '@/components/ui/button';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { Input } from '@/components/ui/input';
import { Kbd } from '@/components/ui/kbd';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useElementWidth } from '@/lib/useElementWidth';
import { useRovingFocus } from '@/lib/useRovingFocus';
import { cn } from '@/lib/utils';
import {
  TabIcon,
  type TabNavigatorActions,
  type TabNavigatorItem,
  type TabNavigatorOrientation,
  TabStatus,
} from '@/modules/navigation';
import { useDragRegion } from '@/modules/platform';
import { ShortcutKeys, useShortcutLabel } from '@/modules/shortcuts';
import { ColorMenu, colorTint } from '@/modules/theme';
import { CancelCircleIcon, ChevronIcon, PencilIcon, PlusIcon, XIcon } from '@lut/lut-icons';
import { Fragment, useEffect, useRef, useState } from 'react';
import { TAB_AREA_MIN_WIDTH, TAB_GAP, tabMinWidth, useVisibleTabs } from './lib/useVisibleTabs';
import { NewTabMenu, type NewTabMenuActions } from './NewTabMenu';

/**
 * How the tabs are drawn: the tab orientation's strip or column, or the compact sidebar's rail (E27-02), a column of
 * numbered buttons that behaves as the column does.
 */
export type TabNavigatorLayout = TabNavigatorOrientation | 'compact';

type Props = {
  /** The active space's tabs, in strip order. */
  items: TabNavigatorItem[];
  actions: TabNavigatorActions;
  /** A strip in the title bar, a column beside the workspace, or the compact sidebar's buttons. */
  orientation: TabNavigatorLayout;
  /** The column's heading: the active space's name. */
  heading?: string;
  /** The heading on a column too narrow for it (`ICON_ONLY_WIDTH`): the space's initial. */
  headingMark?: string;
  /** Narrow window: shorter titles in the strip. */
  narrow?: boolean;
  /** The strip's `data-tauri-drag-region` value: "false" while the window is full screen. */
  dragRegion?: '' | 'false';
  newTabMenu: NewTabMenuActions;
};

/** Why a private terminal's tab carries the incognito icon. */
const PRIVATE_TAB_HINT = "This terminal isn't saved in the Space, so it won't come back after a restart.";

/** At this width or less the column shows each tab by its icon alone, its name in a tooltip. */
const ICON_ONLY_WIDTH = 70;

const HIDDEN_SCROLLBAR = '[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

/** A tab's mark on the compact sidebar: its position 1 to 9, the "Jump to tab" digits; "…" from the 10th on. */
export function tabMark(index: number): string {
  return index < 9 ? String(index + 1) : '…';
}

/**
 * The tabs of the active space, per the E11-02 design: a strip (horizontal) or a column (vertical); or, on the compact
 * sidebar (E27-02), a column of buttons with the tabs' numbers.
 */
export function TabNavigator({
  items,
  actions,
  orientation,
  heading,
  headingMark,
  narrow,
  dragRegion = '',
  newTabMenu,
}: Props) {
  // The compact buttons are a column: they take the column's keys, drag and drop mark.
  const vertical = orientation !== 'horizontal';
  const rail = orientation === 'compact';
  const activeId = items.find((t) => t.active)?.id;
  const closeHint = useShortcutLabel('tab.close');
  const jumpHint = useShortcutLabel('tab.selectByIndex');
  const scrollRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  // One Tab stop on the active tab; the arrow keys move the focus, Enter or Space selects (E27-13). Selecting gives
  // the focus to the tab's content, so the arrows must not select or the keys would land in the terminal.
  // The column's and the compact list's background, below the tabs, drags the window.
  const backgroundDrag = useDragRegion();
  // A column too narrow for the names: each tab is its icon, named by a tooltip as the compact buttons are.
  const [columnRef, columnWidth] = useElementWidth<HTMLElement>();
  const iconOnly = vertical && !rail && columnWidth !== null && columnWidth <= ICON_ONLY_WIDTH;
  const tipped = rail || iconOnly;
  // The strip shows whole tabs only: those that fit, with arrows when they don't all (the column scrolls natively).
  const shown = useVisibleTabs(areaRef, items, activeId, !vertical);
  const firstShown = shown.range?.start ?? 0;
  const isShown = (i: number) => !shown.range || (i >= shown.range.start && i < shown.range.end);
  // The Tab stop is a shown tab: the active one, or the first shown while the active one is out of sight.
  const roving = useRovingFocus(
    items.filter((_, i) => isShown(i)).map((t) => t.id),
    activeId ?? null,
    vertical ? 'vertical' : 'horizontal',
  );
  const [editingId, setEditingId] = useState<number | null>(null);
  // The tab whose menu is open, so applying a custom colour can close it.
  const [menuId, setMenuId] = useState<number | null>(null);
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dropGap, setDropGap] = useState<number | null>(null);
  const drag = useRef<{ pointerId: number; start: number; fromId: number; active: boolean } | null>(null);
  // The tab to focus once its rename input is gone, when Enter or Escape ended the edit.
  const refocusId = useRef<number | null>(null);

  const endEdit = (id: number, byKey: boolean) => {
    if (byKey) refocusId.current = id;
    setEditingId(null);
  };

  useEffect(() => {
    if (editingId !== null || refocusId.current === null) return;
    const id = refocusId.current;
    refocusId.current = null;
    scrollRef.current?.querySelector<HTMLElement>(`[data-tab-id="${id}"]`)?.focus();
  }, [editingId]);

  // Play the enter animation only for tabs opened after the first paint, never for the restored set. Cells are
  // keyed, so a switch or a reorder doesn't remount them and doesn't replay it.
  const [restored] = useState(() => new Set(items.map((t) => t.id)));

  /** Pointer position along the navigator: x for the strip, y for the rail. */
  const along = (e: { clientX: number; clientY: number }) => (vertical ? e.clientY : e.clientX);

  // A tab the arrow keys reached past the shown ones: focused once it shows.
  const focusOnShow = useRef<number | null>(null);
  useEffect(() => {
    const id = focusOnShow.current;
    if (id === null || !shown.range || !isShown(items.findIndex((t) => t.id === id))) return;
    focusOnShow.current = null;
    scrollRef.current?.querySelector<HTMLElement>(`[data-tab-id="${id}"]`)?.focus();
  });

  // The arrow keys past the shown tabs bring the next one into sight; the focus follows it once it shows.
  const revealByKey = (key: string, index: number) => {
    const to = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: items.length - 1 }[key];
    if (to === undefined || to < 0 || to >= items.length || isShown(to)) return;
    focusOnShow.current = items[to].id;
    shown.reveal(items[to].id);
  };

  const gapAt = (position: number) => {
    const els = Array.from(scrollRef.current?.querySelectorAll<HTMLElement>('[data-tab-id]') ?? []);
    for (let i = 0; i < els.length; i++) {
      const r = els[i].getBoundingClientRect();
      const middle = vertical ? r.top + r.height / 2 : r.left + r.width / 2;
      if (position < middle) return firstShown + i;
    }
    return firstShown + els.length;
  };

  const endDrag = (currentTarget: HTMLElement) => {
    const st = drag.current;
    if (st) currentTarget.releasePointerCapture?.(st.pointerId);
    drag.current = null;
    setDraggingId(null);
    setDropGap(null);
    setPageTextSelection(true);
  };

  // Keep the active tab visible after selection / open, in the column and the rail.
  useEffect(() => {
    if (!vertical) return;
    const active = scrollRef.current?.querySelector<HTMLElement>(`[data-tab-id="${activeId}"]`);
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId, vertical]);

  const srcIndex = items.findIndex((x) => x.id === draggingId);
  const showGap = (gap: number) => draggingId !== null && dropGap === gap && gap !== srcIndex && gap !== srcIndex + 1;

  const cellClass = (t: TabNavigatorItem) =>
    rail
      ? cn(
          buttonVariants({ variant: 'rail', size: 'icon-sm' }),
          'group/vt relative shrink-0',
          !t.active && 'opacity-70 hover:opacity-100',
        )
      : vertical
        ? cn(
            'group/vt relative flex h-8 w-full min-w-0 shrink-0 items-center gap-2 rounded-md text-left text-sm text-foreground outline-none',
            iconOnly ? 'justify-center' : 'px-2.5',
            'hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring',
            // The active tab is ringed and the others' names are dimmed, so it stands out among coloured tabs.
            t.active ? 'bg-accent' : 'opacity-70 hover:opacity-100',
          )
        : cn(
            // A full strip shrinks its tabs, as a browser's: each keeps its whole box down to its smallest width
            // (`cellProps`) and cuts its title.
            'relative flex shrink items-center gap-1.5 overflow-hidden rounded-t-md px-3 text-xs whitespace-nowrap outline-none',
            'focus-visible:ring-1 focus-visible:ring-ring',
            t.active
              ? 'z-[1] h-[25px] bg-background text-foreground shadow-[inset_1px_0_0_var(--border),inset_-1px_0_0_var(--border),inset_0_1px_0_var(--border)]'
              : 'mb-px h-6 text-muted-foreground hover:bg-accent hover:text-foreground',
          );

  // A strip tab's colour and its smallest width, the one the strip counts with.
  const cellProps = (t: TabNavigatorItem) => {
    const tint = colorTint(t.color, orientation);
    return vertical ? tint : { ...tint, style: { ...tint.style, minWidth: tabMinWidth(!!t.active) } };
  };

  const titleClass = (t: TabNavigatorItem) =>
    cn(
      'truncate',
      vertical ? 'min-w-0 flex-1' : cn('min-w-0', narrow ? 'max-w-48' : 'max-w-80'),
      vertical && !t.active && 'text-foreground/55 group-hover/vt:text-foreground',
      t.preview && 'italic',
    );

  const cells = items.map((t, i) => {
    if (!isShown(i)) return null;
    const isNew = !restored.has(t.id);

    // While renaming, the cell is not the tab button: an <input> inside a <button> is invalid HTML, and WebKit
    // blocks focus and selection in it. A compact button has no room for it: its field opens beside it (below).
    if (editingId === t.id && t.renamable && !tipped) {
      return (
        <Fragment key={t.id}>
          {showGap(i) && <DropIndicator vertical={vertical} />}
          <div data-tab-id={t.id} className={cellClass(t)} {...cellProps(t)}>
            <TabIcon id={t.id} />
            <TabRenameInput
              initial={t.title}
              onCommit={(value, byKey) => {
                actions.rename(t.id, value);
                endEdit(t.id, byKey);
              }}
              onCancel={(byKey) => endEdit(t.id, byKey)}
            />
          </div>
          {i === items.length - 1 && showGap(items.length) && <DropIndicator vertical={vertical} />}
        </Fragment>
      );
    }

    const tab = (
      <button
        type="button"
        role="tab"
        aria-selected={t.active}
        // The compact button's current state (the `rail` button variant) and its name, which shows as a number.
        aria-current={rail && t.active ? 'true' : undefined}
        aria-label={tipped ? (t.dirty ? `${t.title}, unsaved changes` : t.title) : undefined}
        {...roving.item(t.id)}
        onKeyDown={(e) => {
          roving.item(t.id).onKeyDown(e);
          revealByKey(e.key, i);
        }}
        data-tab-id={t.id}
        {...cellProps(t)}
        title={t.private && !tipped ? PRIVATE_TAB_HINT : undefined}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          if ((e.target as HTMLElement).closest('[data-no-drag]')) return;
          drag.current = { pointerId: e.pointerId, start: along(e), fromId: t.id, active: false };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const st = drag.current;
          if (!st || st.pointerId !== e.pointerId) return;
          if (!st.active) {
            if (Math.abs(along(e) - st.start) < 4) return;
            st.active = true;
            setDraggingId(st.fromId);
            setPageTextSelection(false);
          }
          e.preventDefault();
          setDropGap(gapAt(along(e)));
        }}
        onPointerUp={(e) => {
          const st = drag.current;
          if (st?.active && dropGap !== null) actions.reorder(st.fromId, dropGap);
          else if (st && !st.active) actions.select(t.id);
          endDrag(e.currentTarget);
        }}
        onPointerCancel={(e) => endDrag(e.currentTarget)}
        // A pointer selects on release, above (a drag must not). A click with no pointer behind it (detail 0) is
        // Enter/Space or a screen reader activating the button.
        onClick={(e) => {
          if (e.detail === 0) actions.select(t.id);
        }}
        onDoubleClick={() => t.preview && actions.pin(t.id)}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            e.stopPropagation();
            actions.close(t.id);
          }
        }}
        // A middle click must not paste or autoscroll, and a grabbed tab only activates on release.
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
        className={cn(cellClass(t), isNew && 'lut-tab-in', draggingId === t.id && 'opacity-50')}
      >
        {rail ? (
          <>
            <span className={cn('font-mono', !t.active && 'text-foreground/55 group-hover/vt:text-foreground')}>
              {tabMark(i)}
              {/* Kept mounted, hidden, so a screen reader hears the state change, as in the column. */}
              <span aria-live="polite" className="sr-only">
                <TabStatus id={t.id} />
              </span>
            </span>
            {/* The agent's state, on the button's corner (E27-03). */}
            <TabStatus id={t.id} as="dot" />
          </>
        ) : iconOnly ? (
          <>
            <TabIcon id={t.id} menu />
            <span aria-live="polite" className="sr-only">
              <TabStatus id={t.id} />
            </span>
            <TabStatus id={t.id} as="dot" />
          </>
        ) : (
          <>
            <TabIcon id={t.id} menu />
            <span className={titleClass(t)}>{t.title}</span>
            {t.dirty ? (
              <span aria-label="Unsaved changes" className="size-1.5 shrink-0 rounded-full bg-foreground/70" />
            ) : null}
            {/* Kept mounted so a screen reader hears the agent state change while the tab stays. */}
            <span aria-live="polite" className="contents">
              <TabStatus id={t.id} />
            </span>
          </>
        )}
      </button>
    );

    const hasTabsAfter = i < items.length - 1;

    const menu = (
      <ContextMenu open={menuId === t.id} onOpenChange={(open) => setMenuId(open ? t.id : null)}>
        <ContextMenuTrigger asChild>
          {tipped ? (
            // The rename field (below) opens beside the button, and its tooltip names it.
            <PopoverAnchor asChild>
              <TooltipTrigger asChild>{tab}</TooltipTrigger>
            </PopoverAnchor>
          ) : (
            tab
          )}
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-64" onCloseAutoFocus={(e) => e.preventDefault()}>
          {t.renamable && (
            <ContextMenuItem onSelect={() => setEditingId(t.id)}>
              <PencilIcon size="sm" />
              <span className="flex-1">Rename</span>
            </ContextMenuItem>
          )}
          <ColorMenu
            color={t.color}
            label="Tab color"
            onChoose={(color) => {
              actions.setColor(t.id, color);
              setMenuId(null);
            }}
          />
          <ContextMenuSeparator />
          <ContextMenuItem disabled={!hasTabsAfter} onSelect={() => actions.closeToEnd(t.id)}>
            <ChevronIcon size="sm" />
            <span className="flex-1">{vertical ? 'Close tabs below' : 'Close tabs to the right'}</span>
          </ContextMenuItem>
          <ContextMenuItem disabled={items.length <= 1} onSelect={() => actions.closeOthers(t.id)}>
            <CancelCircleIcon size="sm" />
            <span className="flex-1">Close other tabs</span>
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => actions.close(t.id)}>
            <XIcon size="sm" />
            <span className="flex-1">Close tab</span>
            {t.active && closeHint ? (
              <ContextMenuShortcut>
                <ShortcutKeys label={closeHint} />
              </ContextMenuShortcut>
            ) : null}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    );

    return (
      <Fragment key={t.id}>
        {showGap(i) && <DropIndicator vertical={vertical} />}
        {tipped ? (
          <Popover
            open={editingId === t.id}
            onOpenChange={(open) => {
              if (!open) setEditingId(null);
            }}
          >
            <Tooltip>
              {menu}
              {/* The compact button's name, with its state and its "Jump to tab" keys. */}
              <TooltipContent side="right" sideOffset={6}>
                <span className="max-w-56 truncate">{t.title}</span>
                {t.dirty ? <span className="text-muted-foreground">Unsaved changes</span> : null}
                <TabStatus id={t.id} as="label" />
                {i < 9 && jumpHint ? (
                  <Kbd>
                    <ShortcutKeys label={jumpHint.replace(/1$/, String(i + 1))} />
                  </Kbd>
                ) : null}
                {t.private ? <span className="max-w-56 text-muted-foreground">{PRIVATE_TAB_HINT}</span> : null}
              </TooltipContent>
            </Tooltip>
            <PopoverContent
              side="right"
              align="start"
              sideOffset={6}
              className="w-56 p-2"
              // It opens while focus is still in the closing menu. Leaving the field ends the rename, as in the column:
              // a click outside blurs it before the popover would drop it.
              onOpenAutoFocus={(e) => e.preventDefault()}
              onFocusOutside={(e) => e.preventDefault()}
              onPointerDownOutside={(e) => e.preventDefault()}
            >
              <TabRenameInput
                initial={t.title}
                className="w-full"
                onCommit={(value, byKey) => {
                  actions.rename(t.id, value);
                  endEdit(t.id, byKey);
                }}
                onCancel={(byKey) => endEdit(t.id, byKey)}
              />
            </PopoverContent>
          </Popover>
        ) : (
          menu
        )}
        {i === items.length - 1 && showGap(items.length) && <DropIndicator vertical={vertical} />}
      </Fragment>
    );
  });

  const newTabButton = <NewTabMenu size={rail ? 'compact' : vertical ? 'rail' : 'strip'} {...newTabMenu} />;
  const empty = items.length === 0;

  // The compact sidebar's tabs: the buttons scroll on their own above the +.
  if (rail) {
    return (
      <nav
        aria-label="Tabs"
        data-tauri-drag-region={backgroundDrag}
        className="flex min-h-0 flex-col items-center gap-1"
      >
        <div
          ref={scrollRef}
          role="tablist"
          aria-orientation="vertical"
          {...roving.group}
          data-tauri-drag-region={backgroundDrag}
          className={cn('flex min-h-0 flex-col items-center gap-1 overflow-y-auto', HIDDEN_SCROLLBAR)}
        >
          {cells}
        </div>
        <span className="mt-1 flex shrink-0">{newTabButton}</span>
      </nav>
    );
  }

  if (vertical) {
    return (
      <nav ref={columnRef} aria-label="Tabs" className="flex h-full min-h-0 w-full flex-col">
        {/* `deep`: the heading drags the window too, the + stays a button. */}
        <div
          data-tauri-drag-region={backgroundDrag === '' ? 'deep' : 'false'}
          className={cn('flex h-[30px] shrink-0 items-center gap-2', iconOnly ? 'px-1' : 'pr-1.5 pl-[18px]')}
        >
          {iconOnly ? (
            <span title={heading} className="flex-1 text-center text-xs font-semibold text-muted-foreground">
              {headingMark ?? heading}
            </span>
          ) : (
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{heading}</span>
          )}
          {newTabButton}
        </div>
        {empty ? (
          <div className="shrink-0 px-2 pt-1">
            <NewTabPlaceholder onNew={newTabMenu.onNew} />
          </div>
        ) : null}
        <div
          ref={scrollRef}
          role="tablist"
          aria-orientation="vertical"
          {...roving.group}
          data-tauri-drag-region={backgroundDrag}
          className={cn('flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pt-1 pb-2', HIDDEN_SCROLLBAR)}
        >
          {cells}
        </div>
      </nav>
    );
  }

  const arrow = (direction: 'back' | 'forward') => (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={direction === 'back' ? 'Show the tabs before' : 'Show the tabs after'}
      title={direction === 'back' ? 'Show the tabs before' : 'Show the tabs after'}
      disabled={direction === 'back' ? !shown.canBack : !shown.canForward}
      onClick={direction === 'back' ? shown.back : shown.forward}
      className="shrink-0 self-center"
    >
      <ChevronIcon size="xs" rotate={direction === 'back' ? 180 : 0} />
    </Button>
  );

  return (
    // The tabs' area takes the bar's free room, whatever its tabs (as a browser's strip does): its width never depends
    // on its content, so which tabs show is derived from it alone. The tabs and the + lead it, the rest of it drags the
    // window. Its floor keeps the active tab whole (64 px) with the arrows (20 px each) and the + (22 px).
    <div
      ref={areaRef}
      data-tab-area
      className="flex grow-[100] basis-0 items-center gap-1 self-stretch"
      style={{ minWidth: TAB_AREA_MIN_WIDTH }}
    >
      {shown.range ? arrow('back') : null}
      <div
        ref={scrollRef}
        role="tablist"
        aria-orientation="horizontal"
        {...roving.group}
        data-tauri-drag-region={dragRegion}
        onWheel={shown.onWheel}
        style={{ columnGap: TAB_GAP }}
        // Its floor keeps the active tab whole; with no tabs it takes no room, so the + leads the strip.
        className={cn('relative flex h-full items-end overflow-hidden', empty ? 'min-w-0' : 'min-w-16')}
      >
        {cells}
      </div>
      {shown.range ? arrow('forward') : null}
      <span data-new-tab className="flex shrink-0">
        {newTabButton}
      </span>
      <span data-tauri-drag-region={dragRegion} className="h-full min-w-0 flex-1" />
    </div>
  );
}

/**
 * Where the column's tabs would be while the Space has none (E16-14 design): opens a terminal. Its parts sit on one
 * wrapping line one key high, so whatever does not fit wraps out of sight: the shortcut first, then the words, keeping
 * the +. The words grow to fill their line, so the + alone is the only time the line has room to centre.
 */
function NewTabPlaceholder({ onNew }: { onNew: () => void }) {
  const shortcut = useShortcutLabel('tab.new');
  return (
    <Button variant="dashed" size="lg" aria-label="New tab" className="w-full min-w-0 justify-start" onClick={onNew}>
      <span className="flex h-5.5 min-w-0 flex-1 flex-wrap content-start items-center justify-center gap-x-1.5 overflow-hidden">
        <span className="flex h-5.5 items-center">
          <PlusIcon size="sm" />
        </span>
        <span className="flex-1 shrink-0 text-left">New tab</span>
        {shortcut ? (
          <Kbd>
            <ShortcutKeys label={shortcut} />
          </Kbd>
        ) : null}
      </span>
    </Button>
  );
}

/** Turns text selection off for the page while a tab is dragged, so the drag doesn't select the chrome. */
function setPageTextSelection(on: boolean) {
  document.body.style.userSelect = on ? '' : 'none';
}

function DropIndicator({ vertical }: { vertical: boolean }) {
  return (
    <span
      aria-hidden
      className={cn('shrink-0 self-stretch rounded-full bg-primary', vertical ? 'mx-0.5 h-0.5' : 'my-0.5 w-0.5')}
    />
  );
}

function TabRenameInput({
  initial,
  className = 'w-32',
  onCommit,
  onCancel,
}: {
  initial: string;
  className?: string;
  /** `byKey`: Enter or Escape ended the edit (focus goes back to the tab), not a click elsewhere. */
  onCommit: (value: string, byKey: boolean) => void;
  onCancel: (byKey: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  // Guards against a trailing blur re-resolving an edit that Enter/Escape already finished (Escape must never
  // commit).
  const done = useRef(false);

  useEffect(() => {
    // Focus on the next frame so it runs after the context menu restores focus to its trigger when closing; a
    // synchronous focus would be stolen.
    const raf = requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.select();
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  const finish = (fn: () => void) => {
    if (done.current) return;
    done.current = true;
    fn();
  };

  // explicit = the user pressed Enter, which pins even the unchanged label. A plain blur with no change must not
  // freeze the cwd-derived default into a custom title.
  const commit = (value: string, explicit: boolean) => {
    if (!explicit && value.trim() === initial.trim()) finish(() => onCancel(false));
    else finish(() => onCommit(value, explicit));
  };

  return (
    <Input
      ref={ref}
      size="xs"
      defaultValue={initial}
      aria-label="Tab name"
      className={className}
      onKeyDown={(e) => {
        e.stopPropagation();
        // Enter that confirms an IME candidate is part of the typing, not the end of the edit.
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) commit(e.currentTarget.value, true);
        else if (e.key === 'Escape') finish(() => onCancel(true));
      }}
      onBlur={(e) => {
        // Switching windows/apps blurs the input; keep the edit open instead of resolving it on the way out.
        if (!document.hasFocus()) return;
        commit(e.currentTarget.value, false);
      }}
    />
  );
}
