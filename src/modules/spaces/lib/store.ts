import { ShapeError } from '@/lib/shape';
import { invoke } from '@tauri-apps/api/core';
import { LazyStore } from '@tauri-apps/plugin-store';
import { defaultGroup } from './groups';
import {
  ACTIVE_GROUP_KEY,
  type BrokenTab,
  GROUPS_KEY,
  parseSpacesStore,
  SPACES_KEY,
  stateKey,
} from './parse';
import type { SerializedTab } from './serialize';
import type { ToolsFollow } from './toolsFollow';

export type SpaceMeta = {
  id: string;
  name: string;
  /** The Space group it belongs to. */
  groupId: string;
  /** The Space's root: new tabs open there, and its tools look there when they follow the Space. */
  root: string | null;
  toolsFollow: ToolsFollow;
  /** Its colour, as a tab's: a theme colour's name or a `#rrggbb` hex. Undefined is none. */
  color?: string;
  /** What stands for it: a built-in icon id, `emoji:<emoji>` or `image:<name>`. Undefined is its initial. */
  icon?: string;
  createdAt: number;
  updatedAt: number;
  /** Set on the ephemeral Space, which is never saved; holds the name it started with. Save drops it. */
  ephemeral?: { name: string };
  /** Set on an archived Space: hidden, its sessions closed, its saved state kept until it is unarchived. */
  archived?: true;
};

/** A Space group: it holds Spaces as a Space holds tabs; one group is active at a time. */
export type SpaceGroup = {
  id: string;
  name: string;
  /** A built-in icon id, `emoji:<emoji>` or `image:<name>`; the compact sidebar shows it in place of lut's logo. */
  icon?: string;
  /** Set on an archived group: hidden with its Spaces, their sessions closed, their saved states kept. */
  archived?: true;
  /** The group's last active saved Space; activating the group makes it active again. */
  activeId?: string;
};

export type SpaceState = {
  tabs: SerializedTab[];
  activeTabIndex: number;
};

const STORE_PATH = 'lut-spaces.json';

const store = new LazyStore(STORE_PATH, { defaults: {}, autoSave: 500 });

export type LoadedSpaces = {
  spaces: SpaceMeta[];
  groups: SpaceGroup[];
  activeGroupId: string | null;
  states: Map<string, SpaceState>;
};

/** A store file lut could not use, so it started with the defaults. */
export type RecoveredFile = {
  /** Where the file was moved; empty when it was left in place, and lut does not save Spaces. */
  backupPath: string;
  reason: string;
};

export type SpacesLoad = {
  data: LoadedSpaces;
  recovered: RecoveredFile | null;
  brokenTabs: BrokenTab[];
  /** The copy of the file kept before saving over the broken tabs; its path is empty when lut saves nothing. */
  brokenTabsCopy: RecoveredFile | null;
};

/** Set when saving would write over data lut could not use: a file left in place, or broken tabs without a copy. */
let writesBlocked = false;

/**
 * Loads and validates the saved Spaces. Moves an unusable file aside and returns the defaults;
 * blocks saving this session if it can't. Copies a file with broken tabs aside before they're
 * dropped.
 */
export async function loadAll(): Promise<SpacesLoad> {
  // Native checks the file before the store plugin opens it: the plugin ignores a file it cannot parse.
  const opened = await invoke<RecoveredFile | null>('spaces_store_open');
  if (opened && !opened.backupPath) writesBlocked = true;
  try {
    const { brokenTabs, ...data } = parseSpacesStore(await store.entries());
    return {
      data,
      recovered: opened,
      brokenTabs,
      brokenTabsCopy: await copyBrokenTabs(brokenTabs),
    };
  } catch (error) {
    if (!(error instanceof ShapeError)) throw error;
    const recovered = await invoke<RecoveredFile>('spaces_store_move_aside', {
      reason: error.message,
    });
    if (recovered.backupPath) {
      await store.clear();
      await store.save();
    } else {
      writesBlocked = true;
    }
    return {
      data: { spaces: [], groups: [defaultGroup()], activeGroupId: null, states: new Map() },
      recovered,
      brokenTabs: [],
      brokenTabsCopy: null,
    };
  }
}

/** Keeps a copy of the file before a save drops its broken tabs; without one, nothing is saved. */
async function copyBrokenTabs(brokenTabs: BrokenTab[]): Promise<RecoveredFile | null> {
  if (brokenTabs.length === 0) return null;
  const copy = await invoke<RecoveredFile>('spaces_store_copy_aside', {
    reason: `${brokenTabs.length} saved ${brokenTabs.length === 1 ? 'tab' : 'tabs'} could not be restored`,
  });
  if (!copy.backupPath) writesBlocked = true;
  return copy;
}

export async function saveSpacesList(spaces: SpaceMeta[]): Promise<void> {
  if (!writesBlocked)
    await store.set(
      SPACES_KEY,
      spaces.filter((s) => s.ephemeral === undefined),
    );
}

export async function saveGroups(groups: SpaceGroup[]): Promise<void> {
  if (!writesBlocked) await store.set(GROUPS_KEY, groups);
}

export async function saveActiveGroupId(id: string): Promise<void> {
  if (!writesBlocked) await store.set(ACTIVE_GROUP_KEY, id);
}

export async function saveState(id: string, state: SpaceState): Promise<void> {
  if (!writesBlocked) await store.set(stateKey(id), state);
}

export async function deleteSpaceData(id: string): Promise<void> {
  if (!writesBlocked) await store.delete(stateKey(id));
}

/** False when lut saves nothing this session: the saved file is broken and could not be set aside. */
export function canSaveSpaces(): boolean {
  return !writesBlocked;
}

/** Writes the file now rather than at the next autosave, so quitting right after keeps what was just saved. */
export async function flushSpacesStore(): Promise<void> {
  if (!writesBlocked) await store.save();
}

const newId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function newSpaceId(): string {
  return newId('sp');
}

export function newGroupId(): string {
  return newId('gr');
}
