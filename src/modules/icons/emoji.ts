/** One emoji as Unicode recommends it: a ZWJ family, a flag and a keycap count as one. */
const RGI_EMOJI = new RegExp(String.raw`^\p{RGI_Emoji}$`, 'v');

/** Variation selector 16, which asks for the emoji look of a character that also has a text one. */
const EMOJI_LOOK = '️';

/**
 * Reads `text` as one emoji and returns it, or `null` when it holds anything else. An emoji pasted without its
 * variation selector (`🛠` for `🛠️`) gets it back.
 */
export function singleEmoji(text: string): string | null {
  const trimmed = text.trim();
  if (RGI_EMOJI.test(trimmed)) return trimmed;
  const withLook = `${trimmed}${EMOJI_LOOK}`;
  return trimmed && RGI_EMOJI.test(withLook) ? withLook : null;
}
