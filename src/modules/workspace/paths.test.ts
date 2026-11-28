import { describe, expect, it, vi } from 'vitest';

vi.mock('@/modules/platform', () => ({ IS_WINDOWS: true }));

const {
  hostToLinuxPath,
  isWslPath,
  linuxToHostPath,
  normalizeHostPath,
  normalizeWindowsPath,
  wslDistroOf,
} = await import('./paths');

// The same cases as the backend's `host_paths` tests: both sides spell a host path the same way.
describe('host paths', () => {
  it.each([
    ['c:\\Users\\x\\', 'C:/Users/x'],
    ['C:/', 'C:/'],
    ['c:', 'C:/'],
    ['\\\\?\\C:\\Users', 'C:/Users'],
    ['\\\\wsl$\\Ubuntu\\home\\u', '//wsl.localhost/Ubuntu/home/u'],
    ['//WSL.LocalHost/Ubuntu/home/u/', '//wsl.localhost/Ubuntu/home/u'],
    ['\\\\?\\UNC\\wsl$\\Ubuntu\\x', '//wsl.localhost/Ubuntu/x'],
    ['\\\\server\\share\\x', '//server/share/x'],
  ])('spells %s as %s', (path, expected) => expect(normalizeWindowsPath(path)).toBe(expected));

  it('keeps a path as it is off Windows', async () => {
    vi.resetModules();
    vi.doMock('@/modules/platform', () => ({ IS_WINDOWS: false }));
    const paths = await import('./paths');
    expect(paths.normalizeHostPath('/home/u/x/')).toBe('/home/u/x/');
    vi.doUnmock('@/modules/platform');
    vi.resetModules();
  });

  it('normalizes on Windows', () => expect(normalizeHostPath('c:\\x\\')).toBe('C:/x'));

  it('finds the distro of a WSL path', () => {
    expect(wslDistroOf('//wsl.localhost/Ubuntu/home/u')).toBe('Ubuntu');
    expect(wslDistroOf('\\\\wsl$\\Ubuntu')).toBe('Ubuntu');
    expect(wslDistroOf('C:/x')).toBeNull();
    expect(wslDistroOf('//wsl.localhost/../Windows')).toBeNull();
    expect(isWslPath('//wsl.localhost/Debian/x')).toBe(true);
    expect(isWslPath('//server/share')).toBe(false);
  });

  it.each([
    ['/mnt/c/dev/x', 'C:/dev/x'],
    ['/mnt/c', 'C:/'],
    ['/mnt/cc/x', '//wsl.localhost/Ubuntu/mnt/cc/x'],
    ['/a/b', '//wsl.localhost/Ubuntu/a/b'],
    ['/', '//wsl.localhost/Ubuntu'],
  ])('reads %s from inside the distro as %s', (path, expected) =>
    expect(linuxToHostPath('Ubuntu', path)).toBe(expected),
  );

  it('names a host path as the distro sees it, or not at all', () => {
    expect(hostToLinuxPath('Ubuntu', 'C:/dev/x')).toBe('/mnt/c/dev/x');
    expect(hostToLinuxPath('Ubuntu', 'C:/')).toBe('/mnt/c');
    expect(hostToLinuxPath('Ubuntu', '\\\\wsl$\\Ubuntu\\home\\u')).toBe('/home/u');
    expect(hostToLinuxPath('ubuntu', '//wsl.localhost/Ubuntu')).toBe('/');
    expect(hostToLinuxPath('Ubuntu', '//wsl.localhost/Debian/home')).toBeNull();
    expect(hostToLinuxPath('Ubuntu', '//server/share')).toBeNull();
  });
});
