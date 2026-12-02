# ConPTY (OpenConsole)

Microsoft's ConPTY, as Windows Terminal ships it, bundled so every lut on Windows uses it instead of the console host
that comes with Windows ([ADR-010](../../../.docs/decisions/0010-bundled-conpty.md)).

| File              | From                                                                                    |
| ----------------- | --------------------------------------------------------------------------------------- |
| `conpty.dll`      | `runtimes/win-x64/native/conpty.dll`                                                    |
| `OpenConsole.exe` | `build/native/runtimes/x64/OpenConsole.exe`                                             |
| `LICENSE`         | [microsoft/terminal `LICENSE`](https://github.com/microsoft/terminal/blob/main/LICENSE) |

Both binaries come from the NuGet package
[`Microsoft.Windows.Console.ConPTY`](https://www.nuget.org/packages/Microsoft.Windows.Console.ConPTY) 1.25.261109001
(MIT). `src/app/bundledConpty.test.ts` pins their SHA-256.

`portable-pty` loads a `conpty.dll` found next to the executable before the one in `kernel32.dll`, and that
`conpty.dll` starts the `OpenConsole.exe` beside it. `src-tauri/tauri.windows.conf.json` puts both next to `lut.exe`
in the installer. In development `scripts/dev-conpty.mjs` copies them next to the dev executable when they are missing
or different; `build.rs` keeps tauri-build from copying them outside release builds, because a running lut dev holds
them open.

## Updating

1. Download the new package: `https://api.nuget.org/v3-flatcontainer/microsoft.windows.console.conpty/<version>/microsoft.windows.console.conpty.<version>.nupkg`
   (a zip).
2. Replace the two files from the paths above, update the version here and in ADR-010's consequences if they change,
   and update the hashes in `src/app/bundledConpty.test.ts`.
3. Type, run a shell, split, resize and close panes in lut dev, including a WSL profile.
