import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', async () => (await import('./fakeSpacesBackend')).tauriCore);
vi.mock('@tauri-apps/api/event', async () => (await import('./fakeSpacesBackend')).tauriEvent);
vi.mock('./store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./store')>()),
  newSpaceId: () => 'sp-new',
  newGroupId: () => 'gr-new',
}));

const { loadSpaces, savedGroups, savedSpaces, spacesBackend } = await import('./fakeSpacesBackend');
const { canArchive, groupSpaces, useSpaces } = await import('./useSpaces');
type SpaceMeta = import('./store').SpaceMeta;
type SpaceGroup = import('./store').SpaceGroup;
type ArchivedSpaces = import('./useSpaces').ArchivedSpaces;

const DEFAULT_GROUPS: SpaceGroup[] = [{ id: 'default', name: 'Default' }];

/** The last active Space saved for a group. */
const savedActive = (groupId = 'default') => savedGroups().find((g) => g.id === groupId)?.activeId;

const space = (id: string, over: Partial<SpaceMeta> = {}): SpaceMeta => ({
  id,
  name: id,
  root: null,
  toolsFollow: 'pane',
  groupId: 'default',
  createdAt: 0,
  updatedAt: 0,
  ...over,
});
const ephemeral = space('eph', { name: 'App', ephemeral: { name: 'Scratch' } });

/** Starts with these Spaces saved, the ephemeral one shown in this window only. */
async function start(
  spaces: SpaceMeta[],
  activeId: string,
  archived: ArchivedSpaces = { spaces: [], states: new Map() },
  groups = DEFAULT_GROUPS,
) {
  const saved = [...spaces.filter((s) => !s.ephemeral), ...archived.spaces];
  await loadSpaces({ spaces: saved, groups });
  useSpaces.getState().hydrate(spaces, activeId, {}, archived, groups);
}

const ids = () => useSpaces.getState().spaces.map((s) => s.id);

beforeEach(async () => {
  await start([ephemeral, space('a'), space('b')], 'a');
});

describe('the ephemeral Space in the Spaces store', () => {
  it('is never saved, not as the active Space nor deleted', () => {
    useSpaces.getState().setActive('eph');
    expect(savedActive()).toBeUndefined();
    useSpaces.getState().setActive('b');
    expect(savedActive()).toBe('b');
    useSpaces.getState().setActive('eph');
    useSpaces.getState().remove('eph');
    expect(spacesBackend.applied.flat().some((op) => 'id' in op && op.id === 'eph')).toBe(false);
    useSpaces.getState().remove('a');
    expect(savedSpaces().map((s) => s.id)).toEqual(['b']);
  });

  it('keeps its place and its own settings when the saved Spaces change', () => {
    useSpaces.getState().rename('eph', 'Mine');
    useSpaces.getState().rename('a', 'A');
    spacesBackend.applyFrom('window-2', [
      { op: 'insert', list: 'spaces', item: { ...space('c') }, index: 0 },
    ]);
    expect(ids()).toEqual(['eph', 'c', 'a', 'b']);
    expect(useSpaces.getState().spaces[0].name).toBe('Mine');
    expect(savedSpaces().map((s) => s.name)).toEqual(['c', 'A', 'b']);
  });

  it('keeps the place it was dragged to among the saved Spaces', () => {
    useSpaces.getState().reorder(['a', 'eph', 'b']);
    expect(ids()).toEqual(['a', 'eph', 'b']);
    useSpaces.getState().reorder(['b', 'a', 'eph']);
    expect(ids()).toEqual(['b', 'a', 'eph']);
    expect(savedSpaces().map((s) => s.id)).toEqual(['b', 'a']);
  });
});

describe('saving the ephemeral Space', () => {
  it('drops the mark and saves it in its place, keeping its settings', async () => {
    await useSpaces.getState().save('eph');
    const saved = useSpaces.getState().spaces[0];
    expect(saved).toMatchObject({ id: 'eph', name: 'App' });
    expect(saved.ephemeral).toBeUndefined();
    expect(savedSpaces().map((s) => s.id)).toEqual(['eph', 'a', 'b']);
    expect(savedSpaces()[0]).not.toHaveProperty('ephemeral');
    expect(savedActive()).toBeUndefined();
    expect(spacesBackend.flushes).toBe(1);
  });

  it('saves it as the active Space when it is', async () => {
    useSpaces.getState().setActive('eph');
    await useSpaces.getState().save('eph');
    expect(savedActive()).toBe('eph');
  });

  it('stays ephemeral, in its place, when the backend refuses it', async () => {
    spacesBackend.refuse = 'disk full';
    await expect(useSpaces.getState().save('eph')).rejects.toBe('disk full');
    expect(useSpaces.getState().spaces[0]).toMatchObject({
      id: 'eph',
      ephemeral: { name: 'Scratch' },
    });
    expect(ids()).toEqual(['eph', 'a', 'b']);
  });

  it('stays ephemeral with an edit made while it was being written, when the file is not', async () => {
    let fail = (_error: Error) => {};
    spacesBackend.beforeFlush.push(() => new Promise<void>((_resolve, reject) => (fail = reject)));
    const saving = useSpaces.getState().save('eph');
    await vi.waitFor(() => expect(spacesBackend.beforeFlush).toEqual([]));
    useSpaces.getState().rename('eph', 'Renamed');
    fail(new Error('disk full'));
    await expect(saving).rejects.toThrow('disk full');
    expect(useSpaces.getState().spaces[0]).toMatchObject({
      id: 'eph',
      name: 'Renamed',
      ephemeral: { name: 'Scratch' },
    });
    expect(savedSpaces().map((s) => s.id)).toEqual(['a', 'b']);
  });
});

describe('a Space edited in two windows', () => {
  it('keeps the edits each window made to a different Space', () => {
    useSpaces.getState().rename('a', 'Mine');
    spacesBackend.applyFrom('window-2', [
      { op: 'patch', list: 'spaces', id: 'b', fields: { color: 'red' } },
    ]);
    expect(useSpaces.getState().spaces.map((s) => [s.id, s.name, s.color])).toEqual([
      ['eph', 'App', undefined],
      ['a', 'Mine', undefined],
      ['b', 'b', 'red'],
    ]);
    expect(savedSpaces().map((s) => [s.name, s.color])).toEqual([
      ['Mine', undefined],
      ['b', 'red'],
    ]);
  });

  it("shows another window's edit", () => {
    spacesBackend.applyFrom('window-2', [
      { op: 'patch', list: 'spaces', id: 'a', fields: { name: 'Renamed' } },
    ]);
    expect(useSpaces.getState().spaces[1].name).toBe('Renamed');
  });

  it('ends with the edit the backend applied last, in every window', async () => {
    spacesBackend.holding = true;
    useSpaces.getState().rename('a', 'Mine');
    spacesBackend.applyFrom('window-2', [
      { op: 'patch', list: 'spaces', id: 'a', fields: { name: 'Theirs' } },
    ]);
    // Its own edit waits on the backend's answer, and stays shown meanwhile.
    expect(useSpaces.getState().spaces[1].name).toBe('Mine');
    spacesBackend.release();
    await Promise.resolve();
    expect(useSpaces.getState().spaces[1].name).toBe('Mine');
    expect(savedSpaces()[0].name).toBe('Mine');
  });

  it('drops an edit the backend refuses', async () => {
    spacesBackend.refuse = 'refused';
    useSpaces.getState().rename('a', 'Mine');
    await vi.waitFor(() => expect(useSpaces.getState().spaces[1].name).toBe('a'));
  });

  it("keeps this window's active Space when another window activates another", () => {
    spacesBackend.applyFrom('window-2', [
      { op: 'patch', list: 'groups', id: 'default', fields: { activeId: 'b' } },
      { op: 'set', key: 'activeGroupId', value: 'default' },
    ]);
    expect(useSpaces.getState().activeId).toBe('a');
    expect(useSpaces.getState().lastActive).toEqual({ default: 'a' });
  });
});

describe('archived Spaces in the Spaces store', () => {
  const archivedB = { ...space('b'), archived: true as const };

  beforeEach(async () => {
    await start([ephemeral, space('a')], 'a', { spaces: [archivedB], states: new Map() });
  });

  it('keeps them, marked, and their states', () => {
    useSpaces.getState().rename('a', 'Renamed');
    expect(savedSpaces()).toEqual([
      expect.objectContaining({ id: 'a', name: 'Renamed' }),
      archivedB,
    ]);
  });

  it('deletes an archived Space with its saved state, and leaves the others', () => {
    expect(useSpaces.getState().remove('b')).toBe('a');
    expect(useSpaces.getState().archived.spaces).toEqual([]);
    expect(ids()).toEqual(['eph', 'a']);
    expect(spacesBackend.applied[spacesBackend.applied.length - 1]).toEqual([
      { op: 'remove', list: 'spaces', id: 'b' },
      { op: 'removeState', id: 'b' },
    ]);
  });

  it('edits an archived Space too', () => {
    useSpaces.getState().rename('b', 'Kept');
    expect(useSpaces.getState().archived.spaces[0]).toMatchObject({ name: 'Kept', archived: true });
    expect(ids()).toEqual(['eph', 'a']);
  });

  it('archives a Space with its state, and brings it back last', () => {
    useSpaces.getState().unarchive('b');
    const state = { tabs: [], activeTabIndex: 0 };
    useSpaces.getState().archive('a', state);
    expect(useSpaces.getState().archived.spaces.map((s) => s.id)).toEqual(['a']);
    expect(useSpaces.getState().archived.states.get('a')).toEqual(state);
    expect(spacesBackend.doc['state:a']).toEqual(state);
    useSpaces.getState().unarchive('a');
    expect(ids()).toEqual(['eph', 'b', 'a']);
  });

  it("unarchives it keeping another window's rename, and never brings back one it deleted", async () => {
    spacesBackend.holding = true;
    useSpaces.getState().unarchive('b');
    spacesBackend.applyFrom('window-2', [
      { op: 'patch', list: 'spaces', id: 'b', fields: { name: 'Theirs' } },
    ]);
    spacesBackend.release();
    await Promise.resolve();
    expect(savedSpaces().map((s) => [s.id, s.name, s.archived])).toEqual([
      ['a', 'a', undefined],
      ['b', 'Theirs', undefined],
    ]);
    useSpaces.getState().archive('b', { tabs: [], activeTabIndex: 0 });
    spacesBackend.holding = true;
    useSpaces.getState().unarchive('b');
    spacesBackend.applyFrom('window-2', [{ op: 'remove', list: 'spaces', id: 'b' }]);
    spacesBackend.release();
    await Promise.resolve();
    expect(savedSpaces().map((s) => s.id)).toEqual(['a']);
  });

  it('lets neither the ephemeral Space nor the last one be archived', () => {
    expect(canArchive(useSpaces.getState(), 'eph')).toBe(false);
    expect(canArchive(useSpaces.getState(), 'a')).toBe(true);
    const alone = { spaces: [space('a')], groups: DEFAULT_GROUPS, activeId: 'a' };
    expect(canArchive(alone, 'a')).toBe(false);
  });
});

describe('Space groups in the Spaces store', () => {
  const groups: SpaceGroup[] = [
    { id: 'default', name: 'Default' },
    { id: 'work', name: 'Work' },
  ];

  beforeEach(async () => {
    const spaces = [
      space('a'),
      space('w1', { groupId: 'work' }),
      space('b'),
      space('w2', { groupId: 'work' }),
    ];
    await start(spaces, 'a', undefined, groups);
  });

  const groupIds = () => useSpaces.getState().groups.map((g) => g.id);

  it("lists the active group's Spaces only, and follows the active Space into its group", () => {
    expect(groupSpaces(useSpaces.getState()).map((s) => s.id)).toEqual(['a', 'b']);
    useSpaces.getState().setActive('w2');
    expect(groupSpaces(useSpaces.getState()).map((s) => s.id)).toEqual(['w1', 'w2']);
    expect(spacesBackend.doc.activeGroupId).toBe('work');
  });

  it('activates a listed Space only, keeping the active one otherwise', () => {
    useSpaces.getState().archive('w1', { tabs: [], activeTabIndex: 0 });
    useSpaces.getState().setActive('w1');
    useSpaces.getState().setActive('none');
    expect(useSpaces.getState().activeId).toBe('a');
  });

  it('remembers each group its last active Space', () => {
    useSpaces.getState().setActive('b');
    useSpaces.getState().setActive('w2');
    expect(savedActive('default')).toBe('b');
    expect(savedActive('work')).toBe('w2');
    expect(useSpaces.getState().lastActive).toEqual({ default: 'b', work: 'w2' });
  });

  it("reorders one group's Spaces within their places, leaving the others", () => {
    useSpaces.getState().reorder(['w2', 'w1']);
    expect(ids()).toEqual(['a', 'w2', 'b', 'w1']);
    // Spaces of two groups, or a group left incomplete, are refused.
    useSpaces.getState().reorder(['b', 'w1']);
    useSpaces.getState().reorder(['b']);
    expect(ids()).toEqual(['a', 'w2', 'b', 'w1']);
    expect(savedSpaces().map((s) => s.id)).toEqual(['a', 'w2', 'b', 'w1']);
  });

  it('adds a new Space to the active group', () => {
    useSpaces.getState().setActive('w1');
    expect(useSpaces.getState().create({ name: 'New', root: null }).groupId).toBe('work');
    expect(savedSpaces()[savedSpaces().length - 1]).toMatchObject({
      id: 'sp-new',
      groupId: 'work',
    });
  });

  it('falls back to another Space of the same group when the active one goes', () => {
    useSpaces.getState().setActive('w2');
    expect(useSpaces.getState().remove('w2')).toBe('w1');
    expect(useSpaces.getState().archive('w1', { tabs: [], activeTabIndex: 0 })).toBe('w1');
  });

  it("lets every Space of another group go, but keeps the active group's last one", () => {
    const remove = (id: string) =>
      useSpaces.getState().archive(id, { tabs: [], activeTabIndex: 0 });
    remove('w1');
    remove('w2');
    expect(ids()).toEqual(['a', 'b']);
    remove('b');
    expect(canArchive(useSpaces.getState(), 'a')).toBe(false);
  });

  it('adds a group, last', () => {
    const group = useSpaces.getState().createGroup('Side');
    expect(group).toEqual({ id: 'gr-new', name: 'Side' });
    expect(groupIds()).toEqual(['default', 'work', 'gr-new']);
    expect(savedGroups().map((g) => g.id)).toEqual(['default', 'work', 'gr-new']);
  });

  it("sets a group's icon and removes it", () => {
    useSpaces.getState().setGroupIcon('work', 'emoji:🚀');
    expect(useSpaces.getState().groups[1]).toMatchObject({ id: 'work', icon: 'emoji:🚀' });
    useSpaces.getState().setGroupIcon('work', undefined);
    expect(useSpaces.getState().groups[1].icon).toBeUndefined();
    expect(savedGroups()[1]).not.toHaveProperty('icon');
  });

  it('renames a group and reorders the live ones within their places', async () => {
    useSpaces.getState().renameGroup('work', 'Job');
    expect(useSpaces.getState().groups[1].name).toBe('Job');
    const old = { id: 'old', name: 'Old', archived: true as const };
    await start([space('a')], 'a', undefined, [groups[0], old, groups[1]]);
    useSpaces.getState().reorderGroups(['work', 'default']);
    expect(groupIds()).toEqual(['work', 'old', 'default']);
    // An order missing a live group, or naming an archived one, is refused.
    useSpaces.getState().reorderGroups(['default']);
    useSpaces.getState().reorderGroups(['default', 'old']);
    expect(groupIds()).toEqual(['work', 'old', 'default']);
  });

  it('moves a Space last into another group, taking the active group with the active Space', () => {
    useSpaces.getState().moveToGroup('b', 'work');
    expect(useSpaces.getState().spaces.map((s) => [s.id, s.groupId])).toEqual([
      ['a', 'default'],
      ['w1', 'work'],
      ['w2', 'work'],
      ['b', 'work'],
    ]);
    useSpaces.getState().moveToGroup('a', 'work');
    expect(spacesBackend.doc.activeGroupId).toBe('work');
    expect(groupSpaces(useSpaces.getState()).map((s) => s.id)).toEqual(['w1', 'w2', 'b', 'a']);
  });

  it('deletes a group with its Spaces and their data, but never the active one', () => {
    useSpaces.getState().archive('w2', { tabs: [], activeTabIndex: 0 });
    expect(useSpaces.getState().removeGroup('default')).toEqual([]);
    // An archived Space is returned too: one still being archived has tabs to close.
    expect(useSpaces.getState().removeGroup('work')).toEqual(['w1', 'w2']);
    expect(ids()).toEqual(['a', 'b']);
    expect(groupIds()).toEqual(['default']);
    expect(savedSpaces().map((s) => s.id)).toEqual(['a', 'b']);
    expect(spacesBackend.doc).not.toHaveProperty('state:w2');
  });

  it('archives a group that is not active with its Spaces, unmarked, and unarchives it', () => {
    const state = { tabs: [], activeTabIndex: 0 };
    expect(useSpaces.getState().archiveGroup('default', new Map())).toBe(false);
    expect(useSpaces.getState().archiveGroup('work', new Map([['w1', state]]))).toBe(true);
    expect(ids()).toEqual(['a', 'b']);
    expect(useSpaces.getState().archived.spaces.map((s) => [s.id, s.archived])).toEqual([
      ['w1', undefined],
      ['w2', undefined],
    ]);
    expect(useSpaces.getState().archived.states.get('w1')).toEqual(state);
    expect(useSpaces.getState().unarchiveGroup('work')).toEqual(['w1', 'w2']);
    expect(useSpaces.getState().groups[1].archived).toBeUndefined();
    expect(ids()).toEqual(['a', 'w1', 'b', 'w2']);
  });

  it("saves the ephemeral Space as its group's last one, even while another group is active", async () => {
    const eph = space('e', { ephemeral: { name: 'E' } });
    await start([space('a'), eph, space('w1', { groupId: 'work' })], 'e', undefined, groups);
    useSpaces.getState().setActive('w1');
    await useSpaces.getState().save('e');
    expect(savedActive('default')).toBe('e');
    expect(savedActive('work')).toBe('w1');
    expect(savedSpaces().map((s) => s.id)).toEqual(['a', 'e', 'w1']);
  });

  it('brings a Space of an archived group back with its group only, or archived on its own if moved out', () => {
    useSpaces.getState().archiveGroup('work', new Map());
    expect(useSpaces.getState().unarchive('w1')).toBeNull();
    useSpaces.getState().moveToGroup('w1', 'default');
    expect(useSpaces.getState().archived.spaces[0]).toMatchObject({
      id: 'w1',
      groupId: 'default',
      archived: true,
    });
    expect(useSpaces.getState().unarchive('w1')).toMatchObject({ id: 'w1', groupId: 'default' });
  });
});
