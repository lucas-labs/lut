// @vitest-environment happy-dom
import { act, createElement, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  toast: { warning: vi.fn() },
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/modules/lsp', () => ({ notifyDocumentSaved: vi.fn() }));
vi.mock('@/modules/settings/preferences', () => ({
  usePreferencesStore: (pick: (s: { editorAutoSave: boolean; editorAutoSaveDelay: number }) => unknown) =>
    pick({ editorAutoSave: false, editorAutoSaveDelay: 1000 }),
}));

const { useDocument } = await import('./useDocument');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Doc = ReturnType<typeof useDocument>;
const probe: { current: Doc | null } = { current: null };
let root: Root;

function Harness({ path = 'C:\\p\\a.rs' }: { path?: string }) {
  const doc = useDocument({ path });
  useLayoutEffect(() => {
    probe.current = doc;
  });
  return null;
}

const current = () => probe.current as Doc;

const reads = () => mocks.invoke.mock.calls.filter(([command]) => command === 'fs_read_file').length;

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(async () => {
  mocks.invoke.mockReset();
  mocks.invoke.mockResolvedValue({ kind: 'text', content: 'fn main() {}', size: 12, mtime: 1 });
  mocks.toast.warning.mockReset();
  root = createRoot(document.createElement('div'));
  act(() => root.render(createElement(Harness)));
  await settle();
});

afterEach(() => {
  act(() => root.unmount());
});

describe('useDocument when another window saves the file', () => {
  it('reloads a buffer with no unsaved edits', async () => {
    expect(reads()).toBe(1);
    act(() => current().savedElsewhere());
    await settle();
    expect(reads()).toBe(2);
    expect(mocks.toast.warning).not.toHaveBeenCalled();
  });

  it('keeps unsaved edits and warns at once', async () => {
    act(() => current().onChange('fn main() { todo!() }'));
    await settle();
    act(() => current().savedElsewhere());
    await settle();
    expect(reads()).toBe(1);
    expect(mocks.toast.warning).toHaveBeenCalledWith(
      'File changed on disk',
      expect.objectContaining({ id: 'save-conflict:C:\\p\\a.rs' }),
    );
  });
});

describe('useDocument when edits start while the reload reads', () => {
  it('warns instead of dropping the read in silence', async () => {
    let finish: (value: unknown) => void = () => {};
    mocks.invoke.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    act(() => current().savedElsewhere());
    act(() => current().onChange('fn main() { todo!() }'));
    await settle();
    expect(mocks.toast.warning).not.toHaveBeenCalled();
    await act(async () => finish({ kind: 'text', content: 'fn other() {}', size: 13, mtime: 2 }));
    await settle();
    expect(mocks.toast.warning).toHaveBeenCalledWith(
      'File changed on disk',
      expect.objectContaining({ id: 'save-conflict:C:\\p\\a.rs' }),
    );
    expect(current().doc).toMatchObject({ content: 'fn main() {}' });
  });
});

describe('useDocument saving', () => {
  const writes = () => mocks.invoke.mock.calls.filter(([command]) => command === 'fs_write_file');

  it('sends the mtime it loaded, so the backend can withhold a write over a newer file', async () => {
    mocks.invoke.mockResolvedValueOnce({ kind: 'written', mtime: 5 });
    act(() => current().onChange('fn main() { todo!() }'));
    await settle();
    let saved = false;
    await act(async () => {
      saved = await current().save();
    });
    expect(saved).toBe(true);
    expect(writes()[0][1]).toMatchObject({ expectedMtime: 1, source: 'editor' });
  });

  it('warns on a conflict, and Overwrite writes without the check', async () => {
    mocks.invoke.mockResolvedValueOnce({ kind: 'conflict' });
    act(() => current().onChange('fn main() { todo!() }'));
    await settle();
    let saved = true;
    await act(async () => {
      saved = await current().save();
    });
    expect(saved).toBe(false);
    const [, options] = mocks.toast.warning.mock.calls[0];
    mocks.invoke.mockResolvedValueOnce({ kind: 'written', mtime: 6 });
    await act(async () => options.action.onClick());
    await settle();
    expect(writes()[1][1]).toMatchObject({ expectedMtime: null });
  });
});

describe('useDocument queued work', () => {
  const writes = () => mocks.invoke.mock.calls.filter(([command]) => command === 'fs_write_file');

  it('starts a save after the one in flight, with the mtime that one wrote', async () => {
    let finish: (value: unknown) => void = () => {};
    mocks.invoke.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    act(() => current().onChange('fn main() { 1 }'));
    await settle();
    let first: Promise<boolean> = Promise.resolve(false);
    act(() => {
      first = current().save();
    });
    await settle();
    act(() => current().onChange('fn main() { 2 }'));
    await settle();
    mocks.invoke.mockResolvedValueOnce({ kind: 'written', mtime: 6 });
    let second: Promise<boolean> = Promise.resolve(false);
    act(() => {
      second = current().save();
    });
    await settle();
    expect(writes()).toHaveLength(1);
    await act(async () => finish({ kind: 'written', mtime: 5 }));
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(writes()[1][1]).toMatchObject({ expectedMtime: 5, content: 'fn main() { 2 }' });
    expect(mocks.toast.warning).not.toHaveBeenCalled();
  });

  it('drops a reload read that a newer reload started after', async () => {
    let finishOld: (value: unknown) => void = () => {};
    mocks.invoke.mockReturnValueOnce(new Promise((resolve) => (finishOld = resolve)));
    mocks.invoke.mockResolvedValueOnce({ kind: 'text', content: 'new', size: 3, mtime: 3 });
    act(() => current().savedElsewhere());
    act(() => current().savedElsewhere());
    await settle();
    await act(async () => finishOld({ kind: 'text', content: 'old', size: 3, mtime: 2 }));
    await settle();
    expect(current().doc).toMatchObject({ content: 'new' });
  });

  it('overwrites the path open now when the file was renamed after the warning', async () => {
    mocks.invoke.mockResolvedValueOnce({ kind: 'conflict' });
    act(() => current().onChange('fn main() { todo!() }'));
    await settle();
    await act(async () => {
      await current().save();
    });
    const [, options] = mocks.toast.warning.mock.calls[0];
    act(() => root.render(createElement(Harness, { path: 'C:\\p\\b.rs' })));
    await settle();
    mocks.invoke.mockResolvedValueOnce({ kind: 'written', mtime: 7 });
    await act(async () => options.action.onClick());
    await settle();
    expect(writes()[writes().length - 1][1]).toMatchObject({ path: 'C:\\p\\b.rs' });
  });
});
