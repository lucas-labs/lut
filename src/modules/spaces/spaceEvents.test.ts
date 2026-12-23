import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', async () => (await import('./lib/fakeSpacesBackend')).tauriCore);
vi.mock('@tauri-apps/api/event', async () => (await import('./lib/fakeSpacesBackend')).tauriEvent);
vi.mock(
  '@tauri-apps/api/webviewWindow',
  async () => (await import('./lib/fakeSpacesBackend')).tauriWindow,
);
const authorize = vi.hoisted(() => vi.fn(async (path: string) => path));
vi.mock('@/modules/workspace', () => ({
  normalizeHostPath: (path: string) => path.replace(/\\/g, '/'),
  workspaceNative: { workspaceAuthorize: authorize },
}));
const unarchive = vi.hoisted(() => vi.fn(async () => true));
const unarchiveGroup = vi.hoisted(() => vi.fn(async () => {}));
const deleteSpace = vi.hoisted(() => vi.fn());
const deleteGroup = vi.hoisted(() => vi.fn());
const archiving = vi.hoisted(() => new Set<string>());
vi.mock('./lib/archive', () => ({
  unarchiveSpace: unarchive,
  unarchiveGroup,
  isArchivingGroup: (id: string) => archiving.has(id),
}));
vi.mock('./lib/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/store')>()),
  newSpaceId: () => 'sp-new',
  newGroupId: () => 'gr-new',
}));

const { spacesBackend } = await import('./lib/fakeSpacesBackend');
const { loadAll } = await import('./lib/store');
const { useSpaces } = await import('./lib/useSpaces');
const {
  applySpaceEdit,
  bridgeSpaceEvents,
  editGroup,
  listenArchiveRequests,
  listenGroupArchiveRequests,
  requestCreateGroup,
  requestDeleteGroup,
  requestReorderGroups,
  requestUnarchiveGroup,
} = await import('./spaceEvents');
type SpaceMeta = import('./lib/store').SpaceMeta;
type SpaceGroup = import('./lib/store').SpaceGroup;
type SavedSpaces = import('./spaceEvents').SavedSpaces;
type ArchivedSpaces = import('./lib/useSpaces').ArchivedSpaces;

const space = (id: string, over: Partial<SpaceMeta> = {}): SpaceMeta => ({
  id,
  name: id.toUpperCase(),
  root: `C:/${id}`,
  toolsFollow: 'pane',
  groupId: 'default',
  createdAt: 0,
  updatedAt: 0,
  ...over,
});
const EPHEMERAL_SPACE_ID = 'ephemeral';
const find = (id: string) => useSpaces.getState().spaces.find((s) => s.id === id);

/** Starts with these Spaces saved, the ephemeral one shown in this window only. */
async function start(
  spaces: SpaceMeta[],
  archived: ArchivedSpaces = { spaces: [], states: new Map() },
  groups: SpaceGroup[] = [{ id: 'default', name: 'Default' }],
) {
  spacesBackend.reset({
    spaces: [...spaces.filter((s) => !s.ephemeral), ...archived.spaces],
    groups,
  });
  await loadAll();
  useSpaces.getState().hydrate(spaces, 'a', {}, archived, groups);
}

/** Delivers a request to this window, as the backend does to Settings' host. */
const ask = (request: unknown) => spacesBackend.emit('lut:spaces-request', request);
/** Sends a request as Settings does, and delivers it. */
const deliver = async (send: () => Promise<void>) => {
  await send();
  ask(spacesBackend.requests[spacesBackend.requests.length - 1]);
};
const lists = () => spacesBackend.lists as SavedSpaces[];
const lastList = () => lists()[lists().length - 1];
/** Starts the bridge, once its listener is in place. */
async function bridge(): Promise<() => void> {
  const stop = bridgeSpaceEvents({ deleteSpace, deleteGroup });
  await Promise.resolve();
  return stop;
}

beforeEach(async () => {
  authorize.mockClear();
  deleteSpace.mockClear();
  deleteGroup.mockClear();
  unarchiveGroup.mockClear();
  await start([
    space(EPHEMERAL_SPACE_ID, { ephemeral: { name: 'EPHEMERAL' } }),
    space('a', { color: 'red' }),
    space('b'),
  ]);
});

describe('editing a Space from Settings', () => {
  it('renames, recolours and points its tools at the root', () => {
    applySpaceEdit({ id: 'a', patch: { name: '  App ', color: null, toolsFollow: 'space' } });
    expect(find('a')).toMatchObject({ name: 'App', toolsFollow: 'space' });
    expect(find('a')?.color).toBeUndefined();
    applySpaceEdit({ id: 'a', patch: { color: '#ff8800' } });
    expect(find('a')?.color).toBe('#ff8800');
    applySpaceEdit({ id: 'a', patch: { color: 'cyan' } });
    expect(find('a')?.color).toBe('cyan');
  });

  it('sets its icon, keeps one lut cannot read, and goes back to the initial', () => {
    applySpaceEdit({ id: 'a', patch: { icon: 'emoji:🦊' } });
    expect(find('a')?.icon).toBe('emoji:🦊');
    applySpaceEdit({ id: 'a', patch: { icon: 'emoji:fox' } });
    expect(find('a')?.icon).toBe('emoji:🦊');
    applySpaceEdit({ id: 'a', patch: { icon: null } });
    expect(find('a')?.icon).toBeUndefined();
  });

  it('keeps what is not valid: a blank name, a colour that is not text or Tools follow', () => {
    applySpaceEdit({
      id: 'a',
      patch: { name: '  ', color: 99 as never, toolsFollow: 'tab' as never },
    });
    expect(find('a')).toMatchObject({ name: 'A', color: 'red', toolsFollow: 'pane' });
  });

  it('saves a root as a host path and authorizes it; an empty one clears it', () => {
    applySpaceEdit({ id: 'b', patch: { root: ' C:\\dev\\b ' } });
    expect(find('b')?.root).toBe('C:/dev/b');
    expect(authorize).toHaveBeenCalledWith('C:/dev/b');
    applySpaceEdit({ id: 'b', patch: { root: '' } });
    expect(find('b')?.root).toBeNull();
  });

  it('never edits the ephemeral Space or a Space that is gone', () => {
    applySpaceEdit({ id: EPHEMERAL_SPACE_ID, patch: { name: 'Saved?' } });
    applySpaceEdit({ id: 'gone', patch: { name: 'Back' } });
    expect(find(EPHEMERAL_SPACE_ID)?.name).toBe('EPHEMERAL');
    expect(find('gone')).toBeUndefined();
  });

  it('tells Settings the saved Spaces when asked and on each change, and applies its edits', async () => {
    const stop = await bridge();
    ask({ kind: 'list' });
    ask({ kind: 'edit', edit: { id: 'b', patch: { name: 'Back end' } } });
    expect(lists().map((list) => list.spaces.map((s) => s.name))).toEqual([
      ['A', 'B'],
      ['A', 'Back end'],
    ]);
    await vi.waitFor(() =>
      expect(spacesBackend.doc.spaces).toEqual([
        expect.objectContaining({ name: 'A' }),
        expect.objectContaining({ name: 'Back end' }),
      ]),
    );
    stop();
  });

  it('ignores a request that is not one', async () => {
    const stop = await bridge();
    ask('lut:spaces-request');
    ask({ kind: 'edit', edit: { id: 7 } });
    ask({ kind: 'delete', id: 7 });
    expect(spacesBackend.applied).toEqual([]);
    expect(deleteSpace).not.toHaveBeenCalled();
    stop();
  });
});

describe('archived Spaces in Settings', () => {
  beforeEach(async () => {
    await start([space('a')], { spaces: [space('z', { archived: true })], states: new Map() });
  });

  it('lists them after the others, marked, and again when one is archived or unarchived', async () => {
    const stop = await bridge();
    ask({ kind: 'list' });
    useSpaces.getState().unarchive('z');
    expect(lists().map((list) => list.spaces.map((s) => [s.id, s.archived]))).toEqual([
      [
        ['a', undefined],
        ['z', true],
      ],
      [
        ['a', undefined],
        ['z', undefined],
      ],
    ]);
    stop();
  });

  it('unarchives one when Settings asks', async () => {
    const stop = await bridge();
    ask({ kind: 'unarchive', id: 'z' });
    expect(unarchive).toHaveBeenCalledWith('z');
    stop();
  });

  it('lists the Spaces that can be archived: not while the active group holds only one', async () => {
    const stop = await bridge();
    ask({ kind: 'list' });
    useSpaces.getState().create({ name: 'B', root: null });
    expect(lists().map((list) => list.removable)).toEqual([[], ['a', 'sp-new']]);
    stop();
  });

  it("hands an archive request from Settings to this window's archive", async () => {
    const archive = vi.fn();
    const stop = listenArchiveRequests(archive);
    await Promise.resolve();
    ask({ kind: 'archive', id: 'a' });
    ask({ kind: 'groupArchive', id: 'b' });
    expect(archive.mock.calls).toEqual([['a']]);
    stop();
  });

  it('deletes a Space Settings asks for, archived or not, but never the last one', async () => {
    const stop = await bridge();
    const remove = (id: string) => ask({ kind: 'delete', id });
    remove('a');
    expect(deleteSpace).not.toHaveBeenCalled();
    remove('z');
    expect(deleteSpace).toHaveBeenCalledWith('z');
    useSpaces.getState().create({ name: 'B', root: null });
    remove('a');
    expect(deleteSpace).toHaveBeenLastCalledWith('a');
    stop();
  });

  it('edits an archived Space', () => {
    applySpaceEdit({ id: 'z', patch: { name: 'Zed' } });
    expect(useSpaces.getState().archived.spaces[0]).toMatchObject({ name: 'Zed', archived: true });
  });
});

describe('Space groups in Settings', () => {
  beforeEach(async () => {
    await start([space('a'), space('w', { groupId: 'work' })], undefined, [
      { id: 'default', name: 'Default' },
      { id: 'work', name: 'Work' },
      { id: 'old', name: 'Old', archived: true },
    ]);
  });

  const groups = () => useSpaces.getState().groups.map((g) => [g.id, g.name]);

  it('lists the groups and the active one, again when they change', async () => {
    const stop = await bridge();
    ask({ kind: 'list' });
    expect(lastList()).toMatchObject({ activeGroupId: 'default', removable: ['w'] });
    expect(lastList().groups.map((g) => g.id)).toEqual(['default', 'work', 'old']);
    await deliver(() => editGroup('work', { name: ' Job ' }));
    expect(lastList().groups[1].name).toBe('Job');
    stop();
  });

  it('creates, renames and reorders groups, ignoring blank names', async () => {
    const stop = await bridge();
    await deliver(() => requestCreateGroup('  Side '));
    await deliver(() => requestCreateGroup('   '));
    await deliver(() => editGroup('work', { name: '' }));
    expect(groups()).toEqual([
      ['default', 'Default'],
      ['work', 'Work'],
      ['old', 'Old'],
      ['gr-new', 'Side'],
    ]);
    await deliver(() => requestReorderGroups(['gr-new', 'work', 'default']));
    expect(groups().map(([id]) => id)).toEqual(['gr-new', 'work', 'old', 'default']);
    expect((spacesBackend.doc.groups as SpaceGroup[]).map((g) => g.id)).toEqual([
      'gr-new',
      'work',
      'old',
      'default',
    ]);
    stop();
  });

  it('creates a group asked for from Settings once', async () => {
    const stop = await bridge();
    await requestCreateGroup('Side');
    expect(spacesBackend.requests).toEqual([{ kind: 'groupCreate', name: 'Side' }]);
    ask(spacesBackend.requests[0]);
    await vi.waitFor(() =>
      expect(
        (spacesBackend.doc.groups as SpaceGroup[]).filter((g) => g.name === 'Side'),
      ).toHaveLength(1),
    );
    stop();
  });

  it("sets a group's icon, removes it with null, and ignores one lut cannot read", async () => {
    const stop = await bridge();
    const icon = () => useSpaces.getState().groups.find((g) => g.id === 'work')?.icon;
    await deliver(() => editGroup('work', { icon: 'emoji:🚀' }));
    expect(icon()).toBe('emoji:🚀');
    await deliver(() => editGroup('work', { icon: 'emoji:fox' }));
    expect(icon()).toBe('emoji:🚀');
    await deliver(() => editGroup('work', { icon: null }));
    expect(icon()).toBeUndefined();
    expect(groups()[1]).toEqual(['work', 'Work']);
    stop();
  });

  it('moves no Space into or out of a group while it is archived', () => {
    archiving.add('work');
    applySpaceEdit({ id: 'a', patch: { groupId: 'work' } });
    applySpaceEdit({ id: 'w', patch: { groupId: 'default' } });
    archiving.clear();
    expect(useSpaces.getState().spaces.map((s) => [s.id, s.groupId])).toEqual([
      ['a', 'default'],
      ['w', 'work'],
    ]);
  });

  it('moves a Space to another group, last', () => {
    applySpaceEdit({ id: 'a', patch: { groupId: 'work' } });
    expect(useSpaces.getState().spaces.map((s) => [s.id, s.groupId])).toEqual([
      ['w', 'work'],
      ['a', 'work'],
    ]);
  });

  it('unarchives a group, and deletes one but never the last live group', async () => {
    const stop = await bridge();
    await deliver(() => requestUnarchiveGroup('old'));
    expect(unarchiveGroup).toHaveBeenCalledWith('old');
    await deliver(() => requestDeleteGroup('old'));
    await deliver(() => requestDeleteGroup('work'));
    expect(deleteGroup.mock.calls).toEqual([['old'], ['work']]);
    await start([space('a')]);
    await deliver(() => requestDeleteGroup('default'));
    expect(deleteGroup).toHaveBeenCalledTimes(2);
    stop();
  });

  it("hands a group archive request from Settings to this window's archive", async () => {
    const archive = vi.fn();
    const stop = listenGroupArchiveRequests(archive);
    await Promise.resolve();
    ask({ kind: 'groupArchive', id: 'work' });
    ask({ kind: 'archive', id: 'a' });
    expect(archive.mock.calls).toEqual([['work']]);
    stop();
  });
});
