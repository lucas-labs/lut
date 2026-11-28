# ADR-009: A Space's root, host paths and where tools run

- **Status:** Accepted
- **Date:** 2026-11-28
- **Issue:** E16-13

## Context

A Space mixes Windows and WSL terminals (decision 29): each pane's filesystem comes from its profile (E14-10), and a
tab can hold panes of different profiles. Until now a window-wide workspace env (`local | wsl:<distro>`), saved per
Space and applied on each Space switch, told the backend how to read every path, because WSL paths travelled as Linux
paths (`/home/u/x`). Any pane that did not match it broke Files, Git and authorization, and `fs:changed` events (host
paths) never matched those Linux paths. Decision 33 also gives each Space a root and a choice of where its tools look.

## Decision

- **Host paths.** Every path the frontend and the backend exchange is a host path that says which folder it is, in one
  spelling: `C:/x`, `//wsl.localhost/<distro>/x` (Windows), or the plain path (macOS, Linux). Both sides apply the
  same rule (`host_paths.rs`, `src/modules/workspace/paths.ts`): `/` separators, no `\\?\` prefix, `wsl$` and
  `wsl.localhost` in any case become `//wsl.localhost`, an upper-case drive letter, no trailing `/` but at a root. File
  I/O falls back to `\\wsl$\` per distro where `\\wsl.localhost\` does not exist.
- **Tool runtime.** Git, an external formatter and a language server run in a `ToolRuntime`: `host` or
  `wsl:<distro>`. A folder inside a distro uses that distro; any other folder uses the runtime of the pane that sets
  the context: the focused pane, or for a tab without a terminal the Space's last focused pane. A WSL pane in
  `/mnt/c/x` sits in `C:/x` and still runs the distro's git, through `--cd /mnt/c/x`.
- **Panes.** `pty_open` takes a host path, translates it into the profile's filesystem and returns the pane's
  runtime. OSC 7 from a WSL shell is read in its distro (`/mnt/<x>` is a drive, the rest is the distro share), never
  through Git Bash's `/c/x` mapping.
- **Root and Tools follow.** `SpaceMeta` has `root` (where new tabs open; null leaves them in the profile's starting
  directory) and `toolsFollow: "pane" | "space"` (missing reads as `pane`). The tools' folder is derived from the
  active tab every time: `space` uses the root, `pane` the context pane's folder, else the root, else home. A split
  keeps opening in its pane's folder with its profile. The ephemeral Space has both, from its settings.
- The workspace env, `SpaceMeta.env`, the `defaultWorkspaceEnv` and `lastWslDistro` preferences and
  `wsl_list_distros` are removed. fs commands lose their `workspace` parameter; git, `shell_run_command` and
  `lsp_spawn` take a `runtime`.

## Rejected options

- **Keep one env per Space:** a Space with a pwsh tab and a WSL tab has no single env; every mismatch fails.
- **Derive the runtime from the path alone:** a WSL user working in `/mnt/c` would get Windows git (or none) and miss
  the formatter installed in the distro.
- **Two WSL spellings (`wsl$` and `wsl.localhost`):** the same folder would key caches, watchers and comparisons twice.
- **Pick the WSL prefix at run time and publish it:** a constant spelling needs no command and no start-up wait; only
  file I/O needs the fallback.

## Consequences

- Tauri command contracts change (see above); `PtyOpened` gains `runtime`.
- Persisted data: `lut-spaces.json` gains `toolsFollow` and drops `env`; the `ephemeralSpace` preference has `root`
  and `toolsFollow` instead of `folder`. Nothing is migrated (no releases): a saved Linux cwd (`/home/...`) falls back
  with the existing "folder unavailable" warning.
- Language servers inside WSL stay unsupported; `git_watch` with a WSL runtime still answers `wsl-unsupported`.
- Settings › Spaces (E18-02) edits the root and Tools follow of saved Spaces.
