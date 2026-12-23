import {
  initialNavigationData,
  registerDirtyContentProvider,
  useNavigationStore,
} from '@/modules/navigation';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { freshTerminalTab } from './serialize';

vi.mock('@tauri-apps/api/core', async () => (await import('./fakeSpacesBackend')).tauriCore);
vi.mock('@tauri-apps/api/event', async () => (await import('./fakeSpacesBackend')).tauriEvent);
vi.mock('./store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./store')>()),
  newSpaceId: () => 'sp-new',
}));
const authorize = vi.hoisted(() => ({ gate: null as Promise<void> | null }));
vi.mock('@/modules/workspace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/modules/workspace')>()),
  workspaceNative: { workspaceAuthorize: async () => authorize.gate ?? undefined },
}));

const { savedGroups, savedSpaces, spacesBackend, stateSaves } = await import('./fakeSpacesBackend');
const { loadAll } = await import('./store');
const { archiveGroup, archiveSpace, unarchiveGroup, unarchiveSpace } = await import('./archive');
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

type SpaceMeta = import('./store').SpaceMeta;
type SpaceGroup = import('./store').SpaceGroup;
type ArchivedSpaces = import('./useSpaces').ArchivedSpaces;

/** Starts with these Spaces saved, the ephemeral one shown in this window only. */
async function start(
  spaces: SpaceMeta[],
  activeId: string,
  archived: ArchivedSpaces = { spaces: [], states: new Map() },
  groups: SpaceGroup[] = [{ id: 'default', name: 'Default' }],
  blocked = false,
) {
  spacesBackend.reset({
    spaces: [...spaces.filter((s) => !s.ephemeral), ...archived.spaces],
    groups,
  });
  spacesBackend.blocked = blocked;
  await loadAll();
  useSpaces.getState().hydrate(spaces, activeId, {}, archived, groups);
}

const threeSpaces = (): SpaceMeta[] => [
  { ...base, id: 'eph', name: 'Scratch', ephemeral: { name: 'Scratch' } },
  { ...base, id: 'a', name: 'A' },
  { ...base, id: 'b', name: 'B' },
];

beforeEach(async () => {
  dirty.clear();
  authorize.gate = null;
  await start(threeSpaces(), 'b');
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
/** The tabs an editor holds unsaved changes in. */
const dirty = new Set<number>();
registerDirtyContentProvider((tab) => dirty.has(tab.id));
const archivedIds = () => useSpaces.getState().archived.spaces.map((s) => s.id);
const savedMarks = () => savedSpaces().map((s) => [s.id, s.archived]);
/** Refuses the next batch, as a failed write would. */
const failNextWrite = () =>
  spacesBackend.beforeApply.push(() => {
    throw new Error('disk full');
  });
/** Fails the next flush, running `meanwhile` first. */
const failNextFlush = (meanwhile = () => {}) =>
  spacesBackend.beforeFlush.push(() => {
    meanwhile();
    throw new Error('disk full');
  });
/** Holds the next flush until the returned function is called. */
function holdNextFlush(): () => void {
  let release = () => {};
  spacesBackend.beforeFlush.push(() => new Promise<void>((resolve) => (release = resolve)));
  return () => release();
}

describe('archiving a Space', () => {
  it('saves its state, keeps it marked in the saved list, and closes its tabs', async () => {
    await expect(archiveSpace('b')).resolves.toBe('archived');
    expect(stateSaves()).toEqual([
      {
        id: 'b',
        state: {
          tabs: [
            expect.objectContaining({ kind: 'terminal' }),
            expect.objectContaining({ kind: 'terminal' }),
          ],
          activeTabIndex: 1,
        },
      },
    ]);
    expect(savedMarks()).toEqual([
      ['a', undefined],
      ['b', true],
    ]);
    expect(spacesBackend.flushes).toBe(1);
    expect(listed()).toEqual(['eph', 'a']);
    expect(archivedIds()).toEqual(['b']);
    expect(nav().tabs.map((t) => t.spaceId)).toEqual(['a']);
  });

  it('makes another Space active when it was the active one', async () => {
    await archiveSpace('b');
    expect(useSpaces.getState().activeId).toBe('eph');
    expect(savedGroups()[0].activeId).toBeUndefined();
  });

  it('refuses the ephemeral Space and the last Space', async () => {
    await expect(archiveSpace('eph')).resolves.toBe('failed');
    await start([{ ...base, id: 'b', name: 'B' }], 'b');
    await expect(archiveSpace('b')).resolves.toBe('failed');
    expect(nav().tabs).toHaveLength(3);
    expect(stateSaves()).toEqual([]);
  });

  it('keeps the saved active tab of a Space that is not the active one', async () => {
    useSpaces.getState().setActive('a');
    seedActiveTab('b', 1);
    await archiveSpace('b');
    expect(stateSaves()[0]).toMatchObject({ id: 'b', state: { activeTabIndex: 1 } });
  });

  it('leaves the Space and its tabs when its state cannot be saved', async () => {
    failNextWrite();
    await expect(archiveSpace('b')).resolves.toBe('failed');
    expect(listed()).toEqual(['eph', 'a', 'b']);
    expect(archivedIds()).toEqual([]);
    expect(nav().tabs).toHaveLength(3);
    expect(spacesBackend.applied).toEqual([]);
  });

  it('puts the Space back, listed and active, when the list cannot be written', async () => {
    failNextFlush();
    await expect(archiveSpace('b')).resolves.toBe('failed');
    expect(listed()).toEqual(['eph', 'a', 'b']);
    expect(archivedIds()).toEqual([]);
    expect(useSpaces.getState().activeId).toBe('b');
    expect(nav().tabs).toHaveLength(3);
    await vi.waitFor(() =>
      expect(savedMarks()).toEqual([
        ['a', undefined],
        ['b', undefined],
      ]),
    );
  });

  it('saves again when a tab moves into the Space during the save, and closes it saved', async () => {
    spacesBackend.beforeApply.push(() => {
      nav().newTabInSpace('b', 'C:/b3');
    });
    await expect(archiveSpace('b')).resolves.toBe('archived');
    expect(stateSaves()).toHaveLength(2);
    expect(stateSaves()[1].state.tabs).toHaveLength(3);
    expect(useSpaces.getState().archived.states.get('b')?.tabs).toHaveLength(3);
    expect(nav().tabs.map((t) => t.spaceId)).toEqual(['a']);
  });

  it('keeps Spaces created and choices made while the list was written when it fails', async () => {
    failNextFlush(() => {
      useSpaces.getState().create({ name: 'C', root: null });
      useSpaces.getState().setActive('a');
    });
    await expect(archiveSpace('b')).resolves.toBe('failed');
    expect(listed()).toEqual(['eph', 'a', 'b', 'sp-new']);
    expect(archivedIds()).toEqual([]);
    expect(useSpaces.getState().activeId).toBe('a');
    expect(nav().tabs).toHaveLength(3);
  });

  it('refuses to unarchive the Space until its archive ends', async () => {
    const release = holdNextFlush();
    const archiving = archiveSpace('b');
    await vi.waitFor(() => expect(archivedIds()).toEqual(['b']));
    await expect(unarchiveSpace('b')).resolves.toBe(false);
    release();
    await expect(archiving).resolves.toBe('archived');
    expect(archivedIds()).toEqual(['b']);
    expect(nav().tabs.map((t) => t.spaceId)).toEqual(['a']);
  });

  it('stops, keeping the Space, when an editor has changes the user did not accept closing', async () => {
    const [, b1, b2] = nav().tabs;
    dirty.add(b1.id);
    await expect(archiveSpace('b')).resolves.toBe('unconfirmed');
    expect(listed()).toEqual(['eph', 'a', 'b']);
    // Accepted: it closes with the others.
    await expect(archiveSpace('b', [b1.id])).resolves.toBe('archived');
    expect(nav().tabs.some((t) => t.id === b2.id)).toBe(false);
  });

  it('lists the Space again when an editor is changed while the list is written', async () => {
    spacesBackend.beforeFlush.push(() => {
      dirty.add(nav().tabs[1].id);
    });
    await expect(archiveSpace('b')).resolves.toBe('unconfirmed');
    expect(listed()).toEqual(['eph', 'a', 'b']);
    expect(archivedIds()).toEqual([]);
    expect(nav().tabs).toHaveLength(3);
  });

  it('lists the Space again when a program not accepted runs once the list is written', async () => {
    const programs = vi.fn(async (_tabIds: number[]) => false);
    const tabIds = nav()
      .tabs.filter((t) => t.spaceId === 'b')
      .map((t) => t.id);
    await expect(archiveSpace('b', [], programs)).resolves.toBe('unconfirmed');
    expect(programs).toHaveBeenCalledWith(tabIds);
    expect(listed()).toEqual(['eph', 'a', 'b']);
    expect(archivedIds()).toEqual([]);
    expect(nav().tabs).toHaveLength(3);
  });

  it('refuses when lut saves nothing this session, keeping the Space and its tabs', async () => {
    await start(threeSpaces(), 'b', undefined, undefined, true);
    await expect(archiveSpace('b')).resolves.toBe('failed');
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
    expect(savedSpaces().every((s) => s.archived === undefined)).toBe(true);
  });

  it('keeps its saved active tab for the next save', async () => {
    await archiveSpace('b');
    seedActiveTab('b', 0);
    await unarchiveSpace('b');
    expect(writtenActiveTab('b')).toBe(1);
  });

  it('stops when the Space is archived again before its restore finishes, leaving its saved state', async () => {
    await archiveSpace('a');
    const saves = stateSaves().length;
    let release = () => {};
    authorize.gate = new Promise((resolve) => {
      release = resolve;
    });
    const unarchiving = unarchiveSpace('a');
    await expect(archiveSpace('a')).resolves.toBe('archived');
    release();
    await expect(unarchiving).resolves.toBe(false);
    expect(archivedIds()).toEqual(['a']);
    expect(useSpaces.getState().archived.states.get('a')?.tabs).toHaveLength(1);
    expect(nav().tabs.some((t) => t.spaceId === 'a')).toBe(false);
    expect(stateSaves()).toHaveLength(saves);
  });

  it('does nothing for a Space that is not archived', async () => {
    await expect(unarchiveSpace('a')).resolves.toBe(false);
    expect(nav().tabs).toHaveLength(3);
  });
});

describe('archiving a Space group', () => {
  const groups = [
    { id: 'default', name: 'Default' },
    { id: 'work', name: 'Work' },
  ];
  const leave = vi.fn((_groupId: string) => useSpaces.getState().setActive('a'));

  beforeEach(async () => {
    leave.mockClear();
    await start(
      [
        { ...base, id: 'a', name: 'A' },
        { ...base, id: 'w1', name: 'W1', groupId: 'work' },
        { ...base, id: 'eph', name: 'Scratch', groupId: 'work', ephemeral: { name: 'Scratch' } },
        { ...base, id: 'w2', name: 'W2', groupId: 'work' },
      ],
      'a',
      {
        spaces: [{ ...base, id: 'old', name: 'Old', groupId: 'work', archived: true }],
        states: new Map(),
      },
      groups,
    );
    const tabs = [
      freshTerminalTab('a', 'C:/a', allocId),
      freshTerminalTab('w1', 'C:/w1', allocId),
      freshTerminalTab('eph', 'C:/eph', allocId),
      freshTerminalTab('w2', 'C:/w2', allocId),
    ];
    useNavigationStore.setState({
      ...initialNavigationData(),
      tabs,
      activeId: tabs[0].id,
      activeSpaceId: 'a',
    });
  });

  const groupMarks = () => useSpaces.getState().groups.map((g) => [g.id, g.archived]);

  it('archives the saved Spaces unmarked with the group, closing their tabs and the ephemeral Space', async () => {
    await expect(archiveGroup('work', leave)).resolves.toBe('archived');
    expect(stateSaves().map(({ id }) => id)).toEqual(['w1', 'w2']);
    expect(listed()).toEqual(['a']);
    expect(useSpaces.getState().archived.spaces.map((s) => [s.id, s.archived])).toEqual([
      ['w1', undefined],
      ['w2', undefined],
      ['old', true],
    ]);
    expect(groupMarks()).toEqual([
      ['default', undefined],
      ['work', true],
    ]);
    expect(savedGroups()[1]).toMatchObject({ id: 'work', archived: true });
    expect(nav().tabs.map((t) => t.spaceId)).toEqual(['a']);
    expect(leave).not.toHaveBeenCalled();
  });

  it('leaves the group first when it is the active one', async () => {
    useSpaces.getState().setActive('w2');
    await expect(archiveGroup('work', leave)).resolves.toBe('archived');
    expect(leave).toHaveBeenCalledWith('work');
    expect(useSpaces.getState().activeId).toBe('a');
    expect(groupMarks()[1]).toEqual(['work', true]);
  });

  it('refuses the last live group', async () => {
    await archiveGroup('work', leave);
    await expect(archiveGroup('default', leave)).resolves.toBe('failed');
    expect(listed()).toEqual(['a']);
  });

  it('leaves the group, its Spaces and their tabs when a state cannot be saved', async () => {
    failNextWrite();
    await expect(archiveGroup('work', leave)).resolves.toBe('failed');
    expect(listed()).toEqual(['a', 'w1', 'eph', 'w2']);
    expect(groupMarks()[1]).toEqual(['work', undefined]);
    expect(nav().tabs).toHaveLength(4);
  });

  it('puts the group and its Spaces back when the list cannot be written', async () => {
    failNextFlush();
    await expect(archiveGroup('work', leave)).resolves.toBe('failed');
    expect(listed().sort()).toEqual(['a', 'eph', 'w1', 'w2']);
    expect(archivedIds()).toEqual(['old']);
    expect(groupMarks()[1]).toEqual(['work', undefined]);
    expect(nav().tabs).toHaveLength(4);
  });

  it('unarchives the group with the Spaces archived with it, and their tabs, leaving the active one', async () => {
    await archiveGroup('work', leave);
    await expect(unarchiveGroup('work')).resolves.toBe(true);
    expect(groupMarks()[1]).toEqual(['work', undefined]);
    expect(listed()).toEqual(['a', 'w1', 'w2']);
    expect(archivedIds()).toEqual(['old']);
    expect(nav().tabs.map((t) => t.spaceId)).toEqual(['a', 'w1', 'w2']);
    expect(useSpaces.getState().activeId).toBe('a');
    await expect(unarchiveGroup('work')).resolves.toBe(false);
  });

  it('leaves out the tabs of a Space deleted while the group is unarchived', async () => {
    await archiveGroup('work', leave);
    let release = () => {};
    authorize.gate = new Promise((resolve) => {
      release = resolve;
    });
    const unarchiving = unarchiveGroup('work');
    spacesBackend.applyFrom('window-2', [
      { op: 'remove', list: 'spaces', id: 'w1' },
      { op: 'removeState', id: 'w1' },
    ]);
    release();
    await expect(unarchiving).resolves.toBe(true);
    expect(listed()).toEqual(['a', 'w2']);
    expect(nav().tabs.map((t) => t.spaceId)).toEqual(['a', 'w2']);
  });

  it('saves a Space again when a tab opens in it while another Space is written', async () => {
    const openInW1 = (ops: { op: string; id?: string }[]) => {
      if (ops[0].id === 'w2' && nav().tabs.filter((t) => t.spaceId === 'w1').length === 1)
        nav().newTabInSpace('w1');
    };
    spacesBackend.beforeApply.push(openInW1, openInW1, openInW1);
    await expect(archiveGroup('work', leave)).resolves.toBe('archived');
    const w1Saves = stateSaves().filter(({ id }) => id === 'w1');
    expect(w1Saves).toHaveLength(2);
    expect(w1Saves[1].state.tabs).toHaveLength(2);
    expect(nav().tabs.map((t) => t.spaceId)).toEqual(['a']);
  });

  it('refuses to unarchive the group until its archive ends', async () => {
    const release = holdNextFlush();
    const archiving = archiveGroup('work', leave);
    await vi.waitFor(() => expect(groupMarks()[1]).toEqual(['work', true]));
    await expect(unarchiveGroup('work')).resolves.toBe(false);
    release();
    await expect(archiving).resolves.toBe('archived');
    expect(nav().tabs.map((t) => t.spaceId)).toEqual(['a']);
    await expect(unarchiveGroup('work')).resolves.toBe(true);
  });

  it('refuses to archive or unarchive one of its Spaces until its archive ends', async () => {
    let release = () => {};
    spacesBackend.beforeApply.push(() => new Promise<void>((resolve) => (release = resolve)));
    const archiving = archiveGroup('work', leave);
    await expect(archiveSpace('w2')).resolves.toBe('failed');
    await expect(unarchiveSpace('old')).resolves.toBe(false);
    await vi.waitFor(() => expect(spacesBackend.beforeApply).toEqual([]));
    release();
    await expect(archiving).resolves.toBe('archived');
    expect(stateSaves().every(({ state }) => state.tabs.length > 0)).toBe(true);
  });

  it('lists the group again when an editor is changed while the list is written', async () => {
    spacesBackend.beforeFlush.push(() => {
      dirty.add(nav().tabs.find((t) => t.spaceId === 'w1')?.id ?? -1);
    });
    await expect(archiveGroup('work', leave)).resolves.toBe('unconfirmed');
    expect(groupMarks()[1]).toEqual(['work', undefined]);
    expect(listed().sort()).toEqual(['a', 'eph', 'w1', 'w2']);
    expect(nav().tabs).toHaveLength(4);
  });

  it('lists the group again, and goes back to it, when a program not accepted runs once the list is written', async () => {
    useSpaces.getState().setActive('w2');
    const programs = vi.fn(async (_tabIds: number[]) => false);
    await expect(archiveGroup('work', leave, [], programs)).resolves.toBe('unconfirmed');
    expect(programs).toHaveBeenCalledOnce();
    expect(groupMarks()[1]).toEqual(['work', undefined]);
    expect(useSpaces.getState().activeId).toBe('w2');
    expect(nav().tabs).toHaveLength(4);
  });

  it('goes back to the group when the list cannot be written, unless another Space was chosen meanwhile', async () => {
    useSpaces.getState().setActive('w2');
    failNextFlush();
    await expect(archiveGroup('work', leave)).resolves.toBe('failed');
    expect(useSpaces.getState().activeId).toBe('w2');

    failNextFlush(() => {
      useSpaces.getState().create({ name: 'C', root: null });
      useSpaces.getState().setActive('sp-new');
    });
    await expect(archiveGroup('work', leave)).resolves.toBe('failed');
    expect(useSpaces.getState().activeId).toBe('sp-new');
  });
});
