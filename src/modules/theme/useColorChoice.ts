import { useState } from 'react';
import { colorCss, currentHex, isHexColor } from './themeColors';

/**
 * A colour row's state, the same in a menu and in Settings: which swatch is checked (`'none'`, `'custom'` or a theme
 * colour's name), the custom hex, whether the custom picker is open, and where that picker starts.
 */
export function useColorChoice(color: string | null) {
  const [picking, setPicking] = useState(false);
  const custom = color !== null && isHexColor(color) ? color.toLowerCase() : null;
  const value = color === null ? 'none' : custom ? 'custom' : color;
  const startHex = () =>
    custom ?? currentHex(colorCss(color ?? '') ?? 'var(--primary)') ?? '#808080';
  return { value, custom, picking, setPicking, startHex };
}
