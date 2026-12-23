# ADR-013: Terminal windows share one process

- **Status:** Proposed
- **Date:** 2026-12-22
- **Issue:** E30-01

## Context

E30 makes lut one process with several terminal windows (`.docs/plan/analysis/multi-window.md`). Until now the backend
assumed one terminal window, `main`: it broadcast its events, routed every CLI request to `main`, and keyed terminals,
searches and presentation state once per process. In Tauri 2, `emit_to(label)` also reaches every global `listen()`,
so a targeted event alone does not keep a window out of another's traffic. A second window must not close, answer for
or overwrite the first.

## Decision

- **Labels and permissions.** The first terminal window is `main`; later ones are `window-<n>`; Settings stays
  `settings`. Terminal windows are built from the `main` entry of the Tauri config (`"create": false`), and the
  capabilities name `window-*` beside `main`.
- **Events.** An event about one window's terminals, CLI requests, agents or presentation is sent with `emit_to` to
  that window and heard with a window-scoped listener (`getCurrentWebviewWindow().listen`, wrapped as
  `listenToWindow`). The app-wide events listed in `src-tauri/src/modules/windows.rs` stay broadcasts.
- **Terminals.** `pty_close_all` closes only the calling window's terminals. A terminal that finishes starting after
  its window closed or reloaded is closed, not registered.
- **Pane ids.** `LUT_PANE_ID` is the terminal's pty id, unique in the process; it binds the control credential, the
  hook rate limit and the decision cap. Toward a window the backend sends that window's own pane id
  (`caller.pane_id`, `AgentEvent.pane_id`). `identify` reports the real window label as `window_id`.
- **CLI routing.** A request from a lut terminal goes to that terminal's window. A request from outside lut goes to
  the last focused terminal window, or any ready one when none was focused yet. If that window does not answer requests
  (it is loading), the answer is `frontend_not_ready` and the caller retries; no other window answers for it. An answer
  (`control_respond`) is taken only from the window the request was sent to; a window that reloads or closes ends its
  pending requests as unavailable, saying the request may have run, since its page may have acted on it first. Agent decisions are answered only by the window they were sent to.
- **Saves.** `fs_write_file` takes `expected_mtime` and returns `{ kind: 'written', mtime }` or `{ kind: 'conflict' }`.
  With `expected_mtime`, an existing file whose mtime differs is left as it is; a missing file is written; without it
  the write is unconditional (the editor's Overwrite). `fs_write_file` calls are serialized, so each check sees the
  save before it. Other writes, by lut (such as the agent hook config) or by other programs, are not: one that lands
  between a save's check and its write is overwritten. The check is also only as precise as the mtime, compared in
  milliseconds and stored more coarsely by some file systems: a file written twice within one tick looks unchanged,
  and a second save over it passes. `fs:file-written` names the saving `window`; on a conflict nothing is written and
  no event is sent.
- **Per-window state.** Search cancel keys are `"<window>:<key>"`; macOS presentation (occlusion, live resize) is kept
  per window, with the machine's sleep applied to every window.

## Rejected options

- **A process per window, as each launch is today.** The processes share the store files and the last one to write
  wins; one process shares one store cache per file (see the analysis).
- **Global listeners filtered by a window field in each payload.** Every listener would have to remember the filter,
  and Tauri delivers the payload to every window anyway.
- **A window-qualified `LUT_PANE_ID` (`<window>:<pane>`).** A string would change the CLI's environment contract and
  the hook payloads; the pty id is already unique and already what the credential is bound to.
- **Sending an outside request to another ready window while the last focused one loads.** It would act in a window
  and Space the user did not pick; a retry after a reload is cheap.

## Consequences

- Contracts: the events above are per window; `LUT_PANE_ID` values change but stay opaque numbers; `fs_write_file`
  returns `WriteResult`; `fs:file-written` gains `window`; `control_respond`, `control_frontend_ready`,
  `agent_decision_respond`, `pty_close_all`, `fs_search`, `fs_warm_index`, `fs_grep_interactive` and
  `window_presentation_state` act for the calling window.
- No persisted data changes. E30-02 moves the Spaces store to the backend (ADR-011): its changes reach every window
  as `lut://spaces-changed`, and Settings' Spaces requests (`lut:spaces-request`) and lists (`lut:spaces-list`) go to
  one window each.
- Dev builds get a "New window (dev)" command; the user-facing New window arrives with E30-04.
