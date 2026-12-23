import type { SpacesDoc } from './doc';
import { parseSpacesStore } from './parse';
import type { SpaceGroup, SpaceMeta, SpaceState } from './store';

/** The archived Spaces, apart from the list, with the state each was saved with. */
export type ArchivedSpaces = { spaces: SpaceMeta[]; states: Map<string, SpaceState> };

/** What a window shows of the Spaces document. */
export type SpacesView = {
  /** The listed Spaces: the saved ones in the document's order, and this window's ephemeral Space. */
  spaces: SpaceMeta[];
  /** The archived Spaces, and those of archived groups, with their saved states. */
  archived: ArchivedSpaces;
  groups: SpaceGroup[];
};

/** Splits the archived Spaces, and those of archived groups, with their saved states, from the listed ones. */
export function splitArchived(
  all: SpaceMeta[],
  states: Map<string, SpaceState>,
  groups: SpaceGroup[],
): { saved: SpaceMeta[]; archived: ArchivedSpaces } {
  const archivedGroups = new Set(groups.filter((g) => g.archived).map((g) => g.id));
  const archived: ArchivedSpaces = { spaces: [], states: new Map() };
  const saved: SpaceMeta[] = [];
  for (const space of all) {
    if (!space.archived && !archivedGroups.has(space.groupId)) {
      saved.push(space);
      continue;
    }
    archived.spaces.push(space);
    const state = states.get(space.id);
    if (state) archived.states.set(space.id, state);
  }
  return { saved, archived };
}

/**
 * Returns the saved Spaces with the ephemeral ones of `previous` among them, each at the place it held in its group;
 * one new to the group goes last in it.
 */
export function withEphemeral(saved: SpaceMeta[], previous: SpaceMeta[]): SpaceMeta[] {
  const spaces = [...saved];
  for (const space of previous) {
    if (space.ephemeral === undefined) continue;
    const place = previous.filter((s) => s.groupId === space.groupId).indexOf(space);
    const group = spaces.filter((s) => s.groupId === space.groupId);
    const next = group[place];
    const last = group[group.length - 1];
    let at = spaces.length;
    if (next) at = spaces.indexOf(next);
    else if (last) at = spaces.indexOf(last) + 1;
    spaces.splice(at, 0, space);
  }
  return spaces;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Returns what a window shows of the document, keeping its ephemeral Spaces from `previous`, and the previous lists
 * where nothing in them changed. Null when the document can't be read, which the window logs.
 */
export function spacesView(doc: SpacesDoc, previous: SpacesView): SpacesView | null {
  let parsed;
  try {
    parsed = parseSpacesStore(Object.entries(doc));
  } catch (error) {
    console.error('[lut] could not read the Spaces:', error);
    return null;
  }
  const { saved, archived } = splitArchived(parsed.spaces, parsed.states, parsed.groups);
  const spaces = withEphemeral(saved, previous.spaces);
  const sameArchived =
    same(archived.spaces, previous.archived.spaces) &&
    same([...archived.states], [...previous.archived.states]);
  return {
    spaces: same(spaces, previous.spaces) ? previous.spaces : spaces,
    archived: sameArchived ? previous.archived : archived,
    groups: same(parsed.groups, previous.groups) ? previous.groups : parsed.groups,
  };
}
