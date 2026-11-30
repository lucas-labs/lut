import { renamedEphemeralSpace, saveEphemeralSpace, useSpaces } from '@/modules/spaces';
import { toast } from 'sonner';
import { create } from 'zustand';

export type EphemeralSpaceAnswer = 'save' | 'discard' | 'cancel';

/** The renamed ephemeral Space lut is asking about before it closes, or null. */
export const useEphemeralSpacePrompt = create<{ pending: { id: string; name: string } | null }>(
  () => ({
    pending: null,
  }),
);

let answer: ((choice: EphemeralSpaceAnswer) => void) | null = null;

/** The dialog's answer; Escape and closing it answer `cancel`. */
export function answerEphemeralSpace(choice: EphemeralSpaceAnswer): void {
  answer?.(choice);
}

/**
 * Before lut closes or restarts (E16-16): a renamed ephemeral Space would be lost, so lut asks to save it first. True
 * when lut may go on: nothing to ask, saved, or not wanted; false to stay open.
 */
export async function confirmEphemeralSpace(): Promise<boolean> {
  const space = renamedEphemeralSpace(useSpaces.getState().spaces);
  if (!space) return true;
  const choice = await new Promise<EphemeralSpaceAnswer>((resolve) => {
    answer?.('cancel');
    answer = resolve;
    useEphemeralSpacePrompt.setState({ pending: { id: space.id, name: space.name } });
  });
  answer = null;
  useEphemeralSpacePrompt.setState({ pending: null });
  if (choice === 'cancel') return false;
  if (choice === 'discard') return true;
  try {
    await saveEphemeralSpace(space.id);
    return true;
  } catch (error) {
    toast.error('Could not save the Space', { description: String(error) });
    return false;
  }
}
