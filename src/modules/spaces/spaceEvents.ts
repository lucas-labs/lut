import { isIconValue } from '@/modules/icons';
import { normalizeHostPath, workspaceNative } from '@/modules/workspace';
import { invoke } from '@tauri-apps/api/core';
import type { UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { useEffect, useState } from 'react';
import { isArchivingGroup, unarchiveGroup, unarchiveSpace } from './lib/archive';
import { isEphemeralSpace } from './lib/ephemeral';
import { activeGroupOf, canRemoveGroup } from './lib/groups';
import type { SpaceGroup, SpaceMeta } from './lib/store';
import { isToolsFollow, type ToolsFollow } from './lib/toolsFollow';
import { canArchive, useSpaces } from './lib/useSpaces';

// This module carries Settings' Spaces requests. The backend sends each one to a single terminal window, Settings'
// host, which applies it with the same checks as its sidebar (archiving and deleting close that window's tabs);
// the host sends Settings its list.

/** A request from Settings, sent to its host window. */
const REQUEST_EVENT = 'lut:spaces-request';
/** The host window's list, sent to Settings. */
const LIST_EVENT = 'lut:spaces-list';

type SpacesRequest =
  | { kind: 'list' }
  | { kind: 'edit'; edit: SpaceEdit }
  | { kind: 'archive' | 'unarchive' | 'delete'; id: string }
  | { kind: 'groupCreate'; name: string }
  | { kind: 'groupEdit'; edit: GroupEdit }
  | { kind: 'groupReorder'; ids: string[] }
  | { kind: 'groupArchive' | 'groupUnarchive' | 'groupDelete'; id: string };

/** Sends a request from Settings to its host window. */
function request(req: SpacesRequest): Promise<void> {
  return invoke('spaces_request', { request: req });
}

/** Calls `handle` with each request from Settings that reaches this window. Returns the unlisten promise. */
function listenRequests(handle: (req: Partial<SpacesRequest> & Record<string, unknown>) => void) {
  return getCurrentWebviewWindow().listen<Partial<SpacesRequest> & Record<string, unknown>>(
    REQUEST_EVENT,
    (event) => {
      if (typeof event.payload === 'object' && event.payload !== null) handle(event.payload);
    },
  );
}

/** Returns the request's Space or group id, when it is text. */
const requestId = (req: Record<string, unknown>) => (typeof req.id === 'string' ? req.id : null);

/** What Settings › Spaces lists: the saved Spaces, then the archived ones, and the groups they belong to. */
export type SavedSpaces = {
  spaces: SpaceMeta[];
  /** Every group in its order, the archived ones marked. */
  groups: SpaceGroup[];
  activeGroupId: string;
  /** The listed Spaces that can be archived or deleted: all but the active group's last one. */
  removable: string[];
  /** The groups that hold an ephemeral Space, whose tabs close when the group is deleted. */
  ephemeralGroupIds: string[];
};

/** What Settings › Spaces edits; a field left out is kept. */
export type SpacePatch = {
  name?: string;
  /** A theme colour's name or a `#rrggbb` hex, as a tab's; null is none. */
  color?: string | null;
  /** A built-in icon id, `emoji:<emoji>` or `image:<name>`; null goes back to its initial. */
  icon?: string | null;
  /** Null leaves new tabs in the profile's starting directory. */
  root?: string | null;
  toolsFollow?: ToolsFollow;
  /** A live group to move the Space to, last. */
  groupId?: string;
};

type SpaceEdit = { id: string; patch: SpacePatch };

/** Returns the saved Spaces in sidebar order, then the archived ones. Skips the ephemeral Space. */
function savedSpaces(): SavedSpaces {
  const state = useSpaces.getState();
  const saved = state.spaces.filter((s) => !isEphemeralSpace(s));
  return {
    spaces: [...saved, ...state.archived.spaces],
    groups: state.groups,
    activeGroupId: activeGroupOf(state),
    removable: saved.filter((s) => canArchive(state, s.id)).map((s) => s.id),
    ephemeralGroupIds: state.spaces.filter(isEphemeralSpace).map((s) => s.groupId),
  };
}

/** Applies a Space edit, checking each field as the sidebar's actions do. */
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
  if (patch.icon === null) state.setIcon(id, undefined);
  else if (isIconValue(patch.icon)) state.setIcon(id, patch.icon);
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
  // A group being archived keeps its Spaces until it is done.
  const groupId = patch.groupId;
  if (
    typeof groupId === 'string' &&
    !isArchivingGroup(space.groupId) &&
    !isArchivingGroup(groupId)
  ) {
    state.moveToGroup(id, groupId);
  }
}

/** What Settings › Spaces edits on a group; a field left out is kept. */
export type GroupPatch = {
  name?: string;
  /** A built-in icon id, `emoji:<emoji>` or `image:<name>`; null shows lut's logo again. */
  icon?: string | null;
};

type GroupEdit = { id: string; patch: GroupPatch };

/** Applies a group edit: a blank name is ignored, as is an icon lut cannot read. */
function applyGroupEdit(edit: GroupEdit | undefined): void {
  const id = edit?.id;
  if (typeof id !== 'string' || !edit?.patch) return;
  const state = useSpaces.getState();
  const name = groupName(edit.patch.name);
  if (name) state.renameGroup(id, name);
  if (edit.patch.icon === null) state.setGroupIcon(id, undefined);
  else if (isIconValue(edit.patch.icon)) state.setGroupIcon(id, edit.patch.icon);
}

/** What Settings' host window does for its deletes, which close tabs. */
type BridgeActions = {
  deleteSpace: (id: string) => void;
  deleteGroup: (id: string) => void;
};

/** Returns the name sent for a group, trimmed; null when it is blank or not text. */
const groupName = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

/** Sends Settings this window's list; the backend passes it on only from Settings' host. */
function sendList(): void {
  invoke('spaces_settings_list', { list: savedSpaces() }).catch((error: unknown) => {
    console.warn('[lut] could not send Settings the Spaces:', error);
  });
}

/**
 * Applies the requests from Settings that reach this window, and sends Settings the saved Spaces on each change.
 * Never deletes the active group's last Space, nor the last group.
 */
export function bridgeSpaceEvents({ deleteSpace, deleteGroup }: BridgeActions): () => void {
  const pending: Promise<UnlistenFn> = listenRequests((req) => {
    const id = requestId(req);
    const state = useSpaces.getState();
    switch (req.kind) {
      case 'list':
        sendList();
        return;
      case 'edit':
        if (req.edit && typeof req.edit.id === 'string' && req.edit.patch) applySpaceEdit(req.edit);
        return;
      case 'unarchive':
        if (id) void unarchiveSpace(id);
        return;
      case 'delete':
        if (id && (state.archived.spaces.some((s) => s.id === id) || canArchive(state, id)))
          deleteSpace(id);
        return;
      case 'groupCreate': {
        const name = groupName(req.name);
        if (name) state.createGroup(name);
        return;
      }
      case 'groupEdit':
        applyGroupEdit(req.edit);
        return;
      case 'groupReorder':
        if (Array.isArray(req.ids))
          state.reorderGroups(req.ids.filter((g) => typeof g === 'string'));
        return;
      case 'groupUnarchive':
        if (id) void unarchiveGroup(id);
        return;
      case 'groupDelete':
        if (
          id &&
          (state.groups.some((g) => g.id === id && g.archived) || canRemoveGroup(state.groups, id))
        )
          deleteGroup(id);
    }
  });
  const unsubscribe = useSpaces.subscribe((state, previous) => {
    if (
      state.spaces !== previous.spaces ||
      state.archived !== previous.archived ||
      state.groups !== previous.groups ||
      state.activeId !== previous.activeId
    )
      sendList();
  });
  return () => {
    unsubscribe();
    void pending.then((off) => off());
  };
}

/** Asks Settings' host window to change a saved Space. */
export function editSpace(id: string, patch: SpacePatch): Promise<void> {
  return request({ kind: 'edit', edit: { id, patch } });
}

/** Calls `archive` for each archive request from Settings. Returns the unlisten function. */
export function listenArchiveRequests(archive: (id: string) => void): () => void {
  const pending = listenRequests((req) => {
    const id = requestId(req);
    if (req.kind === 'archive' && id) archive(id);
  });
  return () => void pending.then((off) => off());
}

/** Asks Settings' host window to archive a Space. */
export function requestArchive(id: string): Promise<void> {
  return request({ kind: 'archive', id });
}

/** Asks Settings' host window to delete a Space, archived or not. */
export function requestDelete(id: string): Promise<void> {
  return request({ kind: 'delete', id });
}

/** Calls `archive` for each group archive request from Settings. Returns the unlisten function. */
export function listenGroupArchiveRequests(archive: (id: string) => void): () => void {
  const pending = listenRequests((req) => {
    const id = requestId(req);
    if (req.kind === 'groupArchive' && id) archive(id);
  });
  return () => void pending.then((off) => off());
}

/** Asks Settings' host window to add a group, last. */
export function requestCreateGroup(name: string): Promise<void> {
  return request({ kind: 'groupCreate', name });
}

/** Asks Settings' host window to change a group. */
export function editGroup(id: string, patch: GroupPatch): Promise<void> {
  return request({ kind: 'groupEdit', edit: { id, patch } });
}

/** Asks Settings' host window to put the live groups in this order. */
export function requestReorderGroups(ids: string[]): Promise<void> {
  return request({ kind: 'groupReorder', ids });
}

/** Asks Settings' host window to archive a group with its Spaces. */
export function requestArchiveGroup(id: string): Promise<void> {
  return request({ kind: 'groupArchive', id });
}

/** Asks Settings' host window to unarchive a group with its Spaces. */
export function requestUnarchiveGroup(id: string): Promise<void> {
  return request({ kind: 'groupUnarchive', id });
}

/** Asks Settings' host window to delete a group with its Spaces. */
export function requestDeleteGroup(id: string): Promise<void> {
  return request({ kind: 'groupDelete', id });
}

/** Asks Settings' host window to unarchive a Space. */
export function requestUnarchive(id: string): Promise<void> {
  return request({ kind: 'unarchive', id });
}

/** Returns the saved Spaces, then the archived ones; `null` until Settings' host window answers. */
export function useSavedSpaces(): SavedSpaces | null {
  const [spaces, setSpaces] = useState<SavedSpaces | null>(null);
  useEffect(() => {
    const pending = getCurrentWebviewWindow().listen<SavedSpaces>(LIST_EVENT, (event) =>
      setSpaces(event.payload),
    );
    void pending.then(() =>
      request({ kind: 'list' }).catch((error: unknown) => {
        console.warn('[lut] could not ask for the Spaces:', error);
      }),
    );
    return () => void pending.then((off) => off());
  }, []);
  return spaces;
}
