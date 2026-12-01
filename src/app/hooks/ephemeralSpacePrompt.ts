import {
  renamedEphemeralSpace,
  saveEphemeralSpace,
  useSpaces,
  waitForSpaceSave,
} from '@/modules/spaces';
import { create } from 'zustand';

export type EphemeralSpaceAnswer = 'save' | 'discard' | 'cancel';

/** The renamed ephemeral Space lut is asking about before it closes, or null. */
export const useEphemeralSpacePrompt = create<{ pending: { id: string; name: string } | null }>(
  () => ({
    pending: null,
  }),
);

let answer: ((choice: EphemeralSpaceAnswer) => void) | null = null;
let asking: Promise<boolean> | null = null;

/** The dialog's answer; Escape and closing it answer `cancel`. */
export function answerEphemeralSpace(choice: EphemeralSpaceAnswer): void {
  answer?.(choice);
}

/**
 * Before lut closes or restarts (E16-16): a renamed ephemeral Space would be lost, so lut asks to save it first. True
 * when lut may go on: nothing to ask, saved, or not wanted; false to stay open. A request made while the question is
 * open gets the same answer. A Save still running is waited for: it has dropped the mark, and may fail and put it back.
 */
export function confirmEphemeralSpace(): Promise<boolean> {
  asking ??= ask().finally(() => {
    asking = null;
  });
  return asking;
}

async function ask(): Promise<boolean> {
  await waitForSpaceSave();
  const space = renamedEphemeralSpace(useSpaces.getState().spaces);
  if (!space) return true;
  const choice = await new Promise<EphemeralSpaceAnswer>((resolve) => {
    answer = resolve;
    useEphemeralSpacePrompt.setState({ pending: { id: space.id, name: space.name } });
  });
  answer = null;
  useEphemeralSpacePrompt.setState({ pending: null });
  if (choice === 'cancel') return false;
  if (choice === 'discard') return true;
  // A failed save says why and keeps lut open, the Space still ephemeral.
  return saveEphemeralSpace(space.id);
}
