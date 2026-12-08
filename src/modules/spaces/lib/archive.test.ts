import { initialNavigationData, useNavigationStore } from '@/modules/navigation';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { freshTerminalTab } from './serialize';

const store = vi.hoisted(() => ({
  saveSpacesList: vi.fn(async (_spaces: unknown) => {}),
  saveGroups: vi.fn(async (_id: unknown) => {}),
  saveActiveGroupId: vi.fn(async (_id: unknown) => {}),
  saveState: vi.fn(async (_id: string, _state: unknown) => {}),
  deleteSpaceData: vi.fn(async () => {}),
  canSaveSpaces: vi.fn(() => true),
  flushSpacesStore: vi.fn(async () => {}),
}));
vi.mock('./store', () => ({ ...store, newSpaceId: () => 'sp-new' }));
const authorize = vi.hoisted(() => ({ gate: null as Promise<void> | null }));
vi.mock('@/modules/workspace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/modules/workspace')>()),
  workspaceNative: { workspaceAuthorize: async () => authorize.gate ?? undefined },
}));

const { archiveSpace, unarchiveSpace } = await import('./archive');
const { useSpaces } = await import('./useSpaces');
const { seedActiveTab, writtenActiveTab } = await import('./useSpacePersistence');

let next = 100;
const allocId = () => ++next;
const nav = () => useNavigationStore.getState();
const base = {
  root: null,
  toolsFollow: 'pane' as const,
  groupId: 'default',
  createdAt: 0,
  updatedAt: 0,
};

beforeEach(() => {
  vi.clearAllMocks();
  authorize.gate = null;
  useSpaces.getState().hydrate(
    [
      { ...base, id: 'eph', name: 'Scratch', ephemeral: { name: 'Scratch' } },
      { ...base, id: 'a', name: 'A' },
      { ...base, id: 'b', name: 'B' },
    ],
    'b',
  );
  const tabs = [
    freshTerminalTab('a', 'C:/a', allocId),
    freshTerminalTab('b', 'C:/b1', allocId),
    freshTerminalTab('b', 'C:/b2', allocId),
  ];
  useNavigationStore.setState({
    ...initialNavigationData(),
    tabs,
    activeId: tabs[2].id,
    activeSpaceId: 'b',
  });
});

const listed = () => useSpaces.getState().spaces.map((s) => s.id);
const archivedIds = () => useSpaces.getState().archived.spaces.map((s) => s.id);
const lastSavedList = () =>
  store.saveSpacesList.mock.lastCall?.[0] as { id: string; archived?: true }[];

describe('archiving a Space', () => {
  it('saves its state, keeps it marked in the saved list, and closes its tabs', async () => {
    await expect(archiveSpace('b')).resolves.toBe(true);
    expect(store.saveState).toHaveBeenCalledWith('b', {
      tabs: [
        expect.objectContaining({ kind: 'terminal' }),
        expect.objectContaining({ kind: 'terminal' }),
      ],
      activeTabIndex: 1,
    });
    expect(lastSavedList().map((s) => [s.id, s.archived])).toEqual([
      ['eph', undefined],
      ['a', undefined],
      ['b', true],
    ]);
    expect(store.flushSpacesStore).toHaveBeenCalled();
    expect(listed()).toEqual(['eph', 'a']);
    expect(archivedIds()).toEqual(['b']);
    expect(nav().tabs.map((t) => t.spaceId)).toEqual(['a']);
  });

  it('makes another Space active when it was the active one', async () => {
    await archiveSpace('b');
    expect(useSpaces.getState().activeId).toBe('eph');
    expect(store.saveGroups).not.toHaveBeenCalled();
  });

  it('refuses the ephemeral Space and the last Space', async () => {
    await expect(archiveSpace('eph')).resolves.toBe(false);
    useSpaces.getState().hydrate([{ ...base, id: 'b', name: 'B' }], 'b');
    await expect(archiveSpace('b')).resolves.toBe(false);
    expect(nav().tabs).toHaveLength(3);
    expect(store.saveState).not.toHaveBeenCalled();
  });

  it('keeps the saved active tab of a Space that is not the active one', async () => {
    useSpaces.getState().setActive('a');
    seedActiveTab('b', 1);
    await archiveSpace('b');
    expect(store.saveState).toHaveBeenCalledWith(
      'b',
      expect.objectContaining({ activeTabIndex: 1 }),
    );
  });

  it('leaves the Space and its tabs when its state cannot be saved', async () => {
    store.saveState.mockRejectedValueOnce(new Error('disk full'));
    await expect(archiveSpace('b')).resolves.toBe(false);
    expect(listed()).toEqual(['eph', 'a', 'b']);
    expect(archivedIds()).toEqual([]);
    expect(nav().tabs).toHaveLength(3);
    expect(store.saveSpacesList).not.toHaveBeenCalled();
  });

  it('puts the Space back, listed and active, when the list cannot be written', async () => {
    store.flushSpacesStore.mockRejectedValueOnce(new Error('disk full'));
    await expect(archiveSpace('b')).resolves.toBe(false);
    expect(listed()).toEqual(['eph', 'a', 'b']);
    expect(archivedIds()).toEqual([]);
    expect(useSpaces.getState().activeId).toBe('b');
    expect(nav().tabs).toHaveLength(3);
    expect(lastSavedList().map((s) => [s.id, s.archived])).toEqual([
      ['eph', undefined],
      ['a', undefined],
      ['b', undefined],
    ]);
  });

  it('saves again when a tab moves into the Space during the save, and closes it saved', async () => {
    store.saveState.mockImplementationOnce(async () => {
      nav().newTabInSpace('b', 'C:/b3');
    });
    await expect(archiveSpace('b')).resolves.toBe(true);
    expect(store.saveState).toHaveBeenCalledTimes(2);
    expect((store.saveState.mock.lastCall?.[1] as { tabs: unknown[] }).tabs).toHaveLength(3);
    expect(useSpaces.getState().archived.states.get('b')?.tabs).toHaveLength(3);
    expect(nav().tabs.map((t) => t.spaceId)).toEqual(['a']);
  });

  it('keeps Spaces created and choices made while the list was written when it fails', async () => {
    store.flushSpacesStore.mockImplementationOnce(async () => {
      useSpaces.getState().create({ name: 'C', root: null });
      useSpaces.getState().setActive('a');
      throw new Error('disk full');
    });
    await expect(archiveSpace('b')).resolves.toBe(false);
    expect(listed()).toEqual(['eph', 'a', 'b', 'sp-new']);
    expect(archivedIds()).toEqual([]);
    expect(useSpaces.getState().activeId).toBe('a');
    expect(nav().tabs).toHaveLength(3);
  });

  it('refuses to unarchive the Space until its archive ends', async () => {
    let release = () => {};
    store.flushSpacesStore.mockImplementationOnce(
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    const archiving = archiveSpace('b');
    await vi.waitFor(() => expect(archivedIds()).toEqual(['b']));
    await expect(unarchiveSpace('b')).resolves.toBe(false);
    release();
    await expect(archiving).resolves.toBe(true);
    expect(archivedIds()).toEqual(['b']);
    expect(nav().tabs.map((t) => t.spaceId)).toEqual(['a']);
  });

  it('refuses when lut saves nothing this session, keeping the Space and its tabs', async () => {
    store.canSaveSpaces.mockReturnValueOnce(false);
    await expect(archiveSpace('b')).resolves.toBe(false);
    expect(listed()).toEqual(['eph', 'a', 'b']);
    expect(nav().tabs).toHaveLength(3);
  });
});

describe('unarchiving a Space', () => {
  it('restores its tabs and cwds at the end, shows it again, and leaves the active Space', async () => {
    await archiveSpace('a');
    await expect(unarchiveSpace('a')).resolves.toBe(true);
    expect(listed()).toEqual(['eph', 'b', 'a']);
    expect(archivedIds()).toEqual([]);
    expect(useSpaces.getState().activeId).toBe('b');
    const restored = nav().tabs.filter((t) => t.spaceId === 'a');
    expect(restored).toEqual([expect.objectContaining({ kind: 'terminal', cwd: 'C:/a' })]);
    expect(lastSavedList().every((s) => s.archived === undefined)).toBe(true);
  });

  it('keeps its saved active tab for the next save', async () => {
    await archiveSpace('b');
    seedActiveTab('b', 0);
    await unarchiveSpace('b');
    expect(writtenActiveTab('b')).toBe(1);
  });

  it('stops when the Space is archived again before its restore finishes, leaving its saved state', async () => {
    await archiveSpace('a');
    store.saveState.mockClear();
    let release = () => {};
    authorize.gate = new Promise((resolve) => {
      release = resolve;
    });
    const unarchiving = unarchiveSpace('a');
    await expect(archiveSpace('a')).resolves.toBe(true);
    release();
    await expect(unarchiving).resolves.toBe(false);
    expect(archivedIds()).toEqual(['a']);
    expect(useSpaces.getState().archived.states.get('a')?.tabs).toHaveLength(1);
    expect(nav().tabs.some((t) => t.spaceId === 'a')).toBe(false);
    expect(store.saveState).not.toHaveBeenCalled();
  });

  it('does nothing for a Space that is not archived', async () => {
    await expect(unarchiveSpace('a')).resolves.toBe(false);
    expect(nav().tabs).toHaveLength(3);
  });
});
