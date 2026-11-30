import { DEFAULT_SPACE_ID, useNavigationStore } from '@/modules/navigation';
import { bridgeSpaceEvents, useSpacePersistence, useSpaces, useSpacesBoot } from '@/modules/spaces';
import { useCallback, useEffect, useRef } from 'react';
import { useHostDirs } from './useHostDirs';

/** The navigation store's current state, for callbacks that must not close over a render's. */
const nav = () => useNavigationStore.getState();
const spaces = () => useSpaces.getState();
const spaceRoot = (id: string) => spaces().spaces.find((s) => s.id === id)?.root ?? undefined;

type WorkspaceCoordinatorArgs = {
  /** The active terminal pane's directory: a new space is rooted there. */
  activeCwd: string | null;
};

/**
 * The window's spaces (E09-04): resolves home and the launch directory, boots and persists the spaces, follows the
 * active space with the active tab, and the actions that change spaces or move tabs between them.
 */
export function useWorkspaceCoordinator({ activeCwd }: WorkspaceCoordinatorArgs) {
  const { home, launchCwd, launchCwdResolved } = useHostDirs();

  const activeTabId = useNavigationStore((s) => s.activeId);
  const activeSpaceId = useSpaces((s) => s.activeId);
  const activeSpaceName = useSpaces((s) => s.spaces.find((space) => space.id === s.activeId)?.name);
  const activeSpaceRoot = useSpaces(
    (s) => s.spaces.find((space) => space.id === s.activeId)?.root ?? null,
  );
  const spacesHydrated = useSpaces((s) => s.hydrated);

  useSpacesBoot({
    ready: launchCwdResolved,
    launchCwd,
    home,
  });

  useSpacePersistence({
    activeSpaceId: activeSpaceId ?? DEFAULT_SPACE_ID,
    enabled: spacesHydrated,
  });

  // Settings › Spaces reads and edits the Spaces through this window (E18-02).
  useEffect(() => bridgeSpaceEvents(), []);

  const prevSpaceRef = useRef(activeSpaceId);
  useEffect(() => {
    if (!spacesHydrated || !activeSpaceId) return;
    const { setActiveSpaceForNewTabs, setActiveId, tabs } = nav();
    setActiveSpaceForNewTabs(activeSpaceId);
    const prev = prevSpaceRef.current;
    prevSpaceRef.current = activeSpaceId;
    if (prev === null || prev === activeSpaceId) return;
    const inSpace = tabs.filter((t) => t.spaceId === activeSpaceId);
    // Keep the active tab if it already belongs to the newly active space (a
    // cross-space jump set it explicitly); else its last tab, or none when it is empty.
    if (inSpace.some((t) => t.id === activeTabId)) return;
    setActiveId(inSpace[inSpace.length - 1]?.id ?? null);
  }, [activeSpaceId, activeTabId, spacesHydrated]);

  const switchSpace = useCallback((id: string) => spaces().setActive(id), []);

  const cycleSpace = useCallback((delta: 1 | -1) => {
    const { spaces: list, activeId, setActive } = spaces();
    if (list.length < 2) return;
    const idx = list.findIndex((s) => s.id === activeId);
    const next = (idx + delta + list.length) % list.length;
    setActive(list[next].id);
  }, []);

  const reorderSpaces = useCallback((ids: string[]) => spaces().reorder(ids), []);

  const newSpace = useCallback(() => {
    const { spaces: list, create, setActive } = spaces();
    const meta = create({
      name: `Space ${list.length + 1}`,
      root: activeCwd ?? home ?? null,
    });
    nav().setActiveSpaceForNewTabs(meta.id);
    nav().newTab(meta.root ?? undefined);
    setActive(meta.id);
    return meta.id;
  }, [activeCwd, home]);

  const deleteSpace = useCallback((id: string) => {
    const nextSpaceId = spaces().remove(id);
    if (!nextSpaceId) return;
    nav().removeTabsForSpace(id, nextSpaceId);
  }, []);

  /** Sets the active Space's root; the ephemeral Space keeps it for the session, as it does a rename. */
  const setActiveSpaceRoot = useCallback((root: string | null) => {
    const { activeId, setRoot } = spaces();
    if (activeId) setRoot(activeId, root);
  }, []);

  /** Where a new tab of the active Space opens: its root, else the profile's starting directory. */
  const newTabCwd = useCallback(() => spaceRoot(spaces().activeId ?? DEFAULT_SPACE_ID), []);

  /** Opens a tab in a space, at its root, without leaving the active one. */
  const newTabInSpace = useCallback((spaceId: string) => {
    nav().newTabInSpace(spaceId, spaceRoot(spaceId));
  }, []);

  /** Moves a tab to another space; the active space stays, even when the move empties it. */
  const moveTabToSpace = useCallback((tabId: number, targetSpaceId: string) => {
    nav().moveTabToSpace(tabId, targetSpaceId);
  }, []);

  /** Places a tab next to another, in the target's space; the active space stays. */
  const reorderTab = useCallback((tabId: number, targetTabId: number, edge: 'top' | 'bottom') => {
    nav().reorderTab(tabId, targetTabId, edge);
  }, []);

  /** Activates a tab and the space it belongs to. */
  const jumpToTab = useCallback((tabId: number) => {
    const t = nav().tabs.find((x) => x.id === tabId);
    if (!t) return;
    nav().setActiveId(tabId);
    spaces().setActive(t.spaceId);
  }, []);

  return {
    home,
    launchCwd,
    launchCwdResolved,
    activeSpaceId,
    activeSpaceName,
    activeSpaceRoot,
    setActiveSpaceRoot,
    spacesHydrated,
    switchSpace,
    cycleSpace,
    reorderSpaces,
    newSpace,
    deleteSpace,
    newTabCwd,
    newTabInSpace,
    moveTabToSpace,
    reorderTab,
    jumpToTab,
  };
}
