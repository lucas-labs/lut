import { DEFAULT_SPACE_ID, useNavigationStore } from '@/modules/navigation';
import { usePreferencesStore } from '@/modules/settings/preferences';
import {
  activeGroupOf,
  bridgeSpaceEvents,
  ephemeralRoot,
  ephemeralSpaceMeta,
  groupSpaces,
  isArchivingGroup,
  nextGroup,
  useSpacePersistence,
  useSpaces,
  useSpacesBoot,
} from '@/modules/spaces';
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

/** Boots and persists the spaces, keeps the active tab in the active space, and returns the space actions. */
export function useWorkspaceCoordinator({ activeCwd }: WorkspaceCoordinatorArgs) {
  const { home, launchCwd, launchCwdResolved } = useHostDirs();

  const activeTabId = useNavigationStore((s) => s.activeId);
  const activeSpaceId = useSpaces((s) => s.activeId);
  const activeSpaceName = useSpaces((s) => s.spaces.find((space) => space.id === s.activeId)?.name);
  const activeSpaceIcon = useSpaces((s) => s.spaces.find((space) => space.id === s.activeId)?.icon);
  const activeGroup = useSpaces((s) => s.groups.find((group) => group.id === activeGroupOf(s)));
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
    const { activeId, setActive } = spaces();
    const list = groupSpaces(spaces());
    if (list.length < 2) return;
    const idx = list.findIndex((s) => s.id === activeId);
    const next = (idx + delta + list.length) % list.length;
    setActive(list[next].id);
  }, []);

  const reorderSpaces = useCallback((ids: string[]) => spaces().reorder(ids), []);

  /** Opens a fresh tab at a new Space's root and makes the Space active. */
  const openSpace = useCallback((id: string, root: string | null) => {
    nav().setActiveSpaceForNewTabs(id);
    nav().newTab(root ?? undefined);
    spaces().setActive(id);
  }, []);

  const newSpace = useCallback(() => {
    const meta = spaces().create({
      name: `Space ${groupSpaces(spaces()).length + 1}`,
      root: activeCwd ?? home ?? null,
    });
    openSpace(meta.id, meta.root);
    return meta.id;
  }, [activeCwd, home, openSpace]);

  /**
   * Makes a group active on its last active Space, else its first one. A group with none gets one: the ephemeral
   * Space when it's on, else a new Space.
   */
  const activateGroup = useCallback(
    (groupId: string) => {
      const state = spaces();
      const group = state.groups.find((g) => g.id === groupId && !g.archived);
      if (!group) return;
      const inGroup = state.spaces.filter((s) => s.groupId === groupId);
      const last = state.lastActive[groupId] ?? group.activeId;
      const target = inGroup.find((s) => s.id === last) ?? inGroup[0];
      if (target) {
        state.setActive(target.id);
        return;
      }
      const prefs = usePreferencesStore.getState().ephemeralSpace;
      if (prefs.enabled) {
        const meta = ephemeralSpaceMeta(prefs, ephemeralRoot(null, prefs.root), groupId);
        state.add(meta);
        openSpace(meta.id, meta.root);
        return;
      }
      const meta = state.create({ name: 'Space 1', root: activeCwd ?? home ?? null, groupId });
      openSpace(meta.id, meta.root);
    },
    [activeCwd, home, openSpace],
  );

  /** Creates a Space group and makes it active. */
  const createGroup = useCallback(
    (name: string) => {
      const group = spaces().createGroup(name);
      activateGroup(group.id);
    },
    [activateGroup],
  );

  const deleteSpace = useCallback((id: string) => {
    // A group being archived keeps its Spaces until it is done.
    const { spaces: listed, archived } = spaces();
    const groupId = [...listed, ...archived.spaces].find((s) => s.id === id)?.groupId;
    if (groupId !== undefined && isArchivingGroup(groupId)) return;
    const nextSpaceId = spaces().remove(id);
    if (!nextSpaceId) return;
    nav().removeTabsForSpace(id, nextSpaceId);
  }, []);

  /** Deletes a Space group with its Spaces and their tabs; the next group becomes active first when it was. */
  const deleteGroup = useCallback(
    (groupId: string) => {
      if (isArchivingGroup(groupId)) return;
      const state = spaces();
      if (activeGroupOf(state) === groupId) {
        const next = nextGroup(state.groups, groupId);
        if (!next) return;
        activateGroup(next.id);
      }
      const closed = spaces().removeGroup(groupId);
      const activeId = spaces().activeId;
      if (activeId) for (const id of closed) nav().removeTabsForSpace(id, activeId);
    },
    [activateGroup],
  );

  // The Settings window changes the Spaces through these events.
  useEffect(() => bridgeSpaceEvents({ deleteSpace, deleteGroup }), [deleteSpace, deleteGroup]);

  /** Sets a Space's root; the ephemeral Space keeps it for the session, as it does a rename. */
  const setSpaceRoot = useCallback((spaceId: string, root: string | null) => {
    spaces().setRoot(spaceId, root);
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
    activeSpaceIcon,
    activeSpaceRoot,
    activeGroup,
    setSpaceRoot,
    spacesHydrated,
    switchSpace,
    cycleSpace,
    reorderSpaces,
    newSpace,
    activateGroup,
    createGroup,
    deleteSpace,
    newTabCwd,
    newTabInSpace,
    moveTabToSpace,
    reorderTab,
    jumpToTab,
  };
}
