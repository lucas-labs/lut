import type { EphemeralSpacePrefs } from '@/modules/settings/store';
import { newSpaceId, type SpaceMeta } from './store';

export function isEphemeralSpace(space: SpaceMeta | undefined): boolean {
  return space?.ephemeral !== undefined;
}

/** Returns the ephemeral Spaces renamed since they started, at most one per group. */
export function renamedEphemeralSpaces(spaces: SpaceMeta[]): SpaceMeta[] {
  return spaces.filter((s) => s.ephemeral !== undefined && s.name !== s.ephemeral.name);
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
  groupId: string,
  now = Date.now(),
): SpaceMeta {
  return {
    id: newSpaceId(),
    name: prefs.name,
    groupId,
    ephemeral: { name: prefs.name },
    root,
    toolsFollow: prefs.toolsFollow,
    ...(prefs.color !== null && { color: prefs.color }),
    ...(prefs.icon !== null && { icon: prefs.icon }),
    createdAt: now,
    updatedAt: now,
  };
}
