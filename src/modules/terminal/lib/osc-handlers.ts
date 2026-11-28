import { IS_WINDOWS } from '@/modules/platform';
import {
  HOST_RUNTIME,
  linuxToHostPath,
  normalizeHostPath,
  type ToolRuntime,
} from '@/modules/workspace';

const MAX_OSC52_CLIPBOARD_BYTES = 1024 * 1024;

/**
 * The directory an OSC 7 report names, as a host path. `runtime` is where the shell runs: inside WSL its paths are
 * the distro's (`/mnt/c/x` is `C:/x`, the rest is in the distro's share), so git-bash's `/c/x` mapping never applies
 * there and `/a/b` stays in the distro.
 */
export function parseOsc7(data: string, runtime: ToolRuntime = HOST_RUNTIME): string | null {
  const m = data.match(/^file:\/\/[^/]*(\/.*)$/);
  if (!m) return null;
  let path = m[1];
  // cmd.exe's PROMPT cannot escape or convert `$P`: its paths arrive literal,
  // with backslashes, so a folder named `a%20b` must not be percent-decoded.
  if (/^\/(?:[A-Za-z]:\\|\\\\)/.test(path)) {
    return normalizeHostPath(path.slice(1));
  }
  try {
    path = decodeURIComponent(path);
  } catch {}
  if (runtime.kind === 'wsl') return linuxToHostPath(runtime.distro, path);
  // /C:/Users/foo -> C:/Users/foo so it's a valid Windows path.
  if (/^\/[A-Za-z]:/.test(path)) {
    path = path.slice(1);
  } else if (IS_WINDOWS) {
    // git-bash (MSYS) reports cwd as /c/Users/foo; map it to C:/Users/foo.
    const drive = path.match(/^\/([A-Za-z])(\/.*)?$/);
    if (drive) path = `${drive[1].toUpperCase()}:${drive[2] ?? '/'}`;
  }
  return normalizeHostPath(path);
}

export function parseOsc52Clipboard(data: string): string | null {
  const parts = data.split(';');
  if (parts.length < 2) return null;
  const selection = parts[0] || 'c';
  if (!selection.includes('c')) return null;
  const encoded = parts.slice(1).join(';');
  if (!encoded || encoded === '?') return null;
  if (encoded.length > Math.ceil((MAX_OSC52_CLIPBOARD_BYTES * 4) / 3) + 4) {
    return null;
  }
  const compact = encoded.replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact)) return null;

  try {
    const bytes = Uint8Array.from(atob(compact), (c) => c.charCodeAt(0));
    if (bytes.byteLength > MAX_OSC52_CLIPBOARD_BYTES) return null;
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}
