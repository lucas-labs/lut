// @vitest-environment happy-dom
import { initialNavigationData, useNavigationStore } from '@/modules/navigation';
import { startSessionReconciler } from '@/modules/sessions';
import { useSpaces } from '@/modules/spaces';
import { act, createElement, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTabCloseGuards } from './useTabCloseGuards';

const fake = vi.hoisted(() => ({
  busy: true,
  dispose: vi.fn(),
  archive: vi.fn(),
  archiveGroup: vi.fn(),
  onCheck: null as (() => void) | null,
}));

vi.mock('@/modules/terminal/lib/terminalSessionApi', async (original) => ({
  ...(await original<typeof import('@/modules/terminal/lib/terminalSessionApi')>()),
  disposeSession: fake.dispose,
}));
vi.mock('@/modules/terminal', async (original) => ({
  ...(await original<typeof import('@/modules/terminal')>()),
  leafHasForegroundProcess: async () => {
    const { busy, onCheck } = fake;
    fake.onCheck = null;
    onCheck?.();
    return busy;
  },
}));

type Guards = ReturnType<typeof useTabCloseGuards>;

const store = () => useNavigationStore.getState();
/** The hook's latest result, written after each render. */
const probe: { current: Guards | null } = { current: null };
const guards = () => {
  if (!probe.current) throw new Error('Harness not rendered');
  return probe.current;
};
let root: Root;
let host: HTMLElement;
let stop: () => void = () => {};

function Harness() {
  const tabs = useNavigationStore((s) => s.tabs);
  const activeId = useNavigationStore((s) => s.activeId);
  const result = useTabCloseGuards({
    tabs,
    activeId,
    disposeTab: (id) => store().closeTab(id),
    disposeTabs: (anchorId, plan) => store().closeTabs(anchorId, plan),
    disposeDeletedTabs: () => {},
    archiveSpace: fake.archive,
    archiveGroup: fake.archiveGroup,
  });
  useLayoutEffect(() => {
    probe.current = result;
  });
  return null;
}

beforeEach(async () => {
  useNavigationStore.setState(initialNavigationData());
  store().markBooted();
  stop = startSessionReconciler();
  fake.dispose.mockClear();
  fake.archive.mockClear();
  fake.archiveGroup.mockClear();
  fake.busy = true;
  fake.onCheck = null;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(Harness)));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  stop();
});

describe('closing a terminal tab with a running process', () => {
  it('asks first, and disposes its sessions once on accept', async () => {
    const busyTab = store().newTab();
    const leaf = store().splitActivePane(busyTab, 'row');
    const leaves = [busyTab + 1, leaf];
    await act(async () => {});

    await act(async () => guards().handleClose(busyTab));
    expect(guards().pendingTerminalCloseTab).toBe(busyTab);
    expect(store().tabs.some((t) => t.id === busyTab)).toBe(true);
    expect(fake.dispose).not.toHaveBeenCalled();

    await act(async () => guards().confirmTerminalClose());
    expect(store().tabs.some((t) => t.id === busyTab)).toBe(false);
    expect(fake.dispose.mock.calls.map(([id]) => id).sort()).toEqual([...leaves].sort());
  });

  it('keeps the tab and its sessions when the user cancels', async () => {
    const busyTab = store().newTab();
    await act(async () => {});
    await act(async () => guards().handleClose(busyTab));
    await act(async () => guards().cancelTerminalClose());
    expect(store().tabs.some((t) => t.id === busyTab)).toBe(true);
    expect(fake.dispose).not.toHaveBeenCalled();
  });

  it('closes an idle terminal straight away', async () => {
    fake.busy = false;
    const idle = store().newTab();
    await act(async () => {});
    await act(async () => guards().handleClose(idle));
    expect(guards().pendingTerminalCloseTab).toBeNull();
    expect(store().tabs.some((t) => t.id === idle)).toBe(false);
    expect(fake.dispose).toHaveBeenCalledTimes(1);
  });

  it("asks for a space's last tab too, and leaves the space empty on accept", async () => {
    await act(async () => guards().handleClose(1));
    expect(guards().pendingTerminalCloseTab).toBe(1);
    await act(async () => guards().confirmTerminalClose());
    expect(store().tabs).toEqual([]);
    expect(store().activeId).toBeNull();
  });
});

describe('archiving a Space', () => {
  const space = (id: string) => ({
    id,
    name: id.toUpperCase(),
    root: null,
    toolsFollow: 'pane' as const,
    groupId: 'default',
    createdAt: 1,
    updatedAt: 1,
  });

  beforeEach(() => {
    useSpaces.getState().hydrate([space('a'), space('b')], 'a');
    store().newTabInSpace('b');
  });

  it('asks first when its tabs run a process, and archives on accept', async () => {
    await act(async () => guards().handleArchiveSpace('b'));
    expect(guards().pendingCloseMany).toMatchObject({ kind: 'archive', spaceId: 'b', spaceName: 'B' });
    expect(fake.archive).not.toHaveBeenCalled();

    await act(async () => guards().confirmCloseMany());
    expect(fake.archive).toHaveBeenCalledWith('b', [], expect.any(Function));
    expect(guards().pendingCloseMany).toBeNull();
  });

  it('keeps the Space when the user cancels', async () => {
    await act(async () => guards().handleArchiveSpace('b'));
    await act(async () => guards().cancelCloseMany());
    expect(fake.archive).not.toHaveBeenCalled();
  });

  it('archives an idle Space straight away', async () => {
    fake.busy = false;
    await act(async () => guards().handleArchiveSpace('b'));
    expect(guards().pendingCloseMany).toBeNull();
    expect(fake.archive).toHaveBeenCalledWith('b', [], expect.any(Function));
  });

  it('archives with a check that refuses a program started after the accept', async () => {
    await act(async () => guards().handleArchiveSpace('b'));
    await act(async () => guards().confirmCloseMany());
    const check = fake.archive.mock.calls[0][2] as (tabIds: number[]) => Promise<boolean>;
    const accepted = store()
      .tabs.filter((t) => t.spaceId === 'b')
      .map((t) => t.id);
    await expect(check(accepted)).resolves.toBe(true);
    const started = store().newTabInSpace('b');
    await expect(check([...accepted, started])).resolves.toBe(false);
  });

  it('archives an idle Space with a check that refuses a program started meanwhile', async () => {
    fake.busy = false;
    await act(async () => guards().handleArchiveSpace('b'));
    const check = fake.archive.mock.calls[0][2] as (tabIds: number[]) => Promise<boolean>;
    const ids = store()
      .tabs.filter((t) => t.spaceId === 'b')
      .map((t) => t.id);
    await expect(check(ids)).resolves.toBe(true);
    fake.busy = true;
    await expect(check(ids)).resolves.toBe(false);
  });

  it('checks a tab moved into the Space during the check, and asks when it runs a process', async () => {
    fake.busy = false;
    fake.onCheck = () => {
      store().newTabInSpace('b');
      fake.busy = true;
    };
    await act(async () => guards().handleArchiveSpace('b'));
    expect(guards().pendingCloseMany).toMatchObject({ kind: 'archive', spaceId: 'b' });
    expect(fake.archive).not.toHaveBeenCalled();
  });

  it('checks again and asks when an editor changed while the archive was written', async () => {
    fake.busy = false;
    fake.archive.mockImplementationOnce(async () => {
      fake.busy = true;
      return 'unconfirmed';
    });
    await act(async () => guards().handleArchiveSpace('b'));
    expect(fake.archive).toHaveBeenCalledOnce();
    expect(guards().pendingCloseMany).toMatchObject({ kind: 'archive', spaceId: 'b' });
  });

  it('does not ask for the last Space, which cannot be archived', async () => {
    useSpaces.getState().hydrate([space('b')], 'b');
    await act(async () => guards().handleArchiveSpace('b'));
    expect(guards().pendingCloseMany).toBeNull();
    expect(fake.archive).not.toHaveBeenCalled();
  });
});

describe('archiving a Space group', () => {
  const space = (id: string, groupId: string) => ({
    id,
    name: id.toUpperCase(),
    root: null,
    toolsFollow: 'pane' as const,
    groupId,
    createdAt: 1,
    updatedAt: 1,
  });
  const groups = [
    { id: 'default', name: 'Default' },
    { id: 'work', name: 'Work' },
  ];

  beforeEach(() => {
    useSpaces
      .getState()
      .hydrate([space('a', 'default'), space('w1', 'work'), space('w2', 'work')], 'a', {}, undefined, groups);
    store().newTabInSpace('w2');
  });

  it("asks first when its Spaces' tabs run a process, and archives on accept", async () => {
    await act(async () => guards().handleArchiveGroup('work'));
    expect(guards().pendingCloseMany).toMatchObject({ kind: 'archiveGroup', groupId: 'work', groupName: 'Work' });
    expect(fake.archiveGroup).not.toHaveBeenCalled();

    await act(async () => guards().confirmCloseMany());
    expect(fake.archiveGroup).toHaveBeenCalledWith('work', [], expect.any(Function));
    expect(guards().pendingCloseMany).toBeNull();
  });

  it('archives an idle group straight away', async () => {
    fake.busy = false;
    await act(async () => guards().handleArchiveGroup('work'));
    expect(guards().pendingCloseMany).toBeNull();
    expect(fake.archiveGroup).toHaveBeenCalledWith('work', [], expect.any(Function));
  });

  it('does not ask for the last live group, which cannot be archived', async () => {
    useSpaces.getState().hydrate([space('w1', 'work')], 'w1', {}, undefined, [groups[1]]);
    await act(async () => guards().handleArchiveGroup('work'));
    expect(guards().pendingCloseMany).toBeNull();
    expect(fake.archiveGroup).not.toHaveBeenCalled();
  });

  it('checks a tab opened in the group while the confirmation is checked, and asks again when it runs a process', async () => {
    await act(async () => guards().handleArchiveGroup('work'));
    const opened = { id: 0 };
    fake.onCheck = () => {
      opened.id = store().newTabInSpace('w1');
    };
    await act(async () => guards().confirmCloseMany());
    expect(fake.archiveGroup).not.toHaveBeenCalled();
    expect(guards().pendingCloseMany).toMatchObject({ kind: 'archiveGroup', groupId: 'work' });
    expect((guards().pendingCloseMany as { closeIds: number[] }).closeIds).toContain(opened.id);
  });
});
