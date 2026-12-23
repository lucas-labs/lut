import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', async () => (await import('./fakeSpacesBackend')).tauriCore);
vi.mock('@tauri-apps/api/event', async () => (await import('./fakeSpacesBackend')).tauriEvent);

const { spacesBackend } = await import('./fakeSpacesBackend');
const store = await import('./store');

const space = {
  id: 'a',
  name: 'A',
  root: null,
  toolsFollow: 'pane' as const,
  groupId: 'default',
  createdAt: 1,
  updatedAt: 1,
};
const brokenTab = { tabs: [{ kind: 'browser' }], activeTabIndex: 0 };

const rename = (name: string) => [
  { op: 'patch' as const, list: 'spaces' as const, id: 'a', fields: { name } },
];

/** Whether a flush reaches the backend: nothing is written while saving is blocked. */
async function flushes(): Promise<boolean> {
  const before = spacesBackend.flushes;
  await store.flushSpacesStore();
  return spacesBackend.flushes > before;
}

beforeEach(() => spacesBackend.reset());

describe('loadAll', () => {
  it('loads a valid document', async () => {
    spacesBackend.reset({ spaces: [space], activeGroupId: 'default' });
    const load = await store.loadAll();
    expect(load.data.spaces).toEqual([space]);
    expect(load.data.activeGroupId).toBe('default');
    expect(load.data.groups).toEqual([{ id: 'default', name: 'Default' }]);
    expect(load.revision).toBe(0);
    expect(load.recovered).toBeNull();
    expect(load.brokenTabsCopy).toBeNull();
    expect(store.canSaveSpaces()).toBe(true);
    expect(await flushes()).toBe(true);
  });

  it('has a copy of a file with broken tabs kept before saving over them', async () => {
    spacesBackend.reset({ spaces: [space], 'state:a': brokenTab });
    const load = await store.loadAll();
    expect(load.brokenTabs).toHaveLength(1);
    expect(load.brokenTabsCopy).toEqual({
      backupPath: '/data/lut-spaces.corrupt-2.json',
      reason: '1 saved tab could not be restored',
    });
    expect(store.canSaveSpaces()).toBe(true);
  });

  it('reports broken tabs in the first window only', async () => {
    spacesBackend.reset({ spaces: [space], 'state:a': brokenTab });
    await store.loadAll();
    const second = await store.loadAll();
    expect(second.brokenTabs).toEqual([]);
    expect(second.brokenTabsCopy).toBeNull();
  });

  it('saves nothing when a file with broken tabs could not be copied', async () => {
    spacesBackend.reset({ spaces: [space], 'state:a': brokenTab });
    spacesBackend.copyAside = { backupPath: '', reason: '' };
    const load = await store.loadAll();
    expect(load.brokenTabsCopy?.backupPath).toBe('');
    expect(store.canSaveSpaces()).toBe(false);
    expect(await flushes()).toBe(false);
  });

  it('has a document of the wrong shape moved aside and loads the defaults', async () => {
    spacesBackend.reset({ spaces: [{ ...space, name: 7 }] });
    const load = await store.loadAll();
    expect(load.data).toEqual({
      spaces: [],
      groups: [{ id: 'default', name: 'Default' }],
      activeGroupId: null,
      states: new Map(),
    });
    expect(load.recovered).toEqual({
      backupPath: '/data/lut-spaces.corrupt-1.json',
      reason: 'Unexpected saved Spaces data at spaces[0].name',
    });
    expect(load.revision).toBe(1);
    expect(store.spacesDoc()).toEqual({});
    expect(store.canSaveSpaces()).toBe(true);
  });

  it('reports a file the backend moved aside', async () => {
    spacesBackend.notice = { backupPath: '/data/lut-spaces.corrupt-3.json', reason: 'EOF' };
    const load = await store.loadAll();
    expect(load.data.spaces).toEqual([]);
    expect(load.recovered).toEqual({
      backupPath: '/data/lut-spaces.corrupt-3.json',
      reason: 'EOF',
    });
    expect((await store.loadAll()).recovered).toBeNull();
  });

  it('saves nothing when the file could not be read and was left in place', async () => {
    spacesBackend.blocked = true;
    spacesBackend.notice = { backupPath: '', reason: 'could not read lut-spaces.json: denied' };
    const load = await store.loadAll();
    expect(load.recovered?.backupPath).toBe('');
    expect(store.canSaveSpaces()).toBe(false);
    expect(await flushes()).toBe(false);
  });

  it('saves nothing when a document of the wrong shape could not be moved aside', async () => {
    spacesBackend.reset({ spaces: 'not a list' });
    spacesBackend.moveAside = { backupPath: '', reason: '' };
    const load = await store.loadAll();
    expect(load.recovered?.backupPath).toBe('');
    expect(load.data.spaces).toEqual([]);
    expect(store.canSaveSpaces()).toBe(false);
  });
});

describe('changes to the Spaces document', () => {
  beforeEach(async () => {
    spacesBackend.reset({ spaces: [space] });
    await store.loadAll();
  });

  const name = () => (store.spacesDoc().spaces as { name: string }[])[0].name;

  it('shows a batch at once and sends it to the backend', async () => {
    const seen: unknown[] = [];
    const stop = store.onSpacesDocChange((doc) => seen.push(doc));
    const sent = store.commitSpaces(rename('B'));
    expect(name()).toBe('B');
    await sent;
    stop();
    expect(spacesBackend.applied).toEqual([rename('B')]);
    expect(seen.length).toBeGreaterThan(0);
  });

  it('applies the batches of other windows', () => {
    spacesBackend.applyFrom('window-2', rename('Theirs'));
    expect(name()).toBe('Theirs');
  });

  it('keeps its own pending batch over a change that landed before it', async () => {
    spacesBackend.holding = true;
    const sent = store.commitSpaces(rename('Mine'));
    spacesBackend.applyFrom('window-2', rename('Theirs'));
    expect(name()).toBe('Mine');
    spacesBackend.release();
    await sent;
    expect(name()).toBe('Mine');
    expect((spacesBackend.doc.spaces as { name: string }[])[0].name).toBe('Mine');
  });

  it('takes a change that landed after its own', async () => {
    await store.commitSpaces(rename('Mine'));
    spacesBackend.applyFrom('window-2', rename('Theirs'));
    expect(name()).toBe('Theirs');
  });

  it('drops a batch the backend refuses', async () => {
    spacesBackend.refuse = 'refused';
    await expect(store.commitSpaces(rename('Mine'))).rejects.toBe('refused');
    expect(name()).toBe('A');
  });

  it('refuses a batch based on a revision that moved on', async () => {
    spacesBackend.applyFrom('window-2', rename('Theirs'));
    const error = await store.commitSpaces(rename('Mine'), 0).catch((e: unknown) => e);
    expect(store.isStale(error)).toBe(true);
    expect(name()).toBe('Theirs');
  });

  it('flushes after the batches it sent', async () => {
    spacesBackend.holding = true;
    void store.commitSpaces(rename('Mine'));
    const flushed = store.flushSpacesStore();
    expect(spacesBackend.flushes).toBe(0);
    spacesBackend.release();
    await flushed;
    expect(spacesBackend.applied).toHaveLength(1);
    expect(spacesBackend.flushes).toBe(1);
  });
});
