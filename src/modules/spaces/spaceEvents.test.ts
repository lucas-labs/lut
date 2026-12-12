import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpaceMeta } from './lib/store';
import { useSpaces } from './lib/useSpaces';
import {
  applySpaceEdit,
  bridgeSpaceEvents,
  editGroup,
  listenArchiveRequests,
  listenGroupArchiveRequests,
  requestCreateGroup,
  requestDeleteGroup,
  requestReorderGroups,
  requestUnarchiveGroup,
  type SavedSpaces,
} from './spaceEvents';

const events = vi.hoisted(() => ({
  emitted: [] as [string, unknown][],
  handlers: new Map<string, (event: { payload: unknown }) => void>(),
}));
vi.mock('@tauri-apps/api/event', () => ({
  emit: vi.fn(async (name: string, payload: unknown) => void events.emitted.push([name, payload])),
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    events.handlers.set(name, handler);
    return () => events.handlers.delete(name);
  }),
}));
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
  saveSpacesList: vi.fn(async () => {}),
  saveGroups: vi.fn(async () => {}),
  saveActiveGroupId: vi.fn(async () => {}),
  deleteSpaceData: vi.fn(async () => {}),
  newSpaceId: () => 'sp-new',
  newGroupId: () => 'gr-new',
}));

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
/** How many events the bridge listens to. */
const LISTENERS = 9;
const find = (id: string) => useSpaces.getState().spaces.find((s) => s.id === id);

beforeEach(() => {
  events.emitted = [];
  events.handlers.clear();
  authorize.mockClear();
  deleteSpace.mockClear();
  deleteGroup.mockClear();
  unarchiveGroup.mockClear();
  useSpaces
    .getState()
    .hydrate(
      [
        space(EPHEMERAL_SPACE_ID, { ephemeral: { name: 'EPHEMERAL' } }),
        space('a', { color: 'red' }),
        space('b'),
      ],
      'a',
    );
});

describe('editing a Space from Settings', () => {
  it('renames, recolours and points its tools at the root', () => {
    applySpaceEdit({ id: 'a', patch: { name: '  App ', color: null, toolsFollow: 'space' } });
    expect(find('a')).toMatchObject({ name: 'App', color: undefined, toolsFollow: 'space' });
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
    const stop = bridgeSpaceEvents({ deleteSpace, deleteGroup });
    await vi.waitFor(() => expect(events.handlers.size).toBe(LISTENERS));
    events.handlers.get('lut:spaces-request')?.({ payload: undefined });
    events.handlers.get('lut:space-edit')?.({ payload: { id: 'b', patch: { name: 'Back end' } } });
    const lists = events.emitted.filter(([name]) => name === 'lut:spaces-list');
    expect(
      lists.map(([, list]) => (list as { spaces: SpaceMeta[] }).spaces.map((s) => s.name)),
    ).toEqual([
      ['A', 'B'],
      ['A', 'Back end'],
    ]);
    stop();
  });
});

describe('archived Spaces in Settings', () => {
  beforeEach(() => {
    useSpaces
      .getState()
      .hydrate(
        [space('a')],
        'a',
        {},
        { spaces: [space('z', { archived: true })], states: new Map() },
      );
  });

  it('lists them after the others, marked, and again when one is archived or unarchived', async () => {
    const stop = bridgeSpaceEvents({ deleteSpace, deleteGroup });
    await vi.waitFor(() => expect(events.handlers.size).toBe(LISTENERS));
    events.handlers.get('lut:spaces-request')?.({ payload: undefined });
    useSpaces.getState().unarchive('z');
    const lists = events.emitted.filter(([name]) => name === 'lut:spaces-list');
    expect(
      lists.map(([, list]) =>
        (list as { spaces: SpaceMeta[] }).spaces.map((s) => [s.id, s.archived]),
      ),
    ).toEqual([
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
    const stop = bridgeSpaceEvents({ deleteSpace, deleteGroup });
    await vi.waitFor(() => expect(events.handlers.size).toBe(LISTENERS));
    events.handlers.get('lut:space-unarchive')?.({ payload: 'z' });
    expect(unarchive).toHaveBeenCalledWith('z');
    stop();
  });

  it('lists the Spaces that can be archived: not while the active group holds only one', async () => {
    const stop = bridgeSpaceEvents({ deleteSpace, deleteGroup });
    await vi.waitFor(() => expect(events.handlers.size).toBe(LISTENERS));
    events.handlers.get('lut:spaces-request')?.({ payload: undefined });
    useSpaces.getState().create({ name: 'B', root: null });
    const lists = events.emitted.filter(([name]) => name === 'lut:spaces-list');
    expect(lists.map(([, list]) => (list as SavedSpaces).removable)).toEqual([[], ['a', 'sp-new']]);
    stop();
  });

  it('hands an archive request from Settings to the main window', async () => {
    const archive = vi.fn();
    const stop = listenArchiveRequests(archive);
    await vi.waitFor(() => expect(events.handlers.has('lut:space-archive')).toBe(true));
    events.handlers.get('lut:space-archive')?.({ payload: 'a' });
    expect(archive).toHaveBeenCalledWith('a');
    stop();
  });

  it('deletes a Space Settings asks for, archived or not, but never the last one', async () => {
    const stop = bridgeSpaceEvents({ deleteSpace, deleteGroup });
    await vi.waitFor(() => expect(events.handlers.size).toBe(LISTENERS));
    const ask = (id: string) => events.handlers.get('lut:space-delete')?.({ payload: id });
    ask('a');
    expect(deleteSpace).not.toHaveBeenCalled();
    ask('z');
    expect(deleteSpace).toHaveBeenCalledWith('z');
    useSpaces.getState().create({ name: 'B', root: null });
    ask('a');
    expect(deleteSpace).toHaveBeenLastCalledWith('a');
    stop();
  });

  it('edits an archived Space', () => {
    applySpaceEdit({ id: 'z', patch: { name: 'Zed' } });
    expect(useSpaces.getState().archived.spaces[0]).toMatchObject({ name: 'Zed', archived: true });
  });
});

describe('Space groups in Settings', () => {
  beforeEach(() => {
    useSpaces
      .getState()
      .hydrate([space('a'), space('w', { groupId: 'work' })], 'a', {}, undefined, [
        { id: 'default', name: 'Default' },
        { id: 'work', name: 'Work' },
        { id: 'old', name: 'Old', archived: true },
      ]);
  });

  /** Starts the bridge and returns the handler for each event Settings sends. */
  const bridge = async () => {
    const stop = bridgeSpaceEvents({ deleteSpace, deleteGroup });
    await vi.waitFor(() => expect(events.handlers.size).toBe(LISTENERS));
    return stop;
  };
  /** Delivers the last event a sender emitted to the bridge, as Tauri does. */
  const deliver = async (send: () => Promise<void>) => {
    await send();
    const [name, payload] = events.emitted[events.emitted.length - 1];
    events.handlers.get(name)?.({ payload });
  };
  const groups = () => useSpaces.getState().groups.map((g) => [g.id, g.name]);
  const lastList = () => {
    const lists = events.emitted.filter(([name]) => name === 'lut:spaces-list');
    return lists[lists.length - 1]?.[1] as SavedSpaces;
  };

  it('lists the groups and the active one, again when they change', async () => {
    const stop = await bridge();
    events.handlers.get('lut:spaces-request')?.({ payload: undefined });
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
    useSpaces.getState().hydrate([space('a')], 'a');
    await deliver(() => requestDeleteGroup('default'));
    expect(deleteGroup).toHaveBeenCalledTimes(2);
    stop();
  });

  it('hands a group archive request from Settings to the main window', async () => {
    const archive = vi.fn();
    const stop = listenGroupArchiveRequests(archive);
    await vi.waitFor(() => expect(events.handlers.has('lut:space-group-archive')).toBe(true));
    events.handlers.get('lut:space-group-archive')?.({ payload: 'work' });
    expect(archive).toHaveBeenCalledWith('work');
    stop();
  });
});
