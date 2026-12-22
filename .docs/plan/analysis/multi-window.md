# Several lut windows: survey

Status: survey, before planning. Nothing here is decided unless it says so.

## Why

People work on several things at once. Today each launch of lut is a separate process. They all share the same store files, and the last one to write wins:
- Spaces, tabs, groups, settings, themes and profiles revert or are lost;
- the CLI outside lut stops finding a running lut.

Windows Terminal has no such problem. lut has to support several windows safely.

## Target model (agreed so far)

- **One process, several windows**, like Windows Terminal and VS Code. Launching lut while it runs opens a new window in the running process (Tauri single-instance plugin).
- **Each window has its own active Space group and active Space.** A group can be active in several windows at once.
- **A Space can be open in several windows.**
  - Its tab list is one list, shared by every window that shows the Space: adding, closing, reordering or renaming a tab shows in all of them.
  - Each window starts its own terminal for a tab only when the tab is selected in that window. There is no mirroring of terminals.
  - The active tab belongs to each window.
- **The catalog is shared and saved in one place:** the Space list, groups, names, icons, colours, roots and tools-follow. Every window sees a change at once.

### Facts that support the model (verified)

- **Restored tabs start cold.** Only the active Space's active tab starts a terminal at boot (`serialize.ts:162-212`, `liveTerminals.ts:8-10`, `navigation/store.ts:166-171`). A warmed terminal keeps running when you switch Space or group (`WorkspaceSurface.tsx:74-86`).
- **Terminals already belong to a window.** Each PTY records its owner label (`pty/mod.rs:278`, `session.rs:70`). Output is routed per label (`hub.rs:217-300`). Page reload and window destroy clean up only that label's sessions (`lib.rs:279-295`, `:460-471`). PTY ids come from one process-wide counter.
- **Agent events already go to their owner window** (`agent_events.rs:49-51`), and decision readiness is tracked per window.
- **Settings already reach every window** through `lut://prefs-changed`.
- **Profiles are already safe in one process:** one Mutex, and changes are broadcast.
- **One process shares one store cache per file.** The store plugin returns the already-loaded store for a path (`tauri-plugin-store-2.5.0/src/store.rs:213`).

## 1. Blockers: must be fixed before a second window can exist

These break lut as soon as a second window opens, whatever else is decided.

1. **A booting window kills every terminal in the process.** `src/app/bootstrap.ts:25` calls `pty_close_all`, which drains every session regardless of owner (`pty/mod.rs:557-572`). Scope it to the calling window's label; `reset_webview` already does that on page load.
2. **Reload is not disabled in new windows.** F5, Ctrl+R, print and the browser menu are disabled only for `main` and `settings` (`lib.rs:312-315`, `:182-183`). A reload triggers blocker 1. Every new window needs `browser_features::disable` and `window_icon::install`.
3. **Capabilities grant permissions only to `main` and `settings`.**
   - `capabilities/default.json:5` covers events, window controls, store, dialogs and notifications.
   - `desktop.json:8-9` covers window-state and the updater.
   - `clipboard.json:6` covers `main` only.
   - A window with any other label cannot listen to events, save, use the clipboard, drag or close.
4. **Pane ids collide across windows.**
   - Leaf ids come from a per-window counter (`navigation/store.ts:56-57, 314-318`) and are sent as `pane_id` (`useGhosttyTerminalSession.ts:966`).
   - The backend keys on `pane_id` alone: `pane_target` (`pty/mod.rs:85-98`), control credentials (`control.rs:136-158`, `:468-482`), the hook rate limiter and the per-pane decision cap (`agent_events.rs:146-165, 252-274`).
   - With two windows, `lut open` and agent hooks fail ("invalid or expired control credential") or reach the other window's pane.
   - Fix: process-unique pane ids, or a (window, pane) pair. `CallerContext` has only `pane_id` (`lut-control-protocol/src/lib.rs:60-64`; protocol version pinned at 1).
5. **Tauri delivers `emit_to(label)` to every global `listen()`.** Verified in `tauri-2.12.2/src/event/listener.rs:346-350`: a listener whose target is `Any` matches any `emit_to`. `window.emit` is a broadcast too.
   - Effects:
     - every window handles every CLI request (`control.rs:656` with `useControlBridge.ts:159`);
     - agent events reach every window (`agentEvents.ts:10,164`);
     - macOS presentation state reaches every window (`window_presentation.rs:126`).
   - Convention needed: `emit_to(owner)` plus window-scoped listeners, or filter by owned ids.

## 2. Spaces model and persistence

Each window keeps its own full copy of the Spaces in zustand and writes all of it into the one shared store cache.

1. **Whole lists are written from each window's copy.**
   - `saveList`, `update` and `setGroups` write the whole `spaces` or `groups` array (`useSpaces.ts:126-149`).
   - Example: window A renames S1; window B recolours S2 and writes back S1's old name.
   - This needs one owner of the catalog (the backend), with operations instead of whole-list writes.
2. **Each window writes tabs for every Space.**
   - `spaceWrites` (`useSpacePersistence.ts:45-71`) writes every listed Space, including ones with no tabs in this window, as `{tabs: []}`. It is seeded for all Spaces at boot (`useSpacesBoot.ts:64-68`).
   - Correct today only because one window holds every Space's tabs.
   - With shared tab lists, tabs must be saved by the shared owner, not by each window.
3. **Boot runs once per window and restores every Space into that window** (`useSpacesBoot.ts:164, 215, 226`). Write-on-boot branches save from this window's load:
   - the first-launch `'default'` Space with a fixed id (`:174-198`; duplicate ids make `parse.ts:155-161` move the file aside);
   - "Space 1" (`:201-224`).
4. **`activeGroupId` and `group.activeId` are shared values that mean "per window".** Every activation in any window writes them (`useSpaces.ts:152-168`), so they flip between windows.
5. **Store recovery runs per window on a shared cache** (`spaces/lib/store.ts:87-117`).
   - A second window checks the disk file, which may be older than memory.
   - On a `ShapeError`, `store.clear(); store.save()` wipes the cache every window uses.
   - `writesBlocked` is per window (`store.ts:80`) but must be process-wide.
   - `copyBrokenTabs` and the load toast repeat per window.
6. **Archive and delete act on this window's view.**
   - Archiving takes the state from this window's tabs (`archive.ts:57-69, 102-120`). Done by a window without the Space's tabs, it saves `{tabs: []}` and loses them. With one shared tab list this goes away.
   - The locks `archiving`, `unarchiving` and `archivingGroups` are module-level per window (`archive.ts:19-25`).
   - Unarchive restores the tabs into the window that asks (`:179-202`).
7. **"Active group" rules are per window:**
   - `canArchive`, `archiveGroup`, `removeGroup`, `activeGroupOf` (`useSpaces.ts:99-106, 362-398`, `groups.ts:17-24`);
   - `removable` = "all but the active group's last one" (`spaceEvents.ts:35`).
   - Another window's active group, or its last Space, can be archived or deleted from here or from Settings. See decision D9.
8. **Settings ⇄ main Spaces events are global broadcasts** (`spaceEvents.ts:138-186`). Every main window applies them:
   - `GROUP_CREATE` makes N groups with N random ids;
   - unarchive restores in every window;
   - delete runs N times;
   - edit causes N whole-list writes;
   - `LIST_REQUEST` gets N answers with different `activeGroupId` and `removable`.
9. **Ephemeral Spaces:**
   - "At most one per group" is enforced only by boot and `activateGroup` (`ephemeral.ts:8`, `ephemeralSpacePrompt.ts:27`). Two windows in one group would each make one.
   - Ephemeral Spaces sit in the shared `spaces` list today. Decide whether they are window-local (decision D2).
10. **Moving tabs between Spaces works on any Space id** (`navigation/store.ts:373-420`, `useWorkspaceCoordinator.ts:174-186`). A live terminal cannot move to another window: its session map and PTY owner are per webview. Moving to a Space shown in another window has to define what happens to the live terminal.
11. **New Space names** use `Space ${groupSpaces.length+1}` (`useWorkspaceCoordinator.ts:88-95`), which can repeat across windows. Minor.
12. **The store plugin itself:**
   - it saves the whole cache with a plain `fs::write` (`store.rs:306-313`);
   - it saves every store on exit (`lib.rs:467-480`);
   - it never reloads from disk;
   - `onChange` fires in every window of the process (`store://change` is broadcast, `store.rs:418-430`).

## 3. Routing: which window an action reaches

1. **CLI requests** go to `"main"` (`control.rs:656`) and, by section 1 item 5, to every window.
   - `open` makes every window bring itself forward and open the file; the first reply wins (`control.rs:700-713`), but every window has already acted.
   - `identify` answers from whichever window replies first, with `window_id: 'main'` hard-coded (`control/lib/context.ts:5,24,35`).
   - With `main` closed, `emit_to` reaches no window-scoped listener and requests time out after 5 s.
2. **CLI readiness is one global flag.** `frontend_ready: AtomicBool` (`control.rs:51, 625-631, 695-698`) is set and cleared by any window (`useControlBridge.ts:174-179`). One window reloading makes the CLI refuse requests for all. It is not cleared on destroy.
3. **Agent decisions:** `agent_decision_respond` does not check that the answering window is the pending one (`agent_events.rs:555-562`), so any window can answer another's permission prompt. Readiness is reset on page load but not on destroy (`lib.rs:287-293`, `:460-471`).
4. **`lut:agent-signal` and `lut:terminal-notification` are broadcasts** (`pty/session.rs:21-22, 266-271`).
   - `AgentNotificationsBridge` filters by owned pty (`AgentNotificationsBridge.tsx:49-50`).
   - `agentActivity.ts:112-149` stores every window's signals before filtering.
   - The new agent pipeline (`connectAgentEvents`, `subscribeAgentEvents`, `subscribeTerminalNotifications`) is not wired yet. It must route by pty id with window-scoped listeners before it is.
5. **Theme editing from Settings:** `lut://theme-edit` is broadcast (`themeFiles.ts:161-193`).
   - On create, every main window makes its own `starterTheme()` with a random id, so N themes, opens a tab and grabs focus (`useThemeFileEditing.ts:57-83`).
   - Every window re-ingests a saved theme file (`:41-55`), giving N saves and N error toasts.
6. **Updates.** Each window runs `useUpdateChecks` (`App.tsx:86`), deduplicated only by the shared localStorage `lut.updates.lastCheck`.
   - "Check now" is broadcast (`updateEvents.ts:46-47`), so every window checks and shows a dialog.
   - The found `Update` lives in the checking webview's resource table (`updates.rs:46-75`), so only that window can install.
7. **Opened files on macOS** (`RunEvent::Opened`) are broadcast as `lut:open-file` (`lib.rs:488-513`) and opened by every window (`useLaunchFiles.ts:24`). The shared `LaunchFiles` and `LaunchDir` are overwritten and later re-opened by the next window that boots.
8. **Searches cancel each other.** Supersede keys are process-wide constants: `palette-files`, `palette-files-warm` (`useFileSearch.ts:6-7`), `grep-interactive` (`fs/grep.rs:23`, `:170`), `explorer-search` (`ExplorerSearch.tsx:131`). Add the window label to the key.

## 4. Lifecycle: close, quit, restart, cleanup

1. **Closing a window is treated as quitting.**
   - The close guard shows "Quit lut?" / "Quit Anyway" (`CloseDialogs.tsx:282-289`, `useAppCloseGuard.ts:45-60`) and the renamed-ephemeral prompt "It will be lost when lut closes" (`CloseDialogs.tsx:113-133`).
   - The close behaviour "Close the pane" closes the window on the last pane of the last tab (`useTerminalPanes.ts:148-150`).
2. **An update restart checks only one window.**
   - `restartBlockerMessage` / `currentAppCloseBlocker` read this window's stores (`useAppCloseGuard.ts:34-66`), and so does `confirmEphemeralSpace`.
   - `updates_restart` restarts the whole process (`updates.rs:77-82`).
   - Other windows' running processes, unsaved editors and renamed ephemeral Spaces are lost without a warning.
3. **macOS Cmd+Q** closes only `main` through the guard (`app_menu.rs:55-71`). With `main` gone, it calls `app.exit(0)` with no guard at all.
4. **Native resources are released only by JS cleanup.** On `Destroyed`, Rust revokes asset grants and drops PTYs only (`lib.rs:460-471`). Today a closed window ends the process, so none of this leaks yet. With several windows these leak until exit:
   - fs watches: global refcounts with no owner (`fs/watch.rs:401-460`; `explorer/lib/watch.ts`, `useEditorFileSync.ts:42-62`, `useMarkdownDocument.ts:94,121`);
   - git watches (`git/watch.rs:323-412, 452-498`);
   - LSP sessions (`lsp/mod.rs:15-27`): killed only on their next failed send or at exit (`lsp/session.rs:193-196`, `lib.rs:477-479`). Two windows on one project also start two servers.
5. **The window-state plugin** saves only at exit (`tauri-plugin-window-state` `lib.rs:528-532`), keyed by label, with no pruning. It also tracks `settings`.
6. **Exit with no windows:** no `ExitRequested` handling, so the process exits when the last window closes. A lone Settings window would keep it alive if it had no parent.

## 5. Launching and hand-off

1. **There is no single-instance handling** (`lib.rs:248-275`). The plugin must be registered first, and after the `__lut_notify` early exit (`lib.rs:225-238`), which must never be forwarded. Dev and installed builds have different identifiers (`lib.rs:216-222`), so they keep separate instances, as E25-10 requires. To verify.
2. **Launch arguments are read once from the process** (`lib.rs:66-104`).
   - With single-instance, the second launch's argv and cwd arrive in the plugin callback; relative paths must resolve against that cwd.
   - `LaunchDir` and `LaunchFiles` are drained on first read (`lib.rs:13-24, 50-53`) and must become per window.
3. **The first launch's cwd is frozen for the process.** `LAUNCH_CWD: OnceLock` (`workspace.rs:289-320`) feeds `workspace_current_dir` and `shell_init::default_cwd` (`shell_init.rs:251-256`). A second window would start terminals in the first launch's folder.
4. **One environment for every window.** PTYs inherit the process environment of the first launch. A launch from another shell (different PATH, venv) no longer contributes its env.
5. **A new window's launch folder** must be authorized when the window is created (as `lib.rs:342-344` does today), or `open` refuses paths there (`control.rs:558-590`).
6. **Windows Explorer verbs and file associations** (`installer-hooks.nsh:7-22`, `tauri.conf.json` fileAssociations) arrive as argv, so they become single-instance callbacks.
7. **macOS** normally never starts a second process. New windows need a menu item, a shortcut, the Dock menu and `RunEvent::Reopen`, none of which exist (`app_menu.rs`).

## 6. Creating windows

1. **Only `main` is created from config** (`tauri.windows.conf.json`, `tauri.linux.conf.json`: decorations off, transparent, hidden at start, shadow, drag and drop; macOS overlay title bar in `tauri.conf.json`). New windows must be built in Rust from the same config with a new label.
2. **The label scheme** decides window-state keys, capability patterns and whether `main` stays special. Everything that names `"main"` has to change:
   - Settings parent and centring (`lib.rs:141-169, 192-207`);
   - macOS Settings teardown (`lib.rs:316-327`);
   - control (`control.rs:656`);
   - the app menu (`app_menu.rs:60`);
   - window presentation (`window_presentation.rs:93-132`);
   - bench (`bench.rs:156, 471`).
3. **macOS window presentation** observes `main` only, through a thread-local `OBSERVERS` that is replaced on each install, and keeps one global snapshot (`window_presentation.rs:48-56, 88-132`). Other windows get no occlusion throttling and receive main's state.
4. **There is no "New window" command or shortcut.** Ctrl+Shift+N is already `tab.newEditor` (`shortcutDefaults.ts:124`).
5. **Window title** is "<tab> - lut" (`useWindowTitle.ts:27-31`), so windows look the same in Alt+Tab.

## 7. The Settings window

1. **One Settings window** (label `settings`), parented to `main` and always on top outside macOS (`lib.rs:132-210`). On Windows an owned window is destroyed with its owner (inferred), so Settings opened from window 2 dies with window 1.
2. **Settings talks to "the main window"** for Spaces, updates and theme editing. See section 2 item 8 and section 3 items 5 and 6.
3. **Pages that show per-window values:** "only the active group's Spaces are shown" (`spaceSettings.tsx:119`), `removable`, and the ephemeral group ids.

## 8. Already broken today with several processes (one process fixes them)

- `lut-spaces.json`, `lut-settings.json` and `lut-custom-themes.json`: each process saves its whole stale cache, and the last process to exit wins.
- **A torn `lut-settings.json` silently resets every preference.**
  - The plugin ignores a file it cannot parse (`store.rs:233-238`), then saves only the keys that changed.
  - Spaces have a pre-check and a backup (`spaces.rs:21-36`); settings and custom themes have none.
  - This can also happen with one process if lut is killed during a write: plain `fs::write` is not atomic.
- **Profiles:** lost updates across processes (`profiles/store.rs:77-82`).
- **`control.json`:** the newest process overwrites it and deletes it on exit (`control.rs:223, 790-798`). Older processes become unreachable from outside lut.
- **Icon cleanup** at startup (`icons.rs:220-246`) can delete an icon another process imported but has not saved yet, or one whose reference a stale overwrite dropped.
- **Window state:** every process opens at the same `main` geometry, and the last one to exit wins.
- **Logs:** two processes rotate the same `lut.log` (inferred).

## 9. Independent bugs found along the way

- **"Restore window position & size" does nothing.** `restoreWindowState` is read by no code. The plugin always restores (`lib.rs:258-262`), and the setting appears only in `GeneralSection.tsx:238-243` and `settings/store.ts`.
- **Store writes are not atomic** (`tauri-plugin-store` `store.rs:306-313`), and `lut-settings.json` has no recovery (section 8).
- **The comment at `settings/store.ts:382-385`** ("onChange only fires within the writing process… never reach main") is wrong. `store://change` reaches every window of the process, so each pref change is applied twice. Harmless.
- **macOS "Open With" drops folders** (`lib.rs:494`, `p.is_file()`).
- **On Windows the updater exits with `std::process::exit(0)`** after starting the installer (`tauri-plugin-updater` `updater.rs:1050`). That skips `RunEvent::Exit`: LSP servers are not killed and `control.json` is not removed.

## 10. Plan and docs that change

- **decisions.md #33:** "Every saved Space that is not archived is always open… no closed Space and no second instance." Quitting vs closing a window; startup per window. Also #31 (the ephemeral root is the launch folder), #11 (tab orientation global), #9 / per-pane-appearance.md:93 (zoom global), #17 (notifications).
- **ADR-011** (Proposed):
  - "`lut-spaces.json`, which only the main window writes";
  - one `activeGroupId`;
  - `activeId` per group;
  - "at most one ephemeral Space per group";
  - the rejected option "written by one window".
- **Closed issues whose acceptance changes:**
  - E16-15 / E16-16: the ephemeral Space, saved at quit;
  - E17-07: Start in;
  - E17-10: archive;
  - E17-17: startup tests;
  - E18-02 / E18-03: Settings › Spaces;
  - E26-22 / E26-23 / E26-24: groups;
  - E14-15: close behaviour;
  - E25-05 / E25-06: updater;
  - E04-02 / E09-02: open in lut, launch files.
- **Open issues to rewrite:**
  - E26-26: "a new lut" becomes "a new window";
  - E26-16: "current window or a new one"; drop "no `-w` window ids";
  - E26-20: jump list and Dock, plus "New window";
  - E26-13: one update owner;
  - E26-01: quit dialog scope;
  - E20-04 / E20-06 / E20-01: attention across windows, focus the owning window, one notification each;
  - E26-25 / E27-05 / E26-14: per-window layout.
- **proposal.md:**
  - PRJ-012 "Ventanas múltiples por space" and Phase 7 match the target model.
  - PRJ-009, 13.2:11, 8.4:3, PRJ-018 and §6.4 `windowId` / `windows[]` in the schema (never implemented) need updating.

## 11. Things to test at runtime (inferred, not verified)

- Whether `request_restart` starts the new process before the old one releases the single-instance lock. If it does, lut does not come back after an update.
- Whether clicking a Windows toast re-launches the exe, which would open a new window.
- Whether React effect cleanup or `beforeunload` runs when a window is destroyed.
- Whether an owned Settings window dies with its owner on Windows.
- Whether `fs:changed` always reloads a clean buffer open in another window after a save there (`useEditorFileSync.ts:24` skips `source: 'editor'`).

## 12. Decisions (answered by the user, 2026-12-22)

- **D1. New window's Space:** its own ephemeral Space; the last Space when the ephemeral Space is off.
- **D2. Ephemeral Space:** one per window, only in that window, never shown in others.
- **D3. Closing a shared tab:** it closes in every window. If another window runs something in it, the window where you close it asks first.
- **D4. Splits:** one layout, shared by every window. Each pane starts its terminal in a window when it is used there.
- **D5. Saved cwd and title of a shared tab:** from the window where it was used last.
- **D6. The same file in two windows:** allowed as today, plus an immediate warning in the other window when the file changes and that window has unsaved changes.
- **D7. Actions from outside lut** (CLI outside a pane, Open in lut, file associations, Open With, jump list): a setting, "the last focused window" (default) or "a new window". The CLI from a pane always targets that pane's window, and a notification click always goes to the agent's window.
- **D8. Close vs quit:** closing a window closes only it and asks about its own work. Closing the last window quits. Quitting (Cmd+Q, update restart) asks once about the work of every window.
- **D9. Archiving or deleting a Space or group another window shows:** first a warning; then that window moves to another Space of its group, or to another group when its group is gone.
- **D10. Per window:** zoom, and the sidebar and tab column widths and collapsed state. App-wide: compact sidebar, tab orientation, hidden files.
- **D11. Notifications:** one bell shared by every window. With any lut window focused, the in-app alert shows there, and clicking it goes to the agent's window. Native only when no lut window is focused.
- **D12. Restart:** every window comes back, with its group, Space and position.
- **D13. New window position:** cascaded right and down from the current window, same size.
- **D14. Settings:** belongs to the window it was opened from; it sits over it and shows that window's active group.
- **D15. New window command:** no default shortcut; a palette command and a menu item. Users can bind a key.
- **D16. Window title:** adds the Space name ("claude · Space 1 - lut").
- **D17. Moving a tab to another window:** not in the first version.

Decided without asking (reversible):
- Language servers are shared by windows that open the same project.
- Every window uses the environment of the process (the first launch), as today inside one lut.
