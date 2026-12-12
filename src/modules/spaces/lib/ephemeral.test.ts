import { describe, expect, it } from 'vitest';
import {
  ephemeralRoot,
  ephemeralSpaceMeta,
  isEphemeralSpace,
  renamedEphemeralSpaces,
} from './ephemeral';

const prefs = {
  enabled: true,
  startIn: 'ephemeral' as const,
  name: 'Scratch',
  color: null,
  icon: null,
  root: '',
  toolsFollow: 'space' as const,
};

describe('the ephemeral Space', () => {
  it('is rooted in the folder lut was opened with, else its Root setting, else nowhere', () => {
    expect(ephemeralRoot('C:/launch', 'C:/setting')).toBe('C:/launch');
    expect(ephemeralRoot(null, 'C:/setting')).toBe('C:/setting');
    expect(ephemeralRoot(null, '  ')).toBeNull();
    expect(ephemeralRoot(null, '')).toBeNull();
  });

  it('is built from its settings, with the colour and the icon only when one is set', () => {
    const meta = ephemeralSpaceMeta(prefs, 'C:/work', 'default', 5);
    expect(meta).toEqual({
      id: expect.stringMatching(/^sp-/),
      name: 'Scratch',
      ephemeral: { name: 'Scratch' },
      root: 'C:/work',
      toolsFollow: 'space',
      groupId: 'default',
      createdAt: 5,
      updatedAt: 5,
    });
    expect(ephemeralSpaceMeta({ ...prefs, color: 'blue' }, null, 'default').color).toBe('blue');
    expect(ephemeralSpaceMeta({ ...prefs, icon: 'emoji:🦊' }, null, 'default').icon).toBe(
      'emoji:🦊',
    );
  });

  it('gets a new id each time, so a saved one never clashes with the next', () => {
    expect(ephemeralSpaceMeta(prefs, null, 'default').id).not.toBe(
      ephemeralSpaceMeta(prefs, null, 'default').id,
    );
  });

  it('is told apart by its mark', () => {
    const meta = ephemeralSpaceMeta(prefs, null, 'default');
    const { ephemeral: _ephemeral, ...saved } = meta;
    expect(isEphemeralSpace(meta)).toBe(true);
    expect(isEphemeralSpace(saved)).toBe(false);
    expect(isEphemeralSpace(undefined)).toBe(false);
  });

  it('counts as renamed only while its name differs from the one it started with', () => {
    const meta = ephemeralSpaceMeta(prefs, null, 'default');
    const other = { ...meta, id: 'a', ephemeral: undefined, name: 'Other' };
    expect(renamedEphemeralSpaces([meta, other])).toEqual([]);
    const renamed = { ...meta, name: 'App' };
    expect(renamedEphemeralSpaces([other, renamed])).toEqual([renamed]);
    expect(renamedEphemeralSpaces([{ ...renamed, name: 'Scratch' }])).toEqual([]);
    expect(renamedEphemeralSpaces([other])).toEqual([]);
  });

  it("is made in the group it's asked for, one per group, and each renamed one is listed", () => {
    const work = { ...ephemeralSpaceMeta(prefs, null, 'work'), name: 'Api' };
    const home = { ...ephemeralSpaceMeta(prefs, null, 'default'), name: 'Notes' };
    expect(work.groupId).toBe('work');
    expect(renamedEphemeralSpaces([home, work])).toEqual([home, work]);
  });
});
