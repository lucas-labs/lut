import type { EphemeralSpacePrefs } from '@/modules/settings/store';
import type { SpaceMeta } from './store';

/**
 * The ephemeral Space (E16-15, decision 31): a Space like any other that is never saved. Each start creates it again
 * from its settings; nothing about it, not even that it exists, goes to `lut-spaces.json`.
 */
export const EPHEMERAL_SPACE_ID = 'ephemeral';

export function isEphemeralSpace(id: string | null | undefined): boolean {
  return id === EPHEMERAL_SPACE_ID;
}

/**
 * Its root: the folder lut was opened with, else its Root setting. Null lets the default profile's starting directory
 * apply to its tabs.
 */
export function ephemeralRoot(launchArgDir: string | null, root: string): string | null {
  return launchArgDir ?? (root.trim() || null);
}

export function ephemeralSpaceMeta(
  prefs: EphemeralSpacePrefs,
  root: string | null,
  now = Date.now(),
): SpaceMeta {
  return {
    id: EPHEMERAL_SPACE_ID,
    name: prefs.name,
    root,
    toolsFollow: prefs.toolsFollow,
    ...(prefs.color !== null && { color: prefs.color }),
    createdAt: now,
    updatedAt: now,
  };
}
