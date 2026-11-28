// @vitest-environment happy-dom
import { act, createElement, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  authorize: vi.fn(async (_path: string) => {}),
}));

vi.mock('@tauri-apps/api/path', () => ({ homeDir: async () => 'c:\\Users\\me\\' }));
vi.mock('@/modules/workspace', async () => ({
  normalizeHostPath: (await import('@/modules/workspace/paths')).normalizeWindowsPath,
  workspaceNative: {
    workspaceAuthorize: fake.authorize,
    workspaceCurrentDir: async () => 'C:/launch',
  },
}));

const { useHostDirs } = await import('./useHostDirs');

const probe: { current: ReturnType<typeof useHostDirs> | null } = { current: null };

function Host() {
  const result = useHostDirs();
  useLayoutEffect(() => {
    probe.current = result;
  });
  return null;
}

let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement('div'));
});

afterEach(() => act(() => root.unmount()));

it('resolves home as a host path, authorizes it, and reads the launch folder', async () => {
  await act(async () => root.render(createElement(Host)));
  expect(probe.current).toEqual({
    home: 'C:/Users/me',
    launchCwd: 'C:/launch',
    launchCwdResolved: true,
  });
  expect(fake.authorize).toHaveBeenCalledWith('C:/Users/me');
});
