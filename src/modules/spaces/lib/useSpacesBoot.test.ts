import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  saved: [] as {
    id: string;
    name: string;
    root: string | null;
    groupId: string;
    createdAt: number;
    updatedAt: number;
    archived?: true;
  }[],
  states: new Map<string, { tabs: unknown[]; activeTabIndex: number }>(),
  activeId: null as string | null,
  /** The saved groups; null saves only Default, its last active Space `activeId`. */
  groups: null as { id: string; name: string; archived?: true; activeId?: string }[] | null,
  activeGroupId: null as string | null,
  launchArgDir: undefined as string | undefined,
  /** Runs when boot authorizes a folder, as another window's change would land meanwhile. */
  beforeAuthorize: null as (() => void) | null,
  prefs: {
    init: async () => undefined,
    ephemeralSpace: {
      enabled: true,
      startIn: 'ephemeral' as 'ephemeral' | 'lastSpace',
      name: 'Scratch',
      color: null as number | null,
      root: '',
      toolsFollow: 'pane' as const,
    },
  },
}));

vi.mock('@tauri-apps/api/core', async () => (await import('./fakeSpacesBackend')).tauriCore);
vi.mock('@tauri-apps/api/event', async () => (await import('./fakeSpacesBackend')).tauriEvent);
vi.mock('./store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./store')>()),
  newSpaceId: () => 'sp-new',
  newGroupId: () => 'gr-new',
}));
vi.mock('./loadNotice', () => ({ reportSpacesLoad: () => undefined }));
vi.mock('@/modules/platform', () => ({ getLaunchArgDir: () => fake.launchArgDir }));
vi.mock('@/modules/settings/preferences', () => ({
  usePreferencesStore: { getState: () => fake.prefs },
}));
vi.mock('@/modules/workspace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/modules/workspace')>()),
  workspaceNative: {
    workspaceAuthorize: async () => {
      const before = fake.beforeAuthorize;
      fake.beforeAuthorize = null;
      before?.();
    },
  },
}));

const { savedGroups, savedSpaces, spacesBackend } = await import('./fakeSpacesBackend');
const { bootSpaces } = await import('./useSpacesBoot');
const { useSpaces } = await import('./useSpaces');
const { initialNavigationData, useNavigationStore } = await import('@/modules/navigation');

const savedSpace = (id: string) => ({
  id,
  name: id,
  root: null,
  groupId: 'default',
  createdAt: 1,
  updatedAt: 1,
});
const savedTerminal = (cwd: string) => ({
  kind: 'terminal',
  title: 'shell',
  cwd,
  tree: { kind: 'leaf', cwd },
});

/** The saved document the fake's fields describe. */
function savedDoc(): Record<string, unknown> {
  return {
    spaces: fake.saved,
    groups: fake.groups ?? [
      { id: 'default', name: 'Default', ...(fake.activeId && { activeId: fake.activeId }) },
    ],
    ...(fake.activeGroupId && { activeGroupId: fake.activeGroupId }),
    ...Object.fromEntries([...fake.states].map(([id, state]) => [`state:${id}`, state])),
  };
}

async function boot(doc = savedDoc()) {
  spacesBackend.reset(doc);
  await bootSpaces({ launchCwd: '/launch', home: '/home' });
  const nav = useNavigationStore.getState();
  return {
    spaces: useSpaces.getState(),
    tabs: nav.tabs,
    activeTab: nav.tabs.find((t) => t.id === nav.activeId),
  };
}

beforeEach(() => {
  fake.beforeAuthorize = null;
  fake.saved = [];
  fake.states = new Map();
  fake.activeId = null;
  fake.groups = null;
  fake.activeGroupId = null;
  fake.launchArgDir = undefined;
  fake.prefs.ephemeralSpace = {
    enabled: true,
    startIn: 'ephemeral',
    name: 'Scratch',
    color: null,
    root: '',
    toolsFollow: 'pane' as const,
  };
  useSpaces.setState({ spaces: [], activeId: null, hydrated: false, initialActiveIndex: {} });
  useNavigationStore.setState(initialNavigationData());
});

describe('booting with the ephemeral Space on', () => {
  it('creates only the ephemeral Space, active, with one terminal, and no "Default"', async () => {
    const { spaces, tabs, activeTab } = await boot();
    expect(spaces.spaces.map((s) => [s.id, s.name])).toEqual([['sp-new', 'Scratch']]);
    expect(spaces.activeId).toBe('sp-new');
    expect(tabs).toHaveLength(1);
    expect(activeTab?.spaceId).toBe('sp-new');
    expect(spacesBackend.applied).toEqual([]);
  });

  it('puts it first and active, before the restored Spaces', async () => {
    fake.saved = [savedSpace('a')];
    fake.states.set('a', { tabs: [savedTerminal('C:/a')], activeTabIndex: 0 });
    const { spaces, tabs, activeTab } = await boot();
    expect(spaces.spaces.map((s) => s.id)).toEqual(['sp-new', 'a']);
    expect(spaces.activeId).toBe('sp-new');
    expect(tabs.map((t) => t.spaceId)).toEqual(['sp-new', 'a']);
    expect(activeTab?.spaceId).toBe('sp-new');
  });

  it('is rooted in the launch folder, else its Root setting, else none (the profile one)', async () => {
    fake.prefs.ephemeralSpace.root = 'C:/setting';
    fake.launchArgDir = 'C:/launch';
    expect((await boot()).activeTab).toMatchObject({ cwd: 'C:/launch' });

    useNavigationStore.setState(initialNavigationData());
    fake.launchArgDir = undefined;
    expect((await boot()).activeTab).toMatchObject({ cwd: 'C:/setting' });

    useNavigationStore.setState(initialNavigationData());
    fake.prefs.ephemeralSpace.root = '';
    expect((await boot()).activeTab).toMatchObject({ cwd: undefined });
  });
});

describe('booting with the ephemeral Space on, starting in the last Space', () => {
  const twoSaved = () => {
    fake.prefs.ephemeralSpace.startIn = 'lastSpace';
    fake.saved = [savedSpace('a'), savedSpace('b')];
    fake.activeId = 'b';
    fake.states.set('a', { tabs: [savedTerminal('C:/a')], activeTabIndex: 0 });
    fake.states.set('b', {
      tabs: [savedTerminal('C:/b1'), savedTerminal('C:/b2')],
      activeTabIndex: 1,
    });
  };

  it('lists the ephemeral Space first, with its terminal, but makes the last active saved Space active', async () => {
    twoSaved();
    const { spaces, tabs, activeTab } = await boot();
    expect(spaces.spaces.map((s) => s.id)).toEqual(['sp-new', 'a', 'b']);
    expect(spaces.activeId).toBe('b');
    expect(tabs.map((t) => t.spaceId)).toEqual(['sp-new', 'a', 'b', 'b']);
    expect(activeTab).toMatchObject({ spaceId: 'b', cwd: 'C:/b2' });
    expect(useNavigationStore.getState().activeSpaceId).toBe('b');
  });

  it('makes the ephemeral Space active when nothing is saved', async () => {
    fake.prefs.ephemeralSpace.startIn = 'lastSpace';
    const { spaces, activeTab } = await boot();
    expect(spaces.activeId).toBe('sp-new');
    expect(activeTab?.spaceId).toBe('sp-new');
    expect(spacesBackend.applied).toEqual([]);
  });

  it('makes the ephemeral Space active when lut is opened with a folder', async () => {
    twoSaved();
    fake.launchArgDir = 'C:/launch';
    const { spaces, activeTab } = await boot();
    expect(spaces.activeId).toBe('sp-new');
    expect(activeTab).toMatchObject({ spaceId: 'sp-new', cwd: 'C:/launch' });
  });
});

describe('booting with the ephemeral Space off', () => {
  it('still opens it, active, when lut is opened with a folder', async () => {
    fake.prefs.ephemeralSpace.enabled = false;
    fake.launchArgDir = 'C:/launch';
    let booted = await boot();
    expect(booted.spaces.spaces.map((s) => s.id)).toEqual(['sp-new']);
    expect(booted.activeTab).toMatchObject({ spaceId: 'sp-new', cwd: 'C:/launch' });
    expect(spacesBackend.applied).toEqual([]);

    useNavigationStore.setState(initialNavigationData());
    fake.saved = [savedSpace('a')];
    fake.states.set('a', { tabs: [savedTerminal('C:/a')], activeTabIndex: 0 });
    booted = await boot();
    expect(booted.spaces.spaces.map((s) => s.id)).toEqual(['sp-new', 'a']);
    expect(booted.spaces.activeId).toBe('sp-new');
    expect(booted.activeTab).toMatchObject({ spaceId: 'sp-new', cwd: 'C:/launch' });
  });

  it('creates "Default" when nothing is saved', async () => {
    fake.prefs.ephemeralSpace.enabled = false;
    const { spaces } = await boot();
    expect(spaces.spaces.map((s) => s.name)).toEqual(['Default']);
    expect(savedSpaces().map((s) => s.name)).toEqual(['Default']);
    expect(savedGroups()).toEqual([{ id: 'default', name: 'Default', activeId: 'default' }]);
  });

  it('restores the saved Spaces without it', async () => {
    fake.prefs.ephemeralSpace.enabled = false;
    fake.saved = [savedSpace('a')];
    fake.states.set('a', { tabs: [savedTerminal('C:/a')], activeTabIndex: 0 });
    const { spaces, activeTab } = await boot();
    expect(spaces.spaces.map((s) => s.id)).toEqual(['a']);
    expect(activeTab?.spaceId).toBe('a');
  });
  it('restores an active Space saved empty as empty', async () => {
    fake.prefs.ephemeralSpace.enabled = false;
    fake.saved = [savedSpace('a'), savedSpace('b')];
    fake.states.set('a', { tabs: [], activeTabIndex: 0 });
    fake.states.set('b', { tabs: [savedTerminal('C:/b')], activeTabIndex: 0 });
    const { spaces, tabs, activeTab } = await boot();
    expect(spaces.activeId).toBe('a');
    expect(tabs.map((t) => t.spaceId)).toEqual(['b']);
    expect(activeTab).toBeUndefined();
    expect(useNavigationStore.getState().activeId).toBeNull();
  });
});

describe('booting with archived Spaces', () => {
  const withArchived = () => {
    fake.saved = [savedSpace('a'), { ...savedSpace('b'), archived: true }];
    fake.activeId = 'b';
    fake.states.set('a', { tabs: [savedTerminal('C:/a')], activeTabIndex: 0 });
    fake.states.set('b', { tabs: [savedTerminal('C:/b')], activeTabIndex: 0 });
  };

  it('skips them: no tabs, not listed, never active even when saved as active, kept with their state', async () => {
    fake.prefs.ephemeralSpace.enabled = false;
    withArchived();
    const { spaces, tabs, activeTab } = await boot();
    expect(spaces.spaces.map((s) => s.id)).toEqual(['a']);
    expect(spaces.activeId).toBe('a');
    expect(tabs.map((t) => t.spaceId)).toEqual(['a']);
    expect(activeTab?.spaceId).toBe('a');
    expect(spaces.archived.spaces.map((s) => s.id)).toEqual(['b']);
    expect(spaces.archived.states.get('b')?.tabs).toHaveLength(1);
  });

  it('does not start in one with the ephemeral Space on', async () => {
    fake.prefs.ephemeralSpace.startIn = 'lastSpace';
    withArchived();
    const { spaces, tabs } = await boot();
    expect(spaces.spaces.map((s) => s.id)).toEqual(['sp-new', 'a']);
    expect(spaces.activeId).toBe('a');
    expect(tabs.map((t) => t.spaceId)).toEqual(['sp-new', 'a']);
  });

  it('gives "Default" a new id when an archived Space has the default one, and moves the first tab there', async () => {
    fake.prefs.ephemeralSpace.enabled = false;
    fake.saved = [{ ...savedSpace('default'), archived: true }];
    const { spaces, tabs, activeTab } = await boot();
    expect(spaces.spaces.map((s) => [s.id, s.name])).toEqual([['sp-new', 'Default']]);
    expect(spaces.activeId).toBe('sp-new');
    expect(spaces.archived.spaces.map((s) => s.id)).toEqual(['default']);
    expect(tabs.map((t) => t.spaceId)).toEqual(['sp-new']);
    expect(activeTab?.spaceId).toBe('sp-new');
    expect(useNavigationStore.getState().activeSpaceId).toBe('sp-new');
  });

  it('keeps them in the list it saves when only archived Spaces were saved', async () => {
    fake.prefs.ephemeralSpace.enabled = false;
    fake.saved = [{ ...savedSpace('b'), archived: true }];
    const { spaces } = await boot();
    expect(spaces.spaces.map((s) => s.name)).toEqual(['Default']);
    expect(savedSpaces()).toEqual([expect.objectContaining({ name: 'Default' }), fake.saved[0]]);
  });
});

describe('booting with Space groups', () => {
  const groups = () => {
    fake.saved = [
      savedSpace('a'),
      { ...savedSpace('w1'), groupId: 'work' },
      { ...savedSpace('w2'), groupId: 'work' },
      { ...savedSpace('old'), groupId: 'gone' },
    ];
    fake.groups = [
      { id: 'default', name: 'Default', activeId: 'a' },
      { id: 'work', name: 'Work', activeId: 'w2' },
      { id: 'gone', name: 'Gone', archived: true },
    ];
    for (const s of fake.saved)
      fake.states.set(s.id, { tabs: [savedTerminal(`C:/${s.id}`)], activeTabIndex: 0 });
  };

  it('starts in the last active group, on its last active Space, restoring every live group cold', async () => {
    fake.prefs.ephemeralSpace.enabled = false;
    groups();
    fake.activeGroupId = 'work';
    const { spaces, tabs, activeTab } = await boot();
    expect(spaces.activeId).toBe('w2');
    expect(spaces.spaces.map((s) => s.id)).toEqual(['a', 'w1', 'w2']);
    expect(tabs.map((t) => t.spaceId)).toEqual(['a', 'w1', 'w2']);
    expect(activeTab?.spaceId).toBe('w2');
    // An archived group's Spaces are kept apart, without a mark of their own.
    expect(spaces.archived.spaces).toEqual([
      expect.objectContaining({ id: 'old', groupId: 'gone' }),
    ]);
    expect(spaces.archived.spaces[0].archived).toBeUndefined();
  });

  it('starts in the first live group when the last active one is archived', async () => {
    fake.prefs.ephemeralSpace.enabled = false;
    groups();
    fake.activeGroupId = 'gone';
    expect((await boot()).spaces.activeId).toBe('a');
  });

  it('creates the ephemeral Space in the group it starts in', async () => {
    groups();
    fake.activeGroupId = 'work';
    const { spaces } = await boot();
    expect(spaces.spaces.find((s) => s.id === 'sp-new')?.groupId).toBe('work');
    expect(spaces.activeId).toBe('sp-new');
  });

  it('gives an empty start group a new Space, with a terminal, when the ephemeral Space is off', async () => {
    fake.prefs.ephemeralSpace.enabled = false;
    fake.saved = [savedSpace('a')];
    fake.groups = [
      { id: 'default', name: 'Default' },
      { id: 'work', name: 'Work' },
    ];
    fake.activeGroupId = 'work';
    const { spaces, activeTab } = await boot();
    expect(spaces.spaces.map((s) => [s.id, s.name, s.groupId])).toEqual([
      ['a', 'a', 'default'],
      ['sp-new', 'Space 1', 'work'],
    ]);
    expect(spaces.activeId).toBe('sp-new');
    expect(activeTab).toMatchObject({ spaceId: 'sp-new', cwd: '/launch' });
  });
});

describe('booting beside another window', () => {
  it('saves the Default group and the Spaces it holds when the file has none', async () => {
    fake.prefs.ephemeralSpace.enabled = false;
    await boot({ spaces: [savedSpace('a'), { ...savedSpace('b'), groupId: 'gone' }] });
    expect(savedGroups()).toEqual([{ id: 'default', name: 'Default' }]);
    expect(savedSpaces().map((s) => [s.id, s.groupId])).toEqual([
      ['a', 'default'],
      ['b', 'default'],
    ]);
  });

  it('reads the Spaces again when another window saved them first, and makes nothing twice', async () => {
    fake.prefs.ephemeralSpace.enabled = false;
    spacesBackend.reset({});
    // The other window makes "Default" right after this one read the Spaces.
    spacesBackend.afterLoad = () =>
      spacesBackend.applyFrom('window-2', [
        { op: 'insert', list: 'groups', item: { id: 'default', name: 'Default' } },
        { op: 'insert', list: 'spaces', item: { ...savedSpace('default'), name: 'Default' } },
      ]);
    await bootSpaces({ launchCwd: '/launch', home: '/home' });
    expect(savedSpaces().map((s) => s.id)).toEqual(['default']);
    expect(savedGroups().map((g) => g.id)).toEqual(['default']);
    expect(useSpaces.getState()).toMatchObject({ hydrated: true, activeId: 'default' });
    expect(useSpaces.getState().spaces.map((s) => s.id)).toEqual(['default']);
  });

  it('reads the Spaces again when another window changed them, even with nothing to save', async () => {
    fake.prefs.ephemeralSpace.enabled = false;
    spacesBackend.reset({
      spaces: [savedSpace('a'), savedSpace('b')],
      groups: [{ id: 'default', name: 'Default', activeId: 'b' }],
    });
    spacesBackend.afterLoad = () =>
      spacesBackend.applyFrom('window-2', [
        { op: 'remove', list: 'spaces', id: 'b' },
        { op: 'patch', list: 'groups', id: 'default', fields: { activeId: 'a' } },
      ]);
    await bootSpaces({ launchCwd: '/launch', home: '/home' });
    expect(useSpaces.getState()).toMatchObject({ hydrated: true, activeId: 'a' });
    expect(useSpaces.getState().spaces.map((s) => s.id)).toEqual(['a']);
  });

  it('reads the Spaces again when another window moved the file aside first', async () => {
    fake.prefs.ephemeralSpace.enabled = false;
    spacesBackend.reset({ spaces: 'broken' });
    spacesBackend.moveAside = null;
    // The other window moved it aside, then saved its first Space.
    spacesBackend.afterLoad = () => {
      spacesBackend.doc = {
        groups: [{ id: 'default', name: 'Default' }],
        spaces: [{ ...savedSpace('default'), name: 'Default' }],
      };
      spacesBackend.revision += 2;
    };
    await bootSpaces({ launchCwd: '/launch', home: '/home' });
    expect(savedSpaces().map((s) => s.id)).toEqual(['default']);
    expect(useSpaces.getState()).toMatchObject({ hydrated: true, activeId: 'default' });
  });

  it('shows a change another window made while the folders were authorized', async () => {
    fake.prefs.ephemeralSpace.enabled = false;
    spacesBackend.reset({
      spaces: [{ ...savedSpace('a'), root: '/a' }],
      groups: [{ id: 'default', name: 'Default' }],
    });
    fake.beforeAuthorize = () =>
      spacesBackend.applyFrom('window-2', [
        { op: 'patch', list: 'spaces', id: 'a', fields: { name: 'Renamed' } },
      ]);
    await bootSpaces({ launchCwd: '/launch', home: '/home' });
    expect(useSpaces.getState().spaces[0]).toMatchObject({ id: 'a', name: 'Renamed' });
  });
});
