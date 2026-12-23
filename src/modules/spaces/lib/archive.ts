import { hasUnsavedChanges, useNavigationStore } from '@/modules/navigation';
import { toast } from 'sonner';
import { activeGroupOf, canRemoveGroup, spacesIn } from './groups';
import { hydrateTabs } from './serialize';
import {
  canSaveSpaces,
  commitSpaces,
  flushSpacesStore,
  sendSpaces,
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

/** The groups being archived. */
const archivingGroups = new Set<string>();

/** How an archive ended: done, refused for an editor's changes or a running program not accepted, or failed. */
export type ArchiveOutcome = 'archived' | 'unconfirmed' | 'failed';

/** Answers whether closing these tabs ends only running programs the user accepted ending. */
export type ProgramsCheck = (tabIds: number[]) => Promise<boolean>;

/** Accepts every running program, for a caller that asked about them before. */
const ANY_PROGRAMS: ProgramsCheck = async () => true;

/** Returns true when a tab of these Spaces has unsaved changes the user didn't accept closing. */
function unsavedTabs(spaceIds: Set<string>, acknowledged: readonly number[]): boolean {
  return nav().tabs.some(
    (t) => spaceIds.has(t.spaceId) && !acknowledged.includes(t.id) && hasUnsavedChanges(t),
  );
}

/** Returns the ids of the tabs of these Spaces. */
function tabsOf(spaceIds: Set<string>): number[] {
  return nav()
    .tabs.filter((t) => spaceIds.has(t.spaceId))
    .map((t) => t.id);
}

/** Returns the group of a Space, listed or archived. */
function groupOf(id: string): string | undefined {
  const { spaces, archived } = useSpaces.getState();
  return [...spaces, ...archived.spaces].find((s) => s.id === id)?.groupId;
}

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
 * Saves the Space's tabs, archives it and closes its tabs. Changes nothing if it can't be archived, saving fails, an
 * editor has changes outside `acknowledged`, or `programsAccepted` refuses a running program.
 */
export async function archiveSpace(
  id: string,
  acknowledged: readonly number[] = [],
  programsAccepted: ProgramsCheck = ANY_PROGRAMS,
): Promise<ArchiveOutcome> {
  if (unarchiving.delete(id)) return 'archived';
  const groupId = groupOf(id);
  if (archiving.has(id) || (groupId !== undefined && archivingGroups.has(groupId))) return 'failed';
  if (!canArchive(useSpaces.getState(), id)) return 'failed';
  if (!canSaveSpaces()) {
    toast.error('Could not archive the Space', {
      description: "lut won't save your Spaces this session, so archiving would lose it.",
    });
    return 'failed';
  }
  archiving.add(id);
  try {
    return await archiveSaved(id, acknowledged, programsAccepted);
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
      await commitSpaces([{ op: 'setState', id, state }]);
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

/**
 * Saves the Space's tabs, archives it and closes them; undoes the archive if the list isn't written, or an editor
 * changed or a program started meanwhile.
 */
async function archiveSaved(
  id: string,
  acknowledged: readonly number[],
  programsAccepted: ProgramsCheck,
): Promise<ArchiveOutcome> {
  const state = await saveSteady(
    id,
    () => canArchive(useSpaces.getState(), id),
    'Could not archive the Space',
  );
  if (!state) return 'failed';
  const closing = new Set([id]);
  if (unsavedTabs(closing, acknowledged)) return 'unconfirmed';
  const before = useSpaces.getState();
  const nextSpaceId = before.archive(id, state);
  const undo = () => undoArchive(id, before.activeId === id ? nextSpaceId : null);
  try {
    await flushSpacesStore();
  } catch (error) {
    undo();
    toast.error('Could not archive the Space', { description: String(error) });
    return 'failed';
  }
  // An editor changed or a program started during the write would close unconfirmed.
  if (!(await programsAccepted(tabsOf(closing))) || unsavedTabs(closing, acknowledged)) {
    undo();
    return 'unconfirmed';
  }
  if (nextSpaceId) nav().removeTabsForSpace(id, nextSpaceId);
  return 'archived';
}

/**
 * Lists the archived Space again in its place, keeping other changes made since. Makes it active again if it was and
 * the Space chosen after it, `nextSpaceId`, still is.
 */
function undoArchive(id: string, nextSpaceId: string | null): void {
  const now = useSpaces.getState();
  if (!now.archived.spaces.some((s) => s.id === id)) return;
  sendSpaces([{ op: 'patch', list: 'spaces', id, fields: { archived: null } }]);
  if (nextSpaceId !== null && now.activeId === nextSpaceId) useSpaces.getState().setActive(id);
}

/** Restores an archived Space's tabs at the end of the list. Returns false if it isn't archived. */
export async function unarchiveSpace(id: string): Promise<boolean> {
  const { archived } = useSpaces.getState();
  const space = archived.spaces.find((s) => s.id === id);
  if (!space || unarchiving.has(id) || archiving.has(id) || archivingGroups.has(space.groupId)) {
    return false;
  }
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

/**
 * Returns true while the group is being archived: none of its Spaces moves, is archived, unarchived or deleted, and
 * the group can't be unarchived or deleted.
 */
export function isArchivingGroup(groupId: string): boolean {
  return archivingGroups.has(groupId);
}

const GROUP_FAILED = 'Could not archive the Space group';

/**
 * Saves a group's Spaces, archives it with them and closes their tabs and its ephemeral Space, calling `leave` first
 * when active. Changes nothing on the same refusals as `archiveSpace`.
 */
export async function archiveGroup(
  groupId: string,
  leave: (groupId: string) => void,
  acknowledged: readonly number[] = [],
  programsAccepted: ProgramsCheck = ANY_PROGRAMS,
): Promise<ArchiveOutcome> {
  if (archivingGroups.has(groupId) || !canRemoveGroup(useSpaces.getState().groups, groupId)) {
    return 'failed';
  }
  if (!canSaveSpaces()) {
    toast.error(GROUP_FAILED, {
      description: "lut won't save your Spaces this session, so archiving would lose them.",
    });
    return 'failed';
  }
  archivingGroups.add(groupId);
  try {
    return await archiveGroupSaved(groupId, leave, acknowledged, programsAccepted);
  } finally {
    archivingGroups.delete(groupId);
  }
}

/** Lists the group again with the Spaces archived with it. */
function undoGroupArchive(groupId: string): void {
  useSpaces.getState().unarchiveGroup(groupId);
}

/**
 * Saves the group's Spaces, archives it and closes their tabs; undoes the archive if the list isn't written, or an
 * editor changed or a program started meanwhile.
 */
async function archiveGroupSaved(
  groupId: string,
  leave: (groupId: string) => void,
  acknowledged: readonly number[],
  programsAccepted: ProgramsCheck,
): Promise<ArchiveOutcome> {
  const members = () => spacesIn(useSpaces.getState().spaces, groupId);
  // A Space no longer listed in the group is never saved: its state would be empty.
  const still = (id: string) =>
    canRemoveGroup(useSpaces.getState().groups, groupId) && members().some((s) => s.id === id);
  const states = new Map<string, SpaceState>();
  const unsaved = () =>
    members().filter(
      (s) => !s.ephemeral && JSON.stringify(states.get(s.id)) !== JSON.stringify(stateNow(s.id)),
    );
  // A Space whose tabs changed while the others were written is saved again.
  for (let next = unsaved(); next.length > 0; next = unsaved()) {
    for (const space of next) {
      const state = await saveSteady(space.id, () => still(space.id), GROUP_FAILED);
      if (!state) return 'failed';
      states.set(space.id, state);
    }
  }
  const closing = members();
  const closingIds = new Set(closing.map((s) => s.id));
  if (unsavedTabs(closingIds, acknowledged)) return 'unconfirmed';
  const before = useSpaces.getState().activeId;
  if (activeGroupOf(useSpaces.getState()) === groupId) leave(groupId);
  const chosen = useSpaces.getState().activeId;
  // Back on the Space left for the archive, unless the user went elsewhere meanwhile.
  const goBack = () => {
    if (before !== null && chosen !== before && useSpaces.getState().activeId === chosen) {
      useSpaces.getState().setActive(before);
    }
  };
  if (!useSpaces.getState().archiveGroup(groupId, states)) {
    goBack();
    return 'failed';
  }
  const undo = () => {
    undoGroupArchive(groupId);
    goBack();
  };
  try {
    await flushSpacesStore();
  } catch (error) {
    undo();
    toast.error(GROUP_FAILED, { description: String(error) });
    return 'failed';
  }
  // An editor changed or a program started during the write would close unconfirmed.
  if (!(await programsAccepted(tabsOf(closingIds))) || unsavedTabs(closingIds, acknowledged)) {
    undo();
    return 'unconfirmed';
  }
  const activeSpaceId = useSpaces.getState().activeId;
  for (const space of closing) {
    if (space.ephemeral) useSpaces.getState().remove(space.id);
    if (activeSpaceId) nav().removeTabsForSpace(space.id, activeSpaceId);
  }
  return 'archived';
}

/**
 * Unarchives a group and restores the tabs of the Spaces archived with it. Returns false if it isn't archived, or is
 * still being archived.
 */
export async function unarchiveGroup(groupId: string): Promise<boolean> {
  const isArchived = () => useSpaces.getState().groups.some((g) => g.id === groupId && g.archived);
  if (archivingGroups.has(groupId) || !isArchived()) return false;
  const { archived } = useSpaces.getState();
  const back = archived.spaces.filter((s) => s.groupId === groupId && !s.archived);
  const restored = back.flatMap((space) => {
    const saved = archived.states.get(space.id);
    return saved ? hydrateTabs(saved.tabs, space.id, nav().allocId) : [];
  });
  await authorizeDirs(restored, back);
  if (archivingGroups.has(groupId) || !isArchived()) return false;
  // A Space deleted or archived on its own meanwhile stays out, with its tabs.
  const comeBack = new Set(useSpaces.getState().unarchiveGroup(groupId));
  for (const space of back) {
    if (comeBack.has(space.id))
      seedActiveTab(space.id, archived.states.get(space.id)?.activeTabIndex ?? 0);
  }
  const { tabs, activeId, replaceTabs } = nav();
  replaceTabs([...tabs, ...restored.filter((t) => comeBack.has(t.spaceId))], activeId);
  try {
    await flushSpacesStore();
  } catch (error) {
    console.error('[lut] could not save the unarchived Space group:', error);
  }
  return true;
}
