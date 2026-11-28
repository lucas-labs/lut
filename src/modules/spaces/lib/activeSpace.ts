import type { SpaceMeta } from './store';

export function findActiveSpace(spaces: SpaceMeta[], activeId: string | null): SpaceMeta | null {
  if (activeId) {
    const found = spaces.find((s) => s.id === activeId);
    if (found) return found;
  }
  return spaces[0] ?? null;
}

/** Where the first tab of a Space restored without tabs opens. */
export function freshTabCwd(launchCwd: string | null, home: string | null): string | null {
  return launchCwd ?? home;
}
