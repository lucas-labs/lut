import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// The bundled ConPTY: Microsoft.Windows.Console.ConPTY 1.25.261109001 (src-tauri/vendor/conpty/README.md).
const FILES = [
  {
    file: 'conpty.dll',
    sha256: 'e971856f89748dc3b458125e9afdd79b5e9574a7c937676116d3cbbd3b71f492',
  },
  {
    file: 'OpenConsole.exe',
    sha256: 'b17e48b07ef153b420f0a6e178bacd31fb4c3390e21ae746586213fc0719a775',
  },
];

const repoPath = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));

it.each(FILES)('ships the pinned $file', ({ file, sha256 }) => {
  const bytes = readFileSync(repoPath(`src-tauri/vendor/conpty/${file}`));
  expect(bytes.subarray(0, 2).toString()).toBe('MZ');
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha256);
});

it('puts ConPTY next to lut.exe on Windows, with its license among the notices', () => {
  const config = JSON.parse(readFileSync(repoPath('src-tauri/tauri.windows.conf.json'), 'utf8'));
  expect(config.bundle.resources).toMatchObject({
    'vendor/conpty/conpty.dll': 'conpty.dll',
    'vendor/conpty/OpenConsole.exe': 'OpenConsole.exe',
    'vendor/conpty/LICENSE': 'licenses/terminal/conpty.txt',
  });
  const license = readFileSync(repoPath('src-tauri/vendor/conpty/LICENSE'), 'utf8');
  expect(license).toContain('Copyright (c) Microsoft Corporation.');
  expect(license).toContain('MIT License');
});
