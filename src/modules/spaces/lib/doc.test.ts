import { describe, expect, it } from 'vitest';
import { applyOps, patchFields, type SpacesDoc } from './doc';

const doc: SpacesDoc = {
  spaces: [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B' },
    { id: 'c', name: 'C' },
  ],
  activeGroupId: 'default',
};
const ids = (d: SpacesDoc) => (d.spaces as { id: string }[]).map((s) => s.id);

describe('applying operations to the Spaces document', () => {
  it('inserts an item last or at its index, and refuses an id already listed', () => {
    expect(ids(applyOps(doc, [{ op: 'insert', list: 'spaces', item: { id: 'd' } }]))).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
    expect(
      ids(applyOps(doc, [{ op: 'insert', list: 'spaces', item: { id: 'd' }, index: 1 }])),
    ).toEqual(['a', 'd', 'b', 'c']);
    expect(() => applyOps(doc, [{ op: 'insert', list: 'spaces', item: { id: 'a' } }])).toThrow();
  });

  it('changes nothing when one operation of the batch is refused', () => {
    const before = structuredClone(doc);
    expect(() =>
      applyOps(doc, [
        { op: 'remove', list: 'spaces', id: 'a' },
        { op: 'insert', list: 'spaces', item: { id: 'b' } },
      ]),
    ).toThrow();
    expect(doc).toEqual(before);
  });

  it('patches fields, removes one with null, and skips an item that is gone', () => {
    const next = applyOps(doc, [
      { op: 'patch', list: 'spaces', id: 'a', fields: { name: 'App', color: 'red' } },
      { op: 'patch', list: 'spaces', id: 'a', fields: { color: null } },
      { op: 'patch', list: 'spaces', id: 'gone', fields: { name: 'Back' } },
    ]);
    expect(next.spaces).toEqual([
      { id: 'a', name: 'App' },
      { id: 'b', name: 'B' },
      { id: 'c', name: 'C' },
    ]);
    expect(() =>
      applyOps(doc, [{ op: 'patch', list: 'spaces', id: 'a', fields: { id: 'z' } }]),
    ).toThrow();
  });

  it('turns undefined patch fields into null, so they are removed', () => {
    expect(patchFields({ name: 'A', color: undefined })).toEqual({ name: 'A', color: null });
  });

  it('removes an item and skips one that is gone', () => {
    const next = applyOps(doc, [
      { op: 'remove', list: 'spaces', id: 'b' },
      { op: 'remove', list: 'spaces', id: 'gone' },
    ]);
    expect(ids(next)).toEqual(['a', 'c']);
  });

  it('moves an item last, and skips one that is gone', () => {
    const next = applyOps(doc, [
      { op: 'moveLast', list: 'spaces', id: 'a' },
      { op: 'moveLast', list: 'spaces', id: 'gone' },
    ]);
    expect(ids(next)).toEqual(['b', 'c', 'a']);
  });

  it('reorders items within the places they hold, leaving the others', () => {
    expect(ids(applyOps(doc, [{ op: 'reorder', list: 'spaces', ids: ['c', 'a'] }]))).toEqual([
      'c',
      'b',
      'a',
    ]);
    expect(
      ids(applyOps(doc, [{ op: 'reorder', list: 'spaces', ids: ['gone', 'b', 'b'] }])),
    ).toEqual(['a', 'b', 'c']);
  });

  it("sets and removes a Space's tabs", () => {
    const set = applyOps(doc, [{ op: 'setState', id: 'a', state: { tabs: [] } }]);
    expect(set['state:a']).toEqual({ tabs: [] });
    expect('state:a' in applyOps(set, [{ op: 'removeState', id: 'a' }])).toBe(false);
  });

  it('sets a value, removes it with null, and never sets a list or tabs', () => {
    expect(applyOps(doc, [{ op: 'set', key: 'activeGroupId', value: 'work' }]).activeGroupId).toBe(
      'work',
    );
    expect(
      'activeGroupId' in applyOps(doc, [{ op: 'set', key: 'activeGroupId', value: null }]),
    ).toBe(false);
    expect(() => applyOps(doc, [{ op: 'set', key: 'spaces', value: [] }])).toThrow();
    expect(() => applyOps(doc, [{ op: 'set', key: 'state:a', value: {} }])).toThrow();
  });

  it('refuses a list that is not one', () => {
    expect(() => applyOps({ spaces: 7 }, [{ op: 'remove', list: 'spaces', id: 'a' }])).toThrow();
  });
});
