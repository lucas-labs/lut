import type { Tab } from '@/modules/navigation';
import type { ProfilesList } from '@/modules/profiles';
import { describe, expect, it } from 'vitest';
import type { SpaceMeta } from './store';
import { contextLeaf, profileRuntime, toolsFolder } from './useToolsContext';

const profiles = {
  profiles: [
    { id: 'pwsh', environment: { kind: 'native' } },
    { id: 'ubuntu', environment: { kind: 'wsl', distro: 'Ubuntu' } },
    { id: 'wsl-default', environment: { kind: 'wsl' } },
  ],
  defaultProfileId: 'ubuntu',
} as unknown as ProfilesList;

function terminal(id: number, spaceId: string, profileId?: string, cwd?: string): Tab {
  return {
    id,
    kind: 'terminal',
    spaceId,
    title: 'shell',
    cwd,
    paneTree: { kind: 'leaf', id: id + 1, profileId, cwd },
    activeLeafId: id + 1,
  };
}

const editor = (id: number, spaceId: string): Tab => ({
  id,
  kind: 'editor',
  spaceId,
  title: 'a.ts',
  path: 'C:/elsewhere/a.ts',
  dirty: false,
  preview: false,
});

function space(id: string, root: string | null, toolsFollow: SpaceMeta['toolsFollow']): SpaceMeta {
  return { id, name: id, root, toolsFollow, groupId: 'default', createdAt: 1, updatedAt: 1 };
}

describe('the tools context', () => {
  it('reads a restored pane runtime from its profile, the default one when it names none', () => {
    expect(profileRuntime(profiles, 'pwsh')).toEqual({ kind: 'host' });
    expect(profileRuntime(profiles, 'ubuntu')).toEqual({ kind: 'wsl', distro: 'Ubuntu' });
    expect(profileRuntime(profiles, undefined)).toEqual({ kind: 'wsl', distro: 'Ubuntu' });
    // Its distro is only known once its shell reports.
    expect(profileRuntime(profiles, 'wsl-default')).toEqual({ kind: 'host' });
    expect(profileRuntime(null, 'ubuntu')).toEqual({ kind: 'host' });
  });

  it('follows the focused pane of a terminal tab', () => {
    const tab = terminal(1, 'a', 'ubuntu');
    expect(contextLeaf(tab, [tab], {})).toMatchObject({ id: 2, profileId: 'ubuntu' });
  });

  it('uses the last focused pane of the same Space for a tab without a terminal', () => {
    const tabs = [terminal(1, 'a', 'pwsh'), terminal(3, 'b', 'ubuntu'), editor(5, 'a')];
    expect(contextLeaf(tabs[2], tabs, { a: 2, b: 4 })).toMatchObject({ id: 2, profileId: 'pwsh' });
    // Another Space's pane never sets this Space's context.
    expect(contextLeaf(tabs[2], tabs, { b: 4 })).toBeNull();
    expect(contextLeaf(tabs[2], tabs, { a: 4 })).toBeNull();
  });
});

describe('the tools folder', () => {
  const home = 'C:/Users/u';
  const follows = space('a', 'C:/dev/app', 'pane');
  const pinned = space('b', '//wsl.localhost/Ubuntu/home/u/api', 'space');
  const tabs = [
    terminal(1, 'a', 'pwsh', 'C:/dev/app/src'),
    terminal(3, 'a', 'ubuntu', '//wsl.localhost/Ubuntu/home/u'),
    terminal(5, 'b', 'ubuntu', '//wsl.localhost/Ubuntu/tmp'),
    editor(7, 'a'),
    editor(9, 'b'),
  ];
  const folder = (active: Tab, s: SpaceMeta, last: Record<string, number> = {}) =>
    toolsFolder({ space: s, leaf: contextLeaf(active, tabs, last), home });

  it("is the focused pane's folder, in its own filesystem", () => {
    expect(folder(tabs[0], follows)).toBe('C:/dev/app/src');
    expect(folder(tabs[1], follows)).toBe('//wsl.localhost/Ubuntu/home/u');
  });

  it("is the Space's last focused pane for an editor, else its root, else home", () => {
    expect(folder(tabs[3], follows, { a: 4 })).toBe('//wsl.localhost/Ubuntu/home/u');
    expect(folder(tabs[3], follows)).toBe('C:/dev/app');
    expect(folder(tabs[3], space('a', null, 'pane'))).toBe(home);
  });

  it('is the root in a Space whose tools follow it, whatever pane has focus', () => {
    expect(folder(tabs[2], pinned)).toBe('//wsl.localhost/Ubuntu/home/u/api');
    expect(folder(tabs[4], pinned, { b: 6 })).toBe('//wsl.localhost/Ubuntu/home/u/api');
    expect(folder(tabs[2], space('b', null, 'space'))).toBe(home);
  });

  it("recomputes from the other Space's setting on a jump, keeping nothing of the previous one", () => {
    const last = { a: 2, b: 6 };
    expect(folder(tabs[4], pinned, last)).toBe('//wsl.localhost/Ubuntu/home/u/api');
    expect(folder(tabs[3], follows, last)).toBe('C:/dev/app/src');
  });
});
