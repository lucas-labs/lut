import { initialNavigationData, useNavigationStore } from '@/modules/navigation';
import { beforeEach, expect, it, vi } from 'vitest';
import { freshTerminalTab } from './serialize';

vi.mock('@tauri-apps/api/core', async () => (await import('./fakeSpacesBackend')).tauriCore);
vi.mock('@tauri-apps/api/event', async () => (await import('./fakeSpacesBackend')).tauriEvent);

const { savedSpaces, spacesBackend } = await import('./fakeSpacesBackend');
const { loadAll } = await import('./store');
const { saveEphemeralSpace, waitForSpaceSave } = await import('./saveSpace');
const { useSpaces } = await import('./useSpaces');
type SpaceMeta = import('./store').SpaceMeta;
type SpaceGroup = import('./store').SpaceGroup;

let next = 100;
const allocId = () => ++next;
const base = { root: null, toolsFollow: 'pane' as const, createdAt: 0, updatedAt: 0 };

async function start(spaces: SpaceMeta[], groups: SpaceGroup[], blocked = false) {
  spacesBackend.reset({ spaces: spaces.filter((s) => !s.ephemeral), groups });
  spacesBackend.blocked = blocked;
  await loadAll();
  useSpaces.getState().hydrate(spaces, 'eph', {}, undefined, groups);
}

const DEFAULT: SpaceGroup[] = [{ id: 'default', name: 'Default' }];
const twoSpaces = (): SpaceMeta[] => [
  { ...base, id: 'eph', name: 'App', groupId: 'default', ephemeral: { name: 'Scratch' } },
  { ...base, id: 'a', name: 'A', groupId: 'default' },
];

beforeEach(async () => {
  await start(twoSpaces(), DEFAULT);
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
/** What was written, in order: each batch's operations, then the flushes. */
const writes = () => spacesBackend.applied.map((ops) => ops.map((op) => op.op).join('+'));
/** Refuses the `n`th next batch. */
const refuseBatch = (n: number) => {
  for (let k = 1; k < n; k += 1) spacesBackend.beforeApply.push(() => {});
  spacesBackend.beforeApply.push(() => {
    throw new Error('disk full');
  });
};

it('saves its tabs, then the Space and its active id, then writes the file', async () => {
  await expect(saveEphemeralSpace('eph')).resolves.toBe(true);
  expect(mark()).toBeUndefined();
  expect(writes()).toEqual(['setState', 'insert+patch']);
  expect(spacesBackend.flushes).toBe(1);
  expect(savedSpaces().map((s) => s.id)).toEqual(['eph', 'a']);
  expect(savedSpaces()[0]).not.toHaveProperty('ephemeral');
  const state = spacesBackend.doc['state:eph'] as { tabs: unknown[]; activeTabIndex: number };
  expect(state.tabs).toHaveLength(2);
  expect(state.activeTabIndex).toBe(1);
});

it.each([
  ['the Space', () => refuseBatch(2)],
  ['the file', () => void (spacesBackend.flushError = new Error('disk full'))],
])(
  'keeps the mark when %s cannot be written, and saving again writes it again',
  async (_what, fail) => {
    fail();
    await expect(saveEphemeralSpace('eph')).resolves.toBe(false);
    expect(mark()).toEqual({ name: 'Scratch' });
    expect(useSpaces.getState().spaces.map((s) => s.id)).toEqual(['eph', 'a']);
    expect(savedSpaces().map((s) => s.id)).toEqual(['a']);
    spacesBackend.flushError = null;
    await expect(saveEphemeralSpace('eph')).resolves.toBe(true);
    expect(mark()).toBeUndefined();
    expect(spacesBackend.flushes).toBe(1);
  },
);

it('writes no Space when its tabs could not be written', async () => {
  refuseBatch(1);
  await expect(saveEphemeralSpace('eph')).resolves.toBe(false);
  expect(mark()).toEqual({ name: 'Scratch' });
  expect(spacesBackend.applied).toEqual([]);
});

it('saves the Space as it is when it changes while its tabs are written', async () => {
  spacesBackend.beforeApply.push(() => useSpaces.getState().rename('eph', 'Web'));
  await expect(saveEphemeralSpace('eph')).resolves.toBe(true);
  expect(savedSpaces()[0]).toMatchObject({ id: 'eph', name: 'Web' });
  expect(savedSpaces()[0]).not.toHaveProperty('ephemeral');
  expect(spacesBackend.flushes).toBe(1);
});

it('keeps the mark and writes nothing when lut saves no Spaces this session', async () => {
  await start(twoSpaces(), DEFAULT, true);
  await expect(saveEphemeralSpace('eph')).resolves.toBe(false);
  expect(mark()).toEqual({ name: 'Scratch' });
  expect(spacesBackend.applied).toEqual([]);
});

it('gives a Save asked for while one runs its result, and lets a wait end with it', async () => {
  let release = () => {};
  spacesBackend.beforeApply.push(
    () => {},
    () => new Promise<void>((resolve) => (release = resolve)),
  );
  const first = saveEphemeralSpace('eph');
  const second = saveEphemeralSpace('eph');
  let waited = false;
  const wait = waitForSpaceSave().then(() => {
    waited = true;
  });
  await vi.waitFor(() => expect(spacesBackend.beforeApply).toEqual([]));
  expect(waited).toBe(false);
  release();
  await expect(first).resolves.toBe(true);
  await expect(second).resolves.toBe(true);
  await wait;
  expect(waited).toBe(true);
  expect(writes()).toEqual(['setState', 'insert+patch']);
  expect(spacesBackend.flushes).toBe(1);
});

it('does nothing for a Space that is already saved', async () => {
  await saveEphemeralSpace('a');
  expect(spacesBackend.applied).toEqual([]);
});

it("saves another group's ephemeral Space asked for while one is saved, and lets a wait end with both", async () => {
  await start(
    [
      { ...base, id: 'eph', name: 'App', groupId: 'default', ephemeral: { name: 'Scratch' } },
      { ...base, id: 'eph2', name: 'Api', groupId: 'work', ephemeral: { name: 'Scratch' } },
    ],
    [
      { id: 'default', name: 'Default' },
      { id: 'work', name: 'Work' },
    ],
  );
  let release = () => {};
  spacesBackend.beforeFlush.push(() => new Promise<void>((resolve) => (release = resolve)));
  const first = saveEphemeralSpace('eph');
  await vi.waitFor(() => expect(spacesBackend.beforeFlush).toEqual([]));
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
