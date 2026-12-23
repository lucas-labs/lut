import { describe, expect, it } from 'vitest';
import type { SpaceMeta } from './store';
import { spacesView, withEphemeral } from './view';

const space = (id: string, groupId = 'default', extra: Partial<SpaceMeta> = {}): SpaceMeta => ({
  id,
  name: id.toUpperCase(),
  root: null,
  toolsFollow: 'pane',
  groupId,
  createdAt: 0,
  updatedAt: 0,
  ...extra,
});
const eph = space('eph', 'default', { ephemeral: { name: 'Scratch' } });
const ids = (spaces: SpaceMeta[]) => spaces.map((s) => s.id);

describe("a window's view of the Spaces", () => {
  it('keeps the ephemeral Space at its place in its group', () => {
    expect(ids(withEphemeral([space('a'), space('b')], [space('a'), eph, space('b')]))).toEqual([
      'a',
      'eph',
      'b',
    ]);
    expect(
      ids(withEphemeral([space('a'), space('c'), space('b')], [eph, space('a'), space('b')])),
    ).toEqual(['eph', 'a', 'c', 'b']);
  });

  it('puts it last in its group when the Spaces after it are gone', () => {
    const work = space('w', 'work');
    expect(ids(withEphemeral([space('a'), work], [space('a'), space('b'), eph, work]))).toEqual([
      'a',
      'eph',
      'w',
    ]);
    expect(ids(withEphemeral([work], [eph]))).toEqual(['w', 'eph']);
  });

  it('splits the archived Spaces out, and keeps the lists that did not change', () => {
    const empty = { spaces: [eph], archived: { spaces: [], states: new Map() }, groups: [] };
    const doc = {
      spaces: [space('a'), space('z', 'default', { archived: true })],
      groups: [{ id: 'default', name: 'Default' }],
      'state:z': { tabs: [], activeTabIndex: 0 },
    };
    const view = spacesView(doc, empty) ?? empty;
    expect(ids(view.spaces)).toEqual(['eph', 'a']);
    expect(ids(view.archived.spaces)).toEqual(['z']);
    expect(view.archived.states.has('z')).toBe(true);
    const again = spacesView(doc, view);
    expect(again?.spaces).toBe(view.spaces);
    expect(again?.groups).toBe(view.groups);
  });

  it('is null when the document cannot be read', () => {
    const empty = { spaces: [], archived: { spaces: [], states: new Map() }, groups: [] };
    expect(spacesView({ spaces: 'nope' }, empty)).toBeNull();
  });
});
