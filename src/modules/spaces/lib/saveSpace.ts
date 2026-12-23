import { useNavigationStore } from '@/modules/navigation';
import { toast } from 'sonner';
import { canSaveSpaces, commitSpaces } from './store';
import { spaceWrites } from './useSpacePersistence';
import { useSpaces } from './useSpaces';

/** Per ephemeral Space, its save in progress. */
const saving = new Map<string, Promise<boolean>>();

/**
 * Saves the ephemeral Space and its tabs to disk right away. Returns false, with a toast, if a
 * write fails; concurrent calls for one Space share one save.
 */
export function saveEphemeralSpace(id: string): Promise<boolean> {
  let pending = saving.get(id);
  if (!pending) {
    pending = save(id).finally(() => saving.delete(id));
    saving.set(id, pending);
  }
  return pending;
}

/** Done once every Save running now is, at once when none is: what lut closes with is then written. */
export async function waitForSpaceSave(): Promise<void> {
  await Promise.all(saving.values());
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
    const writes = spaceWrites(snap, list, new Map());
    await commitSpaces(
      writes.map(({ spaceId, state }) => ({ op: 'setState', id: spaceId, state })),
    );
    await useSpaces.getState().save(id);
  } catch (error) {
    toast.error('Could not save the Space', { description: String(error) });
    return false;
  }
  return true;
}
