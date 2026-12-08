// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaletteItem } from './types';

const previewThemeId = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({ invoke: () => Promise.resolve([]) }));
vi.mock('@/modules/theme', () => ({
  listBuiltinThemes: () => [
    { id: 'lut', name: 'lut' },
    { id: 'dawn', name: 'Dawn' },
  ],
  useTheme: () => ({ themeId: 'lut', customThemes: [], setThemeId: () => {}, previewThemeId }),
}));

const { CommandPalette } = await import('./CommandPalette');

const COMMANDS: PaletteItem[] = [{ id: 'theme.pick', title: 'Change theme...', group: 'View', run: () => {} }];

let host: HTMLDivElement;
let root: Root;

beforeAll(() => {
  // cmdk scrolls the selected row into view; happy-dom has no layout.
  Element.prototype.scrollIntoView ??= () => {};
});

beforeEach(() => {
  previewThemeId.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (open: boolean) =>
  act(async () =>
    root.render(
      createElement(CommandPalette, {
        open,
        onOpenChange: () => {},
        initialMode: 'commands',
        commandItems: COMMANDS,
        workspaceRoot: null,
        onOpenContentHit: () => {},
        onOpenFile: () => {},
        onOpenProfile: () => {},
        spaceGroups: [],
        activeSpaceGroupId: 'default',
        onSwitchSpaceGroup: () => {},
      }),
    ),
  );

const input = () => document.querySelector('[cmdk-input]') as HTMLInputElement;
const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

async function press(key: string) {
  await act(async () => {
    input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
}

describe('the palette themes page', () => {
  it('previews the highlighted theme while open', async () => {
    await render(true);
    await press('Enter');
    await press('ArrowDown');
    await press('ArrowDown');
    await wait(200);
    expect(previewThemeId).toHaveBeenCalledWith('dawn');
  });

  it('drops a pending preview when the palette closes', async () => {
    await render(true);
    await press('Enter');
    await press('ArrowDown');
    await press('ArrowDown');
    await render(false);
    await wait(200);
    expect(previewThemeId).not.toHaveBeenCalledWith('dawn');
  });
});
