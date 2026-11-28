import type { Tab } from '@/modules/navigation';
import type { ProfilesList } from '@/modules/profiles';
import { describe, expect, it } from 'vitest';
import { contextLeaf, profileRuntime } from './useToolsRuntime';

const profiles = {
  profiles: [
    { id: 'pwsh', environment: { kind: 'native' } },
    { id: 'ubuntu', environment: { kind: 'wsl', distro: 'Ubuntu' } },
    { id: 'wsl-default', environment: { kind: 'wsl' } },
  ],
  defaultProfileId: 'ubuntu',
} as unknown as ProfilesList;

function terminal(id: number, spaceId: string, profileId?: string): Tab {
  return {
    id,
    kind: 'terminal',
    spaceId,
    title: 'shell',
    paneTree: { kind: 'leaf', id: id + 1, profileId },
    activeLeafId: id + 1,
  };
}

const editor = (id: number, spaceId: string): Tab => ({
  id,
  kind: 'editor',
  spaceId,
  title: 'a.ts',
  path: 'C:/a.ts',
  dirty: false,
  preview: false,
});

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
    expect(contextLeaf(tab, [tab], {})).toEqual({ leafId: 2, profileId: 'ubuntu' });
  });

  it('uses the last focused pane of the same Space for a tab without a terminal', () => {
    const tabs = [terminal(1, 'a', 'pwsh'), terminal(3, 'b', 'ubuntu'), editor(5, 'a')];
    expect(contextLeaf(tabs[2], tabs, { a: 2, b: 4 })).toEqual({ leafId: 2, profileId: 'pwsh' });
    // Another Space's pane never sets this Space's context.
    expect(contextLeaf(tabs[2], tabs, { b: 4 })).toBeNull();
    expect(contextLeaf(tabs[2], tabs, { a: 4 })).toBeNull();
  });
});
