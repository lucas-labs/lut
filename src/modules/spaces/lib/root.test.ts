import { beforeEach, expect, it, vi } from 'vitest';

const folders = vi.hoisted(() => new Set<string>());
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command: string, args: { path: string }) => {
    if (command !== 'fs_stat') throw new Error(command);
    if (!folders.has(args.path)) throw new Error('not found');
    return { kind: 'dir' };
  }),
}));
vi.mock('@/modules/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/modules/platform')>()),
  IS_WINDOWS: true,
}));

const { readRoot } = await import('./root');

beforeEach(() => folders.clear());

it('gives a folder in the host spelling', async () => {
  folders.add('C:\\code\\lut');
  expect(await readRoot(' C:\\code\\lut ')).toBe('C:/code/lut');
});

it('reads empty as no root', async () => {
  expect(await readRoot('   ')).toBeNull();
});

it('says when there is no folder at the path', async () => {
  expect(await readRoot('C:/nowhere')).toBe('missing');
});
