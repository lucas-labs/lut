// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const folders = vi.hoisted(() => new Set<string>());
// While set, the folder check waits for it: a check still running.
const gate = vi.hoisted(() => ({ wait: null as Promise<void> | null }));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command: string, args: { path: string }) => {
    if (command !== 'fs_stat') throw new Error(command);
    if (gate.wait) await gate.wait;
    if (!folders.has(args.path)) throw new Error('not found');
    return { kind: 'dir' };
  }),
}));
const picked = vi.hoisted(() => ({ path: null as string | null }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(async () => picked.path) }));
vi.mock('@/modules/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/modules/platform')>()),
  IS_WINDOWS: true,
}));

const { RootChip } = await import('./RootChip');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const onCommit = vi.fn();

function render(value: string | null) {
  act(() => root.render(createElement(RootChip, { root: value, onCommit })));
}

const input = () => host.querySelector('input') as HTMLInputElement;
const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text));

async function press(key: string, value?: string) {
  if (value !== undefined) input().value = value;
  await act(async () => {
    input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
}

beforeEach(() => {
  onCommit.mockClear();
  folders.clear();
  picked.path = null;
  gate.wait = null;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it('shows the root, or that there is none', () => {
  render('C:/code/lut');
  expect(host.textContent).toContain('C:/code/lut');
  render(null);
  expect(host.textContent).toContain('No root');
});

it('turns into a field filled with the root on click', () => {
  render('C:/code/lut');
  act(() => button('C:/code/lut')?.click());
  expect(input().value).toBe('C:/code/lut');
  expect(button('Browse')).toBeDefined();
});

it('saves a typed folder, in the host spelling', async () => {
  folders.add('C:\\code\\app');
  render(null);
  act(() => button('No root')?.click());
  await press('Enter', 'C:\\code\\app');
  expect(onCommit).toHaveBeenCalledWith('C:/code/app');
  expect(host.querySelector('input')).toBeNull();
});

it('clears the root when the field is emptied', async () => {
  render('C:/code/lut');
  act(() => button('C:/code/lut')?.click());
  await press('Enter', '  ');
  expect(onCommit).toHaveBeenCalledWith(null);
});

it('keeps a path with no folder open, says so and saves nothing', async () => {
  render(null);
  act(() => button('No root')?.click());
  await press('Enter', 'C:/nowhere');
  expect(onCommit).not.toHaveBeenCalled();
  expect(input().getAttribute('aria-invalid')).toBe('true');
  expect(host.textContent).toContain('There is no folder at this path.');
});

it('cancels on Escape', async () => {
  render('C:/code/lut');
  act(() => button('C:/code/lut')?.click());
  await press('Escape', 'C:/other');
  expect(onCommit).not.toHaveBeenCalled();
  expect(host.textContent).toContain('C:/code/lut');
});

it('saves the folder picked with Browse', async () => {
  picked.path = 'C:/code/picked';
  folders.add('C:/code/picked');
  render(null);
  act(() => button('No root')?.click());
  await act(async () => button('Browse')?.click());
  expect(onCommit).toHaveBeenCalledWith('C:/code/picked');
});

it('drops a check still running when the field is cancelled (Enter, then Escape)', async () => {
  let release = () => {};
  gate.wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  folders.add('C:/code/app');
  render(null);
  act(() => button('No root')?.click());
  await press('Enter', 'C:/code/app');
  await press('Escape');
  await act(async () => release());
  expect(onCommit).not.toHaveBeenCalled();
  expect(host.textContent).toContain('No root');
});
