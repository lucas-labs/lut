// Puts the bundled ConPTY (ADR-010) next to the dev executable on Windows, so `pnpm tauri dev` runs on it as the
// installed lut does. build.rs leaves it out of tauri-build's copy outside release builds: lut dev keeps the files in
// use, and copying them on every build script run would fail. Copies only a missing or different file, so a running
// lut dev is left alone.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') process.exit(0);

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const vendor = join(root, 'src-tauri', 'vendor', 'conpty');
const targetDir = process.env.CARGO_TARGET_DIR
  ? resolve(root, 'src-tauri', process.env.CARGO_TARGET_DIR)
  : join(root, 'src-tauri', 'target');
// `tauri dev --target <triple>` builds into target/<triple>/debug; Tauri names the triple for its before-commands.
const triple = process.env.TAURI_ENV_TARGET_TRIPLE;
const outputs = [join(targetDir, 'debug')];
if (triple && existsSync(join(targetDir, triple, 'debug')))
  outputs.push(join(targetDir, triple, 'debug'));

let failed = false;
for (const output of outputs) {
  mkdirSync(output, { recursive: true });
  for (const file of ['conpty.dll', 'OpenConsole.exe']) {
    const from = join(vendor, file);
    const to = join(output, file);
    if (existsSync(to) && readFileSync(to).equals(readFileSync(from))) continue;
    try {
      copyFileSync(from, to);
    } catch (error) {
      process.stderr.write(
        `Could not copy ${file} next to the dev executable (${to}): ${error.message}\n` +
          'Close the lut dev window (and any OpenConsole.exe it left running), then start it again.\n',
      );
      failed = true;
    }
  }
}
if (failed) process.exit(1);
