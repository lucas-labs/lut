import { useNavigationStore } from '@/modules/navigation';
import { toast } from 'sonner';
import { hydrateTabs } from './serialize';
import { canSaveSpaces, flushSpacesStore, saveState, type SpaceState } from './store';
import { spaceWrites } from './useSpacePersistence';
import { canArchive, useSpaces } from './useSpaces';
import { authorizeDirs } from './useSpacesBoot';

const nav = () => useNavigationStore.getState();

/** Per Space, the unarchive in progress; archiving the Space cancels it. */
const unarchiving = new Map<string, symbol>();

/** Serializes the Space's open tabs. */
function stateNow(id: string): SpaceState {
  const space = useSpaces.getState().spaces.find((s) => s.id === id);
  const { tabs, activeId } = nav();
  const snap = {
    tabs: tabs.filter((t) => t.spaceId === id),
    activeId,
    activeSpaceId: useSpaces.getState().activeId ?? id,
  };
  const [write] = space ? spaceWrites(snap, [space], new Map()) : [];

  return write?.state ?? { tabs: [], activeTabIndex: 0 };
}

/** Saves the Space's tabs, archives it and closes its tabs. Returns false if it can't be archived. */
export async function archiveSpace(id: string): Promise<boolean> {
  if (unarchiving.delete(id)) return true;
  if (!canArchive(useSpaces.getState().spaces, id)) return false;
  if (!canSaveSpaces()) {
    toast.error('Could not archive the Space', {
      description: "lut won't save your Spaces this session, so archiving would lose it.",
    });
    return false;
  }
  const state = stateNow(id);
  const nextSpaceId = useSpaces.getState().archive(id, state);
  if (nextSpaceId) nav().removeTabsForSpace(id, nextSpaceId);
  try {
    await saveState(id, state);
    await flushSpacesStore();
  } catch (error) {
    toast.error('Could not save the archived Space', { description: String(error) });
  }
  return true;
}

/** Restores an archived Space's tabs at the end of the list. Returns false if it isn't archived. */
export async function unarchiveSpace(id: string): Promise<boolean> {
  const { archived } = useSpaces.getState();
  const space = archived.spaces.find((s) => s.id === id);
  if (!space || unarchiving.has(id)) return false;
  const token = Symbol(id);
  unarchiving.set(id, token);
  const saved = archived.states.get(id);
  const restored = saved ? hydrateTabs(saved.tabs, id, nav().allocId) : [];
  await authorizeDirs(restored, [space]);
  if (unarchiving.get(id) !== token) return false;
  unarchiving.delete(id);
  if (!useSpaces.getState().unarchive(id)) return false;
  const { tabs, activeId, replaceTabs } = nav();
  replaceTabs([...tabs, ...restored], activeId);
  try {
    await flushSpacesStore();
  } catch (error) {
    console.error('[lut] could not save the unarchived Space:', error);
  }
  return true;
}
