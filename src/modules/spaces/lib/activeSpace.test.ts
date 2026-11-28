import { describe, expect, it } from 'vitest';
import { findActiveSpace, freshTabCwd } from './activeSpace';
import type { SpaceMeta } from './store';

function space(over: Partial<SpaceMeta>): SpaceMeta {
  return {
    id: 's1',
    name: 'Space',
    root: null,
    toolsFollow: 'pane',
    createdAt: 0,
    updatedAt: 0,
    ...over,
  };
}

describe('findActiveSpace', () => {
  it('returns the space matching activeId', () => {
    const spaces = [space({ id: 'a' }), space({ id: 'b' })];
    expect(findActiveSpace(spaces, 'b')?.id).toBe('b');
  });

  it('falls back to the first space when activeId is null or unknown', () => {
    const spaces = [space({ id: 'a' }), space({ id: 'b' })];
    expect(findActiveSpace(spaces, null)?.id).toBe('a');
    expect(findActiveSpace(spaces, 'missing')?.id).toBe('a');
  });

  it('returns null when there are no spaces', () => {
    expect(findActiveSpace([], 'a')).toBeNull();
  });
});

describe('freshTabCwd', () => {
  it('falls back to the launch cwd, then home', () => {
    expect(freshTabCwd('C:/work', 'C:/Users/me')).toBe('C:/work');
    expect(freshTabCwd(null, 'C:/Users/me')).toBe('C:/Users/me');
    expect(freshTabCwd(null, null)).toBeNull();
  });
});
