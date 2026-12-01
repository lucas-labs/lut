import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
  saveSpacesList: vi.fn(async () => {}),
  saveActiveId: vi.fn(async () => {}),
  deleteSpaceData: vi.fn(async () => {}),
  flushSpacesStore: vi.fn(async () => {}),
}));
vi.mock('./store', () => ({ ...store, newSpaceId: () => 'sp-new' }));

const { useSpaces } = await import('./useSpaces');
type SpaceMeta = import('./store').SpaceMeta;

const space = (id: string, over: Partial<SpaceMeta> = {}): SpaceMeta => ({
  id,
  name: id,
  root: null,
  toolsFollow: 'pane',
  createdAt: 0,
  updatedAt: 0,
  ...over,
});
const ephemeral = space('eph', { name: 'App', ephemeral: { name: 'Scratch' } });

beforeEach(() => {
  vi.clearAllMocks();
  useSpaces.getState().hydrate([ephemeral, space('a'), space('b')], 'a');
});

describe('the ephemeral Space in the Spaces store (E16-15)', () => {
  it('is never saved as the active Space, nor its tabs deleted', () => {
    useSpaces.getState().setActive('eph');
    expect(store.saveActiveId).not.toHaveBeenCalled();
    useSpaces.getState().setActive('b');
    expect(store.saveActiveId).toHaveBeenCalledWith('b');
    useSpaces.getState().setActive('eph');
    useSpaces.getState().remove('eph');
    expect(store.deleteSpaceData).not.toHaveBeenCalled();
    useSpaces.getState().remove('a');
    expect(store.deleteSpaceData).toHaveBeenCalledWith('a');
  });
});

describe('saving the ephemeral Space (E16-16)', () => {
  it('drops the mark and saves it in the list, keeping its settings', async () => {
    await useSpaces.getState().save('eph');
    const saved = useSpaces.getState().spaces[0];
    expect(saved).toMatchObject({ id: 'eph', name: 'App' });
    expect(saved.ephemeral).toBeUndefined();
    expect(store.saveSpacesList).toHaveBeenLastCalledWith([saved, space('a'), space('b')]);
    expect(store.saveActiveId).not.toHaveBeenCalled();
  });

  it('saves it as the active Space when it is', async () => {
    useSpaces.getState().setActive('eph');
    await useSpaces.getState().save('eph');
    expect(store.saveActiveId).toHaveBeenCalledWith('eph');
  });

  it('keeps another Space chosen while it is being saved as the active one', async () => {
    useSpaces.getState().setActive('eph');
    store.saveSpacesList.mockImplementationOnce(async () => {
      useSpaces.getState().setActive('a');
    });
    await useSpaces.getState().save('eph');
    expect(store.saveActiveId).toHaveBeenCalledWith('a');
    expect(store.saveActiveId).not.toHaveBeenCalledWith('eph');
  });
});
