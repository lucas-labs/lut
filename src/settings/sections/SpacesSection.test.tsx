// @vitest-environment happy-dom
import type { SpaceMeta } from '@/modules/spaces/lib/store';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpacesSection } from './SpacesSection';

const spaces = vi.hoisted(() => ({
  list: null as SpaceMeta[] | null,
  canRemove: true,
  edits: [] as unknown[],
  unarchived: [] as string[],
  archivedIds: [] as string[],
  deleted: [] as string[],
}));
vi.mock('@/modules/spaces', () => ({
  useSavedSpaces: () => spaces.list && { spaces: spaces.list, canRemove: spaces.canRemove },
  editSpace: vi.fn(async (id: string, patch: unknown) => void spaces.edits.push([id, patch])),
  requestUnarchive: vi.fn(async (id: string) => void spaces.unarchived.push(id)),
  requestArchive: vi.fn(async (id: string) => void spaces.archivedIds.push(id)),
  requestDelete: vi.fn(async (id: string) => void spaces.deleted.push(id)),
}));
const folders = vi.hoisted(() => new Set<string>());
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command: string, args: { path: string }) => {
    if (command !== 'fs_stat') throw new Error(command);
    if (!folders.has(args.path)) throw new Error('not found');
    return { kind: 'dir' };
  }),
}));
const picked = vi.hoisted(() => ({ path: null as string | null }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(async () => picked.path) }));
vi.mock('@/modules/platform', () => ({ IS_WINDOWS: true }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const space = (id: string, over: Partial<SpaceMeta> = {}): SpaceMeta => ({
  id,
  name: id.toUpperCase(),
  root: null,
  toolsFollow: 'pane',
  groupId: 'default',
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

let host: HTMLDivElement;
let root: Root;
const openTab = vi.fn();

async function render(item?: string) {
  await act(async () => root.render(createElement(SpacesSection, { openTab, item })));
}

const listed = () =>
  [...host.querySelectorAll('nav[aria-label="Spaces"] button')].map((b) => ({
    name: b.textContent,
    current: b.getAttribute('aria-current') === 'true',
  }));
const rowOf = (title: string) =>
  [...host.querySelectorAll('[data-slot="setting-row"]')].find(
    (r) => r.querySelector('.font-medium')?.textContent === title,
  ) as HTMLElement;
const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
async function enter(title: string, text: string) {
  const input = rowOf(title).querySelector('input') as HTMLInputElement;
  await act(async () => {
    setValue?.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  await act(async () => {});
}

beforeEach(() => {
  spaces.list = [space('a', { root: 'C:/a' }), space('b', { color: 'blue' })];
  spaces.edits = [];
  spaces.unarchived = [];
  spaces.archivedIds = [];
  spaces.deleted = [];
  spaces.canRemove = true;
  folders.clear();
  picked.path = null;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Settings › Spaces', () => {
  it('lists the saved Spaces and shows the first, or the one a deep link names', async () => {
    await render();
    expect(listed()).toEqual([
      { name: 'A', current: true },
      { name: 'B', current: false },
    ]);
    expect((rowOf('Root').querySelector('input') as HTMLInputElement).value).toBe('C:/a');
    await render('b');
    expect(listed()[1].current).toBe(true);
  });

  it('renames a Space, and shows a name changed in the sidebar', async () => {
    await render();
    await enter('Name', 'App');
    expect(spaces.edits).toEqual([['a', { name: 'App' }]]);
    spaces.list = [space('a', { name: 'Renamed' }), space('b')];
    await render();
    expect(listed()[0].name).toBe('Renamed');
  });

  it('saves a root that is a folder, as a host path, and refuses one that is not', async () => {
    await render();
    await enter('Root', 'C:/nowhere');
    expect(rowOf('Root').textContent).toContain('There is no folder at this path.');
    expect(spaces.edits).toEqual([]);
    folders.add('c:\\dev\\app');
    await enter('Root', 'c:\\dev\\app');
    expect(spaces.edits).toEqual([['a', { root: 'C:/dev/app' }]]);
    expect(rowOf('Root').textContent).not.toContain('There is no folder');
    await enter('Root', '');
    expect(spaces.edits[spaces.edits.length - 1]).toEqual(['a', { root: null }]);
  });

  it('picks the root with Browse', async () => {
    folders.add('\\\\wsl.localhost\\Ubuntu\\home\\u');
    picked.path = '\\\\wsl.localhost\\Ubuntu\\home\\u';
    await render();
    const browse = [...rowOf('Root').querySelectorAll('button')].find((b) => b.textContent === 'Browse…');
    await act(async () => browse?.click());
    await act(async () => {});
    expect(spaces.edits).toEqual([['a', { root: '//wsl.localhost/Ubuntu/home/u' }]]);
  });

  it("sends the colour, as a tab's, and Tools follow picked", async () => {
    await render('b');
    const swatch = (label: string) => rowOf('Color').querySelector(`[aria-label="${label}"]`) as HTMLElement;
    expect(swatch('Blue').getAttribute('aria-checked')).toBe('true');
    await act(async () => swatch('No color').click());
    expect(spaces.edits).toEqual([['b', { color: null }]]);
    await act(async () => swatch('Custom color').click());
    const hex = document.querySelector<HTMLInputElement>('input[aria-label="Hex color"]') as HTMLInputElement;
    await act(async () => {
      setValue?.call(hex, 'FF8800');
      hex.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const apply = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Apply');
    await act(async () => apply?.click());
    expect(spaces.edits[spaces.edits.length - 1]).toEqual(['b', { color: '#ff8800' }]);
    expect(document.querySelector('input[aria-label="Hex color"]')).toBeNull();
    await act(async () => {
      rowOf('Tools follow')
        .querySelector('[role="combobox"]')
        ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    const option = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent === 'Space root');
    await act(async () => option?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(spaces.edits[spaces.edits.length - 1]).toEqual(['b', { toolsFollow: 'space' }]);
  });

  it('points to General when only the ephemeral Space exists', async () => {
    spaces.list = [];
    await render();
    expect(host.textContent).toContain('No saved Spaces yet.');
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'General')?.click());
    expect(openTab).toHaveBeenCalledWith('general');
  });
});

describe('archived Spaces in Settings › Spaces', () => {
  const headings = () => [...host.querySelectorAll('nav[aria-label="Spaces"] h2')].map((h) => h.textContent);
  const action = (name: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === name) as HTMLButtonElement | undefined;
  const unarchive = () => action('Unarchive');

  it('lists them apart, under Archived, and unarchives the chosen one', async () => {
    spaces.list = [space('a'), space('z', { archived: true })];
    await render();
    expect(listed().map((e) => e.name)).toEqual(['A', 'Z']);
    expect(headings()).toEqual(['Archived']);
    expect(unarchive()).toBeUndefined();
    await act(async () => action('Archive')?.click());
    expect(spaces.archivedIds).toEqual(['a']);

    await render('z');
    expect(action('Archive')).toBeUndefined();
    await act(async () => unarchive()?.click());
    expect(spaces.unarchived).toEqual(['z']);
  });

  it('offers neither Archive nor Delete for the last Space', async () => {
    spaces.canRemove = false;
    await render();
    expect(action('Archive')).toBeUndefined();
    expect(host.querySelector('button[aria-label="Delete space"]')).toBeNull();
  });

  it('deletes a Space, archived or not, after asking', async () => {
    spaces.list = [space('a'), space('z', { archived: true })];
    for (const id of ['a', 'z']) {
      await render(id);
      await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Delete space"]')?.click());
      const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
      expect(dialog.querySelector('h2')?.textContent).toBe(`Delete “${id.toUpperCase()}”?`);
      const confirm = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Delete');
      await act(async () => confirm?.click());
    }
    expect(spaces.deleted).toEqual(['a', 'z']);
  });

  it('shows no Archived heading when none is archived', async () => {
    await render();
    expect(headings()).toEqual([]);
  });

  it('lists the archived ones when no other Space is saved', async () => {
    spaces.list = [space('z', { archived: true })];
    await render();
    expect(listed()).toEqual([{ name: 'Z', current: true }]);
    expect(unarchive()).toBeDefined();
  });
});
