import { describe, expect, it } from 'vitest';
import { accentFor, spaceTint } from './spaceColor';

describe('a Space colour, as a tab colour', () => {
  it('paints a theme colour by its variable, and a custom hex as it is', () => {
    expect(spaceTint({ color: 'cyan' })).toBe('var(--terminal-ansi-cyan)');
    expect(spaceTint({ color: '#FF8800' })).toBe('#ff8800');
  });

  it('paints nothing for no colour, or one that is not a colour', () => {
    expect(spaceTint({})).toBeNull();
    expect(spaceTint({ color: 'teal' })).toBeNull();
  });

  it('marks a Space without a colour with a neutral dot, never the theme accent', () => {
    expect(accentFor({ color: 'red' })).toBe('var(--terminal-ansi-red)');
    expect(accentFor({})).toBe('var(--muted-foreground)');
  });
});
