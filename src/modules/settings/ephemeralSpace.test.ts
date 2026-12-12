import { describe, expect, it, vi } from 'vitest';

// `./store` creates its LazyStore at module load; the plugins must be mocked first.
vi.mock('@tauri-apps/plugin-store', () => ({ LazyStore: class {}, Store: class {} }));
vi.mock('@tauri-apps/api/event', () => ({
  emit: async () => undefined,
  listen: async () => () => undefined,
}));

const { coerceEphemeralSpace, DEFAULT_PREFERENCES } = await import('./store');

describe('the ephemeral Space preference', () => {
  it('is on by default, starts in it, named "Ephemeral", with no colour, icon or root, its tools following the pane', () => {
    expect(DEFAULT_PREFERENCES.ephemeralSpace).toEqual({
      enabled: true,
      startIn: 'ephemeral',
      name: 'Ephemeral',
      color: null,
      icon: null,
      root: '',
      toolsFollow: 'pane',
    });
  });

  it('loads the default when none is saved, or what is saved is not an object', () => {
    for (const saved of [undefined, null, true, 'on']) {
      expect(coerceEphemeralSpace(saved)).toEqual(DEFAULT_PREFERENCES.ephemeralSpace);
    }
  });

  it('keeps each field of the right type and defaults the others', () => {
    expect(
      coerceEphemeralSpace({
        enabled: false,
        startIn: 'lastSpace',
        name: '  Scratch ',
        color: 'cyan',
        icon: 'emoji:🦊',
        root: ' C:/work ',
        toolsFollow: 'space',
      }),
    ).toEqual({
      enabled: false,
      startIn: 'lastSpace',
      name: 'Scratch',
      color: 'cyan',
      icon: 'emoji:🦊',
      root: 'C:/work',
      toolsFollow: 'space',
    });
    expect(
      coerceEphemeralSpace({
        enabled: 'no',
        startIn: 'firstSpace',
        name: '   ',
        color: -1,
        icon: 'emoji:rocket',
        root: 7,
        toolsFollow: 'tab',
      }),
    ).toEqual(DEFAULT_PREFERENCES.ephemeralSpace);
    expect(coerceEphemeralSpace({ color: 3 }).color).toBeNull();
    expect(coerceEphemeralSpace({ color: '#ff8800' }).color).toBe('#ff8800');
  });
});
