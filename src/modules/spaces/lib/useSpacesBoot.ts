import { DEFAULT_SPACE_ID, useNavigationStore } from '@/modules/navigation';
import { getLaunchArgDir } from '@/modules/platform';
import { usePreferencesStore } from '@/modules/settings/preferences';
import type { Tab } from '@/modules/tabs';
import { isLeaf, type PaneNode } from '@/modules/terminal/lib/panes';
import { workspaceNative } from '@/modules/workspace';
import { useEffect, useRef } from 'react';
import type { SpacesDoc, SpacesOp } from './doc';
import { ephemeralRoot, ephemeralSpaceMeta } from './ephemeral';
import { liveGroups, spacesIn } from './groups';
import { reportSpacesLoad } from './loadNotice';
import { freshTerminalTab, hydrateTabs } from './serialize';
import {
  commitSpaces,
  isStale,
  loadAll,
  type LoadedSpaces,
  newGroupId,
  newSpaceId,
  type SpaceGroup,
  type SpaceMeta,
  spacesDoc,
  type SpacesLoad,
  spacesRevision,
  type SpaceState,
} from './store';
import { TOOLS_FOLLOW_DEFAULT } from './toolsFollow';
import { useSpaces } from './useSpaces';
import { spacesView, splitArchived } from './view';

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
 * Returns the group lut starts in, the last active one while it is live, else the first live one, and the group to
 * make when every group is archived.
 */
function startGroup(
  groups: SpaceGroup[],
  activeGroupId: string | null,
): { group: SpaceGroup; made: SpaceGroup | null } {
  const live = liveGroups(groups);
  const group = live.find((g) => g.id === activeGroupId) ?? live[0];
  if (group) return { group, made: null };
  const made = { id: newGroupId(), name: 'Default' };
  return { group: made, made };
}

/** The operations that make `spaceId` the group's last active Space, and the group the one lut starts in. */
function startOps(groupId: string, spaceId: string): SpacesOp[] {
  return [
    { op: 'patch', list: 'groups', id: groupId, fields: { activeId: spaceId } },
    { op: 'set', key: 'activeGroupId', value: groupId },
  ];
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

const idOf = (item: unknown) => (item as { id?: unknown } | null)?.id;

/**
 * Returns the operations that save what reading the file filled in: the Default group, when it was added, and the
 * Spaces moved to it.
 */
function filledIn(doc: SpacesDoc, data: LoadedSpaces): SpacesOp[] {
  const ops: SpacesOp[] = [];
  const savedGroups = new Set(Array.isArray(doc.groups) ? doc.groups.map(idOf) : []);
  data.groups.forEach((group, index) => {
    if (!savedGroups.has(group.id))
      ops.push({ op: 'insert', list: 'groups', item: { ...group }, index });
  });
  const savedSpaces: unknown[] = Array.isArray(doc.spaces) ? doc.spaces : [];
  const savedGroupOf = new Map(
    savedSpaces.map((s) => [idOf(s), (s as { groupId?: unknown } | null)?.groupId]),
  );
  for (const space of data.spaces) {
    if (savedGroupOf.get(space.id) !== space.groupId) {
      ops.push({ op: 'patch', list: 'spaces', id: space.id, fields: { groupId: space.groupId } });
    }
  }
  return ops;
}

/**
 * Where lut starts: on the ephemeral Space, on the group's last active Space, on the first "Default" Space of a first
 * start, or on a new Space of a group with none.
 */
type Start =
  | { kind: 'ephemeral'; active: string; ephemeral: SpaceMeta; ops: SpacesOp[] }
  | { kind: 'last'; active: string; ops: SpacesOp[] }
  | { kind: 'first' | 'new'; active: string; made: SpaceMeta; ops: SpacesOp[] };

type Launch = { launchCwd: string | null; home: string | null; launchArgDir: string | null };

/**
 * Decides where lut starts: in the last active group, with the ephemeral Space when it's on or lut opens a folder;
 * else its last active Space; else a new one, "Default" when nothing is saved. Returns the operations that save what
 * it needs.
 */
function planStart(load: SpacesLoad, doc: SpacesDoc, launch: Launch): Start {
  const { group, made } = startGroup(load.data.groups, load.data.activeGroupId);
  const groups = made ? [...load.data.groups, made] : load.data.groups;
  const { saved, archived } = splitArchived(load.data.spaces, load.data.states, groups);
  const ops = filledIn(doc, load.data);
  if (made) ops.push({ op: 'insert', list: 'groups', item: { ...made } });
  const prefs = usePreferencesStore.getState().ephemeralSpace;
  const lastSaved = lastActiveSpace(spacesIn(saved, group.id), group.activeId);

  if (prefs.enabled || launch.launchArgDir !== null) {
    const root = ephemeralRoot(launch.launchArgDir, prefs.root);
    const ephemeral = ephemeralSpaceMeta(prefs, root, group.id);
    const startInLast =
      launch.launchArgDir === null && prefs.startIn === 'lastSpace' && lastSaved !== null;
    return { kind: 'ephemeral', active: startInLast ? lastSaved : ephemeral.id, ephemeral, ops };
  }
  if (lastSaved !== null) return { kind: 'last', active: lastSaved, ops };

  const first = saved.length === 0;
  const now = Date.now();
  // An archived Space may already use the default id; two Spaces with one id break the file.
  const id =
    first && !archived.spaces.some((s) => s.id === DEFAULT_SPACE_ID)
      ? DEFAULT_SPACE_ID
      : newSpaceId();
  // A group with no saved Space gets a new one, as an empty group does when it becomes active.
  const meta: SpaceMeta = {
    id,
    name: first ? 'Default' : 'Space 1',
    groupId: group.id,
    root: launch.launchCwd ?? launch.home ?? null,
    toolsFollow: TOOLS_FOLLOW_DEFAULT,
    createdAt: now,
    updatedAt: now,
  };
  const item = { ...meta } as SpaceMeta & Record<string, unknown>;
  ops.push(
    { op: 'insert', list: 'spaces', item, ...(first && { index: 0 }) },
    ...startOps(group.id, id),
  );
  return { kind: first ? 'first' : 'new', active: id, made: meta, ops };
}

/** How many times boot reads the Spaces again when another window saved them first. */
const BOOT_ATTEMPTS = 5;

/** Reads the Spaces and saves what lut needs to start, again while another window saved them since they were read. */
async function readStart(launch: Launch): Promise<{ load: SpacesLoad; start: Start }> {
  for (let attempt = 1; ; attempt += 1) {
    const load = await loadAll();
    reportSpacesLoad(load);
    const start = planStart(load, spacesDoc(), launch);
    if (start.ops.length === 0) {
      // With nothing to save, the plan still must come from the document as it is now.
      if (spacesRevision() === load.revision) return { load, start };
    } else {
      try {
        await commitSpaces(start.ops, load.revision);
        return { load, start };
      } catch (error) {
        if (!isStale(error)) throw error;
      }
    }
    if (attempt >= BOOT_ATTEMPTS) throw new Error('the Spaces kept changing while lut started');
  }
}

/**
 * Loads the saved Spaces and restores their tabs, skipping archived ones. Starts in the last active group, with the
 * ephemeral Space when it's on or lut opens a folder; else "Default" when nothing is saved. What lut must save to
 * start, a first Space or group, is saved only if no other window saved the Spaces since they were read, so two
 * windows never make them twice.
 */
export async function bootSpaces({ launchCwd, home }: Omit<Params, 'ready'>): Promise<void> {
  const { allocId, replaceTabs, setActiveSpaceForNewTabs } = useNavigationStore.getState();
  try {
    // Hydrate prefs before reading the ephemeral Space.
    await usePreferencesStore
      .getState()
      .init()
      .catch(() => {});
    const launchArgDir = getLaunchArgDir() ?? null;
    const { load, start } = await readStart({ launchCwd, home, launchArgDir });
    const { states } = load.data;
    const viewNow = () =>
      spacesView(spacesDoc(), {
        spaces: start.kind === 'ephemeral' ? [start.ephemeral] : [],
        archived: { spaces: [], states: new Map() },
        groups: [],
      });
    const view = viewNow();
    if (!view) return;
    const saved = view.spaces.filter((s) => s.ephemeral === undefined);
    // The Spaces as they are when it runs: another window may have changed them while the folders were authorized.
    const hydrate = () => {
      const now = viewNow() ?? view;
      useSpaces
        .getState()
        .hydrate(now.spaces, start.active, activeIndexes(states), now.archived, now.groups);
    };
    setActiveSpaceForNewTabs(start.active);

    if (start.kind === 'first') {
      hydrate();
      // The tabs opened before boot belong to the default Space, whose id an archived Space may hold.
      if (start.active !== DEFAULT_SPACE_ID) {
        const { tabs, activeId: activeTab } = useNavigationStore.getState();
        const moved = tabs.map((t) =>
          t.spaceId === DEFAULT_SPACE_ID ? { ...t, spaceId: start.active } : t,
        );
        replaceTabs(moved, activeTab);
      }
      return;
    }

    const restoredSaved = restoreTabs(saved, states, allocId);
    const made =
      start.kind === 'ephemeral' ? start.ephemeral : start.kind === 'new' ? start.made : null;
    const tab = made ? freshTerminalTab(made.id, made.root, allocId) : null;
    const restored = tab ? [tab, ...restoredSaved] : restoredSaved;
    await authorizeDirs(restored, saved);
    hydrate();
    const activeTab =
      tab && start.active === made?.id ? tab.id : activeTabIn(restoredSaved, start.active, states);
    replaceTabs(restored, activeTab);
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
