/** Reads `text` as one emoji and returns it as it is to be stored, or `null` when it is not one. */
type EmojiReader = (text: string) => string | null;

/** Variation selector 16, which asks for the emoji look of a character that also has a text one. */
const EMOJI_LOOK = '\uFE0F';

/**
 * Returns a reader that takes one emoji as Unicode recommends it (a ZWJ family, a flag and a keycap count as one), or
 * `null` on an engine without the `v` flag (WebKit before Safari 17), which cannot build its pattern.
 */
function recommendedEmojiReader(): EmojiReader | null {
  let pattern: RegExp;
  try {
    pattern = new RegExp(String.raw`^\p{RGI_Emoji}$`, 'v');
  } catch {
    return null;
  }
  return (text) => {
    if (pattern.test(text)) return text;
    // An emoji pasted without its variation selector (`🛠` for `🛠️`) gets it back.
    const withLook = `${text}${EMOJI_LOOK}`;
    return text && pattern.test(withLook) ? withLook : null;
  };
}

type Segmenter = { segment: (text: string) => Iterable<unknown> };
const { Segmenter } = Intl as unknown as {
  Segmenter: new (locale?: string, options?: object) => Segmenter;
};

/** A pictograph, a flag letter or a keycap mark: what sets an emoji apart from text. */
const EMOJI_PART = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u;

/** Takes one character as the user sees it (one grapheme) that holds an emoji part. */
export const looseEmojiReader: EmojiReader = (text) => {
  const graphemes = [...new Segmenter(undefined, { granularity: 'grapheme' }).segment(text)];
  return graphemes.length === 1 && EMOJI_PART.test(text) ? text : null;
};

const readEmoji = recommendedEmojiReader() ?? looseEmojiReader;

/** Reads `text`, trimmed, as one emoji and returns it, or `null` when it holds anything else. */
export function singleEmoji(text: string): string | null {
  return readEmoji(text.trim());
}
