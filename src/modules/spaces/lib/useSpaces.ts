import { create } from 'zustand';
import {
  deleteSpaceData,
  flushSpacesStore,
  newSpaceId,
  saveActiveId,
  saveSpacesList,
  type SpaceMeta,
} from './store';
import { TOOLS_FOLLOW_DEFAULT, type ToolsFollow } from './toolsFollow';

type CreateInput = {
  id?: string;
  name: string;
  root: string | null;
};

type State = {
  spaces: SpaceMeta[];
  activeId: string | null;
  hydrated: boolean;
  // Per-space active tab index loaded from disk, so persistence preserves it
  // for spaces the user never visits this session.
  initialActiveIndex: Record<string, number>;
  hydrate: (
    spaces: SpaceMeta[],
    activeId: string | null,
    initialActiveIndex?: Record<string, number>,
  ) => void;
  create: (input: CreateInput) => SpaceMeta;
  rename: (id: string, name: string) => void;
  setColor: (id: string, color: string | undefined) => void;
  setRoot: (id: string, root: string | null) => void;
  setToolsFollow: (id: string, toolsFollow: ToolsFollow) => void;
  reorder: (orderedIds: string[]) => void;
  remove: (id: string) => string | null;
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

export const useSpaces = create<State>((set, get) => {
  /** Changes one Space's settings and saves the list. */
  const update = (id: string, patch: Partial<Omit<SpaceMeta, 'id' | 'createdAt'>>) => {
    const spaces = get().spaces.map((s) =>
      s.id === id ? { ...s, ...patch, updatedAt: Date.now() } : s,
    );
    set({ spaces });
    void saveSpacesList(spaces);
  };

  return {
    spaces: [],
    activeId: null,
    hydrated: false,
    initialActiveIndex: {},

    hydrate: (spaces, activeId, initialActiveIndex = {}) => {
      set({ spaces, activeId, initialActiveIndex, hydrated: true });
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
      void saveSpacesList(spaces);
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
      void saveSpacesList(next);
    },

    remove: (id) => {
      const prev = get();
      const spaces = prev.spaces.filter((s) => s.id !== id);
      let activeId = prev.activeId;
      if (activeId === id) activeId = spaces[0]?.id ?? null;
      set({ spaces, activeId });
      void saveSpacesList(spaces);
      if (prev.spaces.find((s) => s.id === id)?.ephemeral === undefined) void deleteSpaceData(id);
      if (activeId !== prev.activeId) saveActive(spaces, activeId);
      return activeId;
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
        await saveSpacesList(spaces);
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
