import { IS_WINDOWS } from '@/modules/platform';

/**
 * Host paths (ADR-009): every path lut keeps or hands the backend is the path as the host OS sees it, in one
 * spelling, so it names its folder on its own: `C:/dev/x`, `//wsl.localhost/Ubuntu/home/u/x`, `/home/u/x` on macOS
 * and Linux. The backend applies the same rule (`host_paths::normalize_host_path`).
 */

/** The canonical prefix of a path inside a WSL distro; `\\wsl$\` names the same share. */
export const WSL_PREFIX = '//wsl.localhost';

const SAFE_DISTRO = /^[A-Za-z0-9_ -][A-Za-z0-9._ -]*$/;

function isSafeDistro(name: string): boolean {
  return name.length > 0 && name.length <= 255 && SAFE_DISTRO.test(name) && !name.includes('..');
}

/** The Windows spelling rule; pure, so it is tested on every host. */
export function normalizeWindowsPath(path: string): string {
  let s = path.replace(/\\/g, '/');
  if (s.startsWith('//?/UNC/')) s = `//${s.slice('//?/UNC/'.length)}`;
  else if (s.startsWith('//?/')) s = s.slice('//?/'.length);
  if (s.startsWith('//')) {
    const rest = s.slice(2);
    const slash = rest.indexOf('/');
    const host = slash === -1 ? rest : rest.slice(0, slash);
    const tail = slash === -1 ? '' : rest.slice(slash + 1);
    if (/^(wsl\$|wsl\.localhost)$/i.test(host)) s = tail ? `${WSL_PREFIX}/${tail}` : WSL_PREFIX;
    return s.replace(/\/+$/, '');
  }
  const drive = /^([A-Za-z]):(.*)$/.exec(s);
  if (drive) {
    const rest = drive[2].replace(/\/+$/, '').replace(/^\/+/, '');
    return `${drive[1].toUpperCase()}:/${rest}`;
  }
  return s.length > 1 ? s.replace(/\/+$/, '') : s;
}

/** A host path in its one spelling. Elsewhere than Windows the path is kept as it is. */
export function normalizeHostPath(path: string): string {
  return IS_WINDOWS ? normalizeWindowsPath(path) : path;
}

/** The distro a host path is in, or null for any other path. */
export function wslDistroOf(path: string): string | null {
  const s = normalizeWindowsPath(path);
  if (!s.startsWith(`${WSL_PREFIX}/`)) return null;
  const distro = s.slice(WSL_PREFIX.length + 1).split('/')[0];
  return isSafeDistro(distro) ? distro : null;
}

export function isWslPath(path: string): boolean {
  return wslDistroOf(path) !== null;
}

/** A path a shell inside `distro` reports, as a host path: `/mnt/c/x` is `C:/x`, the rest is in the distro's share. */
export function linuxToHostPath(distro: string, path: string): string {
  const drvfs = /^\/mnt\/([A-Za-z])(?:\/(.*))?$/.exec(path);
  if (drvfs) return normalizeWindowsPath(`${drvfs[1]}:/${drvfs[2] ?? ''}`);
  return normalizeWindowsPath(`${WSL_PREFIX}/${distro}/${path.replace(/^\/+/, '')}`);
}

/**
 * A host path as `distro` sees it (`C:/x` is `/mnt/c/x`, its own share is `/…`), or null when the distro cannot
 * reach it: a folder of another distro, or of a network share.
 */
export function hostToLinuxPath(distro: string, path: string): string | null {
  const s = normalizeWindowsPath(path);
  const owner = wslDistroOf(s);
  if (owner) {
    if (owner.toLowerCase() !== distro.toLowerCase()) return null;
    const inner = s.slice(WSL_PREFIX.length + 1 + owner.length);
    return inner || '/';
  }
  const drive = /^([A-Za-z]):\/(.*)$/.exec(s);
  if (!drive) return null;
  const letter = drive[1].toLowerCase();
  return drive[2] ? `/mnt/${letter}/${drive[2]}` : `/mnt/${letter}`;
}
