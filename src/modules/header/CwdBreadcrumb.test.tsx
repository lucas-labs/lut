// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const listings: Record<string, string[]> = { '/work/a': ['from-a'], '/work/b': ['from-b'] };
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (_command: string, args: { path: string }) => Promise.resolve(listings[args.path] ?? []),
}));

const { CwdBreadcrumb } = await import('./CwdBreadcrumb');

let host: HTMLDivElement;
let root: Root;
const onCd = vi.fn();
beforeEach(() => {
  onCd.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (cwd: string) =>
  act(() => root.render(createElement(CwdBreadcrumb, { cwd, filePath: null, home: null, onCd })));
const items = () => [...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent);

it('lists the new folder when the cwd changes while the menu is open', async () => {
  render('/work/a');
  const current = host.querySelector('[aria-current="location"]');
  if (!current) throw new Error('no current segment');
  await act(async () => {
    current.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 }));
  });
  expect(items()).toEqual(['from-a']);
  render('/work/b');
  await act(async () => {});
  expect(items()).toEqual(['from-b']);
  await act(async () => (document.querySelector('[role="menuitem"]') as HTMLElement).click());
  expect(onCd).toHaveBeenCalledWith('/work/b/from-b');
});

const renderAt = (cwd: string, level: 'full' | 'folded' | 'hidden') =>
  act(() => root.render(createElement(CwdBreadcrumb, { cwd, filePath: null, home: null, onCd, level })));
const shown = () => [...host.querySelectorAll('nav button')].map((el) => el.textContent?.trim() ?? '');

it('shows the parent beside the current folder, the rest behind its …', () => {
  renderAt('/work/a/b', 'full');
  expect(shown()).toEqual(['', 'a', 'b']);
});

it('folds the parent into the … when it is short of room, keeping the current folder whole', () => {
  renderAt('/work/a/b', 'folded');
  expect(shown()).toEqual(['', 'b']);
});

it('shows nothing rather than a cut path', () => {
  renderAt('/work/a/b', 'hidden');
  expect(host.querySelector('nav')).toBeNull();
});
