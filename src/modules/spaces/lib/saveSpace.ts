import { useNavigationStore } from '@/modules/navigation';
import { flushSpacesStore, saveState } from './store';
import { spaceWrites } from './useSpacePersistence';
import { useSpaces } from './useSpaces';

/**
 * Saves the ephemeral Space as a common Space (E16-16), with its name, colour, root, Tools follow and tabs. Its tabs
 * are written now, not at the next debounced save, so quitting or restarting right after keeps them.
 */
export async function saveEphemeralSpace(id: string): Promise<void> {
  const space = useSpaces.getState().spaces.find((s) => s.id === id);
  if (!space?.ephemeral) return;
  useSpaces.getState().save(id);
  const { tabs, activeId } = useNavigationStore.getState();
  const snap = {
    tabs: tabs.filter((t) => t.spaceId === id),
    activeId,
    activeSpaceId: useSpaces.getState().activeId ?? id,
  };
  const [saved] = spaceWrites(snap, useSpaces.getState().spaces, new Map());
  if (saved) await saveState(saved.spaceId, saved.state);
  await flushSpacesStore();
}
