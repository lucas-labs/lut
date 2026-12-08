import { DEFAULT_SPACE_ID, useNavigationStore } from '@/modules/navigation';
import { getLaunchArgDir } from '@/modules/platform';
import { usePreferencesStore } from '@/modules/settings/preferences';
import type { Tab } from '@/modules/tabs';
import { isLeaf, type PaneNode } from '@/modules/terminal/lib/panes';
import { workspaceNative } from '@/modules/workspace';
import { useEffect, useRef } from 'react';
import { ephemeralRoot, ephemeralSpaceMeta } from './ephemeral';
import { liveGroups, spacesIn } from './groups';
import { reportSpacesLoad } from './loadNotice';
import { freshTerminalTab, hydrateTabs } from './serialize';
import {
  loadAll,
  newGroupId,
  newSpaceId,
  saveActiveGroupId,
  saveGroups,
  saveSpacesList,
  type SpaceGroup,
  type SpaceMeta,
  type SpaceState,
} from './store';
import { TOOLS_FOLLOW_DEFAULT } from './toolsFollow';
import { type ArchivedSpaces, useSpaces } from './useSpaces';

type Params = {
  ready: boolean;
  launchCwd: string | null;
  home: string | null;
};

function uniqueCwds(tabs: Tab[]): string[] {
  const set = new Set<string>();
  const walk = (n: PaneNode) => {
    if (isLeaf(n)) {
      if (n.cwd) set.add(n.cwd);
      return;
    }
    for (const c of n.children) walk(c);
  };
  for (const t of tabs) if (t.kind === 'terminal') walk(t.paneTree);
  return [...set];
}

function restoreTabs(
  spaces: SpaceMeta[],
  states: Map<string, SpaceState>,
  allocId: () => number,
): Tab[] {
  return spaces.flatMap((space) => {
    const st = states.get(space.id);
    return st ? hydrateTabs(st.tabs, space.id, allocId) : [];
  });
}

/** The restored tabs' folders and the Spaces' roots: terminals open there, and the Files view writes there. */
export async function authorizeDirs(tabs: Tab[], spaces: SpaceMeta[]): Promise<void> {
  const roots = spaces.flatMap((s) => (s.root ? [s.root] : []));
  const dirs = new Set([...uniqueCwds(tabs), ...roots]);
  await Promise.allSettled([...dirs].map((dir) => workspaceNative.workspaceAuthorize(dir)));
}

/** Each saved Space's active tab index, so saving keeps it for Spaces not opened this session. */
function activeIndexes(states: Map<string, SpaceState>): Record<string, number> {
  const indexes: Record<string, number> = {};
  for (const [id, st] of states) indexes[id] = st.activeTabIndex;
  return indexes;
}

/** Returns the group's last active saved Space, else its first one; null when it has none. */
function lastActiveSpace(spaces: SpaceMeta[], activeId: string | undefined): string | null {
  if (activeId && spaces.some((s) => s.id === activeId)) return activeId;
  return spaces[0]?.id ?? null;
}

/**
 * Returns the group lut starts in, the last active one while it is live, else the first live one, and the groups
 * with it: one is made when every group is archived.
 */
function startGroup(
  groups: SpaceGroup[],
  activeGroupId: string | null,
): { group: SpaceGroup; groups: SpaceGroup[] } {
  const live = liveGroups(groups);
  const group = live.find((g) => g.id === activeGroupId) ?? live[0];
  if (group) return { group, groups };
  const made = { id: newGroupId(), name: 'Default' };
  return { group: made, groups: [...groups, made] };
}

/** Saves the groups with `spaceId` as the group's last active Space, and the group as the active one. */
async function saveStart(
  groups: SpaceGroup[],
  groupId: string,
  spaceId: string,
): Promise<SpaceGroup[]> {
  const next = groups.map((g) => (g.id === groupId ? { ...g, activeId: spaceId } : g));
  await saveGroups(next);
  await saveActiveGroupId(groupId);
  return next;
}

/** A Space's saved active tab among the restored ones; null for a Space saved empty. */
function activeTabIn(
  restored: Tab[],
  spaceId: string,
  states: Map<string, SpaceState>,
): number | null {
  const inSpace = restored.filter((t) => t.spaceId === spaceId);
  const idx = states.get(spaceId)?.activeTabIndex ?? 0;
  return (inSpace[idx] ?? inSpace[0])?.id ?? null;
}

/** Splits the archived Spaces, and those of archived groups, with their saved states, from the ones to restore. */
function splitArchived(
  all: SpaceMeta[],
  states: Map<string, SpaceState>,
  groups: SpaceGroup[],
): { saved: SpaceMeta[]; archived: ArchivedSpaces } {
  const archivedGroups = new Set(groups.filter((g) => g.archived).map((g) => g.id));
  const archived: ArchivedSpaces = { spaces: [], states: new Map() };
  const saved: SpaceMeta[] = [];
  for (const space of all) {
    if (!space.archived && !archivedGroups.has(space.groupId)) {
      saved.push(space);
      continue;
    }
    archived.spaces.push(space);
    const state = states.get(space.id);
    if (state) archived.states.set(space.id, state);
  }
  return { saved, archived };
}

/**
 * Loads the saved Spaces and restores their tabs, skipping archived ones. Starts in the last active group, with the
 * ephemeral Space when it's on or lut opens a folder; else "Default" when nothing is saved.
 */
export async function bootSpaces({ launchCwd, home }: Omit<Params, 'ready'>): Promise<void> {
  const { allocId, replaceTabs, setActiveSpaceForNewTabs } = useNavigationStore.getState();
  try {
    const load = await loadAll();
    reportSpacesLoad(load);
    const { states } = load.data;
    const { group, groups } = startGroup(load.data.groups, load.data.activeGroupId);
    const { saved, archived } = splitArchived(load.data.spaces, states, groups);
    // Hydrate prefs before reading the ephemeral Space.
    await usePreferencesStore
      .getState()
      .init()
      .catch(() => {});
    const prefs = usePreferencesStore.getState().ephemeralSpace;
    const launchArgDir = getLaunchArgDir() ?? null;
    const lastSaved = lastActiveSpace(spacesIn(saved, group.id), group.activeId);

    if (prefs.enabled || launchArgDir !== null) {
      const root = ephemeralRoot(launchArgDir, prefs.root);
      const meta = ephemeralSpaceMeta(prefs, root, group.id);
      const startInLast =
        launchArgDir === null && prefs.startIn === 'lastSpace' && lastSaved !== null;
      const active = startInLast ? lastSaved : meta.id;
      setActiveSpaceForNewTabs(active);
      const tab = freshTerminalTab(meta.id, root, allocId);
      const restoredSaved = restoreTabs(saved, states, allocId);
      const restored = [tab, ...restoredSaved];
      await authorizeDirs(restored, saved);
      useSpaces
        .getState()
        .hydrate([meta, ...saved], active, activeIndexes(states), archived, groups);
      replaceTabs(restored, startInLast ? activeTabIn(restoredSaved, active, states) : tab.id);
      return;
    }

    if (saved.length === 0) {
      const root = launchCwd ?? home ?? null;
      // An archived Space may already use the default id; two Spaces with one id break the file.
      const id = archived.spaces.some((s) => s.id === DEFAULT_SPACE_ID)
        ? newSpaceId()
        : DEFAULT_SPACE_ID;
      const meta: SpaceMeta = {
        id,
        name: 'Default',
        groupId: group.id,
        root,
        toolsFollow: TOOLS_FOLLOW_DEFAULT,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      await saveSpacesList([meta, ...archived.spaces]);
      const started = await saveStart(groups, group.id, id);
      setActiveSpaceForNewTabs(id);
      useSpaces.getState().hydrate([meta], id, {}, archived, started);
      if (id !== DEFAULT_SPACE_ID) {
        const { tabs, activeId: activeTab } = useNavigationStore.getState();
        const moved = tabs.map((t) => (t.spaceId === DEFAULT_SPACE_ID ? { ...t, spaceId: id } : t));
        replaceTabs(moved, activeTab);
      }
      return;
    }

    if (lastSaved === null) {
      // The start group has no saved Space: it gets a new one, as an empty group does when it becomes active.
      const root = launchCwd ?? home ?? null;
      const now = Date.now();
      const meta: SpaceMeta = {
        id: newSpaceId(),
        name: 'Space 1',
        groupId: group.id,
        root,
        toolsFollow: TOOLS_FOLLOW_DEFAULT,
        createdAt: now,
        updatedAt: now,
      };
      const tab = freshTerminalTab(meta.id, root, allocId);
      const restored = [tab, ...restoreTabs(saved, states, allocId)];
      const spaces = [...saved, meta];
      setActiveSpaceForNewTabs(meta.id);
      await authorizeDirs(restored, spaces);
      await saveSpacesList([...spaces, ...archived.spaces]);
      const started = await saveStart(groups, group.id, meta.id);
      useSpaces.getState().hydrate(spaces, meta.id, activeIndexes(states), archived, started);
      replaceTabs(restored, tab.id);
      return;
    }

    const restored = restoreTabs(saved, states, allocId);
    setActiveSpaceForNewTabs(lastSaved);
    await authorizeDirs(restored, saved);
    useSpaces.getState().hydrate(saved, lastSaved, activeIndexes(states), archived, groups);
    replaceTabs(restored, activeTabIn(restored, lastSaved, states));
  } catch (e) {
    console.error('[lut] spaces boot failed:', e);
  }
}

export function useSpacesBoot({ ready, launchCwd, home }: Params) {
  const done = useRef(false);

  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    void bootSpaces({ launchCwd, home }).finally(() => useNavigationStore.getState().markBooted());
  }, [ready, launchCwd, home]);
}
