import { useNavigationStore } from '@/modules/navigation';
import { toast } from 'sonner';
import { canSaveSpaces, flushSpacesStore, saveActiveId, saveSpacesList, saveState } from './store';
import { spaceWrites } from './useSpacePersistence';
import { useSpaces } from './useSpaces';

/**
 * Saves the ephemeral Space as a common Space (E16-16), with its name, colour, root, Tools follow and tabs. Everything
 * is written now, not at the next debounced save, so quitting or restarting right after keeps it; the mark goes only
 * once it is written, so a failed save can be tried again. Its tabs go first: until the list names the Space, they are
 * data nothing reads. False, with an error shown, when it could not be saved.
 */
export async function saveEphemeralSpace(id: string): Promise<boolean> {
  const { spaces, activeId: activeSpaceId } = useSpaces.getState();
  const space = spaces.find((s) => s.id === id);
  if (!space?.ephemeral) return true;
  if (!canSaveSpaces()) {
    toast.error('Could not save the Space', {
      description: "lut won't save your Spaces this session, so this one stays ephemeral.",
    });
    return false;
  }
  const { ephemeral: _ephemeral, ...saved } = space;
  const list = spaces.map((s) => (s.id === id ? saved : s));
  const { tabs, activeId } = useNavigationStore.getState();
  const snap = {
    tabs: tabs.filter((t) => t.spaceId === id),
    activeId,
    activeSpaceId: activeSpaceId ?? id,
  };
  try {
    for (const write of spaceWrites(snap, list, new Map()))
      await saveState(write.spaceId, write.state);
    await saveSpacesList(list);
    if (activeSpaceId === id) await saveActiveId(id);
    await flushSpacesStore();
    // A change to the list while saving wrote it without the Space, still marked then: the list is written again.
    await useSpaces.getState().save(id);
    await flushSpacesStore();
  } catch (error) {
    toast.error('Could not save the Space', { description: String(error) });
    return false;
  }
  return true;
}
