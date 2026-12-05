import { create } from 'zustand';
import {
  deleteSpaceData,
  flushSpacesStore,
  newSpaceId,
  saveActiveId,
  saveSpacesList,
  type SpaceMeta,
  type SpaceState,
} from './store';
import { TOOLS_FOLLOW_DEFAULT, type ToolsFollow } from './toolsFollow';

type CreateInput = {
  id?: string;
  name: string;
  root: string | null;
};

/** The archived Spaces, apart from the list, with the state each was saved with. */
export type ArchivedSpaces = { spaces: SpaceMeta[]; states: Map<string, SpaceState> };

type State = {
  spaces: SpaceMeta[];
  archived: ArchivedSpaces;
  activeId: string | null;
  hydrated: boolean;
  // Per-space active tab index loaded from disk, so persistence preserves it
  // for spaces the user never visits this session.
  initialActiveIndex: Record<string, number>;
  hydrate: (
    spaces: SpaceMeta[],
    activeId: string | null,
    initialActiveIndex?: Record<string, number>,
    archived?: ArchivedSpaces,
  ) => void;
  create: (input: CreateInput) => SpaceMeta;
  rename: (id: string, name: string) => void;
  setColor: (id: string, color: string | undefined) => void;
  setRoot: (id: string, root: string | null) => void;
  setToolsFollow: (id: string, toolsFollow: ToolsFollow) => void;
  reorder: (orderedIds: string[]) => void;
  remove: (id: string) => string | null;
  /** Moves a Space to `archived` with its state and saves the list. Returns the active Space after it. */
  archive: (id: string, state: SpaceState) => string | null;
  /** Moves an archived Space to the end of the list and saves it. Returns null if it isn't archived. */
  unarchive: (id: string) => SpaceMeta | null;
  setActive: (id: string) => void;
  /**
   * Saves the ephemeral Space (E16-16): it becomes a common Space, saved from then on, written to the file now. When a
   * write fails it is marked again, so it can be saved again and quitting still asks, and the error is thrown.
   */
  save: (id: string) => Promise<void>;
};

/** The ephemeral Space is not saved as active: the last saved Space that was stays. */
function saveActive(spaces: SpaceMeta[], id: string | null): void {
  if (spaces.find((s) => s.id === id)?.ephemeral === undefined) void saveActiveId(id);
}

/** False for the ephemeral Space, which is never saved, and for the last Space in the list. */
export function canArchive(spaces: SpaceMeta[], id: string): boolean {
  const space = spaces.find((s) => s.id === id);
  return space !== undefined && space.ephemeral === undefined && spaces.length > 1;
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

  return {
    spaces: [],
    archived: NO_ARCHIVED,
    activeId: null,
    hydrated: false,
    initialActiveIndex: {},

    hydrate: (spaces, activeId, initialActiveIndex = {}, archived = NO_ARCHIVED) => {
      set({ spaces, archived, activeId, initialActiveIndex, hydrated: true });
    },

    create: (input) => {
      const now = Date.now();
      const meta: SpaceMeta = {
        id: input.id ?? newSpaceId(),
        name: input.name,
        root: input.root,
        toolsFollow: TOOLS_FOLLOW_DEFAULT,
        createdAt: now,
        updatedAt: now,
      };
      const spaces = [...get().spaces, meta];
      set({ spaces });
      void saveList(spaces);
      return meta;
    },

    rename: (id, name) => update(id, { name }),
    setColor: (id, color) => update(id, { color }),
    setRoot: (id, root) => update(id, { root }),
    setToolsFollow: (id, toolsFollow) => update(id, { toolsFollow }),

    reorder: (orderedIds) => {
      const byId = new Map(get().spaces.map((s) => [s.id, s]));
      const next: SpaceMeta[] = [];
      for (const id of orderedIds) {
        const s = byId.get(id);
        if (s) next.push(s);
      }
      for (const s of get().spaces) {
        if (!next.includes(s)) next.push(s);
      }
      if (next.length !== get().spaces.length) return;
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
      let activeId = prev.activeId;
      if (activeId === id) activeId = spaces[0]?.id ?? null;
      set({ spaces, activeId });
      void saveList(spaces);
      if (prev.spaces.find((s) => s.id === id)?.ephemeral === undefined) void deleteSpaceData(id);
      if (activeId !== prev.activeId) saveActive(spaces, activeId);
      return activeId;
    },

    archive: (id, state) => {
      const prev = get();
      const space = prev.spaces.find((s) => s.id === id);
      if (!space || !canArchive(prev.spaces, id)) return prev.activeId;
      const spaces = prev.spaces.filter((s) => s.id !== id);
      const archived = {
        spaces: [...prev.archived.spaces, { ...space, archived: true as const }],
        states: new Map(prev.archived.states).set(id, state),
      };
      const activeId = prev.activeId === id ? (spaces[0]?.id ?? null) : prev.activeId;
      set({ spaces, archived, activeId });
      void saveList(spaces, archived.spaces);
      if (activeId !== prev.activeId) saveActive(spaces, activeId);
      return activeId;
    },

    unarchive: (id) => {
      const prev = get();
      const found = prev.archived.spaces.find((s) => s.id === id);
      if (!found) return null;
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
      if (get().activeId === id) return;
      set({ activeId: id });
      saveActive(get().spaces, id);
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
        // Read now: another Space chosen while the list was written is saved as active by setActive.
        if (get().activeId === id) await saveActiveId(id);
        await flushSpacesStore();
      } catch (error) {
        set({ spaces: get().spaces.map((s) => (s.id === id ? { ...s, ephemeral: mark } : s)) });
        throw error;
      }
    },
  };
});
