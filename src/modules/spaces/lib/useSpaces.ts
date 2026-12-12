import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { activeGroupOf, canRemoveGroup, defaultGroup, liveGroups, spacesIn } from './groups';
import {
  deleteSpaceData,
  flushSpacesStore,
  newGroupId,
  newSpaceId,
  saveActiveGroupId,
  saveGroups,
  saveSpacesList,
  type SpaceGroup,
  type SpaceMeta,
  type SpaceState,
} from './store';
import { TOOLS_FOLLOW_DEFAULT, type ToolsFollow } from './toolsFollow';

type CreateInput = {
  id?: string;
  name: string;
  root: string | null;
  /** The active group when left out. */
  groupId?: string;
};

/** The archived Spaces, apart from the list, with the state each was saved with. */
export type ArchivedSpaces = { spaces: SpaceMeta[]; states: Map<string, SpaceState> };

type State = {
  /** The Spaces in the list, the rail and the palette; the archived ones are kept apart, in `archived`. */
  spaces: SpaceMeta[];
  archived: ArchivedSpaces;
  /** Every group, in its order; the archived ones carry their mark. */
  groups: SpaceGroup[];
  activeId: string | null;
  /** Each group's last active Space this session, the ephemeral one too. */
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
  /** Moves a Space to `archived` with its state and saves the list. Returns the active Space after it. */
  archive: (id: string, state: SpaceState) => string | null;
  /**
   * Moves an archived Space to the end of the list and saves it. Returns null if it isn't archived, or its group is.
   */
  unarchive: (id: string) => SpaceMeta | null;
  /** Makes a listed Space active; one not listed, such as a Space being archived, is ignored. */
  setActive: (id: string) => void;
  /** Turns the ephemeral Space into a saved one and writes the file. On failure it stays ephemeral and throws. */
  save: (id: string) => Promise<void>;
  /** Adds a group, last, and saves the groups. */
  createGroup: (name: string) => SpaceGroup;
  renameGroup: (id: string, name: string) => void;
  /** Sets a group's icon and saves the groups; `undefined` removes it. */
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
  /** Unarchives a group. Returns its Spaces still to restore: those archived with it, not on their own. */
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

export const useSpaces = create<State>((set, get) => {
  /** Saves the list: the archived Spaces are written after the others, with their mark. */
  const saveList = (spaces: SpaceMeta[], archived = get().archived.spaces) =>
    saveSpacesList([...spaces, ...archived]);

  /** Changes one Space's settings, archived or not, and saves the list. */
  const update = (id: string, patch: Partial<Omit<SpaceMeta, 'id' | 'createdAt'>>) => {
    const edit = (s: SpaceMeta) => (s.id === id ? { ...s, ...patch, updatedAt: Date.now() } : s);
    const spaces = get().spaces.map(edit);
    const archived = { ...get().archived, spaces: get().archived.spaces.map(edit) };
    set({ spaces, archived });
    void saveList(spaces, archived.spaces);
  };

  /** Returns the Space active once `id` leaves the list: the first other one of its group, else null. */
  const fallback = (spaces: SpaceMeta[], id: string): string | null => {
    const prev = get();
    if (prev.activeId !== id) return prev.activeId;
    const groupId = prev.spaces.find((s) => s.id === id)?.groupId ?? activeGroupOf(prev);
    return spacesIn(spaces, groupId)[0]?.id ?? null;
  };

  const setGroups = (groups: SpaceGroup[]) => {
    set({ groups });
    void saveGroups(groups);
  };

  /** Makes a Space active, records it as its group's last one and saves the active group. */
  const activate = (id: string | null, spaces = get().spaces) => {
    const groupId = spaces.find((s) => s.id === id)?.groupId;
    if (id === null || groupId === undefined) {
      set({ activeId: id });
      return;
    }
    const lastActive = { ...get().lastActive, [groupId]: id };
    if (!isSaved(spaces, id)) {
      set({ activeId: id, lastActive });
      void saveActiveGroupId(groupId);
      return;
    }
    const groups = get().groups.map((g) => (g.id === groupId ? { ...g, activeId: id } : g));
    set({ activeId: id, lastActive, groups });
    void saveGroups(groups);
    void saveActiveGroupId(groupId);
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
      const spaces = [...get().spaces, space];
      set({ spaces });
      void saveList(spaces);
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
      set({ spaces: next });
      void saveList(next);
    },

    remove: (id) => {
      const prev = get();
      // An archived Space only leaves the archived ones, with its saved state.
      if (prev.archived.spaces.some((s) => s.id === id)) {
        const states = new Map(prev.archived.states);
        states.delete(id);
        const archived = { spaces: prev.archived.spaces.filter((s) => s.id !== id), states };
        set({ archived });
        void saveList(prev.spaces, archived.spaces);
        void deleteSpaceData(id);
        return prev.activeId;
      }
      const spaces = prev.spaces.filter((s) => s.id !== id);
      const activeId = fallback(spaces, id);
      set({ spaces });
      void saveList(spaces);
      if (isSaved(prev.spaces, id)) void deleteSpaceData(id);
      if (activeId !== prev.activeId) activate(activeId, spaces);
      return activeId;
    },

    archive: (id, state) => {
      const prev = get();
      const space = prev.spaces.find((s) => s.id === id);
      if (!space || !canArchive(prev, id)) return prev.activeId;
      const spaces = prev.spaces.filter((s) => s.id !== id);
      const archived = {
        spaces: [...prev.archived.spaces, { ...space, archived: true as const }],
        states: new Map(prev.archived.states).set(id, state),
      };
      const activeId = fallback(spaces, id);
      set({ spaces, archived });
      void saveList(spaces, archived.spaces);
      if (activeId !== prev.activeId) activate(activeId, spaces);
      return activeId;
    },

    unarchive: (id) => {
      const prev = get();
      const found = prev.archived.spaces.find((s) => s.id === id);
      // A Space of an archived group comes back with its group only.
      if (!found || prev.groups.some((g) => g.id === found.groupId && g.archived)) return null;
      const { archived: _archived, ...space } = found;
      const states = new Map(prev.archived.states);
      states.delete(id);
      const spaces = [...prev.spaces, space];
      const archived = { spaces: prev.archived.spaces.filter((s) => s.id !== id), states };
      set({ spaces, archived });
      void saveList(spaces, archived.spaces);
      return space;
    },

    setActive: (id) => {
      if (get().activeId === id || !get().spaces.some((s) => s.id === id)) return;
      activate(id);
    },

    save: async (id) => {
      const mark = get().spaces.find((s) => s.id === id)?.ephemeral;
      if (!mark) return;
      const spaces = get().spaces.map((s) => {
        if (s.id !== id) return s;
        const { ephemeral: _ephemeral, ...saved } = s;
        return { ...saved, updatedAt: Date.now() };
      });
      set({ spaces });
      try {
        await saveList(spaces);
        // Read now: the Space may have moved, or another been chosen in its group, while the list was written.
        const now = get();
        const groupId = now.spaces.find((s) => s.id === id)?.groupId;
        if (groupId !== undefined && now.lastActive[groupId] === id) {
          const groups = now.groups.map((g) => (g.id === groupId ? { ...g, activeId: id } : g));
          set({ groups });
          await saveGroups(groups);
        }
        await flushSpacesStore();
      } catch (error) {
        set({ spaces: get().spaces.map((s) => (s.id === id ? { ...s, ephemeral: mark } : s)) });
        throw error;
      }
    },

    createGroup: (name) => {
      const group: SpaceGroup = { id: newGroupId(), name };
      setGroups([...get().groups, group]);
      return group;
    },

    renameGroup: (id, name) =>
      setGroups(get().groups.map((g) => (g.id === id ? { ...g, name } : g))),

    setGroupIcon: (id, icon) =>
      setGroups(get().groups.map((g) => (g.id === id ? { ...g, icon } : g))),

    reorderGroups: (orderedIds) => {
      const prev = get().groups;
      const live = liveGroups(prev);
      const byId = new Map(live.map((g) => [g.id, g]));
      const ids = [...new Set(orderedIds)].filter((id) => byId.has(id));
      if (ids.length !== live.length) return;
      let k = 0;
      setGroups(prev.map((g) => (g.archived ? g : (byId.get(ids[k++]) ?? g))));
    },

    moveToGroup: (spaceId, groupId) => {
      const prev = get();
      if (!liveGroups(prev.groups).some((g) => g.id === groupId)) return;
      const move = (s: SpaceMeta) =>
        s.id === spaceId ? { ...s, groupId, updatedAt: Date.now() } : s;
      const listed = prev.spaces.find((s) => s.id === spaceId);
      if (listed) {
        if (listed.groupId === groupId) return;
        const spaces = [...prev.spaces.filter((s) => s.id !== spaceId), move(listed)];
        set({ spaces });
        void saveList(spaces);
        if (prev.activeId === spaceId) activate(spaceId, spaces);
        return;
      }
      // An archived Space taken out of its archived group stays archived, on its own.
      const archived = {
        ...prev.archived,
        spaces: prev.archived.spaces.map((s) =>
          s.id === spaceId ? { ...move(s), archived: true as const } : s,
        ),
      };
      set({ archived });
      void saveList(prev.spaces, archived.spaces);
    },

    archiveGroup: (id, states) => {
      const prev = get();
      if (!canRemoveGroup(prev.groups, id) || activeGroupOf(prev) === id) return false;
      // The ephemeral Space is never saved: it stays listed until its tabs close.
      const moving = prev.spaces.filter((s) => s.groupId === id && s.ephemeral === undefined);
      const spaces = prev.spaces.filter((s) => !moving.includes(s));
      const kept = new Map(prev.archived.states);
      for (const s of moving) {
        const state = states.get(s.id);
        if (state) kept.set(s.id, state);
      }
      const archived = { spaces: [...prev.archived.spaces, ...moving], states: kept };
      set({ spaces, archived });
      void saveList(spaces, archived.spaces);
      setGroups(prev.groups.map((g) => (g.id === id ? { ...g, archived: true as const } : g)));
      return true;
    },

    unarchiveGroup: (id) => {
      const prev = get();
      if (!prev.groups.some((g) => g.id === id && g.archived)) return [];
      setGroups(
        prev.groups.map((g) => {
          if (g.id !== id) return g;
          const { archived: _archived, ...live } = g;
          return live;
        }),
      );
      return prev.archived.spaces.filter((s) => s.groupId === id && !s.archived).map((s) => s.id);
    },

    removeGroup: (id) => {
      const prev = get();
      const group = prev.groups.find((g) => g.id === id);
      if (!group || activeGroupOf(prev) === id) return [];
      // An archived group can always go: the live ones stay.
      if (!group.archived && !canRemoveGroup(prev.groups, id)) return [];
      const listed = prev.spaces.filter((s) => s.groupId === id);
      const gone = [...listed, ...prev.archived.spaces.filter((s) => s.groupId === id)];
      const states = new Map(prev.archived.states);
      for (const s of gone) states.delete(s.id);
      const spaces = prev.spaces.filter((s) => s.groupId !== id);
      const archived = { spaces: prev.archived.spaces.filter((s) => s.groupId !== id), states };
      set({ spaces, archived });
      void saveList(spaces, archived.spaces);
      setGroups(prev.groups.filter((g) => g.id !== id));
      for (const s of gone) if (s.ephemeral === undefined) void deleteSpaceData(s.id);
      // A Space still being archived has left the list but not yet closed its tabs.
      return gone.map((s) => s.id);
    },
  };
});
