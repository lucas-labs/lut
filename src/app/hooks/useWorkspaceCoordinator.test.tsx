// @vitest-environment happy-dom
import { initialNavigationData, type Tab, useNavigationStore } from '@/modules/navigation';
import { useSpaces } from '@/modules/spaces';
import { act, createElement, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  nextSpace: 0,
  ephemeral: {
    enabled: false,
    startIn: 'ephemeral' as const,
    name: 'Scratch',
    color: null,
    root: '/scratch',
    toolsFollow: 'pane' as const,
  },
}));

vi.mock('@/modules/terminal/lib/terminalSessionApi', () => ({ disposeSession: vi.fn() }));
vi.mock('@tauri-apps/api/core', async () => (await import('@/modules/spaces/lib/fakeSpacesBackend')).tauriCore);
vi.mock('@tauri-apps/api/event', async () => (await import('@/modules/spaces/lib/fakeSpacesBackend')).tauriEvent);
vi.mock('@/modules/spaces/lib/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/modules/spaces/lib/store')>()),
  newSpaceId: () => `new-${++fake.nextSpace}`,
  newGroupId: () => 'gr-new',
}));
vi.mock('@/modules/settings/preferences', () => ({
  usePreferencesStore: { getState: () => ({ ephemeralSpace: fake.ephemeral }) },
}));
const archivingGroups = vi.hoisted(() => new Set<string>());
vi.mock('@/modules/spaces', async () => ({
  ...(await import('@/modules/spaces/lib/useSpaces')),
  ...(await import('@/modules/spaces/lib/ephemeral')),
  ...(await import('@/modules/spaces/lib/groups')),
  useSpacesBoot: () => {},
  bridgeSpaceEvents: () => () => {},
  useSpacePersistence: () => {},
  isArchivingGroup: (id: string) => archivingGroups.has(id),
}));
vi.mock('./useHostDirs', () => ({
  useHostDirs: () => ({ home: '/home', launchCwd: '/home', launchCwdResolved: true }),
}));

const { showSpaces } = await import('@/modules/spaces/lib/fakeSpacesBackend');
const { useWorkspaceCoordinator } = await import('./useWorkspaceCoordinator');

type Coordinator = ReturnType<typeof useWorkspaceCoordinator>;
const probe: { current: Coordinator | null } = { current: null };
/** The coordinator as last rendered. */
const coordinator = () => {
  if (!probe.current) throw new Error('not rendered');
  return probe.current;
};

const nav = () => useNavigationStore.getState();
const spaceIds = () => useSpaces.getState().spaces.map((s) => s.id);
const activeSpace = () => useSpaces.getState().activeId;
const tabsIn = (spaceId: string) => nav().tabs.filter((t) => t.spaceId === spaceId);
const last = <T,>(items: T[]) => items[items.length - 1];

/** A cold terminal tab whose leaf id is its id + 1. */
function terminal(id: number, spaceId: string): Tab {
  return {
    id,
    kind: 'terminal',
    spaceId,
    cold: true,
    title: 'shell',
    paneTree: { kind: 'leaf', id: id + 1 },
    activeLeafId: id + 1,
  };
}

let root: Root;

function Host({ activeCwd }: { activeCwd: string | null }) {
  const result = useWorkspaceCoordinator({ activeCwd });
  useLayoutEffect(() => {
    probe.current = result;
  });
  return null;
}

function render(activeCwd: string | null = '/work') {
  act(() => root.render(createElement(Host, { activeCwd })));
}

/**
 * Spaces `a` (root /a) and `b` (root /b), `a` active; tab 1 in `a`, tabs 3 and 5 in `b`, tab 1 active.
 */
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  fake.nextSpace = 0;
  fake.ephemeral.enabled = false;
  const space = (id: string, root: string) => ({
    id,
    name: id.toUpperCase(),
    root,
    toolsFollow: 'pane' as const,
    groupId: 'default',
    createdAt: 0,
    updatedAt: 0,
  });
  await showSpaces([space('a', '/a'), space('b', '/b')], 'a');
  useNavigationStore.setState({
    ...initialNavigationData(),
    tabs: [terminal(1, 'a'), terminal(3, 'b'), terminal(5, 'b')],
    activeId: 1,
    nextId: 7,
    activeSpaceId: 'a',
    booted: true,
  });
  root = createRoot(document.createElement('div'));
});

afterEach(() => {
  act(() => root.unmount());
  probe.current = null;
});

describe('useWorkspaceCoordinator', () => {
  it('follows a space switch with its last tab', () => {
    render();
    act(() => coordinator().switchSpace('b'));
    expect(nav().activeId).toBe(5);
    expect(nav().activeSpaceId).toBe('b');
  });

  it('keeps the tab a jump activated in the space it switched to', () => {
    render();
    act(() => coordinator().jumpToTab(3));
    expect(activeSpace()).toBe('b');
    expect(nav().activeId).toBe(3);
  });

  it('opens a new space at the active directory, with a tab', () => {
    render('/work');
    act(() => void coordinator().newSpace());
    const created = last(useSpaces.getState().spaces);
    expect(created).toMatchObject({ id: 'new-1', name: 'Space 3', root: '/work' });
    expect(activeSpace()).toBe('new-1');
    const [tab] = tabsIn('new-1');
    expect(tab).toMatchObject({ kind: 'terminal', cwd: '/work' });
    expect(nav().activeId).toBe(tab.id);
  });

  it('roots a new space at home when there is no active directory', () => {
    render(null);
    act(() => void coordinator().newSpace());
    expect(last(useSpaces.getState().spaces)?.root).toBe('/home');
    expect(tabsIn('new-1')[0]).toMatchObject({ cwd: '/home' });
  });

  it("opens a new tab in the active Space's root, else in the profile's starting directory", () => {
    render('/work/elsewhere');
    expect(coordinator().newTabCwd()).toBe('/a');
    act(() => useSpaces.getState().setActive('b'));
    expect(coordinator().newTabCwd()).toBe('/b');
    act(() => useSpaces.getState().setRoot('b', null));
    expect(coordinator().newTabCwd()).toBeUndefined();
  });

  it('deletes no Space of a group while it is archived', () => {
    render();
    archivingGroups.add('default');
    act(() => coordinator().deleteSpace('a'));
    archivingGroups.clear();
    expect(spaceIds()).toEqual(['a', 'b']);
  });

  it('deletes a space with its tabs and moves to the next one', () => {
    render();
    act(() => coordinator().deleteSpace('a'));
    expect(spaceIds()).toEqual(['b']);
    expect(activeSpace()).toBe('b');
    expect(tabsIn('a')).toEqual([]);
    expect(tabsIn('b').map((t) => t.id)).toEqual([3, 5]);
  });

  it('opens a tab at a space root without leaving the active one', () => {
    render();
    act(() => coordinator().newTabInSpace('b'));
    expect(last(tabsIn('b'))).toMatchObject({ cold: true, cwd: '/b' });
    expect(nav().activeId).toBe(1);
    expect(activeSpace()).toBe('a');
  });

  it('stays in the active space when a moved tab leaves it, even empty', () => {
    render();
    act(() => coordinator().moveTabToSpace(3, 'a'));
    expect(activeSpace()).toBe('a');
    act(() => coordinator().moveTabToSpace(1, 'b'));
    expect(activeSpace()).toBe('a');
    expect(nav().activeId).toBe(3);
    act(() => coordinator().moveTabToSpace(3, 'b'));
    expect(activeSpace()).toBe('a');
    expect(tabsIn('a')).toEqual([]);
    expect(nav().activeId).toBeNull();
  });

  it('stays in the active space when a reordered tab crosses into another', () => {
    render();
    act(() => coordinator().reorderTab(1, 3, 'bottom'));
    expect(activeSpace()).toBe('a');
    expect(tabsIn('b').map((t) => t.id)).toEqual([3, 1, 5]);
    expect(nav().activeId).toBeNull();
  });

  it("shows an empty space empty, never with another space's tab", () => {
    render();
    act(() => coordinator().moveTabToSpace(1, 'b'));
    act(() => coordinator().switchSpace('b'));
    expect(nav().activeId).toBe(5);
    act(() => coordinator().switchSpace('a'));
    expect(nav().activeId).toBeNull();
  });

  it('activates a tab opened in the empty active space', () => {
    render();
    act(() => coordinator().moveTabToSpace(1, 'b'));
    let opened = 0;
    act(() => {
      opened = nav().newTab();
    });
    expect(nav().activeId).toBe(opened);
    expect(tabsIn('a').map((t) => t.id)).toEqual([opened]);
  });

  it('deletes a space into an empty one without opening a tab there', () => {
    render();
    act(() => coordinator().moveTabToSpace(1, 'b'));
    act(() => coordinator().switchSpace('b'));
    act(() => coordinator().deleteSpace('b'));
    expect(activeSpace()).toBe('a');
    expect(nav().tabs).toEqual([]);
    expect(nav().activeId).toBeNull();
  });

  it('cycles spaces in order and wraps around', () => {
    render();
    act(() => coordinator().cycleSpace(-1));
    expect(activeSpace()).toBe('b');
    act(() => coordinator().cycleSpace(1));
    expect(activeSpace()).toBe('a');
    act(() => coordinator().deleteSpace('b'));
    act(() => coordinator().cycleSpace(1));
    expect(activeSpace()).toBe('a');
  });

  describe('with Space groups', () => {
    const work = (id: string) => ({
      id,
      name: id.toUpperCase(),
      root: `/${id}`,
      toolsFollow: 'pane' as const,
      groupId: 'work',
      createdAt: 0,
      updatedAt: 0,
    });

    beforeEach(async () => {
      const { spaces } = useSpaces.getState();
      await showSpaces([...spaces, work('w1'), work('w2')], 'a', {}, undefined, [
        { id: 'default', name: 'Default' },
        { id: 'work', name: 'Work' },
      ]);
      nav().replaceTabs([...nav().tabs, terminal(7, 'w1'), terminal(9, 'w2')], 1);
    });

    it("cycles and names new Spaces within the active group's", () => {
      render();
      act(() => coordinator().cycleSpace(1));
      expect(activeSpace()).toBe('b');
      act(() => coordinator().cycleSpace(1));
      expect(activeSpace()).toBe('a');
      act(() => void coordinator().newSpace());
      expect(last(useSpaces.getState().spaces)).toMatchObject({ name: 'Space 3', groupId: 'default' });
    });

    it('activates a group on its last active Space, else its first, and keeps every session', () => {
      render();
      act(() => coordinator().activateGroup('work'));
      expect(activeSpace()).toBe('w1');
      act(() => coordinator().switchSpace('w2'));
      act(() => coordinator().activateGroup('default'));
      expect(activeSpace()).toBe('a');
      act(() => coordinator().activateGroup('work'));
      expect(activeSpace()).toBe('w2');
      // Changing groups closes nothing.
      expect(nav().tabs.map((t) => t.id)).toEqual([1, 3, 5, 7, 9]);
    });

    it('gives a new group a new Space with a tab, or the ephemeral Space when it is on', () => {
      render('/work');
      act(() => coordinator().createGroup('Side'));
      const made = last(useSpaces.getState().spaces);
      expect(made).toMatchObject({ name: 'Space 1', groupId: 'gr-new', root: '/work' });
      expect(activeSpace()).toBe(made.id);
      expect(tabsIn(made.id)).toHaveLength(1);

      fake.ephemeral.enabled = true;
      useSpaces.setState({ groups: [...useSpaces.getState().groups, { id: 'empty', name: 'Empty' }] });
      act(() => coordinator().activateGroup('empty'));
      const ephemeral = last(useSpaces.getState().spaces);
      expect(ephemeral).toMatchObject({ name: 'Scratch', groupId: 'empty', ephemeral: { name: 'Scratch' } });
      expect(activeSpace()).toBe(ephemeral.id);
      expect(tabsIn(ephemeral.id)[0]).toMatchObject({ cwd: '/scratch' });
    });
  });
});
