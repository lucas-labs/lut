import { colorCss } from '@/modules/theme';
import type { SpaceMeta } from './store';

/** What a Space's colour paints, as a tab's (E18-02); null for a Space with no colour (E18-09). */
export function spaceTint(space: Pick<SpaceMeta, 'color'>): string | null {
  return space.color ? colorCss(space.color) : null;
}

/** A Space's mark (the dot of a dragged Space): its colour, else a neutral one, never the theme accent. */
export function accentFor(space: Pick<SpaceMeta, 'color'>): string {
  return spaceTint(space) ?? 'var(--muted-foreground)';
}
