import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useHoldTitleBar } from '@/lib/titleBarHold';
import { ShortcutKeys, useShortcutLabel } from '@/modules/shortcuts';
import { FolderIcon, HomeIcon, MoreIcon, OptionsIcon, PanelArrowRightIcon, SearchIcon } from '@lut/lut-icons';
import { useRef, useState } from 'react';
import { type Segment, segmentsFromCwd } from './lib/pathUtils';

type Props = {
  /** False in focus mode, whose bar leads with its way out instead of the sidebar button. */
  sidebarToggle: boolean;
  sidePanelsOpen: boolean;
  onToggleSidebar: () => void;
  cwd: string | null;
  filePath: string | null;
  home: string | null;
  onCd: (path: string) => void;
  onSearch: () => void;
  onOpenSettings: () => void;
};

/** The folders a `cd` can go to from the path: the current directory's ancestors, or all of a file's folders. */
function pathTargets(cwd: string | null, filePath: string | null, home: string | null): Segment[] {
  if (filePath) {
    // A file at the root (`/notes.txt`) is in `/`, as the breadcrumb has it.
    const i = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
    return segmentsFromCwd(i <= 0 ? '/' : filePath.slice(0, i), home);
  }
  return cwd ? segmentsFromCwd(cwd, home).slice(0, -1) : [];
}

const segmentName = (s: Segment) => (s.isHome ? 'Home' : s.label);

/**
 * The title bar's "⋯" when it is short of room: what the bar holds besides the tabs and the window's buttons (the
 * sidebar button, the path, search and Settings); the notifications keep their bell beside it.
 */
export function TitleBarMenu({
  sidebarToggle,
  sidePanelsOpen,
  onToggleSidebar,
  cwd,
  filePath,
  home,
  onCd,
  onSearch,
  onOpenSettings,
}: Props) {
  const [open, setOpen] = useState(false);
  useHoldTitleBar(open);
  // Search opens its field: the focus stays there, not back on the "⋯".
  const keepFocus = useRef(false);
  const searchShortcut = useShortcutLabel('search.focus');
  const targets = pathTargets(cwd, filePath, home);
  const cwdSegments = cwd ? segmentsFromCwd(cwd, home) : [];
  const current = cwdSegments[cwdSegments.length - 1];
  const here = filePath
    ? filePath.slice(Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\')) + 1)
    : current
      ? segmentName(current)
      : null;

  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="More" title="More">
          <MoreIcon size="sm" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="min-w-52"
        onCloseAutoFocus={(e) => {
          if (keepFocus.current) e.preventDefault();
          keepFocus.current = false;
        }}
      >
        {sidebarToggle ? (
          <DropdownMenuItem onSelect={onToggleSidebar}>
            <PanelArrowRightIcon size="sm" />
            <span className="flex-1">{sidePanelsOpen ? 'Hide sidebar' : 'Show sidebar'}</span>
          </DropdownMenuItem>
        ) : null}
        {here !== null ? (
          targets.length > 0 ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <FolderIcon size="sm" />
                <span className="max-w-40 flex-1 truncate">{here}</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="min-w-44">
                {targets.map((s) => (
                  <DropdownMenuItem key={s.fullPath} onSelect={() => onCd(s.fullPath)}>
                    {s.isHome ? (
                      <HomeIcon size="sm" className="text-muted-foreground" />
                    ) : (
                      <FolderIcon size="sm" className="text-muted-foreground" />
                    )}
                    <span className="truncate">{segmentName(s)}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : (
            <DropdownMenuItem disabled>
              <FolderIcon size="sm" />
              <span className="max-w-40 flex-1 truncate">{here}</span>
            </DropdownMenuItem>
          )
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            keepFocus.current = true;
            onSearch();
          }}
        >
          <SearchIcon size="sm" />
          <span className="flex-1">Search</span>
          {searchShortcut ? (
            <DropdownMenuShortcut>
              <ShortcutKeys label={searchShortcut} />
            </DropdownMenuShortcut>
          ) : null}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onOpenSettings}>
          <OptionsIcon size="sm" />
          <span className="flex-1">Settings</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
