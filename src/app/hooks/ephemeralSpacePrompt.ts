import {
  renamedEphemeralSpaces,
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
 * Asks to save each renamed ephemeral Space, one per group, before lut closes. Returns false if lut should stay
 * open; concurrent calls share one question.
 */
export function confirmEphemeralSpace(): Promise<boolean> {
  asking ??= ask().finally(() => {
    asking = null;
  });
  return asking;
}

async function ask(): Promise<boolean> {
  await waitForSpaceSave();
  for (const space of renamedEphemeralSpaces(useSpaces.getState().spaces)) {
    if (!(await askAbout(space))) return false;
  }
  return true;
}

/** Asks to save one renamed ephemeral Space. Returns false if lut should stay open. */
async function askAbout(space: { id: string; name: string }): Promise<boolean> {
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
