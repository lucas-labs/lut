# ADR-011: Space groups in `lut-spaces.json`

- **Status:** Proposed
- **Date:** 2026-12-08
- **Issue:** E26-22, E26-23

## Context

A Space group holds Spaces as a Space holds tabs: one group is active, and lut shows and works with its Spaces only
(E26-22). Settings › Spaces creates, renames, reorders, archives and deletes groups (E26-23). The Spaces live in
`lut-spaces.json`, which only the main window writes (`src/modules/spaces/lib/store.ts`); until now it held the
`spaces` list, a top-level `activeId` and one `state:<id>` key per Space. lut has no releases, so no file in use needs
to be read as before.

## Decision

- **Keys.** `lut-spaces.json` gains `groups`, the groups in their order (`{ id, name, archived?: true, activeId? }`),
  and `activeGroupId`. Each Space gains `groupId`. The top-level `activeId` is no longer written or read: each group's
  `activeId` is its last saved Space. `state:<id>` keys are unchanged.
- **Defaults** (`parse.ts`). With no `groups`, the groups are one "Default" group (`id: "default"`). A Space with no
  group, or an unknown one, belongs to Default, which is added if missing. A duplicate group id is a shape error, as a
  duplicate Space id is.
- **Active group.** It is the active Space's group; `activeGroupId` only says where lut starts. The ephemeral Space is
  never written, and is never saved as a group's `activeId`.
- **Archived groups.** A group archived with its Spaces is marked `archived: true`. Its Spaces stay in `spaces`
  without their own `archived` mark, with their `state:<id>`, and come back when the group is unarchived. A Space
  archived on its own keeps its mark, so it stays archived when its group comes back.
- **No migration.** A file written before groups loads every Space into Default and starts on its first Space.

## Rejected options

- **The active group as its own state, apart from the active Space.** Two values that must agree: a jump to a tab or
  an agent in another group's Space would have to switch both. Deriving it from the active Space keeps them in step.
- **A file per group, or groups in the settings store.** The groups and their Spaces change together (a move, an
  archive, a delete); one file keeps those writes in one place, written by one window.
- **Migrating the top-level `activeId`.** There are no releases and no users to keep; the old key is dropped.

## Consequences

- Persisted data: the schema above. Older builds ignore the new keys and see every Space; nothing reads them in Rust,
  which only checks that the file is a JSON object.
- Several ephemeral Spaces can exist, at most one per group; the quit prompt asks about each renamed one.
- Settings changes groups through events to the main window (`spaceEvents.ts`), as it does Spaces.
