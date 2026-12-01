import { useNavigationStore } from '@/modules/navigation';
import { toast } from 'sonner';
import { canSaveSpaces, saveState } from './store';
import { spaceWrites } from './useSpacePersistence';
import { useSpaces } from './useSpaces';

let saving: Promise<boolean> | null = null;

/**
 * Saves the ephemeral Space as a common Space (E16-16), with its name, colour, root, Tools follow and tabs. Everything
 * is written now, not at the next debounced save, so quitting or restarting right after keeps it. Its tabs go first:
 * until the list names the Space, they are data nothing reads. When a write fails the Space stays ephemeral, so it can
 * be saved again: false, with an error shown. A Save asked for while one is running gets its result.
 */
export function saveEphemeralSpace(id: string): Promise<boolean> {
  saving ??= save(id).finally(() => {
    saving = null;
  });
  return saving;
}

/** Done once the Save running now is, at once when none is: what lut closes with is then written. */
export async function waitForSpaceSave(): Promise<void> {
  await saving;
}

async function save(id: string): Promise<boolean> {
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
    await useSpaces.getState().save(id);
  } catch (error) {
    toast.error('Could not save the Space', { description: String(error) });
    return false;
  }
  return true;
}
