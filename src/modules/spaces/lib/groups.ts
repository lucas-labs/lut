import type { SpaceGroup, SpaceMeta } from './store';

/** The group every Space belongs to until others are made. */
export const DEFAULT_GROUP_ID = 'default';

/** Returns the "Default" group, which holds every Space on a first start or with no group saved. */
export function defaultGroup(): SpaceGroup {
  return { id: DEFAULT_GROUP_ID, name: 'Default' };
}

/** Returns the groups that are not archived, in their order. */
export function liveGroups(groups: SpaceGroup[]): SpaceGroup[] {
  return groups.filter((g) => !g.archived);
}

/** Returns the active Space's group; before one is active, the first live group. */
export function activeGroupOf(state: {
  spaces: SpaceMeta[];
  groups: SpaceGroup[];
  activeId: string | null;
}): string {
  const active = state.spaces.find((s) => s.id === state.activeId);
  return active?.groupId ?? liveGroups(state.groups)[0]?.id ?? DEFAULT_GROUP_ID;
}

/** Returns the listed Spaces of a group, in their order. */
export function spacesIn(spaces: SpaceMeta[], groupId: string): SpaceMeta[] {
  return spaces.filter((s) => s.groupId === groupId);
}
