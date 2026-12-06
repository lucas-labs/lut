import { DEFAULT_SPACE_ID, useNavigationStore } from '@/modules/navigation';
import { getLaunchArgDir } from '@/modules/platform';
import { usePreferencesStore } from '@/modules/settings/preferences';
import type { Tab } from '@/modules/tabs';
import { isLeaf, type PaneNode } from '@/modules/terminal/lib/panes';
import { workspaceNative } from '@/modules/workspace';
import { useEffect, useRef } from 'react';
import { ephemeralRoot, ephemeralSpaceMeta } from './ephemeral';
import { reportSpacesLoad } from './loadNotice';
import { freshTerminalTab, hydrateTabs } from './serialize';
import {
  loadAll,
  newSpaceId,
  saveActiveId,
  saveSpacesList,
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

/** The last active saved Space, else the first one; null when nothing is saved. */
function lastActiveSpace(spaces: SpaceMeta[], activeId: string | null): string | null {
  if (activeId && spaces.some((s) => s.id === activeId)) return activeId;
  return spaces[0]?.id ?? null;
}

/** A Space's saved active tab among the restored ones; null for a Space saved empty (E16-14). */
function activeTabIn(
  restored: Tab[],
  spaceId: string,
  states: Map<string, SpaceState>,
): number | null {
  const inSpace = restored.filter((t) => t.spaceId === spaceId);
  const idx = states.get(spaceId)?.activeTabIndex ?? 0;
  return (inSpace[idx] ?? inSpace[0])?.id ?? null;
}

/** Splits the archived Spaces, with their saved states, from the ones to restore. */
function splitArchived(
  all: SpaceMeta[],
  states: Map<string, SpaceState>,
): { saved: SpaceMeta[]; archived: ArchivedSpaces } {
  const archived: ArchivedSpaces = { spaces: [], states: new Map() };
  const saved: SpaceMeta[] = [];
  for (const space of all) {
    if (!space.archived) {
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
 * Restores the saved spaces and their tabs. The ephemeral Space (E16-15) is created first, with one terminal, while it
 * is on and whenever lut is opened with a folder; it is active unless it starts in the last Space (E17-07) and a saved
 * Space exists. Without it, the default space is created on first run or when the saved file was unusable. What could
 * not be restored is reported. Other failures are logged: the app still starts, with the launch tab.
 */
export async function bootSpaces({ launchCwd, home }: Omit<Params, 'ready'>): Promise<void> {
  const { allocId, replaceTabs, setActiveSpaceForNewTabs } = useNavigationStore.getState();
  try {
    const load = await loadAll();
    reportSpacesLoad(load);
    const { activeId, states } = load.data;
    const { saved, archived } = splitArchived(load.data.spaces, states);
    // Hydrate prefs before reading the ephemeral Space.
    await usePreferencesStore
      .getState()
      .init()
      .catch(() => {});
    const prefs = usePreferencesStore.getState().ephemeralSpace;
    const launchArgDir = getLaunchArgDir() ?? null;
    const lastSaved = lastActiveSpace(saved, activeId);

    if (prefs.enabled || launchArgDir !== null) {
      const root = ephemeralRoot(launchArgDir, prefs.root);
      const meta = ephemeralSpaceMeta(prefs, root);
      const startInLast =
        launchArgDir === null && prefs.startIn === 'lastSpace' && lastSaved !== null;
      const active = startInLast ? lastSaved : meta.id;
      setActiveSpaceForNewTabs(active);
      const tab = freshTerminalTab(meta.id, root, allocId);
      const restoredSaved = restoreTabs(saved, states, allocId);
      const restored = [tab, ...restoredSaved];
      await authorizeDirs(restored, saved);
      useSpaces.getState().hydrate([meta, ...saved], active, activeIndexes(states), archived);
      replaceTabs(restored, startInLast ? activeTabIn(restoredSaved, active, states) : tab.id);
      return;
    }

    if (lastSaved === null) {
      const root = launchCwd ?? home ?? null;
      // An archived Space may already use the default id; two Spaces with one id break the file.
      const id = archived.spaces.some((s) => s.id === DEFAULT_SPACE_ID)
        ? newSpaceId()
        : DEFAULT_SPACE_ID;
      const meta: SpaceMeta = {
        id,
        name: 'Default',
        root,
        toolsFollow: TOOLS_FOLLOW_DEFAULT,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      await saveSpacesList([meta, ...archived.spaces]);
      await saveActiveId(id);
      setActiveSpaceForNewTabs(id);
      useSpaces.getState().hydrate([meta], id, {}, archived);
      if (id !== DEFAULT_SPACE_ID) {
        const { tabs, activeId: activeTab } = useNavigationStore.getState();
        const moved = tabs.map((t) => (t.spaceId === DEFAULT_SPACE_ID ? { ...t, spaceId: id } : t));
        replaceTabs(moved, activeTab);
      }
      return;
    }

    const restored = restoreTabs(saved, states, allocId);
    setActiveSpaceForNewTabs(lastSaved);
    await authorizeDirs(restored, saved);
    useSpaces.getState().hydrate(saved, lastSaved, activeIndexes(states), archived);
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
