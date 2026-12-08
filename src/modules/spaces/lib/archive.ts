import { useNavigationStore } from '@/modules/navigation';
import { toast } from 'sonner';
import { activeGroupOf, canRemoveGroup, spacesIn } from './groups';
import { hydrateTabs } from './serialize';
import {
  canSaveSpaces,
  flushSpacesStore,
  saveSpacesList,
  saveState,
  type SpaceState,
} from './store';
import { seedActiveTab, spaceWrites, writtenActiveTab } from './useSpacePersistence';
import { canArchive, useSpaces } from './useSpaces';
import { authorizeDirs } from './useSpacesBoot';

const nav = () => useNavigationStore.getState();

/** Per Space, the unarchive in progress; archiving the Space cancels it. */
const unarchiving = new Map<string, symbol>();

/** The Spaces being archived; they can't be unarchived until it ends. */
const archiving = new Set<string>();

/** Serializes the Space's open tabs. */
function stateNow(id: string): SpaceState {
  const space = useSpaces.getState().spaces.find((s) => s.id === id);
  const { tabs, activeId } = nav();
  const snap = {
    tabs: tabs.filter((t) => t.spaceId === id),
    activeId,
    activeSpaceId: useSpaces.getState().activeId ?? id,
  };
  const last = new Map([[id, { json: '', activeTabIndex: writtenActiveTab(id) }]]);
  const [write] = space ? spaceWrites(snap, [space], last) : [];

  return write?.state ?? { tabs: [], activeTabIndex: 0 };
}

/**
 * Saves the Space's tabs, archives it and closes its tabs. Returns false, leaving the Space and its
 * tabs as they were, if it can't be archived or saving fails.
 */
export async function archiveSpace(id: string): Promise<boolean> {
  if (unarchiving.delete(id)) return true;
  if (archiving.has(id) || !canArchive(useSpaces.getState(), id)) return false;
  if (!canSaveSpaces()) {
    toast.error('Could not archive the Space', {
      description: "lut won't save your Spaces this session, so archiving would lose it.",
    });
    return false;
  }
  archiving.add(id);
  try {
    return await archiveSaved(id);
  } finally {
    archiving.delete(id);
  }
}

/**
 * Saves the Space's tabs, again while tabs moved in or out during the write, so no closed tab is left unsaved.
 * Returns the state saved; null, after a toast titled `failed`, if a write fails, or if `still()` turns false.
 */
async function saveSteady(
  id: string,
  still: () => boolean,
  failed: string,
): Promise<SpaceState | null> {
  let state = stateNow(id);
  for (;;) {
    try {
      await saveState(id, state);
    } catch (error) {
      toast.error(failed, { description: String(error) });
      return null;
    }
    if (!still()) return null;
    const now = stateNow(id);
    if (JSON.stringify(now) === JSON.stringify(state)) return state;
    state = now;
  }
}

/** Saves the Space's tabs, archives it and closes them; undoes the archive if the list isn't written. */
async function archiveSaved(id: string): Promise<boolean> {
  const state = await saveSteady(
    id,
    () => canArchive(useSpaces.getState(), id),
    'Could not archive the Space',
  );
  if (!state) return false;
  const before = useSpaces.getState();
  const index = before.spaces.findIndex((s) => s.id === id);
  const nextSpaceId = before.archive(id, state);
  try {
    await flushSpacesStore();
  } catch (error) {
    undoArchive(id, index, before.activeId === id ? nextSpaceId : null);
    toast.error('Could not archive the Space', { description: String(error) });
    return false;
  }
  if (nextSpaceId) nav().removeTabsForSpace(id, nextSpaceId);
  return true;
}

/**
 * Lists the archived Space again at `index`, keeping other changes made since, and saves the list.
 * Makes it active again if it was and the Space chosen after it, `nextSpaceId`, still is.
 */
function undoArchive(id: string, index: number, nextSpaceId: string | null): void {
  const now = useSpaces.getState();
  const found = now.archived.spaces.find((s) => s.id === id);
  if (!found) return;
  const { archived: _archived, ...space } = found;
  const spaces = [...now.spaces];
  spaces.splice(Math.min(index, spaces.length), 0, space);
  const states = new Map(now.archived.states);
  states.delete(id);
  const archived = { spaces: now.archived.spaces.filter((s) => s.id !== id), states };
  useSpaces.setState({ spaces, archived });
  void saveSpacesList([...spaces, ...archived.spaces]);
  if (nextSpaceId !== null && now.activeId === nextSpaceId) useSpaces.getState().setActive(id);
}

/** Restores an archived Space's tabs at the end of the list. Returns false if it isn't archived. */
export async function unarchiveSpace(id: string): Promise<boolean> {
  const { archived } = useSpaces.getState();
  const space = archived.spaces.find((s) => s.id === id);
  if (!space || unarchiving.has(id) || archiving.has(id)) return false;
  const token = Symbol(id);
  unarchiving.set(id, token);
  const saved = archived.states.get(id);
  const restored = saved ? hydrateTabs(saved.tabs, id, nav().allocId) : [];
  await authorizeDirs(restored, [space]);
  if (unarchiving.get(id) !== token) return false;
  unarchiving.delete(id);
  if (!useSpaces.getState().unarchive(id)) return false;
  seedActiveTab(id, saved?.activeTabIndex ?? 0);
  const { tabs, activeId, replaceTabs } = nav();
  replaceTabs([...tabs, ...restored], activeId);
  try {
    await flushSpacesStore();
  } catch (error) {
    console.error('[lut] could not save the unarchived Space:', error);
  }
  return true;
}

/** The groups being archived. */
const archivingGroups = new Set<string>();

/** Returns true while the group is being archived: no Space moves in or out, and it can't be unarchived. */
export function isArchivingGroup(groupId: string): boolean {
  return archivingGroups.has(groupId);
}

const GROUP_FAILED = 'Could not archive the Space group';

/**
 * Saves a group's Spaces, archives it with them and closes their tabs and its ephemeral Space, calling `leave` first
 * when it is the active group. Returns false, changing nothing, if it can't be archived or saving fails.
 */
export async function archiveGroup(
  groupId: string,
  leave: (groupId: string) => void,
): Promise<boolean> {
  if (archivingGroups.has(groupId) || !canRemoveGroup(useSpaces.getState().groups, groupId))
    return false;
  if (!canSaveSpaces()) {
    toast.error(GROUP_FAILED, {
      description: "lut won't save your Spaces this session, so archiving would lose them.",
    });
    return false;
  }
  archivingGroups.add(groupId);
  try {
    return await archiveGroupSaved(groupId, leave);
  } finally {
    archivingGroups.delete(groupId);
  }
}

/** Saves the group's Spaces, archives it and closes their tabs; undoes the archive if the list isn't written. */
async function archiveGroupSaved(
  groupId: string,
  leave: (groupId: string) => void,
): Promise<boolean> {
  const still = () => canRemoveGroup(useSpaces.getState().groups, groupId);
  const states = new Map<string, SpaceState>();
  const unsaved = () =>
    spacesIn(useSpaces.getState().spaces, groupId).filter(
      (s) => !s.ephemeral && JSON.stringify(states.get(s.id)) !== JSON.stringify(stateNow(s.id)),
    );
  // A Space whose tabs changed while the others were written is saved again.
  for (let next = unsaved(); next.length > 0; next = unsaved()) {
    for (const space of next) {
      const state = await saveSteady(space.id, still, GROUP_FAILED);
      if (!state) return false;
      states.set(space.id, state);
    }
  }
  if (activeGroupOf(useSpaces.getState()) === groupId) leave(groupId);
  const closing = spacesIn(useSpaces.getState().spaces, groupId);
  if (!useSpaces.getState().archiveGroup(groupId, states)) return false;
  try {
    await flushSpacesStore();
  } catch (error) {
    for (const id of useSpaces.getState().unarchiveGroup(groupId))
      useSpaces.getState().unarchive(id);
    toast.error(GROUP_FAILED, { description: String(error) });
    return false;
  }
  const activeSpaceId = useSpaces.getState().activeId;
  for (const space of closing) {
    if (space.ephemeral) useSpaces.getState().remove(space.id);
    if (activeSpaceId) nav().removeTabsForSpace(space.id, activeSpaceId);
  }
  return true;
}

/**
 * Unarchives a group and restores the Spaces archived with it. Returns false if it isn't archived, or is still being
 * archived.
 */
export async function unarchiveGroup(groupId: string): Promise<boolean> {
  if (archivingGroups.has(groupId)) return false;
  if (!useSpaces.getState().groups.some((g) => g.id === groupId && g.archived)) return false;
  for (const id of useSpaces.getState().unarchiveGroup(groupId)) await unarchiveSpace(id);
  return true;
}
