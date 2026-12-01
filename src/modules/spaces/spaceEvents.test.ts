import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpaceMeta } from './lib/store';
import { useSpaces } from './lib/useSpaces';
import { applySpaceEdit, bridgeSpaceEvents } from './spaceEvents';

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
vi.mock('./lib/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/store')>()),
  saveSpacesList: vi.fn(async () => {}),
  saveActiveId: vi.fn(async () => {}),
  deleteSpaceData: vi.fn(async () => {}),
}));

const space = (id: string, over: Partial<SpaceMeta> = {}): SpaceMeta => ({
  id,
  name: id.toUpperCase(),
  root: `C:/${id}`,
  toolsFollow: 'pane',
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

describe('editing a Space from Settings (E18-02)', () => {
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
    const stop = bridgeSpaceEvents();
    await vi.waitFor(() => expect(events.handlers.size).toBe(2));
    events.handlers.get('lut:spaces-request')?.({ payload: undefined });
    events.handlers.get('lut:space-edit')?.({ payload: { id: 'b', patch: { name: 'Back end' } } });
    const lists = events.emitted.filter(([name]) => name === 'lut:spaces-list');
    expect(lists.map(([, list]) => (list as SpaceMeta[]).map((s) => s.name))).toEqual([
      ['A', 'B'],
      ['A', 'Back end'],
    ]);
    stop();
  });
});
