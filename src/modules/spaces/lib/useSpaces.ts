import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { patchFields, type SpacesOp } from './doc';
import { activeGroupOf, canRemoveGroup, defaultGroup, liveGroups, spacesIn } from './groups';
import {
  commitSpaces,
  flushSpacesStore,
  newGroupId,
  newSpaceId,
  onSpacesDocChange,
  sendSpaces,
  type SpaceGroup,
  type SpaceMeta,
  spacesDoc,
  type SpaceState,
} from './store';
import { TOOLS_FOLLOW_DEFAULT, type ToolsFollow } from './toolsFollow';
import { type ArchivedSpaces, spacesView } from './view';

type CreateInput = {
  id?: string;
  name: string;
  root: string | null;
  /** The active group when left out. */
  groupId?: string;
};

export type { ArchivedSpaces } from './view';

// What this window shows follows the one copy of the Spaces, which the backend keeps: each change is sent as
// operations, and every window's changes come back as the document changes. The active Space, each group's last
// active one and the ephemeral Space belong to this window only.

type State = {
  /** The Spaces in the list, the rail and the palette; the archived ones are kept apart, in `archived`. */
  spaces: SpaceMeta[];
  archived: ArchivedSpaces;
  /** Every group, in its order; the archived ones carry their mark. */
  groups: SpaceGroup[];
  activeId: string | null;
  /** Each group's last active Space in this window this session, the ephemeral one too. */
  lastActive: Record<string, string>;
  hydrated: boolean;
  // Per-space active tab index loaded from disk, so persistence preserves it
  // for spaces the user never visits this session.
  initialActiveIndex: Record<string, number>;
  hydrate: (
    spaces: SpaceMeta[],
    activeId: string | null,
    initialActiveIndex?: Record<string, number>,
    archived?: ArchivedSpaces,
    groups?: SpaceGroup[],
  ) => void;
  create: (input: CreateInput) => SpaceMeta;
  /** Lists a Space made elsewhere, such as the ephemeral one, last in its group. */
  add: (space: SpaceMeta) => void;
  rename: (id: string, name: string) => void;
  setColor: (id: string, color: string | undefined) => void;
  setIcon: (id: string, icon: string | undefined) => void;
  setRoot: (id: string, root: string | null) => void;
  setToolsFollow: (id: string, toolsFollow: ToolsFollow) => void;
  /** Reorders a group's Spaces within the places they hold in the list. */
  reorder: (orderedIds: string[]) => void;
  remove: (id: string) => string | null;
  /** Archives a Space with its state. Returns the active Space after it. */
  archive: (id: string, state: SpaceState) => string | null;
  /** Moves an archived Space to the end of the list. Returns null if it isn't archived, or its group is. */
  unarchive: (id: string) => SpaceMeta | null;
  /** Makes a listed Space active; one not listed, such as a Space being archived, is ignored. */
  setActive: (id: string) => void;
  /** Turns the ephemeral Space into a saved one and writes the file. On failure it stays ephemeral and throws. */
  save: (id: string) => Promise<void>;
  /** Adds a group, last. */
  createGroup: (name: string) => SpaceGroup;
  renameGroup: (id: string, name: string) => void;
  /** Sets a group's icon; `undefined` removes it. */
  setGroupIcon: (id: string, icon: string | undefined) => void;
  /** Reorders the live groups within the places they hold among all groups. */
  reorderGroups: (orderedIds: string[]) => void;
  /** Moves a Space, archived or not, last into another live group; the active Space takes the active group along. */
  moveToGroup: (spaceId: string, groupId: string) => void;
  /**
   * Archives a group that is not the active one: its saved Spaces move to `archived` with their states, unmarked,
   * so they come back with it. Returns false if it can't be archived.
   */
  archiveGroup: (id: string, states: Map<string, SpaceState>) => boolean;
  /** Unarchives a group. Returns the Spaces that come back with it: those archived with it, not on their own. */
  unarchiveGroup: (id: string) => string[];
  /** Deletes a group that is not the active one, with its Spaces. Returns them all, whose tabs must close. */
  removeGroup: (id: string) => string[];
};

/** Returns false for the ephemeral Space, which is never saved, not even as a group's last active one. */
function isSaved(spaces: SpaceMeta[], id: string | null): boolean {
  return spaces.find((s) => s.id === id)?.ephemeral === undefined;
}

/**
 * Returns false for the ephemeral Space, which is never saved, and for the active group's last Space: lut always
 * needs an active Space. Another group's Spaces can all go.
 */
export function canArchive(
  state: { spaces: SpaceMeta[]; groups: SpaceGroup[]; activeId: string | null },
  id: string,
): boolean {
  const space = state.spaces.find((s) => s.id === id);
  if (space === undefined || space.ephemeral !== undefined) return false;
  return space.groupId !== activeGroupOf(state) || spacesIn(state.spaces, space.groupId).length > 1;
}

/** Returns the active group's listed Spaces, in their order. */
export function groupSpaces(state: {
  spaces: SpaceMeta[];
  groups: SpaceGroup[];
  activeId: string | null;
}): SpaceMeta[] {
  return spacesIn(state.spaces, activeGroupOf(state));
}

/** Returns the active group's listed Spaces, in their order. */
export function useGroupSpaces(): SpaceMeta[] {
  return useSpaces(useShallow(groupSpaces));
}

const NO_ARCHIVED: ArchivedSpaces = { spaces: [], states: new Map() };

/** Returns the Space as a document item: without the fields it leaves out. */
const item = (space: SpaceMeta | SpaceGroup) =>
  JSON.parse(JSON.stringify(space)) as SpaceMeta & Record<string, unknown>;

const insertSpace = (space: SpaceMeta, index?: number): SpacesOp => ({
  op: 'insert',
  list: 'spaces',
  item: item(space),
  ...(index !== undefined && { index }),
});

/** The operations that delete a saved Space and its tabs. */
const deleteSpace = (id: string): SpacesOp[] => [
  { op: 'remove', list: 'spaces', id },
  { op: 'removeState', id },
];

const patchGroup = (id: string, fields: Record<string, unknown>): SpacesOp => ({
  op: 'patch',
  list: 'groups',
  id,
  fields: patchFields(fields),
});

/** Returns the ids of the document's saved Spaces, archived ones too, in its order. */
function docSpaceIds(): string[] {
  const list = spacesDoc().spaces;
  return Array.isArray(list) ? list.map((s) => (s as { id?: string }).id ?? '') : [];
}

export const useSpaces = create<State>((set, get) => {
  onSpacesDocChange((doc) => {
    const view = spacesView(doc, get());
    if (view) set(view);
  });

  /** Changes one Space's settings, archived or not; the ephemeral Space's stay in this window. */
  const update = (id: string, patch: Partial<Omit<SpaceMeta, 'id' | 'createdAt'>>) => {
    const changed = { ...patch, updatedAt: Date.now() };
    const listed = get().spaces.find((s) => s.id === id);
    if (listed?.ephemeral) {
      set({ spaces: get().spaces.map((s) => (s.id === id ? { ...s, ...changed } : s)) });
      return;
    }
    sendSpaces([{ op: 'patch', list: 'spaces', id, fields: patchFields(changed) }]);
  };

  /** Returns the Space active once `id` leaves the list: the first other one of its group, else null. */
  const fallback = (id: string): string | null => {
    const prev = get();
    if (prev.activeId !== id) return prev.activeId;
    const groupId = prev.spaces.find((s) => s.id === id)?.groupId ?? activeGroupOf(prev);
    return spacesIn(prev.spaces, groupId).find((s) => s.id !== id)?.id ?? null;
  };

  /** Makes a Space active and records it as its group's last one; the file keeps them for the next start. */
  const activate = (id: string | null, spaces = get().spaces) => {
    const groupId = spaces.find((s) => s.id === id)?.groupId;
    if (id === null || groupId === undefined) {
      set({ activeId: id });
      return;
    }
    set({ activeId: id, lastActive: { ...get().lastActive, [groupId]: id } });
    const start: SpacesOp = { op: 'set', key: 'activeGroupId', value: groupId };
    sendSpaces(isSaved(spaces, id) ? [patchGroup(groupId, { activeId: id }), start] : [start]);
  };

  return {
    spaces: [],
    archived: NO_ARCHIVED,
    groups: [defaultGroup()],
    activeId: null,
    lastActive: {},
    hydrated: false,
    initialActiveIndex: {},

    hydrate: (
      spaces,
      activeId,
      initialActiveIndex = {},
      archived = NO_ARCHIVED,
      groups = [defaultGroup()],
    ) => {
      const groupId = spaces.find((s) => s.id === activeId)?.groupId;
      const lastActive = groupId && activeId ? { [groupId]: activeId } : {};
      set({ spaces, archived, groups, activeId, lastActive, initialActiveIndex, hydrated: true });
    },

    create: (input) => {
      const now = Date.now();
      const meta: SpaceMeta = {
        id: input.id ?? newSpaceId(),
        name: input.name,
        groupId: input.groupId ?? activeGroupOf(get()),
        root: input.root,
        toolsFollow: TOOLS_FOLLOW_DEFAULT,
        createdAt: now,
        updatedAt: now,
      };
      get().add(meta);
      return meta;
    },

    add: (space) => {
      if (space.ephemeral) set({ spaces: [...get().spaces, space] });
      else sendSpaces([insertSpace(space)]);
    },

    rename: (id, name) => update(id, { name }),
    setColor: (id, color) => update(id, { color }),
    setIcon: (id, icon) => update(id, { icon }),
    setRoot: (id, root) => update(id, { root }),
    setToolsFollow: (id, toolsFollow) => update(id, { toolsFollow }),

    reorder: (orderedIds) => {
      const prev = get().spaces;
      const byId = new Map(prev.map((s) => [s.id, s]));
      const ids = [...new Set(orderedIds)].filter((id) => byId.has(id));
      const groupId = byId.get(ids[0] ?? '')?.groupId;
      // Only one group's Spaces, all of them: the others keep their places.
      if (groupId === undefined || ids.length !== spacesIn(prev, groupId).length) return;
      if (ids.some((id) => byId.get(id)?.groupId !== groupId)) return;
      let k = 0;
      const next = prev.map((s) => (s.groupId === groupId ? (byId.get(ids[k++]) ?? s) : s));
      // The ephemeral Space keeps its new place here; the saved ones take theirs in the document.
      set({ spaces: next });
      const saved = ids.filter((id) => byId.get(id)?.ephemeral === undefined);
      sendSpaces([{ op: 'reorder', list: 'spaces', ids: saved }]);
    },

    remove: (id) => {
      const prev = get();
      // An archived Space only leaves the archived ones, with its saved state.
      if (prev.archived.spaces.some((s) => s.id === id)) {
        sendSpaces(deleteSpace(id));
        return prev.activeId;
      }
      const activeId = fallback(id);
      if (isSaved(prev.spaces, id)) sendSpaces(deleteSpace(id));
      else set({ spaces: prev.spaces.filter((s) => s.id !== id) });
      if (activeId !== prev.activeId) activate(activeId);
      return activeId;
    },

    archive: (id, state) => {
      const prev = get();
      const space = prev.spaces.find((s) => s.id === id);
      if (!space || !canArchive(prev, id)) return prev.activeId;
      const activeId = fallback(id);
      sendSpaces([
        { op: 'patch', list: 'spaces', id, fields: { archived: true } },
        { op: 'setState', id, state },
      ]);
      if (activeId !== prev.activeId) activate(activeId);
      return activeId;
    },

    unarchive: (id) => {
      const prev = get();
      const found = prev.archived.spaces.find((s) => s.id === id);
      // A Space of an archived group comes back with its group only.
      if (!found || prev.groups.some((g) => g.id === found.groupId && g.archived)) return null;
      const { archived: _archived, ...space } = found;
      // Only the mark and the place change: another window's edit to the Space stays.
      sendSpaces([
        { op: 'patch', list: 'spaces', id, fields: { archived: null } },
        { op: 'moveLast', list: 'spaces', id },
      ]);
      return space;
    },

    setActive: (id) => {
      if (get().activeId === id || !get().spaces.some((s) => s.id === id)) return;
      activate(id);
    },

    save: async (id) => {
      const prev = get().spaces;
      const at = prev.findIndex((s) => s.id === id);
      const mark = prev[at]?.ephemeral;
      if (!mark) return;
      const { ephemeral: _ephemeral, ...unmarked } = prev[at];
      const saved = { ...unmarked, updatedAt: Date.now() };
      // It takes its place among the saved Spaces: before the next one in the list.
      const next = prev.slice(at + 1).find((s) => s.ephemeral === undefined);
      const index = next ? docSpaceIds().indexOf(next.id) : -1;
      const ops = [insertSpace(saved, index >= 0 ? index : undefined)];
      if (get().lastActive[saved.groupId] === id)
        ops.push(patchGroup(saved.groupId, { activeId: id }));
      set({ spaces: prev.map((s) => (s.id === id ? saved : s)) });
      let listed = false;
      try {
        await commitSpaces(ops);
        listed = true;
        await flushSpacesStore();
      } catch (error) {
        // Not written to the file: it leaves the saved Spaces, and stays ephemeral here, with any edit made meanwhile.
        const latest = get().spaces.find((s) => s.id === id) ?? saved;
        if (listed) sendSpaces(deleteSpace(id));
        const now = get().spaces;
        if (!now.some((s) => s.id === id)) {
          const spaces = [...now];
          spaces.splice(Math.min(at, spaces.length), 0, { ...latest, ephemeral: mark });
          set({ spaces });
        }
        throw error;
      }
    },

    createGroup: (name) => {
      const group: SpaceGroup = { id: newGroupId(), name };
      sendSpaces([{ op: 'insert', list: 'groups', item: item(group) }]);
      return group;
    },

    renameGroup: (id, name) => sendSpaces([patchGroup(id, { name })]),

    setGroupIcon: (id, icon) => sendSpaces([patchGroup(id, { icon })]),

    reorderGroups: (orderedIds) => {
      const live = liveGroups(get().groups);
      const known = new Set(live.map((g) => g.id));
      const ids = [...new Set(orderedIds)].filter((id) => known.has(id));
      if (ids.length !== live.length) return;
      // The live groups take the places they hold among all groups.
      sendSpaces([{ op: 'reorder', list: 'groups', ids }]);
    },

    moveToGroup: (spaceId, groupId) => {
      const prev = get();
      if (!liveGroups(prev.groups).some((g) => g.id === groupId)) return;
      const move = (s: SpaceMeta) => ({ ...s, groupId, updatedAt: Date.now() });
      const listed = prev.spaces.find((s) => s.id === spaceId);
      if (listed) {
        if (listed.groupId === groupId) return;
        if (listed.ephemeral) {
          set({ spaces: [...prev.spaces.filter((s) => s.id !== spaceId), move(listed)] });
        } else {
          const { groupId: to, updatedAt } = move(listed);
          sendSpaces([
            { op: 'patch', list: 'spaces', id: spaceId, fields: { groupId: to, updatedAt } },
            { op: 'moveLast', list: 'spaces', id: spaceId },
          ]);
        }
        if (prev.activeId === spaceId) activate(spaceId);
        return;
      }
      // An archived Space taken out of its archived group stays archived, on its own.
      if (!prev.archived.spaces.some((s) => s.id === spaceId)) return;
      const fields = { groupId, updatedAt: Date.now(), archived: true };
      sendSpaces([{ op: 'patch', list: 'spaces', id: spaceId, fields }]);
    },

    archiveGroup: (id, states) => {
      const prev = get();
      if (!canRemoveGroup(prev.groups, id) || activeGroupOf(prev) === id) return false;
      // The ephemeral Space is never saved: it stays listed until its tabs close.
      const moving = prev.spaces.filter((s) => s.groupId === id && s.ephemeral === undefined);
      const ops: SpacesOp[] = [patchGroup(id, { archived: true })];
      for (const s of moving) {
        const state = states.get(s.id);
        if (state) ops.push({ op: 'setState', id: s.id, state });
      }
      sendSpaces(ops);
      return true;
    },

    unarchiveGroup: (id) => {
      const prev = get();
      if (!prev.groups.some((g) => g.id === id && g.archived)) return [];
      const back = prev.archived.spaces.filter((s) => s.groupId === id && !s.archived);
      sendSpaces([patchGroup(id, { archived: undefined })]);
      return back.map((s) => s.id);
    },

    removeGroup: (id) => {
      const prev = get();
      const group = prev.groups.find((g) => g.id === id);
      if (!group || activeGroupOf(prev) === id) return [];
      // An archived group can always go: the live ones stay.
      if (!group.archived && !canRemoveGroup(prev.groups, id)) return [];
      const listed = prev.spaces.filter((s) => s.groupId === id);
      const gone = [...listed, ...prev.archived.spaces.filter((s) => s.groupId === id)];
      const ops: SpacesOp[] = [{ op: 'remove', list: 'groups', id }];
      for (const s of gone) if (s.ephemeral === undefined) ops.push(...deleteSpace(s.id));
      set({ spaces: prev.spaces.filter((s) => !(s.ephemeral && s.groupId === id)) });
      sendSpaces(ops);
      // A Space still being archived has left the list but not yet closed its tabs.
      return gone.map((s) => s.id);
    },
  };
});
