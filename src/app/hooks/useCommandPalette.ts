import { createCommandItems, type PaletteInitialMode } from '@/modules/command-palette';
import type { SearchTarget } from '@/modules/header';
import { openDevWindow } from '@/modules/platform';
import { openSettingsWindow } from '@/modules/settings/openSettingsWindow';
import type { SidebarViewId } from '@/modules/sidebar';
import { activeGroupOf, liveGroups, useGroupSpaces, useSpaces } from '@/modules/spaces';
import type { Tab } from '@/modules/tabs';
import type { PaneDirection } from '@/modules/terminal';
import { useCallback, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

type CommandPaletteArgs = {
  tabs: Tab[];
  activeId: number | null;
  activeSpaceId: string | null;
  searchTarget: SearchTarget;
  explorerRoot: string | null;
  home: string | null;
  openNewTab: () => void;
  openNewPrivateTab: () => void;
  setNewEditorOpen: (open: boolean) => void;
  openPreviewTab: (url: string) => void;
  openGitGraphFromContext: () => void;
  toggleSourceControl: () => void;
  handleCloseTabOrPane: () => void;
  splitActivePaneInActiveTab: (dir: 'row' | 'col') => void;
  moveActivePane: (target: 'new' | 1 | -1) => void;
  focusPaneInDirection: (direction: PaneDirection) => void;
  resizeActivePane: (direction: PaneDirection) => void;
  /** Focuses the header's search. */
  focusSearchInline: () => void;
  focusExplorerSearch: () => void;
  toggleSidebar: () => void;
  toggleTabOrientation: () => void;
  toggleTabsColumn: () => void;
  toggleCompactSidebar: () => void;
  toggleFocusMode: () => void;
  toggleFullScreen: () => void;
  toggleHiddenFiles: () => void;
  openSidebarView: (view: SidebarViewId) => void;
  newSpace: () => string;
  switchSpace: (id: string) => void;
  /** Opens the dialog that names a new Space group. */
  openNewSpaceGroup: () => void;
  activateGroup: (id: string) => void;
};

/** Holds the command palette's open state; builds its command list only while it's open. */
export function useCommandPalette({
  tabs,
  activeId,
  activeSpaceId,
  searchTarget,
  explorerRoot,
  home,
  openNewTab,
  openNewPrivateTab,
  setNewEditorOpen,
  openPreviewTab,
  openGitGraphFromContext,
  toggleSourceControl,
  handleCloseTabOrPane,
  splitActivePaneInActiveTab,
  moveActivePane,
  focusPaneInDirection,
  resizeActivePane,
  focusSearchInline,
  focusExplorerSearch,
  toggleSidebar,
  toggleTabOrientation,
  toggleTabsColumn,
  toggleCompactSidebar,
  toggleFocusMode,
  toggleFullScreen,
  toggleHiddenFiles,
  openSidebarView,
  newSpace,
  switchSpace,
  openNewSpaceGroup,
  activateGroup,
}: CommandPaletteArgs) {
  const [open, setOpen] = useState(false);
  const spaces = useGroupSpaces();
  const spaceGroups = useSpaces(useShallow((s) => liveGroups(s.groups)));
  const activeSpaceGroupId = useSpaces(activeGroupOf);
  const [initialMode, setInitialMode] = useState<PaletteInitialMode>('commands');
  const openCommandPalette = useCallback((mode: PaletteInitialMode = 'commands') => {
    setInitialMode(mode);
    setOpen(true);
  }, []);

  const commandItems = useMemo(
    () =>
      open
        ? createCommandItems({
            tabs,
            activeId,
            searchTarget,
            explorerRoot,
            home,
            openNewTab,
            openNewPrivate: openNewPrivateTab,
            openNewEditor: () => setNewEditorOpen(true),
            openNewPreview: () => openPreviewTab(''),
            openGitGraph: openGitGraphFromContext,
            toggleSourceControl,
            closeActiveTabOrPane: handleCloseTabOrPane,
            splitPaneRight: () => splitActivePaneInActiveTab('row'),
            splitPaneDown: () => splitActivePaneInActiveTab('col'),
            movePaneToNewTab: () => moveActivePane('new'),
            movePaneToNextTab: () => moveActivePane(1),
            movePaneToPrevTab: () => moveActivePane(-1),
            focusPaneInDirection,
            resizeActivePane,
            focusSearch: focusSearchInline,
            focusExplorerSearch,
            toggleSidebar,
            toggleTabOrientation,
            toggleTabsColumn,
            toggleCompactSidebar,
            toggleFocusMode,
            toggleFullScreen,
            toggleHiddenFiles,
            openSettings: () => void openSettingsWindow(),
            openKeyboardShortcuts: () => void openSettingsWindow('shortcuts'),
            spaces,
            activeSpaceId,
            openSpacesOverview: () => openSidebarView('spaces'),
            newSpace: () => void newSpace(),
            switchSpace,
            spaceGroups,
            newSpaceGroup: openNewSpaceGroup,
            openDevWindow: import.meta.env.DEV
              ? () =>
                  void openDevWindow().catch((error) =>
                    console.error('[lut] new window failed:', error),
                  )
              : undefined,
          })
        : [],
    [
      open,
      tabs,
      activeId,
      searchTarget,
      explorerRoot,
      home,
      openNewTab,
      openNewPrivateTab,
      setNewEditorOpen,
      openPreviewTab,
      openGitGraphFromContext,
      toggleSourceControl,
      handleCloseTabOrPane,
      splitActivePaneInActiveTab,
      moveActivePane,
      focusPaneInDirection,
      resizeActivePane,
      focusSearchInline,
      focusExplorerSearch,
      toggleSidebar,
      toggleTabOrientation,
      toggleTabsColumn,
      toggleCompactSidebar,
      toggleFocusMode,
      toggleFullScreen,
      toggleHiddenFiles,
      openSidebarView,
      spaces,
      activeSpaceId,
      newSpace,
      switchSpace,
      spaceGroups,
      openNewSpaceGroup,
    ],
  );

  return {
    open,
    setOpen,
    initialMode,
    openCommandPalette,
    commandItems,
    spaceGroups,
    activeSpaceGroupId,
    switchSpaceGroup: activateGroup,
  };
}
