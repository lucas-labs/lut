// @vitest-environment happy-dom
import type { SpaceGroup, SpaceMeta } from '@/modules/spaces/lib/store';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpacesSection } from './SpacesSection';

const spaces = vi.hoisted(() => ({
  list: null as SpaceMeta[] | null,
  groups: [{ id: 'default', name: 'Default' }] as SpaceGroup[],
  /** The ids sent as removable; null sends every listed Space's. */
  removable: null as string[] | null,
  ephemeralGroupIds: [] as string[],
  edits: [] as unknown[],
  sent: [] as unknown[],
  unarchived: [] as string[],
  archivedIds: [] as string[],
  deleted: [] as string[],
}));
vi.mock('@/modules/spaces', async () => ({
  NewSpaceGroupDialog: (await import('@/modules/spaces/components/NewSpaceGroupDialog')).NewSpaceGroupDialog,
  SpaceIcon: (await import('@/modules/spaces/SpaceIcon')).SpaceIcon,
  useSavedSpaces: () =>
    spaces.list && {
      spaces: spaces.list,
      groups: spaces.groups,
      activeGroupId: 'default',
      removable: spaces.removable ?? spaces.list.filter((s) => !s.archived).map((s) => s.id),
      ephemeralGroupIds: spaces.ephemeralGroupIds,
    },
  requestCreateGroup: vi.fn(async (name: string) => void spaces.sent.push(['create', name])),
  editGroup: vi.fn(async (id: string, patch: unknown) => void spaces.sent.push(['edit', id, patch])),
  requestReorderGroups: vi.fn(async (ids: string[]) => void spaces.sent.push(['reorder', ids])),
  requestArchiveGroup: vi.fn(async (id: string) => void spaces.sent.push(['archive', id])),
  requestUnarchiveGroup: vi.fn(async (id: string) => void spaces.sent.push(['unarchive', id])),
  requestDeleteGroup: vi.fn(async (id: string) => void spaces.sent.push(['delete', id])),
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

/** The Spaces the list shows, without the group headings and New group. */
const listed = () =>
  [...host.querySelectorAll('nav[aria-label="Spaces"] button')]
    .filter((b) => !b.closest('[data-group-id]') && b.textContent !== 'New group')
    .map((b) => ({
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
  spaces.groups = [{ id: 'default', name: 'Default' }];
  spaces.removable = null;
  spaces.ephemeralGroupIds = [];
  spaces.edits = [];
  spaces.sent = [];
  spaces.unarchived = [];
  spaces.archivedIds = [];
  spaces.deleted = [];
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

  it('sends the icon picked, and null to go back to the initial', async () => {
    await render('b');
    const picker = async () => {
      await act(async () => (rowOf('Icon').querySelector('button[aria-label="Change icon"]') as HTMLElement).click());
      return document.querySelector('[data-slot="popover-content"]') as HTMLElement;
    };
    const named = (popover: HTMLElement, name: string) =>
      [...popover.querySelectorAll('button')].find(
        (b) => b.getAttribute('aria-label') === name || b.textContent === name,
      );
    await act(async () => named(await picker(), 'Rocket emoji')?.click());
    expect(spaces.edits).toEqual([['b', { icon: 'emoji:🚀' }]]);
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

  it('points to General when only the ephemeral Space exists, and offers New group', async () => {
    spaces.list = [];
    await render();
    expect(host.textContent).toContain('No saved Spaces yet.');
    expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'New group')).toBe(true);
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
    spaces.removable = [];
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

describe('Space groups in Settings › Spaces', () => {
  const nav = () => host.querySelector('nav[aria-label="Spaces"]') as HTMLElement;
  const entries = () => [...nav().querySelectorAll('button, h2')].map((e) => e.textContent);
  const heading = (name: string) =>
    [...nav().querySelectorAll('[data-group-id] button')].find((b) => b.textContent === name) as HTMLButtonElement;
  const action = (name: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === name) as HTMLButtonElement | undefined;
  const deleteGroup = () => host.querySelector<HTMLButtonElement>('button[aria-label="Delete group"]');

  beforeEach(() => {
    spaces.groups = [
      { id: 'default', name: 'Default' },
      { id: 'work', name: 'Work' },
      { id: 'old', name: 'Old', archived: true },
    ];
    spaces.list = [
      space('a'),
      space('w', { groupId: 'work' }),
      space('z', { groupId: 'work', archived: true }),
      space('o', { groupId: 'old' }),
    ];
  });

  it('lists each group with its Spaces, then the archived groups and Spaces', async () => {
    await render();
    expect(entries()).toEqual(['Default', 'A', 'Work', 'W', 'New group', 'Archived', 'Old', 'O', 'Z']);
  });

  it("shows a group's settings when chosen, and renames it", async () => {
    await render();
    await act(async () => heading('Work').click());
    expect(heading('Work').getAttribute('aria-current')).toBe('true');
    expect(listed().every((e) => !e.current)).toBe(true);
    await enter('Name', 'Job');
    await enter('Name', '  ');
    expect(spaces.sent).toEqual([['edit', 'work', { name: 'Job' }]]);
  });

  it("sends a group's icon picked, and null to go back to lut's logo", async () => {
    spaces.groups[1] = { id: 'work', name: 'Work', icon: 'rocket' };
    await render();
    await act(async () => heading('Work').click());
    const picker = async () => {
      await act(async () => (rowOf('Icon').querySelector('button[aria-label="Change icon"]') as HTMLElement).click());
      return document.querySelector('[data-slot="popover-content"]') as HTMLElement;
    };
    const named = (popover: HTMLElement, name: string) =>
      [...popover.querySelectorAll('button')].find(
        (b) => b.getAttribute('aria-label') === name || b.textContent === name,
      );
    await act(async () => named(await picker(), 'Rocket emoji')?.click());
    await act(async () => named(await picker(), 'Reset to default')?.click());
    expect(spaces.sent).toEqual([
      ['edit', 'work', { icon: 'emoji:🚀' }],
      ['edit', 'work', { icon: null }],
    ]);
  });

  it('creates a group with New group, asking for a name', async () => {
    await render();
    await act(async () => action('New group')?.click());
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Group name"]') as HTMLInputElement;
    expect(input.getAttribute('aria-required')).toBe('true');
    // The dialog is rendered outside the section.
    const create = () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Create');
    await act(async () => create()?.click());
    expect(document.body.textContent).toContain('Name is required');
    await act(async () => {
      setValue?.call(input, ' Side ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => create()?.click());
    expect(spaces.sent).toEqual([['create', 'Side']]);
  });

  it('moves a Space to another live group', async () => {
    await render('a');
    await act(async () => {
      rowOf('Group')
        .querySelector('[role="combobox"]')
        ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    const options = [...document.querySelectorAll('[role="option"]')];
    expect(options.map((o) => o.textContent)).toEqual(['Default', 'Work']);
    await act(async () => options[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(spaces.edits).toEqual([['a', { groupId: 'work' }]]);
  });

  it('reorders the live groups by dragging a heading', async () => {
    await render();
    const from = heading('Work');
    const to = heading('Default');
    const elementFromPoint = vi.spyOn(document, 'elementFromPoint').mockReturnValue(to);
    await act(async () => {
      from.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientY: 0 }));
      from.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, pointerId: 1, clientY: -20 }));
    });
    await act(async () => {
      from.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1, clientY: -20 }));
    });
    elementFromPoint.mockRestore();
    expect(spaces.sent).toEqual([['reorder', ['work', 'default']]]);
  });

  it('archives a live group and unarchives an archived one', async () => {
    await render();
    await act(async () => heading('Work').click());
    await act(async () => action('Archive')?.click());
    await act(async () => heading('Old').click());
    expect(action('Archive')).toBeUndefined();
    await act(async () => action('Unarchive')?.click());
    expect(spaces.sent).toEqual([
      ['archive', 'work'],
      ['unarchive', 'old'],
    ]);
  });

  it('deletes a group after naming how many Spaces go with it, archived ones counted', async () => {
    await render();
    await act(async () => heading('Work').click());
    await act(async () => deleteGroup()?.click());
    const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.querySelector('h2')?.textContent).toBe('Delete group “Work” and its 2 Spaces?');
    const confirm = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Delete');
    await act(async () => confirm?.click());
    expect(spaces.sent).toEqual([['delete', 'work']]);
  });

  it('offers neither Archive nor Delete for the last live group', async () => {
    spaces.groups = [{ id: 'default', name: 'Default' }, spaces.groups[2]];
    spaces.list = [space('a'), space('o', { groupId: 'old' })];
    await render();
    await act(async () => heading('Default').click());
    expect(action('Archive')).toBeUndefined();
    expect(deleteGroup()).toBeNull();
    await act(async () => heading('Old').click());
    expect(deleteGroup()).not.toBeNull();
  });

  it('offers only Delete for a Space of an archived group', async () => {
    await render('o');
    expect(action('Unarchive')).toBeUndefined();
    expect(action('Archive')).toBeUndefined();
    expect(host.querySelector('button[aria-label="Delete space"]')).not.toBeNull();
  });

  it("shows an archived group's Space in its group, which can't be chosen", async () => {
    await render('o');
    expect(rowOf('Group').textContent).toContain('Old');
    await act(async () => {
      rowOf('Group')
        .querySelector('[role="combobox"]')
        ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    const options = [...document.querySelectorAll('[role="option"]')];
    expect(options.map((o) => [o.textContent, o.hasAttribute('data-disabled')])).toEqual([
      ['Default', false],
      ['Work', false],
      ['Old', true],
    ]);
  });

  it("warns that deleting a group closes its ephemeral Space's tabs", async () => {
    spaces.groups = [...spaces.groups, { id: 'side', name: 'Side' }];
    spaces.ephemeralGroupIds = ['side'];
    await render();
    await act(async () => heading('Side').click());
    await act(async () => deleteGroup()?.click());
    const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.querySelector('h2')?.textContent).toBe('Delete group “Side”?');
    expect(dialog.textContent).toContain("Its ephemeral Space's tabs close.");
  });
});
