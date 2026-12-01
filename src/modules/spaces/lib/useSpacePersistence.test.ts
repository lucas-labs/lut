import { describe, expect, it, vi } from 'vitest';

vi.mock('./store', () => ({ saveState: vi.fn() }));

const { freshTerminalTab } = await import('./serialize');
const { spaceWrites } = await import('./useSpacePersistence');
type LastWrite = import('./useSpacePersistence').LastWrite;
type SpaceMeta = import('./store').SpaceMeta;

const space = (id: string, ephemeral = false): SpaceMeta => ({
  id,
  name: id,
  root: null,
  toolsFollow: 'pane',
  createdAt: 0,
  updatedAt: 0,
  ...(ephemeral && { ephemeral: { name: id } }),
});
const withEphemeral = [space('ephemeral', true), space('a')];

let next = 0;
const allocId = () => ++next;
const tab = (spaceId: string, cwd: string) => freshTerminalTab(spaceId, cwd, allocId);

describe('spaceWrites', () => {
  it('never writes the ephemeral Space (E16-15)', () => {
    const tabs = [tab('ephemeral', 'C:/e'), tab('a', 'C:/a')];
    const writes = spaceWrites(
      { tabs, activeId: tabs[0].id, activeSpaceId: 'ephemeral' },
      withEphemeral,
      new Map(),
    );
    expect(writes.map((w) => w.spaceId)).toEqual(['a']);
  });

  it('writes the ephemeral Space once it is saved (E16-16)', () => {
    const last = new Map<string, LastWrite>();
    const only = tab('ephemeral', 'C:/e');
    const snap = { tabs: [only], activeId: only.id, activeSpaceId: 'ephemeral' };
    expect(spaceWrites(snap, withEphemeral, last)).toEqual([]);
    const writes = spaceWrites(snap, [space('ephemeral'), space('a')], last);
    expect(writes.map((w) => w.spaceId)).toEqual(['ephemeral']);
    expect(writes[0].state.tabs).toHaveLength(1);
  });

  it('drops a tab moved into the ephemeral Space from its old Space, also its last one', () => {
    const last = new Map<string, LastWrite>();
    const moved = tab('a', 'C:/a');
    spaceWrites({ tabs: [moved], activeId: moved.id, activeSpaceId: 'a' }, withEphemeral, last);

    const tabs = [{ ...moved, spaceId: 'ephemeral' }];
    const writes = spaceWrites(
      { tabs, activeId: moved.id, activeSpaceId: 'ephemeral' },
      withEphemeral,
      last,
    );
    expect(writes).toEqual([{ spaceId: 'a', state: { tabs: [], activeTabIndex: 0 } }]);
  });

  it('saves a tab moved out of the ephemeral Space with its new Space', () => {
    const last = new Map<string, LastWrite>();
    const kept = tab('a', 'C:/a');
    const moved = tab('ephemeral', 'C:/e');
    spaceWrites(
      { tabs: [kept, moved], activeId: kept.id, activeSpaceId: 'a' },
      withEphemeral,
      last,
    );

    const tabs = [kept, { ...moved, spaceId: 'a' }];
    const writes = spaceWrites(
      { tabs, activeId: moved.id, activeSpaceId: 'a' },
      withEphemeral,
      last,
    );
    expect(writes).toHaveLength(1);
    expect(writes[0].state.tabs).toHaveLength(2);
    expect(writes[0].state.activeTabIndex).toBe(1);
  });

  it('writes nothing for a Space that never had saved tabs, nor twice for the same tabs', () => {
    const last = new Map<string, LastWrite>();
    const only = tab('a', 'C:/a');
    const snap = { tabs: [only], activeId: only.id, activeSpaceId: 'a' };
    expect(spaceWrites(snap, [space('a'), space('b')], last).map((w) => w.spaceId)).toEqual(['a']);
    expect(spaceWrites(snap, [space('a'), space('b')], last)).toEqual([]);
  });

  it('writes the active Space empty once its last tab closed (E16-14)', () => {
    const last = new Map<string, LastWrite>();
    const only = tab('a', 'C:/a');
    spaceWrites({ tabs: [only], activeId: only.id, activeSpaceId: 'a' }, [space('a')], last);
    const writes = spaceWrites(
      { tabs: [], activeId: null, activeSpaceId: 'a' },
      [space('a')],
      last,
    );
    expect(writes).toEqual([{ spaceId: 'a', state: { tabs: [], activeTabIndex: 0 } }]);
  });
});
