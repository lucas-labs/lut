import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
  saveSpacesList: vi.fn(async () => {}),
  saveGroups: vi.fn(async (_groups: SpaceGroup[]) => {}),
  saveActiveGroupId: vi.fn(async (_id: string) => {}),
  deleteSpaceData: vi.fn(async () => {}),
  flushSpacesStore: vi.fn(async () => {}),
}));
vi.mock('./store', () => ({ ...store, newSpaceId: () => 'sp-new', newGroupId: () => 'gr-new' }));

const { canArchive, groupSpaces, useSpaces } = await import('./useSpaces');
type SpaceMeta = import('./store').SpaceMeta;
type SpaceGroup = import('./store').SpaceGroup;

/** The last active Space saved for a group, by the last groups written. */
const savedActive = (groupId = 'default') =>
  store.saveGroups.mock.lastCall?.[0].find((g) => g.id === groupId)?.activeId;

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

beforeEach(() => {
  vi.clearAllMocks();
  useSpaces.getState().hydrate([ephemeral, space('a'), space('b')], 'a');
});

describe('the ephemeral Space in the Spaces store', () => {
  it('is never saved as the active Space, nor its tabs deleted', () => {
    useSpaces.getState().setActive('eph');
    expect(store.saveGroups).not.toHaveBeenCalled();
    useSpaces.getState().setActive('b');
    expect(savedActive()).toBe('b');
    useSpaces.getState().setActive('eph');
    useSpaces.getState().remove('eph');
    expect(store.deleteSpaceData).not.toHaveBeenCalled();
    useSpaces.getState().remove('a');
    expect(store.deleteSpaceData).toHaveBeenCalledWith('a');
  });
});

describe('saving the ephemeral Space', () => {
  it('drops the mark and saves it in the list, keeping its settings', async () => {
    await useSpaces.getState().save('eph');
    const saved = useSpaces.getState().spaces[0];
    expect(saved).toMatchObject({ id: 'eph', name: 'App' });
    expect(saved.ephemeral).toBeUndefined();
    expect(store.saveSpacesList).toHaveBeenLastCalledWith([saved, space('a'), space('b')]);
    expect(store.saveGroups).not.toHaveBeenCalled();
  });

  it('saves it as the active Space when it is', async () => {
    useSpaces.getState().setActive('eph');
    await useSpaces.getState().save('eph');
    expect(savedActive()).toBe('eph');
  });

  it('keeps another Space chosen while it is being saved as the active one', async () => {
    useSpaces.getState().setActive('eph');
    store.saveSpacesList.mockImplementationOnce(async () => {
      useSpaces.getState().setActive('a');
    });
    await useSpaces.getState().save('eph');
    expect(savedActive()).toBe('a');
    expect(
      store.saveGroups.mock.calls.some(([groups]) => groups.some((g) => g.activeId === 'eph')),
    ).toBe(false);
  });
});

describe('archived Spaces in the Spaces store', () => {
  const archivedB = { ...space('b'), archived: true as const };

  beforeEach(() => {
    useSpaces
      .getState()
      .hydrate([ephemeral, space('a')], 'a', {}, { spaces: [archivedB], states: new Map() });
  });

  it('keeps them, marked, after the others in every saved list', () => {
    useSpaces.getState().rename('a', 'Renamed');
    expect(store.saveSpacesList).toHaveBeenLastCalledWith([
      ephemeral,
      expect.objectContaining({ id: 'a', name: 'Renamed' }),
      archivedB,
    ]);
    useSpaces.getState().remove('a');
    expect(store.saveSpacesList).toHaveBeenLastCalledWith([ephemeral, archivedB]);
  });

  it('deletes an archived Space with its saved state, and leaves the others', () => {
    expect(useSpaces.getState().remove('b')).toBe('a');
    expect(useSpaces.getState().archived.spaces).toEqual([]);
    expect(useSpaces.getState().spaces.map((s) => s.id)).toEqual(['eph', 'a']);
    expect(store.saveSpacesList).toHaveBeenLastCalledWith([ephemeral, space('a')]);
    expect(store.deleteSpaceData).toHaveBeenCalledWith('b');
  });

  it('edits an archived Space too', () => {
    useSpaces.getState().rename('b', 'Kept');
    expect(useSpaces.getState().archived.spaces[0]).toMatchObject({ name: 'Kept', archived: true });
    expect(useSpaces.getState().spaces.map((s) => s.id)).toEqual(['eph', 'a']);
  });

  it('lets neither the ephemeral Space nor the last one be archived', () => {
    expect(canArchive(useSpaces.getState(), 'eph')).toBe(false);
    expect(canArchive(useSpaces.getState(), 'a')).toBe(true);
    const alone = {
      spaces: [space('a')],
      groups: [{ id: 'default', name: 'Default' }],
      activeId: 'a',
    };
    expect(canArchive(alone, 'a')).toBe(false);
  });
});

describe('Space groups in the Spaces store', () => {
  const groups: SpaceGroup[] = [
    { id: 'default', name: 'Default' },
    { id: 'work', name: 'Work' },
  ];

  beforeEach(() => {
    useSpaces
      .getState()
      .hydrate(
        [
          space('a'),
          space('w1', { groupId: 'work' }),
          space('b'),
          space('w2', { groupId: 'work' }),
        ],
        'a',
        {},
        undefined,
        groups,
      );
  });

  const ids = () => useSpaces.getState().spaces.map((s) => s.id);

  it("lists the active group's Spaces only, and follows the active Space into its group", () => {
    expect(groupSpaces(useSpaces.getState()).map((s) => s.id)).toEqual(['a', 'b']);
    useSpaces.getState().setActive('w2');
    expect(groupSpaces(useSpaces.getState()).map((s) => s.id)).toEqual(['w1', 'w2']);
    expect(store.saveActiveGroupId).toHaveBeenLastCalledWith('work');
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
  });

  it('adds a new Space to the active group', () => {
    useSpaces.getState().setActive('w1');
    expect(useSpaces.getState().create({ name: 'New', root: null }).groupId).toBe('work');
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

  it('adds a group, last, and saves the groups', () => {
    const group = useSpaces.getState().createGroup('Side');
    expect(group).toEqual({ id: 'gr-new', name: 'Side' });
    expect(useSpaces.getState().groups.map((g) => g.id)).toEqual(['default', 'work', 'gr-new']);
    expect(store.saveGroups).toHaveBeenLastCalledWith(useSpaces.getState().groups);
  });

  it("sets a group's icon and removes it, saving the groups", () => {
    useSpaces.getState().setGroupIcon('work', 'emoji:🚀');
    expect(useSpaces.getState().groups[1]).toMatchObject({ id: 'work', icon: 'emoji:🚀' });
    expect(store.saveGroups).toHaveBeenLastCalledWith(useSpaces.getState().groups);
    useSpaces.getState().setGroupIcon('work', undefined);
    expect(useSpaces.getState().groups[1].icon).toBeUndefined();
    expect(useSpaces.getState().groups[0]).not.toHaveProperty('icon');
  });

  it('renames a group and reorders the live ones within their places', () => {
    useSpaces.getState().renameGroup('work', 'Job');
    expect(useSpaces.getState().groups[1].name).toBe('Job');
    const old = { id: 'old', name: 'Old', archived: true as const };
    useSpaces.setState({ groups: [groups[0], old, groups[1]] });
    useSpaces.getState().reorderGroups(['work', 'default']);
    expect(useSpaces.getState().groups.map((g) => g.id)).toEqual(['work', 'old', 'default']);
    // An order missing a live group, or naming an archived one, is refused.
    useSpaces.getState().reorderGroups(['default']);
    useSpaces.getState().reorderGroups(['default', 'old']);
    expect(useSpaces.getState().groups.map((g) => g.id)).toEqual(['work', 'old', 'default']);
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
    expect(store.saveActiveGroupId).toHaveBeenLastCalledWith('work');
    expect(groupSpaces(useSpaces.getState()).map((s) => s.id)).toEqual(['w1', 'w2', 'b', 'a']);
  });

  it('deletes a group with its Spaces and their data, but never the active one', () => {
    useSpaces.getState().archive('w2', { tabs: [], activeTabIndex: 0 });
    expect(useSpaces.getState().removeGroup('default')).toEqual([]);
    // An archived Space is returned too: one still being archived has tabs to close.
    expect(useSpaces.getState().removeGroup('work')).toEqual(['w1', 'w2']);
    expect(ids()).toEqual(['a', 'b']);
    expect(useSpaces.getState().groups.map((g) => g.id)).toEqual(['default']);
    expect(store.deleteSpaceData).toHaveBeenCalledWith('w1');
    expect(store.deleteSpaceData).toHaveBeenCalledWith('w2');
  });

  it('archives a group that is not active with its Spaces, unmarked, and unarchives it', () => {
    expect(useSpaces.getState().archiveGroup('default', new Map())).toBe(false);
    expect(useSpaces.getState().archiveGroup('work', new Map())).toBe(true);
    expect(ids()).toEqual(['a', 'b']);
    expect(useSpaces.getState().archived.spaces.map((s) => [s.id, s.archived])).toEqual([
      ['w1', undefined],
      ['w2', undefined],
    ]);
    expect(useSpaces.getState().unarchiveGroup('work')).toEqual(['w1', 'w2']);
    expect(useSpaces.getState().groups[1].archived).toBeUndefined();
  });

  it("saves the ephemeral Space as its group's last one, even while another group is active", async () => {
    const eph = space('e', { ephemeral: { name: 'E' } });
    useSpaces
      .getState()
      .hydrate([space('a'), eph, space('w1', { groupId: 'work' })], 'e', {}, undefined, groups);
    useSpaces.getState().setActive('w1');
    await useSpaces.getState().save('e');
    expect(savedActive('default')).toBe('e');
    expect(savedActive('work')).toBe('w1');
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
