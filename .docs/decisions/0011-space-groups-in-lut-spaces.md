# ADR-011: Space groups in `lut-spaces.json`

- **Status:** Proposed
- **Date:** 2026-12-08
- **Issue:** E26-22, E26-23; one writer and per-window active Space: E30-02

## Context

A Space group holds Spaces as a Space holds tabs: one group is active, and lut shows and works with its Spaces only
(E26-22). Settings › Spaces creates, renames, reorders, archives and deletes groups (E26-23). The Spaces live in
`lut-spaces.json`; until now it held the
`spaces` list, a top-level `activeId` and one `state:<id>` key per Space. lut has no releases, so no file in use needs
to be read as before.

## Decision

- **Keys.** `lut-spaces.json` gains `groups`, the groups in their order (`{ id, name, archived?: true, activeId? }`),
  and `activeGroupId`. Each Space gains `groupId`. The top-level `activeId` is no longer written or read: each group's
  `activeId` is its last saved Space. `state:<id>` keys are unchanged.
- **Defaults** (`parse.ts`). With no `groups`, the groups are one "Default" group (`id: "default"`). A Space with no
  group, or an unknown one, belongs to Default, which is added if missing. A duplicate group id is a shape error, as a
  duplicate Space id is.
- **Active group.** It is the active Space's group. Each window has its own active Space, so its own active group
  (E30-02). `activeGroupId` and each group's `activeId` only say where the next start begins: a window writes them when
  it switches, and another window's write never changes what a window shows. The ephemeral Space belongs to its window:
  it is never written, and is never saved as a group's `activeId`.
- **One writer** (E30-02). The backend (`src-tauri/src/modules/spaces/`) holds the one copy of the file for every
  window. It loads it once per process with the checks above, applies the operations windows send (insert, patch,
  remove or reorder an item of `spaces` or `groups` by id, set or remove a `state:<id>`, set a top-level value), all of
  a batch or none, and sends each applied batch to every window as `lut://spaces-changed`. Saves are debounced and
  atomic (temp file, then rename), and run again on exit. No window writes a whole list.
- **Archived groups.** A group archived with its Spaces is marked `archived: true`. Its Spaces stay in `spaces`
  without their own `archived` mark, with their `state:<id>`, and come back when the group is unarchived. A Space
  archived on its own keeps its mark, so it stays archived when its group comes back.
- **No migration.** A file written before groups loads every Space into Default and starts on its first Space.

## Rejected options

- **The active group as its own state, apart from the active Space.** Two values that must agree: a jump to a tab or
  an agent in another group's Space would have to switch both. Deriving it from the active Space keeps them in step.
- **A file per group, or groups in the settings store.** The groups and their Spaces change together (a move, an
  archive, a delete); one file keeps those writes in one place, written by one writer.
- **Each window writing whole lists, as before E30-02.** With two windows the last writer wins: one window's rename is
  undone by another's recolour of a different Space.
- **The active group and Space in the shared copy.** One window switching would move every other window.
- **Migrating the top-level `activeId`.** There are no releases and no users to keep; the old key is dropped.

## Consequences

- Persisted data: the schema above. Older builds ignore the new keys and see every Space. Rust knows the file's lists
  only as lists of objects with an `id`; the rules about Spaces stay in TypeScript.
- Several ephemeral Spaces can exist, at most one per group; the quit prompt asks about each renamed one.
- Settings changes Spaces and groups through the backend (`spaces_request`), which sends each request to one terminal
  window, the last focused, that applies it with the usual checks; only that window's lists reach Settings
  (`spaces_settings_list`). E30-08 makes it the window Settings was opened from.
