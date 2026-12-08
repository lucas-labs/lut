import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpaceMeta } from './lib/store';
import { useSpaces } from './lib/useSpaces';
import { applySpaceEdit, bridgeSpaceEvents, listenArchiveRequests } from './spaceEvents';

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
const deleteSpace = vi.hoisted(() => vi.fn());
vi.mock('./lib/archive', () => ({ unarchiveSpace: unarchive }));
vi.mock('./lib/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/store')>()),
  saveSpacesList: vi.fn(async () => {}),
  saveGroups: vi.fn(async () => {}),
  saveActiveGroupId: vi.fn(async () => {}),
  deleteSpaceData: vi.fn(async () => {}),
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
const find = (id: string) => useSpaces.getState().spaces.find((s) => s.id === id);

beforeEach(() => {
  events.emitted = [];
  events.handlers.clear();
  authorize.mockClear();
  deleteSpace.mockClear();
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
    const stop = bridgeSpaceEvents(deleteSpace);
    await vi.waitFor(() => expect(events.handlers.size).toBe(4));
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
    const stop = bridgeSpaceEvents(deleteSpace);
    await vi.waitFor(() => expect(events.handlers.size).toBe(4));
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
    const stop = bridgeSpaceEvents(deleteSpace);
    await vi.waitFor(() => expect(events.handlers.size).toBe(4));
    events.handlers.get('lut:space-unarchive')?.({ payload: 'z' });
    expect(unarchive).toHaveBeenCalledWith('z');
    stop();
  });

  it('says whether a Space can be archived: not while the list holds only one', async () => {
    const stop = bridgeSpaceEvents(deleteSpace);
    await vi.waitFor(() => expect(events.handlers.size).toBe(4));
    events.handlers.get('lut:spaces-request')?.({ payload: undefined });
    useSpaces.getState().create({ name: 'B', root: null });
    const lists = events.emitted.filter(([name]) => name === 'lut:spaces-list');
    expect(lists.map(([, list]) => (list as { canRemove: boolean }).canRemove)).toEqual([
      false,
      true,
    ]);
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
    const stop = bridgeSpaceEvents(deleteSpace);
    await vi.waitFor(() => expect(events.handlers.size).toBe(4));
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
