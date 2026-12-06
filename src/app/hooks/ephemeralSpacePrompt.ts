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
 * Asks to save a renamed ephemeral Space before lut closes. Returns false if lut should stay open;
 * concurrent calls share one question.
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
