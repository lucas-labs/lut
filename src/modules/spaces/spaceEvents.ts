import { isIconValue } from '@/modules/icons';
import { normalizeHostPath, workspaceNative } from '@/modules/workspace';
import { emit, listen, type UnlistenFn } from '@tauri-apps/api/event';
import { useEffect, useState } from 'react';
import { isArchivingGroup, unarchiveGroup, unarchiveSpace } from './lib/archive';
import { isEphemeralSpace } from './lib/ephemeral';
import { activeGroupOf, canRemoveGroup } from './lib/groups';
import type { SpaceGroup, SpaceMeta } from './lib/store';
import { isToolsFollow, type ToolsFollow } from './lib/toolsFollow';
import { canArchive, useSpaces } from './lib/useSpaces';

// This module carries the Spaces between windows: only the main window writes `lut-spaces.json`, and the Settings
// window reads and changes the Spaces through these events.

const LIST_EVENT = 'lut:spaces-list';
const LIST_REQUEST_EVENT = 'lut:spaces-request';
const EDIT_EVENT = 'lut:space-edit';
const UNARCHIVE_EVENT = 'lut:space-unarchive';
const ARCHIVE_EVENT = 'lut:space-archive';
const DELETE_EVENT = 'lut:space-delete';
const GROUP_CREATE_EVENT = 'lut:space-group-create';
const GROUP_EDIT_EVENT = 'lut:space-group-edit';
const GROUP_REORDER_EVENT = 'lut:space-group-reorder';
const GROUP_ARCHIVE_EVENT = 'lut:space-group-archive';
const GROUP_UNARCHIVE_EVENT = 'lut:space-group-unarchive';
const GROUP_DELETE_EVENT = 'lut:space-group-delete';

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

/** What the main window does for Settings' deletes, which close tabs. */
type BridgeActions = {
  deleteSpace: (id: string) => void;
  deleteGroup: (id: string) => void;
};

/** Returns the name sent for a group, trimmed; null when it is blank or not text. */
const groupName = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

/**
 * Sends the saved Spaces on each change and applies the requests from Settings. Never deletes the active group's
 * last Space, nor the last group.
 */
export function bridgeSpaceEvents({ deleteSpace, deleteGroup }: BridgeActions): () => void {
  const pending: Promise<UnlistenFn>[] = [
    listen(LIST_REQUEST_EVENT, () => void emit(LIST_EVENT, savedSpaces())),
    listen<SpaceEdit>(EDIT_EVENT, (event) => applySpaceEdit(event.payload)),
    listen<string>(UNARCHIVE_EVENT, (event) => {
      if (typeof event.payload === 'string') void unarchiveSpace(event.payload);
    }),
    listen<string>(DELETE_EVENT, (event) => {
      const id = event.payload;
      const state = useSpaces.getState();
      if (state.archived.spaces.some((s) => s.id === id) || canArchive(state, id)) deleteSpace(id);
    }),
    listen<string>(GROUP_CREATE_EVENT, (event) => {
      const name = groupName(event.payload);
      if (name) useSpaces.getState().createGroup(name);
    }),
    listen<GroupEdit>(GROUP_EDIT_EVENT, (event) => applyGroupEdit(event.payload)),
    listen<string[]>(GROUP_REORDER_EVENT, (event) => {
      if (Array.isArray(event.payload))
        useSpaces.getState().reorderGroups(event.payload.filter((id) => typeof id === 'string'));
    }),
    listen<string>(GROUP_UNARCHIVE_EVENT, (event) => {
      if (typeof event.payload === 'string') void unarchiveGroup(event.payload);
    }),
    listen<string>(GROUP_DELETE_EVENT, (event) => {
      const id = event.payload;
      const { groups } = useSpaces.getState();
      if (groups.some((g) => g.id === id && g.archived) || canRemoveGroup(groups, id))
        deleteGroup(id);
    }),
  ];
  const unsubscribe = useSpaces.subscribe((state, previous) => {
    if (
      state.spaces !== previous.spaces ||
      state.archived !== previous.archived ||
      state.groups !== previous.groups ||
      state.activeId !== previous.activeId
    )
      void emit(LIST_EVENT, savedSpaces());
  });
  return () => {
    unsubscribe();
    for (const unlisten of pending) void unlisten.then((off) => off());
  };
}

/** Asks the main window to change a saved Space. */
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

/** Calls `archive` for each group archive request. Returns the unlisten function. */
export function listenGroupArchiveRequests(archive: (id: string) => void): () => void {
  const pending = listen<string>(GROUP_ARCHIVE_EVENT, (event) => {
    if (typeof event.payload === 'string') archive(event.payload);
  });
  return () => void pending.then((off) => off());
}

/** Asks the main window to add a group, last. */
export function requestCreateGroup(name: string): Promise<void> {
  return emit(GROUP_CREATE_EVENT, name);
}

/** Asks the main window to change a group. */
export function editGroup(id: string, patch: GroupPatch): Promise<void> {
  return emit(GROUP_EDIT_EVENT, { id, patch } satisfies GroupEdit);
}

/** Asks the main window to put the live groups in this order. */
export function requestReorderGroups(ids: string[]): Promise<void> {
  return emit(GROUP_REORDER_EVENT, ids);
}

/** Asks the main window to archive a group with its Spaces. */
export function requestArchiveGroup(id: string): Promise<void> {
  return emit(GROUP_ARCHIVE_EVENT, id);
}

/** Asks the main window to unarchive a group with its Spaces. */
export function requestUnarchiveGroup(id: string): Promise<void> {
  return emit(GROUP_UNARCHIVE_EVENT, id);
}

/** Asks the main window to delete a group with its Spaces. */
export function requestDeleteGroup(id: string): Promise<void> {
  return emit(GROUP_DELETE_EVENT, id);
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
