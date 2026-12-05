import { normalizeHostPath, workspaceNative } from '@/modules/workspace';
import { emit, listen, type UnlistenFn } from '@tauri-apps/api/event';
import { useEffect, useState } from 'react';
import { unarchiveSpace } from './lib/archive';
import { isEphemeralSpace } from './lib/ephemeral';
import type { SpaceMeta } from './lib/store';
import { isToolsFollow, type ToolsFollow } from './lib/toolsFollow';
import { canArchive } from './lib/useSpaces';
import { useSpaces } from './lib/useSpaces';

/**
 * The Spaces live in the main window, which alone writes `lut-spaces.json`; the settings window is another webview, so
 * it reads the saved Spaces and asks for edits through these events (E18-02).
 */
const LIST_EVENT = 'lut:spaces-list';
const LIST_REQUEST_EVENT = 'lut:spaces-request';
const EDIT_EVENT = 'lut:space-edit';
const UNARCHIVE_EVENT = 'lut:space-unarchive';
const ARCHIVE_EVENT = 'lut:space-archive';
const DELETE_EVENT = 'lut:space-delete';

/** What Settings › Spaces lists: the saved Spaces, then the archived ones, marked. */
export type SavedSpaces = {
  spaces: SpaceMeta[];
  /** False while the list holds one Space, which can be neither archived nor deleted; the ephemeral Space counts. */
  canRemove: boolean;
};

/** What Settings › Spaces edits; a field left out is kept. */
export type SpacePatch = {
  name?: string;
  /** A theme colour's name or a `#rrggbb` hex, as a tab's; null is none. */
  color?: string | null;
  /** Null leaves new tabs in the profile's starting directory. */
  root?: string | null;
  toolsFollow?: ToolsFollow;
};

type SpaceEdit = { id: string; patch: SpacePatch };

/** Returns the saved Spaces in sidebar order, then the archived ones. Skips the ephemeral Space. */
function savedSpaces(): SavedSpaces {
  const { spaces, archived } = useSpaces.getState();
  const saved = spaces.filter((s) => !isEphemeralSpace(s));
  return {
    spaces: [...saved, ...archived.spaces],
    canRemove: saved.some((s) => canArchive(spaces, s.id)),
  };
}

/** Main window: applies an edit from Settings, checking each field as the sidebar's own actions would. */
export function applySpaceEdit({ id, patch }: SpaceEdit): void {
  const state = useSpaces.getState();
  // An archived Space is edited too: Settings shows its settings with Unarchive.
  const space = [...state.spaces, ...state.archived.spaces].find((s) => s.id === id);
  if (!space || isEphemeralSpace(space)) return;
  const name = typeof patch.name === 'string' ? patch.name.trim() : '';
  if (name) state.rename(id, name);
  // A colour is kept as a tab's: a theme colour's name or a hex; null removes it.
  if (patch.color === null) state.setColor(id, undefined);
  else if (typeof patch.color === 'string' && patch.color) state.setColor(id, patch.color);
  if (patch.root === null || (typeof patch.root === 'string' && !patch.root.trim())) {
    state.setRoot(id, null);
  } else if (typeof patch.root === 'string') {
    const root = normalizeHostPath(patch.root.trim());
    state.setRoot(id, root);
    // Its tabs open there, and the Files view writes there.
    workspaceNative.workspaceAuthorize(root).catch((error: unknown) => {
      console.warn('[lut] could not authorize the Space root:', error);
    });
  }
  if (isToolsFollow(patch.toolsFollow)) state.setToolsFollow(id, patch.toolsFollow);
}

/** Sends the saved Spaces on each change and applies the requests from Settings. Never deletes the last Space. */
export function bridgeSpaceEvents(deleteSpace: (id: string) => void): () => void {
  const pending: Promise<UnlistenFn>[] = [
    listen(LIST_REQUEST_EVENT, () => void emit(LIST_EVENT, savedSpaces())),
    listen<SpaceEdit>(EDIT_EVENT, (event) => applySpaceEdit(event.payload)),
    listen<string>(UNARCHIVE_EVENT, (event) => {
      if (typeof event.payload === 'string') void unarchiveSpace(event.payload);
    }),
    listen<string>(DELETE_EVENT, (event) => {
      const id = event.payload;
      const { spaces, archived } = useSpaces.getState();
      if (archived.spaces.some((s) => s.id === id) || canArchive(spaces, id)) deleteSpace(id);
    }),
  ];
  const unsubscribe = useSpaces.subscribe((state, previous) => {
    if (state.spaces !== previous.spaces || state.archived !== previous.archived)
      void emit(LIST_EVENT, savedSpaces());
  });
  return () => {
    unsubscribe();
    for (const unlisten of pending) void unlisten.then((off) => off());
  };
}

/** Settings window: changes a saved Space, through the main window. */
export function editSpace(id: string, patch: SpacePatch): Promise<void> {
  return emit(EDIT_EVENT, { id, patch } satisfies SpaceEdit);
}

/** Calls `archive` for each archive request. Returns the unlisten function. */
export function listenArchiveRequests(archive: (id: string) => void): () => void {
  const pending = listen<string>(ARCHIVE_EVENT, (event) => {
    if (typeof event.payload === 'string') archive(event.payload);
  });
  return () => void pending.then((off) => off());
}

/** Asks the main window to archive a Space. */
export function requestArchive(id: string): Promise<void> {
  return emit(ARCHIVE_EVENT, id);
}

/** Asks the main window to delete a Space, archived or not. */
export function requestDelete(id: string): Promise<void> {
  return emit(DELETE_EVENT, id);
}

/** Asks the main window to unarchive a Space. */
export function requestUnarchive(id: string): Promise<void> {
  return emit(UNARCHIVE_EVENT, id);
}

/** Returns the saved Spaces, then the archived ones; `null` until the main window answers. */
export function useSavedSpaces(): SavedSpaces | null {
  const [spaces, setSpaces] = useState<SavedSpaces | null>(null);
  useEffect(() => {
    const pending = listen<SavedSpaces>(LIST_EVENT, (event) => setSpaces(event.payload));
    void pending.then(() => emit(LIST_REQUEST_EVENT));
    return () => void pending.then((off) => off());
  }, []);
  return spaces;
}
