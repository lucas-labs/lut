import type { CSSProperties } from 'react';
import { colorCss } from './themeColors';

/** How the coloured item is laid out: the tint differs between a strip, a column and the compact sidebar. */
export type TintOrientation = 'horizontal' | 'vertical' | 'compact';

/**
 * A coloured tab's or Space's tint (the `data-tint` rules of globals.css), from its kept colour (a theme colour's name
 * or a hex); nothing for no colour, or one that is not a colour.
 */
export function colorTint(color: string | null | undefined, orientation: TintOrientation) {
  const css = color ? colorCss(color) : null;
  if (css === null) return {};
  return {
    'data-tint': '',
    'data-orientation': orientation,
    style: { '--tint': css } as CSSProperties,
  };
}
