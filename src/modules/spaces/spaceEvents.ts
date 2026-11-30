import { normalizeHostPath, workspaceNative } from '@/modules/workspace';
import { emit, listen, type UnlistenFn } from '@tauri-apps/api/event';
import { useEffect, useState } from 'react';
import { isEphemeralSpace } from './lib/ephemeral';
import type { SpaceMeta } from './lib/store';
import { isToolsFollow, type ToolsFollow } from './lib/toolsFollow';
import { useSpaces } from './lib/useSpaces';

/**
 * The Spaces live in the main window, which alone writes `lut-spaces.json`; the settings window is another webview, so
 * it reads the saved Spaces and asks for edits through these events (E18-02).
 */
const LIST_EVENT = 'lut:spaces-list';
const LIST_REQUEST_EVENT = 'lut:spaces-request';
const EDIT_EVENT = 'lut:space-edit';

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

/** The saved Spaces, in their sidebar order: the ephemeral one is configured in General. */
function savedSpaces(): SpaceMeta[] {
  return useSpaces.getState().spaces.filter((s) => !isEphemeralSpace(s));
}

/** Main window: applies an edit from Settings, checking each field as the sidebar's own actions would. */
export function applySpaceEdit({ id, patch }: SpaceEdit): void {
  const state = useSpaces.getState();
  const space = state.spaces.find((s) => s.id === id);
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

/** Main window: answers Settings with the saved Spaces on each change, and applies its edits. */
export function bridgeSpaceEvents(): () => void {
  const pending: Promise<UnlistenFn>[] = [
    listen(LIST_REQUEST_EVENT, () => void emit(LIST_EVENT, savedSpaces())),
    listen<SpaceEdit>(EDIT_EVENT, (event) => applySpaceEdit(event.payload)),
  ];
  const unsubscribe = useSpaces.subscribe((state, previous) => {
    if (state.spaces !== previous.spaces) void emit(LIST_EVENT, savedSpaces());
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

/** Settings window: the saved Spaces, `null` until the main window answers. */
export function useSavedSpaces(): SpaceMeta[] | null {
  const [spaces, setSpaces] = useState<SpaceMeta[] | null>(null);
  useEffect(() => {
    const pending = listen<SpaceMeta[]>(LIST_EVENT, (event) => setSpaces(event.payload));
    void pending.then(() => emit(LIST_REQUEST_EVENT));
    return () => void pending.then((off) => off());
  }, []);
  return spaces;
}
