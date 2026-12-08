import { initialNavigationData, useNavigationStore } from '@/modules/navigation';
import { beforeEach, expect, it, vi } from 'vitest';
import { freshTerminalTab } from './serialize';

const order = vi.hoisted(() => [] as string[]);
const store = vi.hoisted(() => ({
  saveSpacesList: vi.fn(async () => {
    order.push('list');
  }),
  saveGroups: vi.fn(async () => {
    order.push('active');
  }),
  saveActiveGroupId: vi.fn(async () => {}),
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

const { saveEphemeralSpace, waitForSpaceSave } = await import('./saveSpace');
const { useSpaces } = await import('./useSpaces');

let next = 100;
const allocId = () => ++next;

beforeEach(() => {
  vi.clearAllMocks();
  order.length = 0;
  const base = {
    root: null,
    toolsFollow: 'pane' as const,
    groupId: 'default',
    createdAt: 0,
    updatedAt: 0,
  };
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

it('saves its tabs, then the list and the active id, then writes the file', async () => {
  await expect(saveEphemeralSpace('eph')).resolves.toBe(true);
  expect(mark()).toBeUndefined();
  expect(order).toEqual(['tabs:eph', 'list', 'active', 'flush']);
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

it.each(['saveSpacesList', 'flushSpacesStore'] as const)(
  'keeps the mark when %s fails, and saving again writes it again',
  async (write) => {
    store[write].mockRejectedValueOnce(new Error('disk full'));
    await expect(saveEphemeralSpace('eph')).resolves.toBe(false);
    expect(mark()).toEqual({ name: 'Scratch' });
    order.length = 0;
    await expect(saveEphemeralSpace('eph')).resolves.toBe(true);
    expect(order).toEqual(['tabs:eph', 'list', 'active', 'flush']);
    expect(mark()).toBeUndefined();
  },
);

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

it('gives a Save asked for while one runs its result, and lets a wait end with it', async () => {
  let release = () => {};
  store.saveSpacesList.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = () => {
          order.push('list');
          resolve();
        };
      }),
  );
  const first = saveEphemeralSpace('eph');
  const second = saveEphemeralSpace('eph');
  let waited = false;
  const wait = waitForSpaceSave().then(() => {
    waited = true;
  });
  await vi.waitFor(() => expect(store.saveSpacesList).toHaveBeenCalled());
  expect(waited).toBe(false);
  release();
  await expect(first).resolves.toBe(true);
  await expect(second).resolves.toBe(true);
  await wait;
  expect(waited).toBe(true);
  expect(order).toEqual(['tabs:eph', 'list', 'active', 'flush']);
});

it('does nothing for a Space that is already saved', async () => {
  await saveEphemeralSpace('a');
  expect(order).toEqual([]);
});

it("saves another group's ephemeral Space asked for while one is saved, and lets a wait end with both", async () => {
  const base = { root: null, toolsFollow: 'pane' as const, createdAt: 0, updatedAt: 0 };
  useSpaces.getState().hydrate(
    [
      { ...base, id: 'eph', name: 'App', groupId: 'default', ephemeral: { name: 'Scratch' } },
      { ...base, id: 'eph2', name: 'Api', groupId: 'work', ephemeral: { name: 'Scratch' } },
    ],
    'eph',
    {},
    undefined,
    [
      { id: 'default', name: 'Default' },
      { id: 'work', name: 'Work' },
    ],
  );
  let release = () => {};
  store.saveState.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
  const first = saveEphemeralSpace('eph');
  const second = saveEphemeralSpace('eph2');
  let waited = false;
  const wait = waitForSpaceSave().then(() => {
    waited = true;
  });
  await expect(second).resolves.toBe(true);
  expect(waited).toBe(false);
  release();
  await expect(first).resolves.toBe(true);
  await wait;
  expect(useSpaces.getState().spaces.map((s) => s.ephemeral)).toEqual([undefined, undefined]);
});
