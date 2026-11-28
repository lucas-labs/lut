import { beforeEach, describe, expect, it } from 'vitest';
import {
  forgetPaneRuntime,
  HOST_RUNTIME,
  runtimeFor,
  runtimeKey,
  setContextRuntime,
  setPaneRuntime,
  toolsRuntime,
  useToolRuntimes,
} from './runtime';

const ubuntu = { kind: 'wsl', distro: 'Ubuntu' } as const;

describe('where tools run', () => {
  beforeEach(() => useToolRuntimes.setState({ panes: {}, context: HOST_RUNTIME }));

  it('keeps a WSL pane on a drive folder in its distro', () => {
    expect(toolsRuntime('C:/dev/x', ubuntu)).toEqual(ubuntu);
  });

  it('runs tools for a folder inside a distro in that distro, whatever pane looks at it', () => {
    expect(toolsRuntime('//wsl.localhost/Debian/home/u', HOST_RUNTIME)).toEqual({
      kind: 'wsl',
      distro: 'Debian',
    });
    expect(toolsRuntime('//wsl.localhost/Debian/home/u', ubuntu)).toEqual({
      kind: 'wsl',
      distro: 'Debian',
    });
  });

  it('runs tools on the host for a host pane on a drive folder, or with no pane', () => {
    expect(toolsRuntime('C:/dev/x', HOST_RUNTIME)).toEqual(HOST_RUNTIME);
    expect(toolsRuntime('C:/dev/x', null)).toEqual(HOST_RUNTIME);
    expect(toolsRuntime(null, ubuntu)).toEqual(ubuntu);
  });

  it('keys caches by runtime', () => {
    expect(runtimeKey(HOST_RUNTIME)).toBe('host');
    expect(runtimeKey(ubuntu)).toBe('wsl:Ubuntu');
  });

  it('answers from the context pane, and forgets a closed pane', () => {
    setContextRuntime(ubuntu);
    expect(runtimeFor('C:/dev/x')).toEqual(ubuntu);
    setPaneRuntime(7, ubuntu);
    expect(useToolRuntimes.getState().panes[7]).toEqual(ubuntu);
    forgetPaneRuntime(7);
    expect(useToolRuntimes.getState().panes[7]).toBeUndefined();
  });
});
