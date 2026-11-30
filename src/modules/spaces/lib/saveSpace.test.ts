import { initialNavigationData, useNavigationStore } from '@/modules/navigation';
import { beforeEach, expect, it, vi } from 'vitest';
import { freshTerminalTab } from './serialize';

const order = vi.hoisted(() => [] as string[]);
const store = vi.hoisted(() => ({
  saveSpacesList: vi.fn(async () => {
    order.push('list');
  }),
  saveActiveId: vi.fn(async () => {
    order.push('active');
  }),
  saveState: vi.fn(async (id: string) => {
    order.push(`tabs:${id}`);
  }),
  deleteSpaceData: vi.fn(async () => {}),
  canSaveSpaces: vi.fn(() => true),
  flushSpacesStore: vi.fn(async () => {
    order.push('flush');
  }),
}));
vi.mock('./store', () => ({ ...store, newSpaceId: () => 'sp-new' }));

const { saveEphemeralSpace } = await import('./saveSpace');
const { useSpaces } = await import('./useSpaces');

let next = 100;
const allocId = () => ++next;

beforeEach(() => {
  vi.clearAllMocks();
  order.length = 0;
  const base = { root: null, toolsFollow: 'pane' as const, createdAt: 0, updatedAt: 0 };
  useSpaces.getState().hydrate(
    [
      { ...base, id: 'eph', name: 'App', ephemeral: { name: 'Scratch' } },
      { ...base, id: 'a', name: 'A' },
    ],
    'eph',
  );
  const tabs = [
    freshTerminalTab('eph', 'C:/app', allocId),
    freshTerminalTab('eph', 'C:/app/web', allocId),
  ];
  useNavigationStore.setState({
    ...initialNavigationData(),
    tabs,
    activeId: tabs[1].id,
    activeSpaceId: 'eph',
  });
});

const mark = () => useSpaces.getState().spaces[0].ephemeral;

it('saves its tabs, then the list and the active id, now, then writes the file (E16-16)', async () => {
  await expect(saveEphemeralSpace('eph')).resolves.toBe(true);
  expect(mark()).toBeUndefined();
  expect(order.slice(0, 4)).toEqual(['tabs:eph', 'list', 'active', 'flush']);
  // The saved list leaves no Space marked.
  const [list] = store.saveSpacesList.mock.calls[0] as unknown as [{ ephemeral?: unknown }[]];
  expect(list.every((s) => s.ephemeral === undefined)).toBe(true);
  const [, state] = store.saveState.mock.calls[0] as unknown as [
    string,
    { tabs: unknown[]; activeTabIndex: number },
  ];
  expect(state.tabs).toHaveLength(2);
  expect(state.activeTabIndex).toBe(1);
});

it('keeps the mark when writing fails, so it can be saved again', async () => {
  store.flushSpacesStore.mockRejectedValueOnce(new Error('disk full'));
  await expect(saveEphemeralSpace('eph')).resolves.toBe(false);
  expect(mark()).toEqual({ name: 'Scratch' });
});

it('writes no list naming the Space when its tabs could not be written', async () => {
  store.saveState.mockRejectedValueOnce(new Error('disk full'));
  await expect(saveEphemeralSpace('eph')).resolves.toBe(false);
  expect(mark()).toEqual({ name: 'Scratch' });
  expect(store.saveSpacesList).not.toHaveBeenCalled();
});

it('writes the list with the Space last when the list changes while saving', async () => {
  store.saveState.mockImplementationOnce(async () => {
    useSpaces.getState().rename('eph', 'Web');
  });
  await expect(saveEphemeralSpace('eph')).resolves.toBe(true);
  const [list] = store.saveSpacesList.mock.lastCall as unknown as [
    { id: string; name: string; ephemeral?: unknown }[],
  ];
  expect(list[0]).toMatchObject({ id: 'eph', name: 'Web' });
  expect(list[0].ephemeral).toBeUndefined();
  expect(order[order.length - 1]).toBe('flush');
});

it('keeps the mark and writes nothing when lut saves no Spaces this session', async () => {
  store.canSaveSpaces.mockReturnValueOnce(false);
  await expect(saveEphemeralSpace('eph')).resolves.toBe(false);
  expect(mark()).toEqual({ name: 'Scratch' });
  expect(order).toEqual([]);
});

it('does nothing for a Space that is already saved', async () => {
  await saveEphemeralSpace('a');
  expect(order).toEqual([]);
});
