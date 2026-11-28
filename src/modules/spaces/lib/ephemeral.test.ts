import { describe, expect, it } from 'vitest';
import {
  EPHEMERAL_SPACE_ID,
  ephemeralRoot,
  ephemeralSpaceMeta,
  isEphemeralSpace,
} from './ephemeral';

const prefs = {
  enabled: true,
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
      id: EPHEMERAL_SPACE_ID,
      name: 'Scratch',
      root: 'C:/work',
      toolsFollow: 'space',
      createdAt: 5,
      updatedAt: 5,
    });
    expect(ephemeralSpaceMeta({ ...prefs, color: 'blue' }, null).color).toBe('blue');
  });

  it('is told apart by its id', () => {
    expect(isEphemeralSpace(EPHEMERAL_SPACE_ID)).toBe(true);
    expect(isEphemeralSpace('default')).toBe(false);
    expect(isEphemeralSpace(null)).toBe(false);
  });
});
