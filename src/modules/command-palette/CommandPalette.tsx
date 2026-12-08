import { Badge } from '@/components/ui/badge';
import {
  Command,
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@/components/ui/command';
import { Kbd } from '@/components/ui/kbd';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { FileIcon } from '@/modules/explorer/FileIcon';
import { ProfileIcon, readProfilesAgain, useProfiles, useProfilesRead, visibleProfiles } from '@/modules/profiles';
import { usePreferencesStore } from '@/modules/settings/preferences';
import { getBindingTokens, type KeyBinding, type ShortcutId, ShortcutKeys, SHORTCUTS } from '@/modules/shortcuts';
import { listBuiltinThemes, useTheme } from '@/modules/theme';
import { AlertIcon, ArrowTurnBackIcon, CheckmarkIcon, CommandIcon, RefreshIcon } from '@lut/lut-icons';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { COMMAND_GROUPS } from './commands';
import { CONTENT_SEARCH_MIN_QUERY, useContentSearch } from './hooks/useContentSearch';
import { useFileSearch } from './hooks/useFileSearch';
import { fuzzyBest } from './lib/fuzzy';
import { MODE_HINTS, parseQuery } from './lib/mode';
import { mruRank, mruSnapshot, recordUse } from './lib/mru';
import { boostRecent, type FileHit, parseFileTarget, pathParts, recentToHits, type Segment } from './lib/quickOpen';
import { recentFiles, recordRecentFile } from './lib/recentFiles';
import type { OpenFileTarget, PaletteBase, PaletteInitialMode, PaletteItem } from './types';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialMode?: PaletteInitialMode;
  commandItems: PaletteItem[];
  workspaceRoot: string | null;
  onOpenContentHit: (path: string, line: number) => void;
  onOpenFile: (path: string, target: OpenFileTarget) => void;
  /** Opens a terminal tab with a profile picked on the profiles page. */
  onOpenProfile: (profileId: string) => void;
  /** The Space groups that are not archived, listed on the Space groups page. */
  spaceGroups: { id: string; name: string }[];
  activeSpaceGroupId: string;
  /** Activates a group picked on the Space groups page. */
  onSwitchSpaceGroup: (groupId: string) => void;
};

/** The pages the palette can open on directly. */
const OPENING_PAGES = new Set<PaletteInitialMode>(['profiles', 'spaceGroups']);

const SHORTCUTS_BY_ID = new Map(SHORTCUTS.map((s) => [s.id, s]));
const THEME_PREVIEW_DELAY_MS = 140;
const FILE_RESULT_LIMIT = 50;
const RECENT_DISPLAY_LIMIT = 12;

export function CommandPalette({
  open,
  onOpenChange,
  initialMode,
  commandItems,
  workspaceRoot,
  onOpenContentHit,
  onOpenFile,
  onOpenProfile,
  spaceGroups,
  activeSpaceGroupId,
  onSwitchSpaceGroup,
}: Props) {
  const [query, setQuery] = useState('');
  const [value, setValue] = useState('');
  const [page, setPage] = useState<'root' | 'themes' | 'profiles' | 'spaceGroups'>('root');
  /** The palette opened on its page: leaving the page closes it. */
  const [openedOnPage, setOpenedOnPage] = useState(false);
  const [base, setBase] = useState<PaletteBase>('commands');
  /** Open, or still fading out: the rows stay as they were until the dialog is gone. */
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  // The list is only built while the palette is open: the last one stays on screen as it closes.
  const [shownCommands, setShownCommands] = useState(commandItems);
  if (open && shownCommands !== commandItems) setShownCommands(commandItems);
  const userShortcuts = usePreferencesStore((s) => s.shortcuts);
  const showHidden = usePreferencesStore((s) => s.showHidden);
  const { themeId, customThemes, setThemeId, previewThemeId } = useTheme();

  const parsed = parseQuery(query, base);
  const inThemes = page === 'themes';
  const inProfiles = page === 'profiles';
  const inSpaceGroups = page === 'spaceGroups';
  /** A page of its own: the query filters that page, not commands, files or contents. */
  const inPage = page !== 'root';
  const themeFilter = inThemes ? query.trim() : '';
  const profilesList = useProfiles();
  const profilesRead = useProfilesRead();

  const content = useContentSearch(workspaceRoot, parsed.term, shown && !inPage && parsed.mode === 'content');

  const fileTarget = useMemo(
    () => parseFileTarget(parsed.mode === 'files' ? parsed.term : ''),
    [parsed.mode, parsed.term],
  );
  const filesActive = shown && !inPage && parsed.mode === 'files';
  const files = useFileSearch(workspaceRoot, fileTarget.query, filesActive, showHidden);

  const mru = useMemo(() => (shown ? mruSnapshot() : {}), [shown]);
  const recent = useMemo(() => (shown && workspaceRoot ? recentFiles(workspaceRoot) : []), [shown, workspaceRoot]);

  const fileRows = useMemo<FileHit[]>(() => {
    if (!filesActive || !workspaceRoot) return [];
    if (!fileTarget.query) {
      return recentToHits(workspaceRoot, recent, RECENT_DISPLAY_LIMIT);
    }
    return boostRecent(files.hits, recent).slice(0, FILE_RESULT_LIMIT);
  }, [filesActive, workspaceRoot, fileTarget.query, recent, files.hits]);

  // The first row is selected whenever the rows change, not only on the next
  // keystroke: results arrive after the query that asked for them. A new result
  // set re-arms the selection even when its first file is the same.
  const [selectedRows, setSelectedRows] = useState<FileHit[] | null>(null);
  if (filesActive && selectedRows !== fileRows) {
    setSelectedRows(fileRows);
    const firstFilePath = fileRows[0]?.path;
    setValue(firstFilePath ? `file:${firstFilePath}` : '');
  }

  const rankedCommands = useMemo(() => {
    if (inPage || parsed.mode !== 'commands') return [];
    return rankCommands(shownCommands, parsed.term, mru);
  }, [shownCommands, parsed.term, parsed.mode, inPage, mru]);

  const themes = useMemo(() => {
    if (!inThemes) return [];
    const all = [...listBuiltinThemes(), ...customThemes];
    const q = themeFilter.toLowerCase();
    if (!q) return all;
    return all
      .map((t) => ({ t, s: fuzzyBest(q, [t.name, t.id]) }))
      .filter((x) => x.s !== null)
      .sort((a, b) => (b.s ?? 0) - (a.s ?? 0))
      .map((x) => x.t);
  }, [inThemes, themeFilter, customThemes]);

  const profiles = useMemo(() => {
    if (!inProfiles || profilesList === null) return [];
    const all = visibleProfiles(profilesList);
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all
      .map((p) => ({ p, s: fuzzyBest(q, [p.name, p.id]) }))
      .filter((x) => x.s !== null)
      .sort((a, b) => (b.s ?? 0) - (a.s ?? 0))
      .map((x) => x.p);
  }, [inProfiles, profilesList, query]);

  const groups = useMemo(() => {
    if (!inSpaceGroups) return [];
    const q = query.trim().toLowerCase();
    if (!q) return spaceGroups;
    return spaceGroups
      .map((g) => ({ g, s: fuzzyBest(q, [g.name]) }))
      .filter((x) => x.s !== null)
      .sort((a, b) => (b.s ?? 0) - (a.s ?? 0))
      .map((x) => x.g);
  }, [inSpaceGroups, spaceGroups, query]);

  // A list that could not be read at startup is read again each time the page opens.
  useEffect(() => {
    if (inProfiles) readProfilesAgain();
  }, [inProfiles]);

  const openSideRef = useRef(false);

  // The page, query and rows stay as they were while the dialog fades out; the next opening resets them.
  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (!next) previewThemeId(null);
      onOpenChange(next);
    },
    [onOpenChange, previewThemeId],
  );

  // Each opening starts in the mode it was opened with.
  const opening = open ? (initialMode ?? 'commands') : null;
  const [openedAs, setOpenedAs] = useState<PaletteInitialMode | null>(null);
  if (opening !== openedAs) {
    setOpenedAs(opening);
    if (opening) {
      setValue('');
      setQuery(opening === 'content' ? '#' : '');
      setBase(opening === 'files' ? 'files' : 'commands');
      setPage(opening === 'profiles' || opening === 'spaceGroups' ? opening : 'root');
      setOpenedOnPage(OPENING_PAGES.has(opening));
    }
  }

  useEffect(() => {
    if (!open) return;
    const handle = window.setTimeout(() => {
      document.getElementById('lut-command-palette-input')?.focus();
    }, 0);
    return () => window.clearTimeout(handle);
  }, [open, initialMode]);

  useEffect(() => {
    if (!open || !inThemes || !value.startsWith('theme:')) return;
    const id = value.slice('theme:'.length);
    if (id === 'back') return;
    const handle = window.setTimeout(() => previewThemeId(id), THEME_PREVIEW_DELAY_MS);
    return () => window.clearTimeout(handle);
  }, [open, value, inThemes, previewThemeId]);

  const runAfterClose = useCallback(
    (fn: () => void) => {
      handleOpenChange(false);
      window.setTimeout(fn, 0);
    },
    [handleOpenChange],
  );

  const enterThemes = useCallback(() => {
    setOpenedOnPage(false);
    setPage('themes');
    setQuery('');
    setValue('');
  }, []);

  const enterProfiles = useCallback(() => {
    setOpenedOnPage(false);
    setPage('profiles');
    setQuery('');
    setValue('');
  }, []);

  const enterSpaceGroups = useCallback(() => {
    setOpenedOnPage(false);
    setPage('spaceGroups');
    setQuery('');
    setValue('');
  }, []);

  /** Back from a page to the commands. */
  const exitPage = useCallback(() => {
    previewThemeId(null);
    setPage('root');
    setQuery('');
    setValue('');
  }, [previewThemeId]);

  const runCommand = useCallback(
    (item: PaletteItem) => {
      if (item.disabledReason) return;
      if (item.id === 'theme.pick') return enterThemes();
      if (item.id === 'tab.newWithProfile') return enterProfiles();
      if (item.id === 'space.switchGroup') return enterSpaceGroups();
      if (item.id === 'search.content') return setQuery('#');
      recordUse(item.id);
      runAfterClose(item.run);
    },
    [enterThemes, enterProfiles, enterSpaceGroups, runAfterClose],
  );

  const openContent = useCallback(
    (path: string, line: number) => {
      if (workspaceRoot) recordRecentFile(workspaceRoot, path);
      runAfterClose(() => onOpenContentHit(path, line));
    },
    [onOpenContentHit, runAfterClose, workspaceRoot],
  );

  const openFile = useCallback(
    (path: string) => {
      const side = openSideRef.current;
      openSideRef.current = false;
      if (workspaceRoot) recordRecentFile(workspaceRoot, path);
      const target: OpenFileTarget = {};
      if (fileTarget.line !== undefined) target.line = fileTarget.line;
      if (fileTarget.column !== undefined) target.column = fileTarget.column;
      if (side) target.side = true;
      runAfterClose(() => onOpenFile(path, target));
    },
    [fileTarget.line, fileTarget.column, onOpenFile, runAfterClose, workspaceRoot],
  );

  const commitTheme = useCallback(
    (id: string) => {
      setThemeId(id);
      handleOpenChange(false);
    },
    [setThemeId, handleOpenChange],
  );

  const openProfile = useCallback(
    (id: string) => runAfterClose(() => onOpenProfile(id)),
    [onOpenProfile, runAfterClose],
  );

  const switchSpaceGroup = useCallback(
    (id: string) => runAfterClose(() => onSwitchSpaceGroup(id)),
    [onSwitchSpaceGroup, runAfterClose],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') openSideRef.current = e.metaKey || e.ctrlKey;
      if (!inPage || e.key !== 'Backspace' || query.length > 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (openedOnPage) handleOpenChange(false);
      else exitPage();
    },
    [inPage, query, openedOnPage, handleOpenChange, exitPage],
  );

  // The dialog closes on Escape before the palette sees the key: a page entered from the commands goes back instead.
  const onEscapeKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (!inPage || openedOnPage) return;
      e.preventDefault();
      exitPage();
    },
    [inPage, openedOnPage, exitPage],
  );

  const placeholder = inThemes
    ? 'Search themes...'
    : inProfiles
      ? 'Search profiles...'
      : inSpaceGroups
        ? 'Search Space groups...'
        : parsed.mode === 'files'
          ? 'Go to file... (add :line to jump)'
          : parsed.mode === 'content'
            ? 'Find text in files...'
            : 'Type a command, / for files, # to find in files';

  const showFiles = !inPage && parsed.mode === 'files';

  return (
    <CommandDialog
      open={open}
      onOpenChange={handleOpenChange}
      title="Command Palette"
      description="Run a command, switch theme, or search your workspace."
      className="w-[min(600px,calc(100vw-32px))]"
      onEscapeKeyDown={onEscapeKeyDown}
      onCloseAutoFocus={() => setShown(false)}
    >
      <Command shouldFilter={false} loop value={value} onValueChange={setValue} onKeyDown={onKeyDown}>
        <CommandInput
          id="lut-command-palette-input"
          value={query}
          onValueChange={setQuery}
          placeholder={placeholder}
          autoFocus
        />
        <ScrollArea
          className={cn(
            'min-h-0',
            // A max-height alone leaves the viewport (height: 100%) unbounded, so it would not scroll: it takes the
            // same cap, which also fits below the input in a short window.
            showFiles
              ? 'h-[372px]'
              : 'max-h-[min(404px,calc(100dvh-5rem-48px))] [&>[data-slot=scroll-area-viewport]]:max-h-[inherit]',
          )}
        >
          <CommandList
            className="max-h-none overflow-visible pr-3"
            onClickCapture={(e) => {
              openSideRef.current = e.metaKey || e.ctrlKey;
            }}
          >
            {inThemes ? (
              <CommandGroup heading="Themes">
                <CommandItem value="theme:back" onSelect={exitPage}>
                  <ArrowTurnBackIcon size="sm" />
                  <span>Back</span>
                </CommandItem>
                {themes.map((t) => (
                  <CommandItem key={t.id} value={`theme:${t.id}`} onSelect={() => commitTheme(t.id)}>
                    <span className="truncate">{t.name}</span>
                    {t.id === themeId ? <CheckmarkIcon size="sm" className="ml-auto text-muted-foreground" /> : null}
                  </CommandItem>
                ))}
                {themes.length === 0 ? <StatusItem label="No themes" /> : null}
              </CommandGroup>
            ) : inProfiles ? (
              // Back comes last: cmdk selects the first row, which must be a profile so Enter opens it.
              <CommandGroup heading="Profiles">
                {profiles.map((p) => (
                  <CommandItem key={p.id} value={`profile:${p.id}`} onSelect={() => openProfile(p.id)}>
                    <ProfileIcon profile={p} />
                    <span className="truncate">{p.name}</span>
                    {p.id === profilesList?.defaultProfileId ? (
                      <Badge variant="soft" className="ml-auto">
                        Default
                      </Badge>
                    ) : null}
                  </CommandItem>
                ))}
                {profilesRead === 'reading' ? <StatusItem label="Loading profiles..." /> : null}
                {profilesRead === 'failed' ? (
                  <>
                    <StatusItem label="Could not read profiles" tone="error" />
                    <CommandItem value="profile:retry" onSelect={readProfilesAgain}>
                      <RefreshIcon size="sm" />
                      <span>Try again</span>
                    </CommandItem>
                  </>
                ) : null}
                {profilesRead === 'listed' && profiles.length === 0 ? <StatusItem label="No profiles" /> : null}
                <CommandItem value="profile:back" onSelect={exitPage}>
                  <ArrowTurnBackIcon size="sm" />
                  <span>Back</span>
                </CommandItem>
              </CommandGroup>
            ) : inSpaceGroups ? (
              // Back comes last, as on the profiles page, so Enter activates the first group.
              <CommandGroup heading="Space groups">
                {groups.map((g) => (
                  <CommandItem key={g.id} value={`group:${g.id}`} onSelect={() => switchSpaceGroup(g.id)}>
                    <span className="truncate">{g.name}</span>
                    {g.id === activeSpaceGroupId ? (
                      <CheckmarkIcon size="sm" className="ml-auto text-muted-foreground" />
                    ) : null}
                  </CommandItem>
                ))}
                {groups.length === 0 ? <StatusItem label="No Space groups" /> : null}
                <CommandItem value="group:back" onSelect={exitPage}>
                  <ArrowTurnBackIcon size="sm" />
                  <span>Back</span>
                </CommandItem>
              </CommandGroup>
            ) : parsed.mode === 'commands' ? (
              rankedCommands.length === 0 ? (
                <EmptyHint />
              ) : (
                COMMAND_GROUPS.map((group) => {
                  const rows = rankedCommands.filter((a) => a.group === group);
                  if (rows.length === 0) return null;
                  return (
                    <CommandGroup key={group} heading={group}>
                      {rows.map((item) => (
                        <ActionItem
                          key={item.id}
                          item={item}
                          shortcutLabel={formatShortcut(item.shortcutId, userShortcuts)}
                          onRun={() => runCommand(item)}
                        />
                      ))}
                    </CommandGroup>
                  );
                })
              )
            ) : parsed.mode === 'files' ? (
              <FilesBody
                hasRoot={!!workspaceRoot}
                query={fileTarget.query}
                rows={fileRows}
                search={files}
                line={fileTarget.line}
                onOpen={openFile}
              />
            ) : parsed.mode === 'content' ? (
              <CommandGroup heading="Contents">
                {!workspaceRoot ? (
                  <StatusItem label="No workspace root" />
                ) : parsed.term.length < CONTENT_SEARCH_MIN_QUERY ? (
                  <StatusItem label="Type at least 2 characters" />
                ) : (
                  <AsyncBody
                    loading={content.loading}
                    error={content.error}
                    empty={content.results.length === 0}
                    emptyLabel="No matches"
                    onRetry={content.retry}
                  >
                    {content.results.map((hit) => (
                      <CommandItem
                        key={`${hit.path}:${hit.line}`}
                        value={`content:${hit.path}:${hit.line}`}
                        onSelect={() => openContent(hit.path, hit.line)}
                      >
                        <FileIcon name={basename(hit.rel)} className="size-4 shrink-0" />
                        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">{hit.text.trim()}</span>
                        <span className="ml-auto max-w-64 shrink-0 truncate text-[11px] font-normal text-muted-foreground">
                          {hit.rel}:{hit.line}
                        </span>
                      </CommandItem>
                    ))}
                  </AsyncBody>
                )}
              </CommandGroup>
            ) : (
              <CommandGroup heading="Search modes">
                {MODE_HINTS.filter((hint) => hint.bases.includes(base)).map((hint) => (
                  <CommandItem key={hint.sigil} value={`hint:${hint.sigil}`} onSelect={() => setQuery(hint.sigil)}>
                    <Kbd>{hint.sigil}</Kbd>
                    <span>{hint.label}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </ScrollArea>
        {showFiles ? <FilesFooter /> : null}
      </Command>
    </CommandDialog>
  );
}

function FilesBody({
  hasRoot,
  query,
  rows,
  search,
  line,
  onOpen,
}: {
  hasRoot: boolean;
  query: string;
  rows: FileHit[];
  search: { loading: boolean; error: string | null; retry: () => void };
  line?: number;
  onOpen: (path: string) => void;
}) {
  if (!hasRoot) {
    return (
      <CommandGroup heading="Files">
        <StatusItem label="Open a folder to search its files" />
      </CommandGroup>
    );
  }
  if (!query) {
    return (
      <CommandGroup heading={rows.length > 0 ? 'Recent files' : 'Files'}>
        {rows.length === 0 ? (
          <StatusItem label="Type a file name" />
        ) : (
          rows.map((hit) => <FileRow key={hit.path} hit={hit} line={line} onOpen={onOpen} />)
        )}
      </CommandGroup>
    );
  }
  return (
    <CommandGroup heading="Files">
      <AsyncBody
        loading={search.loading}
        error={search.error}
        empty={rows.length === 0}
        emptyLabel="No matching files"
        onRetry={search.retry}
      >
        {rows.map((hit) => (
          <FileRow key={hit.path} hit={hit} line={line} onOpen={onOpen} />
        ))}
      </AsyncBody>
    </CommandGroup>
  );
}

const FileRow = memo(function FileRow({
  hit,
  line,
  onOpen,
}: {
  hit: FileHit;
  line?: number;
  onOpen: (path: string) => void;
}) {
  const parts = useMemo(() => pathParts(hit.rel, hit.indices), [hit.rel, hit.indices]);
  return (
    <CommandItem value={`file:${hit.path}`} onSelect={() => onOpen(hit.path)}>
      <FileIcon name={hit.name} className="size-4 shrink-0" />
      <span className="max-w-[65%] shrink-0 truncate">
        <Marked segments={parts.name} plain="text-foreground/85" marked="font-semibold text-foreground" />
      </span>
      {parts.dir.length > 0 ? (
        <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
          <Marked segments={parts.dir} plain="" marked="font-medium text-foreground/90" />
        </span>
      ) : null}
      {line !== undefined ? <CommandShortcut className="font-mono">:{line}</CommandShortcut> : null}
    </CommandItem>
  );
});

function Marked({ segments, plain, marked }: { segments: Segment[]; plain: string; marked: string }) {
  return (
    <>
      {segments.map((seg, i) => (
        // eslint-disable-next-line react/no-array-index-key -- segments are positional and never reordered.
        <span key={i} className={cn(seg.hit ? marked : plain)}>
          {seg.text}
        </span>
      ))}
    </>
  );
}

function FilesFooter() {
  return (
    <div className="flex shrink-0 items-center gap-4 border-t border-border px-3.5 py-2 text-[11px] leading-[14px] text-muted-foreground">
      <FooterHint keys="↑↓" label="navigate" />
      <FooterHint keys="↵" label="open" />
      <FooterHint keys=":42" label="go to line" />
    </div>
  );
}

function FooterHint({ keys, label }: { keys: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Kbd>{keys}</Kbd>
      {label}
    </span>
  );
}

function rankCommands(items: PaletteItem[], term: string, mru: Record<string, number>): PaletteItem[] {
  if (!term) {
    return [...items].sort((a, b) => mruRank(mru, b.id) - mruRank(mru, a.id));
  }
  const scored: { item: PaletteItem; s: number }[] = [];
  for (const item of items) {
    const s = fuzzyBest(term, [item.title, item.group, ...(item.keywords ?? [])]);
    if (s !== null) scored.push({ item, s });
  }
  scored.sort((a, b) => b.s - a.s || mruRank(mru, b.item.id) - mruRank(mru, a.item.id));
  return scored.map((x) => x.item);
}

function ActionItem({
  item,
  shortcutLabel,
  onRun,
}: {
  item: PaletteItem;
  shortcutLabel: string | null;
  onRun: () => void;
}) {
  const rightLabel =
    item.disabledReason ?? item.trailing ?? (shortcutLabel ? <ShortcutKeys label={shortcutLabel} /> : null);
  return (
    <CommandItem value={`cmd:${item.id}`} disabled={!!item.disabledReason} onSelect={onRun}>
      {item.icon ? <item.icon size="sm" className="text-muted-foreground" /> : null}
      <span className="truncate">{item.title}</span>
      {rightLabel ? <CommandShortcut>{rightLabel}</CommandShortcut> : null}
    </CommandItem>
  );
}

function AsyncBody({
  loading,
  error,
  empty,
  emptyLabel,
  onRetry,
  children,
}: {
  loading: boolean;
  error: string | null;
  empty: boolean;
  emptyLabel: string;
  onRetry: () => void;
  children: React.ReactNode;
}) {
  if (error) {
    return (
      <>
        <StatusItem label="Search failed" tone="error" />
        <CommandItem value="retry" onSelect={onRetry}>
          <span>Retry</span>
        </CommandItem>
      </>
    );
  }
  if (empty && loading) return <StatusItem label="Searching..." />;
  if (empty) return <StatusItem label={emptyLabel} />;
  return <>{children}</>;
}

function StatusItem({ label, tone = 'muted' }: { label: string; tone?: 'muted' | 'error' }) {
  return (
    <CommandItem value={`status:${label}`} disabled>
      {tone === 'error' ? <AlertIcon size="sm" className="text-destructive" /> : null}
      <span className={tone === 'error' ? 'text-destructive' : 'text-muted-foreground'}>{label}</span>
    </CommandItem>
  );
}

function EmptyHint() {
  return (
    <div className="flex flex-col items-center gap-1.5 px-4 pt-10 pb-11 text-center text-xs text-muted-foreground">
      <CommandIcon size="md" />
      <span>No commands found. Type ? to see search modes.</span>
    </div>
  );
}

function basename(rel: string): string {
  const parts = rel.split(/[\\/]/);
  return parts[parts.length - 1] || rel;
}

function formatShortcut(
  shortcutId: ShortcutId | undefined,
  userShortcuts: Record<ShortcutId, KeyBinding[]>,
): string | null {
  if (!shortcutId) return null;
  const shortcut = SHORTCUTS_BY_ID.get(shortcutId);
  const bindings = userShortcuts[shortcutId] ?? shortcut?.defaultBindings;
  const tokens = getBindingTokens(bindings?.[0]);
  return tokens.length ? tokens.join(' ') : null;
}
