# ADR-010: lut ships its own ConPTY on Windows

- **Status:** Accepted
- **Date:** 2026-12-02
- **Issue:** none (out-of-plan PR #536, typing latency)

## Context

On Windows, lut's terminals run on ConPTY. Through `portable-pty` it used the one built into Windows
(`C:\Windows\System32\conhost.exe`), which only changes with Windows releases. Windows Terminal ships a newer one,
`OpenConsole.exe`, inside its own package, and does not expose it to other programs: there is no `conpty.dll` to
load from it.

Measured on screen while holding a key in pwsh, from the key to the letter on screen (median): Windows Terminal
~12 ms; lut ~29 ms. Inside lut, PSReadLine's redrawn line came out of the inbox conhost ~13 ms after the key. With
Microsoft's `conpty.dll` and `OpenConsole.exe` next to `lut.exe`, the same measurement gave ~15 ms.

Microsoft publishes both files, MIT licensed, as the NuGet package `Microsoft.Windows.Console.ConPTY` for terminals to
bundle. `portable-pty` loads a `conpty.dll` found next to the executable before `kernel32.dll`'s
(`portable-pty` 0.9, `src/win/psuedocon.rs`), as WezTerm does.

## Decision

- lut bundles `conpty.dll` and `OpenConsole.exe` from `Microsoft.Windows.Console.ConPTY` (x64), kept in
  `src-tauri/vendor/conpty/` with their SHA-256 pinned by `src/app/bundledConpty.test.ts`.
- `src-tauri/tauri.windows.conf.json` installs them next to `lut.exe`, with Microsoft's MIT license as
  `licenses/terminal/conpty.txt`.
- In development `scripts/dev-conpty.mjs` (run by `beforeDevCommand`) puts them next to the dev executable, and
  `build.rs` keeps tauri-build from copying them outside release builds: a running lut dev holds them open, and
  copying them on every build script run would fail `cargo check`, clippy and tests.
- No code selects them: `portable-pty` does. When they are missing, lut runs on the inbox conhost as before.

## Rejected options

- **Use Windows Terminal's `OpenConsole.exe`.** It still needs a bundled `conpty.dll`; its folder is versioned and
  changes on every Windows Terminal update; `C:\Program Files\WindowsApps` belongs to Store apps; and Windows 10 and
  Windows Server do not have Windows Terminal, so lut would behave differently per machine.
- **Download the package at build time.** A network dependency, a cache and more ways to fail, to save 1.2 MB in the
  repository. The repository already keeps pinned binaries (the Ghostty WASM).
- **An installer option that downloads it from Microsoft.** A choice users cannot judge, which fails offline or
  behind a proxy, for about 0.5 MB of installer.

## Consequences

- The Windows installer grows by about 0.5 MB (1.2 MB installed).
- The PTY runs on OpenConsole 1.25. Its behaviour differs from the inbox conhost: closing sessions, device attribute
  replies, WSL and resize are what to check after an update of these files.
- The Rust PTY tests still run on the inbox conhost: the test executables live in `target/<profile>/deps`, where no
  `conpty.dll` is copied.
- Only x64 is bundled, as lut is built only for Windows x64; an ARM64 build adds that package's ARM64 files.
- Updating: `src-tauri/vendor/conpty/README.md`.
