import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useHoldTitleBar } from '@/lib/titleBarHold';
import { cn } from '@/lib/utils';
import { usePreferencesStore } from '@/modules/settings/preferences';
import { ChevronIcon, FolderIcon, HomeIcon, MoreIcon } from '@lut/lut-icons';
import { invoke } from '@tauri-apps/api/core';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { type Segment, segmentsFromCwd } from './lib/pathUtils';

type Props = {
  cwd: string | null;
  filePath?: string | null;
  home: string | null;
  onCd: (path: string) => void;
  level?: TrailLevel;
};

/**
 * Props for a segment menu: closing it from the keyboard returns focus to its segment, as menus do;
 * closing it with the pointer (a click outside or on an item) does not, so the segment is not left
 * wearing a focus ring the user never asked for.
 */
export function useMenuCloseFocus() {
  const byPointer = useRef(false);
  return {
    onPointerDown: () => {
      byPointer.current = true;
    },
    onPointerDownOutside: () => {
      byPointer.current = true;
    },
    onCloseAutoFocus: (event: Event) => {
      if (byPointer.current) event.preventDefault();
      byPointer.current = false;
    },
  };
}

/** A long folder name is cut short rather than pushing the rest of the header aside. */
const LABEL_CLASS = 'max-w-40 truncate';

export const SEGMENT_CLASS =
  'flex h-5.5 shrink-0 items-center gap-1 rounded-sm px-1.25 text-xs whitespace-nowrap text-muted-foreground hover:bg-accent hover:text-foreground';

function dirname(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  if (i <= 0) return '/';
  return path.slice(0, i);
}

function basename(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return i === -1 ? path : path.slice(i + 1);
}

/**
 * How much of the path shows: `full` is `… > parent > current`, `folded` is `… > current` (the parent in the `…`
 * menu too), `hidden` is nothing. Never a cut segment.
 */
export type TrailLevel = 'full' | 'folded' | 'hidden';

/**
 * The header's path: the active terminal's directory, or the active file's. It shows at most
 * `… > parent > current`, so a deep path never crowds out the window's drag area: `…` opens a
 * menu of the ancestors above the parent. Each ancestor `cd`s there; the current directory
 * opens a menu of its subfolders. The title bar folds it further, or hides it, when it is short of room (`level`).
 */
export function CwdBreadcrumb({ cwd, filePath, home, onCd, level = 'full' }: Props) {
  if (level === 'hidden') return null;
  if (filePath) {
    const segments = segmentsFromCwd(dirname(filePath), home);
    const file = (
      <span className={cn(SEGMENT_CLASS, 'text-foreground hover:bg-transparent')}>
        <span className={LABEL_CLASS}>{basename(filePath)}</span>
      </span>
    );
    return <Trail parents={segments} current={null} currentItem={file} level={level} onCd={onCd} />;
  }
  if (!cwd) return <span className="ml-1.5 shrink-0 text-xs text-muted-foreground">no directory</span>;
  const segments = segmentsFromCwd(cwd, home);
  const current = segments[segments.length - 1];
  return (
    <Trail
      parents={segments.slice(0, -1)}
      current={current}
      currentItem={<CurrentSegmentDropdown segment={current} onCd={onCd} />}
      level={level}
      onCd={onCd}
    />
  );
}

/**
 * The first segment the trail shows: the parent when there is no `…` before it, else the current one. Null when
 * the trail starts with `…`. `parents` are the segments before `current` (all of them for a file's folder).
 */
function firstShown(parents: Segment[], current: Segment | null): Segment | null {
  if (parents.length > 1) return null;
  return parents[0] ?? current;
}

/**
 * The trail, led by a folder icon, or a house when it starts at the home folder: the ancestors (`parents`), the
 * nearest one shown unless `folded`, the others in a `…` menu, then `currentItem`.
 */
function Trail({
  parents,
  current,
  currentItem,
  level,
  onCd,
}: {
  parents: Segment[];
  current: Segment | null;
  currentItem: ReactNode;
  level: Exclude<TrailLevel, 'hidden'>;
  onCd: (path: string) => void;
}) {
  const folded = level === 'folded' && parents.length > 0;
  const first = folded ? null : firstShown(parents, current);
  return (
    <nav
      aria-label="Current directory"
      className="ml-1.5 flex shrink-0 items-center gap-px text-xs whitespace-nowrap text-muted-foreground"
    >
      {first?.isHome ? (
        <HomeIcon size="sm" className="mr-1 shrink-0" />
      ) : (
        <FolderIcon size="sm" className="mr-1 shrink-0" />
      )}
      {folded ? <CollapsedSegments segments={parents} onCd={onCd} /> : <Parents segments={parents} onCd={onCd} />}
      <Item first={parents.length === 0}>{currentItem}</Item>
    </nav>
  );
}

/** One segment, after a separator unless it is the first. */
function Item({ first, children }: { first: boolean; children: ReactNode }) {
  return (
    <span className="flex shrink-0 items-center gap-px">
      {first ? null : <ChevronIcon size="xs" className="shrink-0 opacity-55" />}
      {children}
    </span>
  );
}

function SegmentLabel({ segment }: { segment: Segment }) {
  // The home folder reads "Home"; its house leads the trail instead of sitting next to the name.
  return <span className={LABEL_CLASS}>{segment.isHome ? 'Home' : segment.label}</span>;
}

/** The ancestors of the current segment: the nearest one, the rest folded into a `…` menu. */
function Parents({ segments, onCd }: { segments: Segment[]; onCd: (path: string) => void }) {
  const parent = segments[segments.length - 1];
  if (!parent) return null;
  const hidden = segments.slice(0, -1);
  return (
    <>
      {hidden.length > 0 ? <CollapsedSegments segments={hidden} onCd={onCd} /> : null}
      <Item first={hidden.length === 0}>
        <button type="button" className={SEGMENT_CLASS} onClick={() => onCd(parent.fullPath)}>
          <SegmentLabel segment={parent} />
        </button>
      </Item>
    </>
  );
}

function CurrentSegmentDropdown({ segment, onCd }: { segment: Segment; onCd: (p: string) => void }) {
  const showHidden = usePreferencesStore((s) => s.showHidden);
  const closeFocus = useMenuCloseFocus();
  const [open, setOpen] = useState(false);
  useHoldTitleBar(open);
  const path = segment.fullPath;
  // The folders listed for a path; a new path (a `cd` while the menu is open) lists its own.
  const [listing, setListing] = useState<{ path: string; dirs: string[]; error: string | null } | null>(null);

  useEffect(() => {
    if (!open) return;
    let current = true;
    invoke<string[]>('list_subdirs', { path, showHidden }).then(
      (dirs) => {
        if (current) setListing({ path, dirs, error: null });
      },
      (e) => {
        if (current) setListing({ path, dirs: [], error: String(e) });
      },
    );
    return () => {
      current = false;
    };
  }, [open, path, showHidden]);

  const listed = listing?.path === path ? listing : null;
  const children = listed?.dirs ?? null;
  const error = listed?.error ?? null;

  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-current="location" className={cn(SEGMENT_CLASS, 'text-foreground')}>
          <SegmentLabel segment={segment} />
          <ChevronIcon size="xs" rotate={90} className="opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto" {...closeFocus}>
        {children === null ? (
          <div className="px-2 py-1.5 text-xs text-muted-foreground">Loading…</div>
        ) : children.length === 0 ? (
          <div className="px-2 py-1.5 text-xs text-muted-foreground">{error ?? 'No subfolders'}</div>
        ) : (
          children.map((name) => (
            <DropdownMenuItem
              key={name}
              onSelect={() => onCd(path.endsWith('/') ? `${path}${name}` : `${path}/${name}`)}
            >
              <FolderIcon size="sm" className="text-muted-foreground" />
              {name}
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CollapsedSegments({ segments, onCd }: { segments: Segment[]; onCd: (p: string) => void }) {
  const closeFocus = useMenuCloseFocus();
  const [open, setOpen] = useState(false);
  useHoldTitleBar(open);
  return (
    <span className="contents">
      <Item first>
        <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
          <DropdownMenuTrigger asChild>
            <button type="button" title="Show hidden folders" className={SEGMENT_CLASS}>
              <MoreIcon size="xs" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-44" {...closeFocus}>
            {segments.map((s) => (
              <DropdownMenuItem key={s.fullPath} onSelect={() => onCd(s.fullPath)}>
                {s.isHome ? (
                  <HomeIcon size="sm" className="text-muted-foreground" />
                ) : (
                  <FolderIcon size="sm" className="text-muted-foreground" />
                )}
                <span className="truncate">{s.isHome ? 'Home' : s.label}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </Item>
    </span>
  );
}
