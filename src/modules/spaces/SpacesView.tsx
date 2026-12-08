import { Button, buttonVariants } from '@/components/ui/button';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { type RovingItem, useRovingFocus } from '@/lib/useRovingFocus';
import { cn } from '@/lib/utils';
import { labelFor, type Tab, TabIcon } from '@/modules/navigation';
import { useDragRegion } from '@/modules/platform';
import { useShellTitlePolicy } from '@/modules/profiles';
import { openSettingsWindow } from '@/modules/settings/openSettingsWindow';
import { useShortcutLabel } from '@/modules/shortcuts';
import { SidebarViewHeader } from '@/modules/sidebar';
import { ColorMenu, colorTint } from '@/modules/theme';
import {
  ArchiveIcon,
  ChevronIcon,
  DeleteIcon,
  GhostIcon,
  OptionsIcon,
  PencilIcon,
  PlusIcon,
  SaveIcon,
  XIcon,
} from '@lut/lut-icons';
import { type ComponentType, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { InlineRename } from './components/InlineRename';
import { isEphemeralSpace } from './lib/ephemeral';
import { saveEphemeralSpace } from './lib/saveSpace';
import { accentFor } from './lib/spaceColor';
import type { SpaceMeta } from './lib/store';
import { useGroupSpaces, useSpaces } from './lib/useSpaces';

type Props = {
  tabs: Tab[];
  onNewSpace: () => void;
  onDeleteSpace: (id: string) => void;
  onArchiveSpace: (id: string) => void;
  onNewTabInSpace: (spaceId: string) => void;
  onJumpTab: (id: number) => void;
  onCloseTab: (id: number) => void;
  onMoveTabToSpace: (tabId: number, spaceId: string) => void;
  onReorderTab: (tabId: number, targetTabId: number, edge: 'top' | 'bottom') => void;
  onReorderSpaces: (orderedIds: string[]) => void;
  /** Shows each Space as a button with its initial, without its tabs. */
  compact?: boolean;
  /** Draws the compact Spaces as the sidebar's rows, without their tabs. */
  named?: boolean;
  /** The full sidebar narrowed to about the rail's width: the Spaces show as the compact sidebar's buttons. */
  narrow?: boolean;
  /** Draws a compact button's agent state: a dot on the button and a line in its tooltip. */
  Status?: ComponentType<{ tabs: Tab[]; as: SpaceStatusLook }>;
};

/** How a space's live state shows on the compact sidebar: a dot on its button, or words in its tooltip. */
export type SpaceStatusLook = 'dot' | 'label';

type Edge = 'top' | 'bottom';

const HIDDEN_SCROLLBAR = '[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

/** A space's mark on the compact sidebar: the first character of its name, upper-cased; an emoji stays whole. */
export function spaceInitial(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toUpperCase() : '?';
}

/** Why the ephemeral Space carries its mark. */
const EPHEMERAL_SPACE_HINT = "This Space isn't saved: it starts fresh each time lut opens.";

type DragState = {
  pointerId: number;
  startX: number;
  startY: number;
  kind: 'space' | 'tab';
  id: string | number;
  active: boolean;
};

type DropTarget =
  | { kind: 'space'; spaceId: string; edge: Edge }
  | { kind: 'tab'; tabId: number; edge: Edge }
  | { kind: 'into-space'; spaceId: string };

function subtitleFor(tab: Tab): string | null {
  if (tab.kind === 'terminal') {
    if (!tab.cwd) return null;
    const segs = tab.cwd.split(/[\\/]/).filter(Boolean);
    return segs.slice(-2).join('/') || tab.cwd;
  }
  if (tab.kind === 'editor' || tab.kind === 'markdown') {
    const segs = tab.path.split(/[\\/]/).filter(Boolean);
    return segs.slice(-2, -1)[0] ?? null;
  }
  return null;
}

/** Lists every Space with its tabs; dragging reorders Spaces or moves tabs between them. */
export function SpacesView({
  tabs,
  onNewSpace,
  onDeleteSpace,
  onArchiveSpace,
  onNewTabInSpace,
  onJumpTab,
  onCloseTab,
  onMoveTabToSpace,
  onReorderTab,
  onReorderSpaces,
  compact: onRail = false,
  named = false,
  narrow = false,
  Status,
}: Props) {
  // A narrowed sidebar draws the Spaces as the rail does; a widened rail as the sidebar does.
  const compact = (onRail && !named) || narrow;
  // The rail lists the active Space's tabs on its own: its Spaces never expand.
  const expandable = !onRail;
  const allowsShellTitle = useShellTitlePolicy();
  const spaces = useGroupSpaces();
  const activeId = useSpaces((s) => s.activeId);
  // The list's background, below and between the rows, drags the window.
  const dragRegion = useDragRegion();
  const setActive = useSpaces((s) => s.setActive);
  const rename = useSpaces((s) => s.rename);
  const setColor = useSpaces((s) => s.setColor);
  const shortcut = useShortcutLabel('space.overview');
  const [editingId, setEditingId] = useState<string | null>(null);
  // Every Space starts collapsed; its menu expands it.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  const drag = useRef<DragState | null>(null);
  const dropRef = useRef<DropTarget | null>(null);
  // The spaces are one Tab stop, the arrow keys move between them; the + is its own stop.
  const roving = useRovingFocus(
    spaces.map((sp) => sp.id),
    activeId,
    'vertical',
  );
  // The rail's spaces scroll on their own: the active one is kept in view, also when a narrowing sidebar
  // switches to this list or the rail widens to name them.
  const railRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    railRef.current
      ?.querySelector<HTMLElement>(`[data-space-id="${CSS.escape(activeId ?? '')}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [activeId, compact]);
  const [dragging, setDragging] = useState<{
    kind: 'space' | 'tab';
    id: string | number;
  } | null>(null);
  const [drop, setDrop] = useState<DropTarget | null>(null);
  const [overlay, setOverlay] = useState<{ x: number; y: number } | null>(null);

  const tabsBySpace = useMemo(() => {
    const m = new Map<string, Tab[]>();
    for (const t of tabs) {
      const arr = m.get(t.spaceId);
      if (arr) arr.push(t);
      else m.set(t.spaceId, [t]);
    }
    return m;
  }, [tabs]);

  const draggedTab = dragging?.kind === 'tab' ? (tabs.find((t) => t.id === dragging.id) ?? null) : null;
  const draggedSpace = dragging?.kind === 'space' ? (spaces.find((s) => s.id === dragging.id) ?? null) : null;

  const toggleExpand = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const endDrag = (el: Element) => {
    const st = drag.current;
    if (st) el.releasePointerCapture?.(st.pointerId);
    drag.current = null;
    dropRef.current = null;
    setDragging(null);
    setDrop(null);
    setOverlay(null);
    document.body.style.userSelect = '';
  };

  const onPointerDown = (e: React.PointerEvent, kind: 'space' | 'tab', id: string | number) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('[data-no-drag]')) return;
    drag.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      kind,
      id,
      active: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const st = drag.current;
    if (!st || st.pointerId !== e.pointerId) return;
    if (!st.active) {
      if (Math.hypot(e.clientX - st.startX, e.clientY - st.startY) < 5) return;
      st.active = true;
      setDragging({ kind: st.kind, id: st.id });
      document.body.style.userSelect = 'none';
    }
    e.preventDefault();
    setOverlay({ x: e.clientX, y: e.clientY });

    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-drop]');
    if (!hit) {
      dropRef.current = null;
      setDrop(null);
      return;
    }
    const rect = hit.getBoundingClientRect();
    const edge: Edge = e.clientY < rect.top + rect.height / 2 ? 'top' : 'bottom';
    const kind = hit.getAttribute('data-drop');
    let next: DropTarget | null = null;
    if (st.kind === 'space') {
      if (kind === 'space') {
        const spaceId = hit.getAttribute('data-space-id');
        if (spaceId && spaceId !== st.id) next = { kind: 'space', spaceId, edge };
      }
    } else if (kind === 'tab') {
      const tabId = Number(hit.getAttribute('data-tab-id'));
      if (tabId !== st.id) next = { kind: 'tab', tabId, edge };
    } else if (kind === 'space') {
      const spaceId = hit.getAttribute('data-space-id');
      if (spaceId) next = { kind: 'into-space', spaceId };
    }
    dropRef.current = next;
    setDrop(next);
  };

  const commit = () => {
    const st = drag.current;
    const dt = dropRef.current;
    if (!st?.active || !dt) return;
    if (st.kind === 'space' && dt.kind === 'space') {
      const without = spaces.map((s) => s.id).filter((id) => id !== st.id);
      let idx = without.indexOf(dt.spaceId);
      if (idx < 0) return;
      if (dt.edge === 'bottom') idx += 1;
      without.splice(idx, 0, st.id as string);
      onReorderSpaces(without);
    } else if (st.kind === 'tab') {
      if (dt.kind === 'tab') onReorderTab(st.id as number, dt.tabId, dt.edge);
      else if (dt.kind === 'into-space') onMoveTabToSpace(st.id as number, dt.spaceId);
    }
  };

  // A cancelled pointer (the system took it) drops the drag: no reorder, no switch.
  const onPointerCancel = (e: React.PointerEvent) => endDrag(e.currentTarget);

  const onPointerUp = (e: React.PointerEvent, onActivate?: () => void) => {
    const st = drag.current;
    if (st?.active) commit();
    else if (st) onActivate?.();
    endDrag(e.currentTarget);
  };

  const rows = spaces.map((sp) => (
    <SpaceRow
      key={sp.id}
      space={sp}
      compact={compact}
      expandable={expandable}
      statusDot={onRail}
      Status={Status}
      tabs={tabsBySpace.get(sp.id) ?? []}
      isActive={sp.id === activeId}
      roving={roving.item(sp.id)}
      canDelete={spaces.length > 1}
      expanded={expanded.has(sp.id)}
      editing={editingId === sp.id}
      dragging={dragging}
      drop={drop}
      draggingTabFromOther={draggedTab !== null && draggedTab.spaceId !== sp.id}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onToggle={() => toggleExpand(sp.id)}
      onSwitch={() => setActive(sp.id)}
      onStartRename={() => setEditingId(sp.id)}
      onCommitRename={(name) => {
        const v = name.trim();
        if (v) rename(sp.id, v);
        setEditingId(null);
      }}
      onCancelRename={() => setEditingId(null)}
      onDelete={() => onDeleteSpace(sp.id)}
      onArchive={() => onArchiveSpace(sp.id)}
      onNewTab={() => onNewTabInSpace(sp.id)}
      onSave={() => void saveEphemeralSpace(sp.id)}
      onOpenSettings={() => openSpaceSettings(sp)}
      onSetColor={(color) => setColor(sp.id, color ?? undefined)}
      onJumpTab={onJumpTab}
      onCloseTab={onCloseTab}
    />
  ));

  const dragOverlay =
    overlay &&
    (draggedSpace || draggedTab) &&
    createPortal(
      <div className="pointer-events-none fixed z-[60]" style={{ left: overlay.x + 12, top: overlay.y + 8 }}>
        {draggedSpace ? (
          <OverlayChip color={accentFor(draggedSpace)} label={draggedSpace.name} />
        ) : draggedTab ? (
          <OverlayChip tab={draggedTab} label={labelFor(draggedTab, allowsShellTitle)} />
        ) : null}
      </div>,
      document.body,
    );

  // The compact sidebar's spaces: the buttons scroll on their own above the +.
  if (compact) {
    const buttons = (
      <div data-tauri-drag-region={dragRegion} className="flex min-h-0 flex-col items-center gap-1">
        <fieldset
          {...roving.group}
          data-tauri-drag-region={dragRegion}
          className="m-0 flex min-h-0 min-w-0 flex-col border-0 p-0"
        >
          <legend className="sr-only">Spaces</legend>
          <div
            ref={railRef}
            data-tauri-drag-region={dragRegion}
            className={cn('flex min-h-0 flex-col items-center gap-1 overflow-y-auto', HIDDEN_SCROLLBAR)}
          >
            {rows}
          </div>
        </fieldset>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="rail"
              size="icon-sm"
              aria-label="Open space"
              onClick={onNewSpace}
              className="mt-1 shrink-0"
            >
              <PlusIcon size="sm" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={6}>
            Open space
          </TooltipContent>
        </Tooltip>
        {dragOverlay}
      </div>
    );
    // In the narrowed sidebar they keep the rail's room above and below them.
    return onRail ? (
      buttons
    ) : (
      <div data-tauri-drag-region={dragRegion} className="flex h-full min-h-0 flex-col items-center py-2">
        {buttons}
      </div>
    );
  }

  return (
    <div data-tauri-drag-region={dragRegion} className="flex h-full min-h-0 flex-col">
      <SidebarViewHeader title="Spaces" titleHint={shortcut ? `Spaces (${shortcut})` : undefined}>
        <Button variant="ghost" size="icon-sm" onClick={onNewSpace} aria-label="New space" title="New space">
          <PlusIcon size="md" />
        </Button>
      </SidebarViewHeader>
      {/* A fieldset's content does not always stretch to its height: the fieldset is background too. */}
      <fieldset
        {...roving.group}
        data-tauri-drag-region={dragRegion}
        className="m-0 flex min-h-0 min-w-0 flex-1 flex-col border-0 p-0"
      >
        <legend className="sr-only">Spaces</legend>
        <div
          ref={onRail ? railRef : undefined}
          data-tauri-drag-region={dragRegion}
          className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pt-1 pb-2"
        >
          {rows}
        </div>
      </fieldset>
      {dragOverlay}
    </div>
  );
}

/** A saved Space opens on its own page in Settings › Spaces; the ephemeral one is set up in General. */
function openSpaceSettings(space: SpaceMeta): void {
  const opening = isEphemeralSpace(space) ? openSettingsWindow('general') : openSettingsWindow('spaces', space.id);
  opening.catch((error: unknown) => console.error('[lut] failed to open the Space settings:', error));
}

type SpaceRowProps = {
  space: SpaceMeta;
  /** The compact sidebar's button (SpacesView's `compact`). */
  compact: boolean;
  /** Whether the row can list its tabs below it; not on the rail. */
  expandable: boolean;
  /** Whether a named row shows its agent's state as a dot, as the compact one does; on the rail. */
  statusDot: boolean;
  Status: Props['Status'];
  tabs: Tab[];
  isActive: boolean;
  /** The row's part in the spaces' roving focus. */
  roving: RovingItem;
  canDelete: boolean;
  expanded: boolean;
  editing: boolean;
  dragging: { kind: 'space' | 'tab'; id: string | number } | null;
  drop: DropTarget | null;
  draggingTabFromOther: boolean;
  onPointerDown: (e: React.PointerEvent, kind: 'space' | 'tab', id: string | number) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: (e: React.PointerEvent, onActivate?: () => void) => void;
  onPointerCancel: (e: React.PointerEvent) => void;
  onToggle: () => void;
  onSwitch: () => void;
  onStartRename: () => void;
  onCommitRename: (name: string) => void;
  onCancelRename: () => void;
  onDelete: () => void;
  onArchive: () => void;
  onSave: () => void;
  onNewTab: () => void;
  onOpenSettings: () => void;
  onSetColor: (color: string | null) => void;
  onJumpTab: (id: number) => void;
  onCloseTab: (id: number) => void;
};

function SpaceRow({
  space,
  compact,
  expandable,
  statusDot,
  Status,
  tabs,
  isActive,
  roving,
  canDelete,
  expanded,
  editing,
  dragging,
  drop,
  draggingTabFromOther,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onToggle,
  onSwitch,
  onStartRename,
  onCommitRename,
  onCancelRename,
  onDelete,
  onArchive,
  onSave,
  onNewTab,
  onOpenSettings,
  onSetColor,
  onJumpTab,
  onCloseTab,
}: SpaceRowProps) {
  // Set when the menu's Rename is chosen, so the menu leaves focus on the rename input instead of the row.
  const renaming = useRef(false);
  const isDragging = dragging?.kind === 'space' && dragging.id === space.id;
  const moveTarget = drop?.kind === 'into-space' && drop.spaceId === space.id;
  const reorderEdge = drop?.kind === 'space' && drop.spaceId === space.id ? drop.edge : null;
  // A coloured Space is tinted like a coloured vertical tab; the drop highlight wins while a tab is over it.
  const tint = moveTarget ? {} : colorTint(space.color, compact ? 'compact' : 'vertical');
  // The menu is held open while a custom colour is picked, and closed once it is applied.
  const [menuOpen, setMenuOpen] = useState(false);
  const ephemeral = isEphemeralSpace(space);

  const row = (
    // eslint-disable-next-line jsx-a11y/prefer-tag-over-role -- drag row hosts nested buttons, cannot be a <button>
    <div
      data-drop="space"
      data-space-id={space.id}
      role="button"
      aria-current={isActive ? 'true' : undefined}
      aria-label={compact ? space.name : undefined}
      {...tint}
      data-roving-id={roving['data-roving-id']}
      tabIndex={editing ? -1 : roving.tabIndex}
      onFocus={roving.onFocus}
      onBlur={roving.onBlur}
      onPointerDown={editing ? undefined : (e) => onPointerDown(e, 'space', space.id)}
      onPointerMove={onPointerMove}
      onPointerUp={editing ? undefined : (e) => onPointerUp(e, onSwitch)}
      onPointerCancel={onPointerCancel}
      // A pointer switches on release, above (a drag must not). Enter and Space activate it as a button; a click with no
      // pointer behind it (detail 0) is a screen reader activating it.
      onKeyDown={(e) => {
        if (editing) return;
        // The arrow keys move between the spaces when the row itself has the focus, not one of its buttons.
        if (e.target === e.currentTarget && roving.onKeyDown(e)) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSwitch();
        }
      }}
      onClick={(e) => {
        if (!editing && e.detail === 0) onSwitch();
      }}
      className={
        compact
          ? cn(buttonVariants({ variant: 'rail', size: 'icon-sm' }), 'relative shrink-0 select-none')
          : cn(
              'relative flex h-8 cursor-pointer select-none items-center gap-2 rounded-md px-2.5 outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring',
              moveTarget
                ? 'bg-primary/10 ring-1 ring-inset ring-primary/40'
                : isActive
                  ? 'bg-accent'
                  : 'hover:bg-accent/50',
            )
      }
    >
      {compact ? (
        <>
          <span className="font-semibold">{spaceInitial(space.name)}</span>
          {Status && <Status tabs={tabs} as="dot" />}
        </>
      ) : editing ? (
        <InlineRename initial={space.name} onCommit={onCommitRename} onCancel={onCancelRename} className="ml-0.5" />
      ) : (
        <>
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{space.name}</span>
          {statusDot && Status && <Status tabs={tabs} as="dot" />}
        </>
      )}
      {!compact && !editing && ephemeral && (
        <span title={EPHEMERAL_SPACE_HINT} className="flex shrink-0">
          <GhostIcon size="sm" className="text-muted-foreground opacity-40" aria-hidden />
          <span className="sr-only">{EPHEMERAL_SPACE_HINT}</span>
        </span>
      )}
    </div>
  );

  const menu = (
    <ContextMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <ContextMenuTrigger asChild>
        {compact ? (
          // The rename field (below) opens beside the button, and its tooltip names it.
          <PopoverAnchor asChild>
            <TooltipTrigger asChild>{row}</TooltipTrigger>
          </PopoverAnchor>
        ) : (
          row
        )}
      </ContextMenuTrigger>
      {/* The row stays clean; its actions live here. */}
      <ContextMenuContent
        onCloseAutoFocus={(e) => {
          if (!renaming.current) return;
          renaming.current = false;
          e.preventDefault();
        }}
      >
        {/* The compact sidebar lists no space's tabs. */}
        {!compact && expandable && (
          <>
            <ContextMenuItem onSelect={onToggle}>
              <ChevronIcon rotate={expanded ? 270 : 90} size="sm" />
              <span className="flex-1">{expanded ? 'Collapse' : 'Expand'}</span>
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        )}
        <ContextMenuItem
          onSelect={() => {
            renaming.current = true;
            onStartRename();
          }}
        >
          <PencilIcon size="sm" />
          <span className="flex-1">Rename space</span>
        </ContextMenuItem>
        {ephemeral && (
          <ContextMenuItem onSelect={onSave}>
            <SaveIcon size="sm" />
            <span className="flex-1">Save space</span>
          </ContextMenuItem>
        )}
        <ContextMenuItem onSelect={onNewTab}>
          <PlusIcon size="sm" />
          <span className="flex-1">New tab</span>
        </ContextMenuItem>
        <ColorMenu
          color={space.color ?? null}
          label="Space color"
          onChoose={(color) => {
            onSetColor(color);
            setMenuOpen(false);
          }}
        />
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={onOpenSettings}>
          <OptionsIcon size="sm" />
          <span className="flex-1">Space settings…</span>
        </ContextMenuItem>
        {canDelete && (
          <>
            <ContextMenuSeparator />
            {!ephemeral && (
              <ContextMenuItem onSelect={onArchive}>
                <ArchiveIcon size="sm" />
                <span className="flex-1">Archive space</span>
              </ContextMenuItem>
            )}
            <ContextMenuItem variant="destructive" onSelect={onDelete}>
              <DeleteIcon size="sm" />
              <span className="flex-1">Delete space</span>
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );

  if (compact) {
    return (
      <div className={cn('relative flex shrink-0', isDragging && 'opacity-50')}>
        {reorderEdge && <DropLine edge={reorderEdge} />}
        <Popover
          open={editing}
          onOpenChange={(open) => {
            if (!open) onCancelRename();
          }}
        >
          <Tooltip>
            {menu}
            <TooltipContent side="right" sideOffset={6}>
              <span className="max-w-56 truncate">{space.name}</span>
              {Status && <Status tabs={tabs} as="label" />}
              {ephemeral ? <span className="max-w-56 text-muted-foreground">{EPHEMERAL_SPACE_HINT}</span> : null}
            </TooltipContent>
          </Tooltip>
          <PopoverContent
            side="right"
            align="start"
            sideOffset={6}
            className="w-56 p-2"
            // It opens while focus is still in the closing menu. Leaving the field ends the rename, as in the row: a
            // click outside blurs it before the popover would drop it.
            onOpenAutoFocus={(e) => e.preventDefault()}
            onFocusOutside={(e) => e.preventDefault()}
            onPointerDownOutside={(e) => e.preventDefault()}
          >
            <InlineRename initial={space.name} onCommit={onCommitRename} onCancel={onCancelRename} className="w-full" />
          </PopoverContent>
        </Popover>
      </div>
    );
  }

  return (
    <div className={cn('relative', isDragging && 'opacity-50')}>
      {reorderEdge && <DropLine edge={reorderEdge} />}
      {menu}

      {expanded && expandable && (
        <div className="flex flex-col gap-px py-0.5 pl-4 pr-0.5">
          {tabs.map((t) => (
            <TabRow
              key={t.id}
              tab={t}
              dragging={dragging}
              drop={drop}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              onJump={() => onJumpTab(t.id)}
              onClose={() => onCloseTab(t.id)}
            />
          ))}
          {tabs.length === 0 && (
            <span className="px-2 py-1 text-[10.5px] text-muted-foreground/50">
              {draggingTabFromOther ? 'Drop to move here' : 'No tabs'}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function TabRow({
  tab,
  dragging,
  drop,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onJump,
  onClose,
}: {
  tab: Tab;
  dragging: { kind: 'space' | 'tab'; id: string | number } | null;
  drop: DropTarget | null;
  onPointerDown: (e: React.PointerEvent, kind: 'space' | 'tab', id: string | number) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: (e: React.PointerEvent, onActivate?: () => void) => void;
  onPointerCancel: (e: React.PointerEvent) => void;
  onJump: () => void;
  onClose: () => void;
}) {
  const allowsShellTitle = useShellTitlePolicy();
  const subtitle = subtitleFor(tab);
  const isDragging = dragging?.kind === 'tab' && dragging.id === tab.id;
  const reorderEdge = drop?.kind === 'tab' && drop.tabId === tab.id ? drop.edge : null;

  return (
    <div className="relative">
      {reorderEdge && <DropLine edge={reorderEdge} />}
      {/* eslint-disable-next-line jsx-a11y/prefer-tag-over-role -- drag row hosts a nested close button, cannot be a <button> */}
      <div
        data-drop="tab"
        data-tab-id={tab.id}
        role="button"
        tabIndex={0}
        onPointerDown={(e) => onPointerDown(e, 'tab', tab.id)}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => onPointerUp(e, onJump)}
        onPointerCancel={onPointerCancel}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onJump();
          }
        }}
        className={cn(
          'group/tab relative flex cursor-pointer select-none items-center gap-2 rounded-md px-2 py-1 outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-primary/40',
          isDragging && 'opacity-50',
        )}
      >
        <TabIcon id={tab.id} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[11.5px] leading-tight">{labelFor(tab, allowsShellTitle)}</span>
          {subtitle && <span className="truncate text-[9.5px] leading-tight text-muted-foreground/55">{subtitle}</span>}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          data-no-drag
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          aria-label="Close tab"
          className="opacity-0 group-hover/tab:opacity-70 hover:opacity-100 focus-visible:opacity-100"
        >
          <XIcon size="xs" />
        </Button>
      </div>
    </div>
  );
}

function DropLine({ edge }: { edge: Edge }) {
  return (
    <span
      aria-hidden
      className={cn(
        'pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-primary',
        edge === 'top' ? 'top-0 -translate-y-1/2' : 'bottom-0 translate-y-1/2',
      )}
    />
  );
}

function OverlayChip({ tab, color, label }: { tab?: Tab; color?: string; label: string }) {
  return (
    <div className="flex items-center gap-2 rounded-[8px] border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-[0_12px_32px_rgba(0,0,0,0.4)]">
      {tab ? (
        <TabIcon id={tab.id} />
      ) : (
        <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
      )}
      <span className="max-w-44 truncate">{label}</span>
    </div>
  );
}
