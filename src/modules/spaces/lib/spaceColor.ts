import { colorCss } from '@/modules/theme';
import type { SpaceMeta } from './store';

/** Returns the CSS colour of a Space, or null when it has none. */
export function spaceTint(space: Pick<SpaceMeta, 'color'>): string | null {
  return space.color ? colorCss(space.color) : null;
}

/** Returns the Space's colour, or a neutral one (never the theme accent) when it has none. */
export function accentFor(space: Pick<SpaceMeta, 'color'>): string {
  return spaceTint(space) ?? 'var(--muted-foreground)';
}
