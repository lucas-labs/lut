import { EMOJI_ICON_PREFIX, IMAGE_ICON_PREFIX } from './catalog';
import { singleEmoji } from './emoji';

/** `<32 hex digits>.<extension>`: the names native gives the copies. */
const IMAGE_NAME = /^[0-9a-f]{32}\.(png|jpg|jpeg|gif|webp|svg|ico)$/;

/** The shape of a built-in icon id, so one added later is still kept. */
const BUILT_IN_ID = /^[a-z0-9-]+$/;

export type ChosenIconValue =
  | { kind: 'emoji'; emoji: string }
  | { kind: 'image'; name: string }
  | { kind: 'builtIn'; id: string };

/** Reads a stored icon: an emoji, an image copy or a built-in id; `null` for anything else. */
export function readIconValue(value: string | undefined): ChosenIconValue | null {
  if (!value) return null;
  if (value.startsWith(EMOJI_ICON_PREFIX)) {
    const emoji = singleEmoji(value.slice(EMOJI_ICON_PREFIX.length));
    return emoji ? { kind: 'emoji', emoji } : null;
  }
  if (value.startsWith(IMAGE_ICON_PREFIX)) {
    const name = value.slice(IMAGE_ICON_PREFIX.length);
    return IMAGE_NAME.test(name) ? { kind: 'image', name } : null;
  }
  return BUILT_IN_ID.test(value) ? { kind: 'builtIn', id: value } : null;
}

/** Whether `value` can be stored as an icon; the stores drop any other value. */
export function isIconValue(value: unknown): value is string {
  return typeof value === 'string' && readIconValue(value) !== null;
}
