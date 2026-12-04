import { describe, expect, it } from 'vitest';
import {
  ephemeralRoot,
  ephemeralSpaceMeta,
  isEphemeralSpace,
  renamedEphemeralSpace,
} from './ephemeral';

const prefs = {
  enabled: true,
  startIn: 'ephemeral' as const,
  name: 'Scratch',
  color: null,
  root: '',
  toolsFollow: 'space' as const,
};

describe('the ephemeral Space (E16-15)', () => {
  it('is rooted in the folder lut was opened with, else its Root setting, else nowhere', () => {
    expect(ephemeralRoot('C:/launch', 'C:/setting')).toBe('C:/launch');
    expect(ephemeralRoot(null, 'C:/setting')).toBe('C:/setting');
    expect(ephemeralRoot(null, '  ')).toBeNull();
    expect(ephemeralRoot(null, '')).toBeNull();
  });

  it('is built from its settings, with the colour only when one is set', () => {
    const meta = ephemeralSpaceMeta(prefs, 'C:/work', 5);
    expect(meta).toEqual({
      id: expect.stringMatching(/^sp-/),
      name: 'Scratch',
      ephemeral: { name: 'Scratch' },
      root: 'C:/work',
      toolsFollow: 'space',
      createdAt: 5,
      updatedAt: 5,
    });
    expect(ephemeralSpaceMeta({ ...prefs, color: 'blue' }, null).color).toBe('blue');
  });

  it('gets a new id each time, so a saved one never clashes with the next (E16-16)', () => {
    expect(ephemeralSpaceMeta(prefs, null).id).not.toBe(ephemeralSpaceMeta(prefs, null).id);
  });

  it('is told apart by its mark', () => {
    const meta = ephemeralSpaceMeta(prefs, null);
    const { ephemeral: _ephemeral, ...saved } = meta;
    expect(isEphemeralSpace(meta)).toBe(true);
    expect(isEphemeralSpace(saved)).toBe(false);
    expect(isEphemeralSpace(undefined)).toBe(false);
  });

  it('counts as renamed only while its name differs from the one it started with (E16-16)', () => {
    const meta = ephemeralSpaceMeta(prefs, null);
    const other = { ...meta, id: 'a', ephemeral: undefined, name: 'Other' };
    expect(renamedEphemeralSpace([meta, other])).toBeNull();
    const renamed = { ...meta, name: 'App' };
    expect(renamedEphemeralSpace([other, renamed])).toBe(renamed);
    expect(renamedEphemeralSpace([{ ...renamed, name: 'Scratch' }])).toBeNull();
    expect(renamedEphemeralSpace([other])).toBeNull();
  });
});
