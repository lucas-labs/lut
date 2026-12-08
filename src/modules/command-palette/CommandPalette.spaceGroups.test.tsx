// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaletteInitialMode, PaletteItem } from './types';

vi.mock('@tauri-apps/api/core', () => ({ invoke: () => Promise.resolve([]) }));
vi.mock('@/modules/theme', () => ({
  listBuiltinThemes: () => [],
  useTheme: () => ({ themeId: 'lut', customThemes: [], setThemeId: () => {}, previewThemeId: () => {} }),
}));

const { CommandPalette } = await import('./CommandPalette');

const COMMANDS: PaletteItem[] = [
  { id: 'space.switchGroup', title: 'Switch Space group...', group: 'Spaces', run: () => {} },
];
const GROUPS = [
  { id: 'default', name: 'Default' },
  { id: 'work', name: 'Work' },
  { id: 'side', name: 'Side projects' },
];

let host: HTMLDivElement;
let root: Root;
const onSwitchSpaceGroup = vi.fn();
const onOpenChange = vi.fn();

beforeAll(() => {
  // cmdk scrolls the selected row into view; happy-dom has no layout.
  Element.prototype.scrollIntoView ??= () => {};
});

beforeEach(() => {
  onSwitchSpaceGroup.mockClear();
  onOpenChange.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (initialMode: PaletteInitialMode) =>
  act(async () =>
    root.render(
      createElement(CommandPalette, {
        open: true,
        onOpenChange,
        initialMode,
        commandItems: COMMANDS,
        workspaceRoot: null,
        onOpenContentHit: () => {},
        onOpenFile: () => {},
        onOpenProfile: () => {},
        spaceGroups: GROUPS,
        activeSpaceGroupId: 'work',
        onSwitchSpaceGroup,
      }),
    ),
  );

/** Lets the palette run what it defers to after it closes. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

const rows = () => [...document.querySelectorAll('[cmdk-item]')].map((el) => el.textContent ?? '');
const input = () => document.querySelector('[cmdk-input]') as HTMLInputElement;
/** The rows with the active mark (the item's own check stays hidden). */
const marked = () =>
  [...document.querySelectorAll('[cmdk-item]')]
    .filter((el) => el.querySelector('svg.text-muted-foreground'))
    .map((el) => el.textContent);

async function type(text: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input(), text);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function press(key: string) {
  await act(async () => {
    input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
  await settle();
}

describe('the palette Space groups page', () => {
  it('lists the groups in order with the active one marked', async () => {
    await render('spaceGroups');
    expect(input().placeholder).toBe('Search Space groups...');
    expect(rows()).toEqual(['Default', 'Work', 'Side projects', 'Back']);
    expect(marked()).toEqual(['Work']);
  });

  it('filters the groups and activates the best match on Enter', async () => {
    await render('spaceGroups');
    await type('side');
    expect(rows()).toEqual(['Side projects', 'Back']);
    await press('Enter');
    expect(onSwitchSpaceGroup).toHaveBeenCalledWith('side');
  });

  it('closes on Escape when opened on the groups', async () => {
    await render('spaceGroups');
    await press('Escape');
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSwitchSpaceGroup).not.toHaveBeenCalled();
  });

  it('reaches the groups from its command, and goes back to it on Escape', async () => {
    await render('commands');
    await press('Enter');
    expect(rows()).toEqual(['Default', 'Work', 'Side projects', 'Back']);
    await press('Escape');
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(rows()).toEqual(['Switch Space group...']);
  });
});
