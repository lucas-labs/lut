import { ShapeError } from '@/lib/shape';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { applyOps, type SpacesDoc, type SpacesOp } from './doc';
import { defaultGroup } from './groups';
import { type BrokenTab, parseSpacesStore } from './parse';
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

/** A Space group: it holds Spaces as a Space holds tabs; each window has one active group. */
export type SpaceGroup = {
  id: string;
  name: string;
  /** A built-in icon id, `emoji:<emoji>` or `image:<name>`; the compact sidebar shows it in place of lut's logo. */
  icon?: string;
  /** Set on an archived group: hidden with its Spaces, their sessions closed, their saved states kept. */
  archived?: true;
  /** The group's last active saved Space in any window; a window activating the group starts there. */
  activeId?: string;
};

export type SpaceState = {
  tabs: SerializedTab[];
  activeTabIndex: number;
};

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
  /** The document's revision `data` was read at; boot's writes are refused once it moved on. */
  revision: number;
  /** What was wrong with the file; null when nothing was, or another window already reported it. */
  recovered: RecoveredFile | null;
  /** The saved tabs that could not be restored, when this window is the one to report them. */
  brokenTabs: BrokenTab[];
  /** The copy of the file kept before saving over the broken tabs; its path is empty when lut saves nothing. */
  brokenTabsCopy: RecoveredFile | null;
};

type Loaded = {
  doc: Record<string, unknown>;
  revision: number;
  blocked: boolean;
  notice: RecoveredFile | null;
};

type Aside = { recovered: RecoveredFile | null; revision: number; blocked: boolean };

/** A batch the backend applied, sent to every window. */
type Changed = { revision: number; origin: string; batch: string; ops: SpacesOp[] };

const CHANGED_EVENT = 'lut://spaces-changed';

/** What `commitSpaces` rejects with when the document moved on since its base revision. */
const STALE = 'stale';

// The backend keeps the one copy of the Spaces. This window keeps the document as the backend last
// confirmed it, and its own batches not yet confirmed; what it shows is the first with the second applied.
let confirmed: SpacesDoc = {};
let revision = 0;
let loaded = false;
let pending: { batch: string; ops: SpacesOp[] }[] = [];
let shown: SpacesDoc = {};
/** Changes heard before the document was loaded. */
let early: Changed[] = [];
let listening: Promise<unknown> | null = null;
/** Set when saving would write over data lut could not use; the same in every window. */
let writesBlocked = false;
const listeners = new Set<(doc: SpacesDoc) => void>();
const session = Math.random().toString(36).slice(2, 8);
let batches = 0;
/** The batches sent and not yet answered; a flush waits for them. */
const sending = new Set<Promise<unknown>>();

/** Shows the confirmed document with this window's pending batches applied. */
function refresh(): void {
  let next = confirmed;
  for (const { ops } of pending) {
    try {
      next = applyOps(next, ops);
    } catch {
      // The backend refuses it too: it is dropped when its answer comes.
    }
  }
  shown = next;
  for (const listener of listeners) listener(shown);
}

/** Applies a batch the backend applied, in the order it applied them. */
function receive(changed: Changed): void {
  if (!loaded) {
    early.push(changed);
    return;
  }
  if (changed.revision <= revision) return;
  try {
    confirmed = applyOps(confirmed, changed.ops);
  } catch (error) {
    console.error('[lut] could not apply a Spaces change:', error);
  }
  revision = changed.revision;
  pending = pending.filter((b) => b.batch !== changed.batch);
  refresh();
}

/** Takes the document as the backend sent it at `at`, with the changes heard meanwhile. */
function adopt(doc: Record<string, unknown>, at: number): void {
  confirmed = doc;
  revision = at;
  loaded = true;
  pending = [];
  const queued = early;
  early = [];
  for (const changed of queued) receive(changed);
  refresh();
}

/** Returns the revision of the document as the backend last confirmed it to this window. */
export function spacesRevision(): number {
  return revision;
}

/** Returns the Spaces document as this window shows it. */
export function spacesDoc(): SpacesDoc {
  return shown;
}

/** Calls `listener` with the document on each change. Returns the function that stops it. */
export function onSpacesDocChange(listener: (doc: SpacesDoc) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Loads and validates the saved Spaces. Has the file moved aside when it does not have their shape, and returns the
 * defaults; copied aside before broken tabs are dropped. Either failing blocks saving in every window.
 */
export function loadAll(): Promise<SpacesLoad> {
  return load(true);
}

/** Loads the Spaces; with `mayReload`, once more when another window already moved the file aside. */
async function load(mayReload: boolean): Promise<SpacesLoad> {
  listening ??= listen<Changed>(CHANGED_EVENT, (event) => receive(event.payload));
  await listening;
  // Changes heard until the document arrives wait, and those it doesn't hold yet are applied after it.
  loaded = false;
  const opened = await invoke<Loaded>('spaces_load');
  writesBlocked = opened.blocked;
  adopt(opened.doc, opened.revision);
  try {
    const { brokenTabs, ...data } = parseSpacesStore(Object.entries(opened.doc));
    const copy = await copyBrokenTabs(brokenTabs);
    return {
      data,
      // The revision `data` was read at: changes heard meanwhile are shown, but not in it.
      revision: opened.revision,
      recovered: opened.notice,
      brokenTabs: copy ? brokenTabs : [],
      brokenTabsCopy: copy,
    };
  } catch (error) {
    if (!(error instanceof ShapeError)) throw error;
    const aside = await invoke<Aside>('spaces_move_aside', { reason: error.message });
    writesBlocked = aside.blocked;
    // Another window moved it aside first, and may have saved Spaces since: they are read again.
    if (aside.recovered === null) {
      if (mayReload) return load(false);
      throw error;
    }
    adopt({}, aside.revision);
    return {
      data: { spaces: [], groups: [defaultGroup()], activeGroupId: null, states: new Map() },
      revision: aside.revision,
      recovered: aside.recovered,
      brokenTabs: [],
      brokenTabsCopy: null,
    };
  }
}

/** Has a copy of the file kept before a save drops its broken tabs. Null when there are none, or another window had it. */
async function copyBrokenTabs(brokenTabs: BrokenTab[]): Promise<RecoveredFile | null> {
  if (brokenTabs.length === 0) return null;
  const aside = await invoke<Aside>('spaces_copy_aside', {
    reason: `${brokenTabs.length} saved ${brokenTabs.length === 1 ? 'tab' : 'tabs'} could not be restored`,
  });
  writesBlocked = aside.blocked;
  return aside.recovered;
}

/**
 * Applies a batch to what this window shows at once, and sends it to the backend, which applies it to the one copy
 * and sends it to every window. Rejects, and drops it here, when the backend refuses it; with `baseRevision`, also
 * when the document moved on since (see `isStale`).
 */
export async function commitSpaces(ops: SpacesOp[], baseRevision?: number): Promise<void> {
  if (ops.length === 0) return;
  batches += 1;
  const batch = `${session}-${batches}`;
  pending.push({ batch, ops });
  refresh();
  const sent = invoke<number>('spaces_apply', { batch, ops, baseRevision: baseRevision ?? null });
  sending.add(sent);
  try {
    await sent;
  } catch (error) {
    pending = pending.filter((b) => b.batch !== batch);
    refresh();
    throw error;
  } finally {
    sending.delete(sent);
  }
}

/** Sends a batch, logging a refusal: for changes nothing waits on. */
export function sendSpaces(ops: SpacesOp[]): void {
  commitSpaces(ops).catch((error: unknown) => {
    console.error('[lut] the Spaces change was refused:', error);
  });
}

/** Returns true when `commitSpaces` refused a batch because the document moved on since its base revision. */
export function isStale(error: unknown): boolean {
  return error === STALE;
}

/** False when lut saves nothing this session: the saved file is broken and could not be set aside. */
export function canSaveSpaces(): boolean {
  return !writesBlocked;
}

/**
 * Writes the file now rather than a moment later, with every batch sent so far, so quitting right after keeps what
 * was just saved.
 */
export async function flushSpacesStore(): Promise<void> {
  await Promise.allSettled(sending);
  if (!writesBlocked) await invoke('spaces_flush');
}

const newId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function newSpaceId(): string {
  return newId('sp');
}

export function newGroupId(): string {
  return newId('gr');
}
